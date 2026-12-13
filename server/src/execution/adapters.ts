import { createHash } from "node:crypto";
import {
  DescribeInstanceInformationCommand,
  GetCommandInvocationCommand,
  GetDocumentCommand,
  SendCommandCommand,
  SSMClient,
} from "@aws-sdk/client-ssm";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { Client, utils } from "ssh2";
import { assumeRole, ATTEMPTS, classify, fixFor, HTTP } from "../aws/client";
import type { Check } from "../setup/doctor";
import { inspectDocument, knownDocument } from "./ssm-documents";

// Execution adapters (Workflow Studio U4). One interface: run one already-checked command line on one server and
// return what it printed. The adapters never decide what may run (commands.ts and the allow-list do) and never use a
// monitoring credential: SSH uses the SSH connection's own key, SSM its own role.

export interface ExecOptions {
  timeoutMs: number;
  maxBytes: number;
  signal: AbortSignal;
  /** Shown in SSM's command history (SSM only). */
  comment?: string;
}
export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  identity: string; // SSH host key fingerprint, or the SSM command ID
}

export type ExecFailure =
  | "host_key_unknown"
  | "host_key_changed"
  | "auth"
  | "network"
  | "timeout"
  | "cancelled"
  | "permission"
  | "failed";
export class ExecError extends Error {
  constructor(
    readonly kind: ExecFailure,
    message: string,
    readonly offeredHostKey: string | null = null,
  ) {
    super(message);
  }
}

// ---- SSH ---------------------------------------------------------------------------------------------------------

export interface SshTarget {
  host: string;
  port: number;
  username: string;
  privateKey: string;
  // The host key fingerprint an admin trusted. Without one, OpsX connects only to read the key and stops.
  pin: string | null;
}

// OpenSSH's format: "SHA256:" + base64 of the SHA-256 of the raw host key, without padding.
export const fingerprint = (key: Buffer) =>
  `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;

export function keyProblem(privateKey: string | null): string | null {
  if (!privateKey) return "No private key is stored.";
  const k = utils.parseKey(privateKey);
  if (k instanceof Error) return `The private key can't be read: ${k.message}`;
  const one = Array.isArray(k) ? k[0] : k;
  if (!one || !one.isPrivateKey())
    return "This is a public key; the connection needs the private key.";
  return null;
}

function cap(chunks: Buffer[], max: number) {
  const all = Buffer.concat(chunks);
  return { text: all.subarray(0, max).toString("utf8"), cut: all.length > max };
}

export function sshExec(
  t: SshTarget,
  line: string,
  o: ExecOptions,
): Promise<ExecResult> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const c = new Client();
    let offered: string | null = null;
    let done = false;
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal.removeEventListener("abort", onAbort);
      c.end();
      fn();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(
            new ExecError(
              "timeout",
              `No result after ${Math.round(o.timeoutMs / 1000)} s; the session was closed.`,
            ),
          ),
        ),
      o.timeoutMs,
    );
    const onAbort = () =>
      finish(() => reject(new ExecError("cancelled", "Cancelled.")));
    o.signal.addEventListener("abort", onAbort);
    c.on("ready", () =>
      c.exec(line, (e, stream) => {
        if (e)
          return finish(() =>
            reject(
              new ExecError(
                "failed",
                `The server refused the command: ${e.message}`,
              ),
            ),
          );
        stream.end(); // no input: a command waiting for input ends instead of hanging
        const take = (into: Buffer[]) => (d: Buffer) => {
          if (size <= o.maxBytes) into.push(d);
          size += d.length;
        };
        stream.on("data", take(out));
        stream.stderr.on("data", take(err));
        stream.on("close", (code: number | null) =>
          finish(() => {
            const a = cap(out, o.maxBytes);
            const b = cap(err, Math.max(0, o.maxBytes - a.text.length));
            resolve({
              exitCode: code ?? null,
              stdout: a.text,
              stderr: b.text,
              truncated: size > o.maxBytes,
              durationMs: Date.now() - started,
              identity: offered ?? "",
            });
          }),
        );
      }),
    );
    c.on("error", (e: Error & { level?: string }) =>
      finish(() => {
        if (offered && !t.pin)
          return reject(
            new ExecError(
              "host_key_unknown",
              `The server presented host key ${offered}; an admin must trust it first.`,
              offered,
            ),
          );
        if (offered && t.pin && offered !== t.pin)
          return reject(
            new ExecError(
              "host_key_changed",
              `The host key changed: trusted ${t.pin}, now ${offered}. OpsX stopped (possible impersonation). An admin checks the server and trusts the new key if expected.`,
              offered,
            ),
          );
        if (
          e.level === "client-authentication" ||
          /authentication methods failed/i.test(e.message)
        )
          return reject(
            new ExecError(
              "auth",
              `Sign-in refused for user ${t.username} (key not accepted).`,
            ),
          );
        if (
          /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|Timed out while waiting for handshake/i.test(
            e.message,
          )
        )
          return reject(
            new ExecError(
              "network",
              `Can't reach ${t.host}:${t.port}: ${e.message}`,
            ),
          );
        reject(new ExecError("failed", e.message));
      }),
    );
    c.connect({
      host: t.host,
      port: t.port,
      username: t.username,
      privateKey: t.privateKey,
      readyTimeout: 8000,
      keepaliveInterval: 0,
      // Pinned host keys only: an unknown or changed key stops the connection before signing in.
      hostVerifier: (key: Buffer) => {
        offered = fingerprint(key);
        return t.pin !== null && offered === t.pin;
      },
    });
  });
}

