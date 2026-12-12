import { createHash } from "node:crypto";
import { audit } from "../audit";
import { one, query } from "../db";
import { open } from "../security/secretbox";
import { withSlot } from "../workflows/spl";
import {
  ExecError,
  keyProblem,
  sshExec,
  ssmDoctor,
  ssmExec,
  ssmInstance,
  type ExecResult,
  type SsmSettings,
} from "./adapters";
import type { Check } from "../setup/doctor";
import { commandLine, findRule, type Rule } from "./commands";
import { ROLE_RANK, ROLE_WORD } from "../workflows/approvals";
import { serversWithAccess, type ServerView } from "./inventory";
import type { Route } from "./access";

// Remote commands (Workflow Studio U4): the access check of one server, and running one allowed command on it.
// Order of checks for every command: remote commands switched on → the target is a registered server → a route
// works (binding, connection check, the server's own check) → the command matches an approved rule → one command
// per server at a time → the adapter runs it → an audit record with what ran, where and the output's hash.

interface ExecConn {
  id: string;
  name: string;
  kind: "ssh" | "aws_ssm";
  username: string | null;
  port: number;
  settings: Record<string, string>;
  secret: string | null;
}

export async function execConnection(id: string): Promise<ExecConn | null> {
  const k = await one<Omit<ExecConn, "secret"> & { ciphertext: string | null }>(
    `SELECT k.id, k.name, k.kind::text AS kind, k.username, k.port, k.settings, s.ciphertext
     FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1 AND k.kind::text IN ('ssh', 'aws_ssm')`,
    [id],
  );
  if (!k) return null;
  const { ciphertext, ...rest } = k;
  return { ...rest, secret: ciphertext ? open(ciphertext) : null };
}

const ssmSettings = (k: ExecConn): SsmSettings =>
  k.settings as unknown as SsmSettings;

// Connection-level check (Setup › Connections › Test). SSH has no server here, so it checks the key and the user;
// every server is then checked on its own.
export async function execDoctor(id: string): Promise<Check[]> {
  const k = await execConnection(id);
  if (!k)
    return [
      {
        name: "Connection",
        state: "fail",
        detail: "Not an execution connection.",
      },
    ];
  if (k.kind === "aws_ssm") return ssmDoctor(ssmSettings(k));
  const bad = keyProblem(k.secret);
  return [
    k.username
      ? { name: "User", state: "ok", detail: `Signs in as ${k.username}.` }
      : {
          name: "User",
          state: "fail",
          detail: "No user.",
          fix: "Use a dedicated low-privilege user, e.g. opsx-diag.",
        },
    bad
      ? { name: "Private key", state: "fail", detail: bad }
      : {
          name: "Private key",
          state: "ok",
          detail: "Readable, not protected by a passphrase.",
        },
    {
      name: "Servers",
      state: "ok",
      detail:
        "Each server is checked on its own: host key, sign-in, one harmless command (Servers & access › Check access).",
    },
  ];
}

const TEST = ["uname", "-s"]; // fixed, harmless, the same on every Linux

async function saveCheck(
  serverId: string,
  connId: string,
  status: string,
  detail: string,
  extra: { hostKey?: string | null; offered?: string | null } = {},
) {
  await query(
    `INSERT INTO server_access_checks (server_id, connection_id, status, detail, host_key, offered_host_key, checked_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (server_id, connection_id) DO UPDATE SET status = EXCLUDED.status, detail = EXCLUDED.detail,
       host_key = COALESCE(EXCLUDED.host_key, server_access_checks.host_key), offered_host_key = EXCLUDED.offered_host_key, checked_at = NOW()`,
    [
      serverId,
      connId,
      status,
      detail.slice(0, 1000),
      extra.hostKey ?? null,
      extra.offered ?? null,
    ],
  );
}

export async function pinOf(serverId: string, connId: string): Promise<string | null> {
  return (
    (
      await one<{ host_key: string | null }>(
        "SELECT host_key FROM server_access_checks WHERE server_id = $1 AND connection_id = $2",
        [serverId, connId],
      )
    )?.host_key ?? null
  );
}