// ---- AWS SSM ----------------------------------------------------------------------------------------------------

export interface SsmSettings {
  region: string;
  accountId: string;
  roleArn?: string;
  externalId?: string;
  document?: string;
}
export const SSM_DOCUMENT = "OpsX-Diagnostic";

function ssmClients(s: SsmSettings) {
  const credentials = s.roleArn
    ? assumeRole(
        {
          mode: "assume_role",
          roleArn: s.roleArn,
          externalId: s.externalId ?? null,
        },
        s.region,
        "opsx-ssm-diagnostic",
      )
    : undefined;
  const base = {
    region: s.region,
    requestHandler: HTTP,
    maxAttempts: ATTEMPTS,
    ...(credentials ? { credentials } : {}),
  };
  return { ssm: new SSMClient(base), sts: new STSClient(base) };
}

const awsError = (e: unknown, what: string) => {
  const c = classify(e);
  return new ExecError(
    c.kind === "permission"
      ? "permission"
      : c.kind === "network"
        ? "network"
        : c.kind === "auth" || c.kind === "credentials"
          ? "auth"
          : "failed",
    // SSM calls need OpsX's SSM policy (the document and the instance), not the read-only one.
    `${what}: ${c.message} ${c.kind === "permission" ? "Allow it in OpsX's SSM policy (on that document and that instance); the owner makes this IAM change." : fixFor(c.kind)}`,
  );
};

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal.addEventListener(
      "abort",
      () => (clearTimeout(t), rej(new ExecError("cancelled", "Cancelled."))),
      { once: true },
    );
  });

export async function ssmExec(
  s: SsmSettings,
  instanceId: string,
  line: string,
  o: ExecOptions,
): Promise<ExecResult> {
  const started = Date.now();
  const { ssm, sts } = ssmClients(s);
  try {
    let id: string | undefined;
    try {
      id = (
        await ssm.send(
          new SendCommandCommand({
            DocumentName: s.document || SSM_DOCUMENT,
            InstanceIds: [instanceId],
            Parameters: { commandLine: [line] },
            TimeoutSeconds: Math.max(30, Math.ceil(o.timeoutMs / 1000)),
            Comment: (o.comment ?? "OpsX Workflow Studio diagnostic").slice(0, 100),
          }),
        )
      ).Command?.CommandId;
    } catch (e) {
      throw awsError(e, "SSM SendCommand");
    }
    if (!id) throw new ExecError("failed", "SSM returned no command ID.");
    const deadline = started + o.timeoutMs;
    while (Date.now() < deadline) {
      await wait(1000, o.signal);
      let r;
      try {
        r = await ssm.send(
          new GetCommandInvocationCommand({
            CommandId: id,
            InstanceId: instanceId,
          }),
        );
      } catch (e) {
        if ((e as { name?: string }).name === "InvocationDoesNotExist")
          continue;
        throw awsError(e, "SSM GetCommandInvocation");
      }
      if (["Pending", "InProgress", "Delayed"].includes(r.Status ?? ""))
        continue;
      if (r.Status === "Success" || r.Status === "Failed") {
        const stdout = (r.StandardOutputContent ?? "").slice(0, o.maxBytes);
        const stderr = (r.StandardErrorContent ?? "").slice(
          0,
          Math.max(0, o.maxBytes - stdout.length),
        );
        return {
          exitCode: r.ResponseCode ?? null,
          stdout,
          stderr,
          // SSM itself keeps at most 24,000 characters of each output.
          truncated:
            (r.StandardOutputContent ?? "").length > o.maxBytes ||
            (r.StandardOutputContent ?? "").length >= 24000,
          durationMs: Date.now() - started,
          identity: id,
        };
      }
      throw new ExecError(
        "failed",
        `SSM ended the command with status ${r.Status}${r.StatusDetails ? ` (${r.StatusDetails})` : ""}.`,
      );
    }
    throw new ExecError(
      "timeout",
      `No result after ${Math.round(o.timeoutMs / 1000)} s (SSM command ${id}).`,
    );
  } finally {
    ssm.destroy();
    sts.destroy();
  }
}