// Checks one server through one connection. Never runs anything but `uname -s`.
export async function checkAccess(
  server: ServerView,
  route: Route,
): Promise<{ status: string; detail: string; offeredHostKey?: string }> {
  const k = await execConnection(route.connectionId);
  if (!k) throw new Error("The connection is gone.");
  const signal = new AbortController().signal;
  try {
    let r: ExecResult;
    if (k.kind === "ssh") {
      r = await sshExec(
        {
          host: server.address!,
          port: k.port,
          username: k.username ?? "",
          privateKey: k.secret ?? "",
          pin: await pinOf(server.id, k.id),
        },
        commandLine(TEST),
        { timeoutMs: 15_000, maxBytes: 4096, signal },
      );
    } else {
      const inst = await ssmInstance(ssmSettings(k), server.aws_instance_id!);
      if (!inst.ok) {
        await saveCheck(server.id, k.id, "failed", inst.detail);
        return { status: "failed", detail: inst.detail };
      }
      r = await ssmExec(
        ssmSettings(k),
        server.aws_instance_id!,
        commandLine(TEST),
        { timeoutMs: 60_000, maxBytes: 4096, signal },
      );
    }
    if (r.exitCode !== 0) {
      const d = `The test command (uname -s) ended with code ${r.exitCode}: ${r.stderr.slice(0, 200)}`;
      await saveCheck(server.id, k.id, "failed", d);
      return { status: "failed", detail: d };
    }
    const os = r.stdout.trim().slice(0, 40);
    const d =
      k.kind === "ssh"
        ? `Signed in as ${k.username} (host key ${r.identity}); uname -s: ${os}.`
        : `SSM ran the test through ${ssmSettings(k).document || "OpsX-Diagnostic"}; uname -s: ${os}.`;
    await saveCheck(server.id, k.id, "ok", d);
    return { status: "ok", detail: d };
  } catch (e) {
    if (e instanceof ExecError && e.kind === "host_key_unknown") {
      await saveCheck(server.id, k.id, "needs_trust", e.message, {
        offered: e.offeredHostKey,
      });
      return {
        status: "needs_trust",
        detail: e.message,
        offeredHostKey: e.offeredHostKey ?? undefined,
      };
    }
    const d = (e as Error).message;
    // A changed key waits for an admin like a new one, with the warning kept: OpsX never accepts it by itself.
    if (e instanceof ExecError && e.kind === "host_key_changed") {
      await saveCheck(server.id, k.id, "needs_trust", d, {
        offered: e.offeredHostKey,
      });
      return {
        status: "needs_trust",
        detail: d,
        offeredHostKey: e.offeredHostKey ?? undefined,
      };
    }
    await saveCheck(server.id, k.id, "failed", d);
    return { status: "failed", detail: d };
  }
}

// An admin trusts the host key the server presented at its last check (it must be exactly that one).
export async function trustHostKey(
  serverId: string,
  connId: string,
  fp: string,
  userId: string,
): Promise<boolean> {
  const r = await one(
    `UPDATE server_access_checks SET host_key = offered_host_key, offered_host_key = NULL, trusted_by = $4, status = 'failed',
       detail = 'Host key trusted; checking again.'
     WHERE server_id = $1 AND connection_id = $2 AND offered_host_key = $3 RETURNING 1`,
    [serverId, connId, fp, userId],
  );
  return !!r;
}

export async function approvedRules(): Promise<Rule[]> {
  return query<Rule>(
    "SELECT id, name, pattern, os, min_role, needs_approval FROM command_rules WHERE status = 'approved' ORDER BY name",
  );
}

export interface RunRequest {
  serverId: string;
  command: string;
  via?: string; // connection ID; empty = the first route that works
  timeoutMs: number;
  maxBytes: number;
  signal: AbortSignal;
  dryRun: boolean;
  who: { runId: string; workflowId: string };
  starterRole: string | null;
  approval: (
    reason: string,
    request: Record<string, unknown>,
  ) => Promise<{ by: string; note: string; at: string }>;
}