// Connection check for SSM (no server needed): identity, the OpsX document, and permission to see managed instances.
export async function ssmDoctor(s: SsmSettings): Promise<Check[]> {
  const { ssm, sts } = ssmClients(s);
  const checks: Check[] = [];
  const doc = s.document || SSM_DOCUMENT;
  try {
    try {
      const me = await sts.send(new GetCallerIdentityCommand({}));
      if (me.Account !== s.accountId) {
        checks.push({
          name: "Identity",
          state: "fail",
          detail: `Credentials belong to account ${me.Account}, not ${s.accountId}.`,
          fix: "Use the role of the account these servers are in.",
        });
        return checks;
      }
      checks.push({
        name: "Identity",
        state: "ok",
        detail: `${me.Arn} in ${s.accountId}.`,
      });
    } catch (e) {
      const c = classify(e);
      checks.push({
        name: "Identity",
        state: "fail",
        detail: c.message,
        fix: fixFor(c.kind, "sts:GetCallerIdentity"),
      });
      return checks;
    }
    // The document this connection is configured with (never another one): diagnostic, Splunk control, configuration
    // reader or apply step each get only the rights on their own document.
    if (!s.document)
      checks.push({
        name: "Document setting",
        state: "warn",
        detail: `No SSM document is saved on this connection, so OpsX uses ${SSM_DOCUMENT}.`,
        fix: "Edit the connection and pick its document (for example OpsX-SplunkConfig for the configuration reader).",
      });
    try {
      const d = await ssm.send(new GetDocumentCommand({ Name: doc }));
      const r = inspectDocument(doc, d.Content ?? "");
      checks.push(
        r.ok
          ? { name: "OpsX document", state: "ok", detail: r.detail }
          : { name: "OpsX document", state: "fail", detail: r.detail, fix: r.fix },
      );
    } catch (e) {
      const c = classify(e);
      const known = knownDocument(doc);
      checks.push({
        name: "OpsX document",
        state: "fail",
        detail: `${doc}: ${c.message}`,
        fix: `Create ${doc} from ${known?.source ?? "docs/operations/remote-commands.md"} and allow ssm:GetDocument on that document (only that one).`,
      });
    }
    try {
      await ssm.send(new DescribeInstanceInformationCommand({ MaxResults: 5 }));
      checks.push({
        name: "Managed instances",
        state: "ok",
        detail: "Can see which instances the SSM agent manages.",
      });
    } catch (e) {
      const c = classify(e);
      checks.push({
        name: "Managed instances",
        state: "fail",
        detail: c.message,
        fix: fixFor(c.kind, "ssm:DescribeInstanceInformation"),
      });
    }
    checks.push({
      name: "Servers",
      state: "ok",
      detail:
        "Each server is checked on its own (Servers & access › Check access).",
    });
    return checks;
  } finally {
    ssm.destroy();
    sts.destroy();
  }
}

// Is this instance managed by SSM and online, and Linux?
/** Systems Manager's own view of several instances: their agent's state and when it was last heard. A missing one isn't managed. */
export async function ssmInstances(s: SsmSettings, ids: string[]): Promise<Map<string, { ping: string; at: string | null }>> {
  const { ssm, sts } = ssmClients(s);
  const out = new Map<string, { ping: string; at: string | null }>();
  try {
    for (let n = 0; n < ids.length; n += 50) {
      const r = await ssm.send(new DescribeInstanceInformationCommand({ MaxResults: 50, Filters: [{ Key: "InstanceIds", Values: ids.slice(n, n + 50) }] }));
      for (const i of r.InstanceInformationList ?? []) if (i.InstanceId) out.set(i.InstanceId, { ping: i.PingStatus ?? "Inactive", at: i.LastPingDateTime?.toISOString() ?? null });
    }
    return out;
  } catch (e) {
    throw awsError(e, "SSM DescribeInstanceInformation");
  } finally {
    ssm.destroy();
    sts.destroy();
  }
}

export async function ssmInstance(
  s: SsmSettings,
  instanceId: string,
): Promise<{ ok: boolean; detail: string }> {
  const { ssm, sts } = ssmClients(s);
  try {
    const r = await ssm.send(
      new DescribeInstanceInformationCommand({
        Filters: [{ Key: "InstanceIds", Values: [instanceId] }],
      }),
    );
    const i = r.InstanceInformationList?.[0];
    if (!i)
      return {
        ok: false,
        detail: `${instanceId} isn't managed by SSM (no agent, no instance profile, or another Region).`,
      };
    if (i.PingStatus !== "Online")
      return {
        ok: false,
        detail: `The SSM agent on ${instanceId} is ${i.PingStatus}.`,
      };
    if (i.PlatformType !== "Linux")
      return {
        ok: false,
        detail: `${instanceId} is ${i.PlatformType}; Windows commands come later.`,
      };
    return {
      ok: true,
      detail: `SSM agent online (${i.PlatformName ?? "Linux"} ${i.PlatformVersion ?? ""}).`,
    };
  } catch (e) {
    throw awsError(e, "SSM DescribeInstanceInformation");
  } finally {
    ssm.destroy();
    sts.destroy();
  }
}