export async function runCommand(req: RunRequest) {
  const [server] = await serversWithAccess(req.serverId);
  if (!server) throw new Error("This server is no longer registered.");
  const route = server.routes.find(
    (r) => r.usable && (!req.via || r.connectionId === req.via),
  );
  if (!route)
    throw new Error(
      req.via
        ? `Can't run through the chosen connection: ${server.routes.find((r) => r.connectionId === req.via)?.why ?? "it doesn't reach this server."}`
        : `Can't reach ${server.name}: ${server.capability.why}`,
    );
  if (server.os !== "linux")
    throw new Error("Commands on Windows servers come later.");
  const m = findRule(req.command, await approvedRules(), server.os);
  if (!m.ok) throw new Error(m.why);
  const line = commandLine(m.argv);
  const base = {
    command: m.argv.join(" "),
    rule: m.rule.name,
    via: `${route.connectionName} (${route.kind === "ssh" ? "SSH" : "AWS SSM"})`,
  };
  // Policy of the rule: who may use it, and whether a person approves each use (U7).
  const need = m.rule.min_role ?? "engineer";
  if ((ROLE_RANK[req.starterRole ?? "viewer"] ?? 0) < ROLE_RANK[need]!)
    throw new Error(
      `"${m.rule.name}" may only be used in runs started by ${ROLE_WORD[need]} or above; this run was started by ${req.starterRole ? (ROLE_WORD[req.starterRole] ?? req.starterRole) : "an unknown user"}.`,
    );
  if (req.dryRun)
    return { ...base, wouldRun: true, needsApproval: !!m.rule.needs_approval };
  const approved = m.rule.needs_approval
    ? await req.approval(
        `Run "${base.command}" on ${server.name} (rule ${m.rule.name})`,
        {
          kind: "command",
          command: base.command,
          server: server.name,
          rule: m.rule.name,
          via: base.via,
        },
      )
    : null;

  const k = await execConnection(route.connectionId);
  if (!k) throw new Error("The connection is gone.");
  const opts = {
    timeoutMs: req.timeoutMs,
    maxBytes: req.maxBytes,
    signal: req.signal,
  };
  const conn: ExecConn = k;
  const runVia = (): Promise<ExecResult> => {
    return conn.kind === "ssh"
      ? pinOf(server.id, conn.id).then((pin) => {
          if (!pin)
            throw new Error(
              "No trusted host key for this server; run Check access.",
            );
          return sshExec(
            {
              host: server.address!,
              port: conn.port,
              username: conn.username ?? "",
              privateKey: conn.secret ?? "",
              pin,
            },
            line,
            opts,
          );
        })
      : ssmExec(ssmSettings(conn), server.aws_instance_id!, line, opts);
  };
  const r = await withSlot(`server:${server.id}`, 1, req.signal, async () => {
    try {
      return await runVia();
    } catch (e) {
      // A changed host key closes this way in until an admin trusts the new key: later runs stop before connecting.
      if (e instanceof ExecError && e.kind === "host_key_changed")
        await saveCheck(server.id, k.id, "needs_trust", e.message, {
          offered: e.offeredHostKey,
        });
      throw e;
    }
  });
  const outputHash = createHash("sha256")
    .update(r.stdout)
    .update("\0")
    .update(r.stderr)
    .digest("hex");
  await audit(
    { system: "workflow-runner" },
    "exec.command",
    { type: "server", id: server.id },
    {
      server: server.name,
      command: base.command,
      rule: m.rule.id,
      connection: k.name,
      kind: k.kind,
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      outputHash,
      run: req.who.runId,
      workflow: req.who.workflowId,
    },
  );
  return {
    ...base,
    ...(approved && { approvedBy: approved.by, approvalNote: approved.note }),
    exitCode: r.exitCode,
    stdout: r.stdout,
    stderr: r.stderr,
    truncated: r.truncated,
    durationMs: r.durationMs,
    identity: r.identity,
    outputHash,
    server: server.name,
  };
}
