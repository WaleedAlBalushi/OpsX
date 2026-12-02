import { ConflictException } from "@nestjs/common";
import { proposeAll, runDiscovery } from "../assurance/discovery";
import { one, query, tx } from "../db";
import { ExecError, ssmExec, ssmInstance } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { controlOf, readService } from "../operations/splunk-control";
import { agentOf, runAgent } from "../recovery/channel";
import { briefOf, RecoveryError } from "../recovery/protocol";
import { open, seal } from "../security/secretbox";
import { fileAccessOf, runFs } from "../server-files/channel";
import { FsError } from "../server-files/protocol";
import { runDoctor, summarize } from "../setup/doctor";
import { configAccessOf, runReader } from "../splunk-config/channel";
import { accountOf, ensureChannel, serversRole } from "./aws-account";
import { ENROLL_TAG, parseInstall, SERVER_DOCS, type ServerCapability } from "./aws-kit";
import { linkCommand, publicOf, type SplunkLink } from "./splunk-link";
import type { StepResult } from "./state";
import type { Enrollment, OnboardingAdapter, StepSpec } from "./types";

// Enrolling one Linux server of a connected AWS account (ADR-0018): no command on the server. OpsX starts the installer
// documents the account's administrator created, then connects and checks every capability. A Splunk found on it needs
// one thing from a person: its admin sign-in, typed on the server itself.

const VIEW = ["engineer", "soc_lead", "admin"];
const instanceOf = (e: Enrollment) => String(e.input.instanceId ?? "");
const regionOf = (e: Enrollment) => String(e.input.region ?? "");
const ssm = (e: Enrollment, document: string) => ({ region: regionOf(e), accountId: accountOf(e), ...serversRole(accountOf(e)), document });
const textOf = (e: unknown) => (e as Error).message.slice(0, 350);

const tagHelp = (e: Enrollment, why: string): StepResult => ({
  state: "needs_you",
  detail: "AWS doesn't let OpsX reach this server yet.",
  help: {
    why: "You decide in AWS which servers OpsX may install its agents on, by tagging them.",
    where: `AWS CloudShell in account ${accountOf(e)}`,
    command: `aws ec2 create-tags --region ${regionOf(e)} --resources ${instanceOf(e)} --tags Key=${ENROLL_TAG.key},Value=${ENROLL_TAG.value}`,
    instructions: [`Last answer from AWS: ${why}`, "If the tag is there already, run the account's connect script again: the installer documents may be missing."],
  },
});

async function discover(e: Enrollment): Promise<StepResult> {
  const i = await ssmInstance(ssm(e, "OpsX-FileRead"), instanceOf(e));
  if (i.ok) return { state: "done", detail: i.detail };
  return {
    state: "needs_you",
    detail: i.detail,
    help: {
      why: "OpsX reaches AWS servers through AWS Systems Manager, so no port is opened. This server isn't in it yet.",
      where: "AWS console, EC2",
      instructions: [
        "The instance needs an IAM role that includes the AWS policy AmazonSSMManagedInstanceCore (EC2 › Actions › Security › Modify IAM role).",
        "The SSM agent must run on it (it's preinstalled on Amazon Linux and Ubuntu images), with HTTPS out to AWS.",
        "It shows up within about five minutes; OpsX checks every 30 seconds.",
      ],
    },
  };
}

async function register(e: Enrollment): Promise<StepResult> {
  const r = await one<{ name: string | null; ip: string | null }>("SELECT name, config->>'privateIp' AS ip FROM aws_resources WHERE type = 'ec2_instance' AND resource_id = $1 AND gone_at IS NULL LIMIT 1", [instanceOf(e)]);
  const have = await one<{ id: string; name: string }>("SELECT id, name FROM servers WHERE aws_instance_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1", [instanceOf(e)]);
  if (have) {
    await query("UPDATE enrollments SET server_id = $2 WHERE id = $1", [e.id, have.id]);
    return { state: "done", detail: `Registered before as "${have.name}". OpsX keeps that server.`, facts: { ip: r?.ip ?? null } };
  }
  let name = e.name;
  for (let i = 2; await one("SELECT 1 FROM servers WHERE lower(name) = lower($1) AND customer_id IS NOT DISTINCT FROM $2 AND deleted_at IS NULL", [name, e.customer_id]); i++) name = `${e.name} ${i}`;
  const s = await one<{ id: string }>(
    "INSERT INTO servers (name, address, os, customer_id, environment, aws_instance_id, source, created_by) VALUES ($1, $2, 'linux', $3, $4, $5, 'aws', $6) RETURNING id",
    [name, r?.ip ?? null, e.customer_id, e.environment, instanceOf(e), e.created_by],
  );
  await query("UPDATE enrollments SET server_id = $2 WHERE id = $1", [e.id, s!.id]);
  return { state: "done", detail: `Registered as "${name}".`, facts: { ip: r?.ip ?? null } };
}

async function send(e: Enrollment, installer: string, word: "check" | "install") {
  return ssmExec(ssm(e, installer), instanceOf(e), commandLine([word]), { timeoutMs: word === "check" ? 60_000 : 420_000, maxBytes: 24_000, signal: new AbortController().signal, comment: `OpsX onboarding: ${word} ${installer}` });
}

/** Looks first; installs only when the agent is missing or another version; then reads back what is there. */
const install = (installer: string, needsSplunk: boolean) => async (e: Enrollment): Promise<StepResult> => {
  if (needsSplunk && !e.facts.splunk) return { state: "unavailable", detail: "No Splunk Enterprise found on this server." };
  try {
    const before = parseInstall((await send(e, installer, "check")).stdout);
    if (!before) return { state: "retry", detail: `${installer} answered, but not as OpsX's installer.` };
    if (before.have === before.want) return { state: "done", detail: "Already installed, same version." };
    const r = await send(e, installer, "install");
    if (r.exitCode !== 0) {
      const why = `${r.stderr}\n${r.stdout}`.split("\n").find((l) => /stopped|refus|error|denied|needed|not found/i.test(l)) ?? r.stderr.trim().split("\n").pop() ?? "no detail";
      return { state: "retry", detail: `The installer ended with an error: ${why.trim().slice(0, 300)}` };
    }
    const after = parseInstall((await send(e, installer, "check")).stdout);
    return after && after.have === after.want ? { state: "done", detail: before.have ? "Updated." : "Installed." } : { state: "retry", detail: "The installer finished, but the agent isn't there yet." };
  } catch (x) {
    if (x instanceof ExecError && x.kind === "permission") return tagHelp(e, textOf(x));
    return { state: "retry", detail: textOf(x) };
  }
};

const channel = (e: Enrollment, cap: ServerCapability) => ensureChannel(e, accountOf(e), regionOf(e), SERVER_DOCS[cap].channel);
const serverId = (e: Enrollment) => {
  if (!e.server_id) throw new Error("The server isn't registered yet.");
  return e.server_id;
};

async function verifyFiles(e: Enrollment): Promise<StepResult> {
  if (!(await fileAccessOf(serverId(e))))
    await query("INSERT INTO server_file_access (server_id, connection_id, view_roles, enabled, updated_by) VALUES ($1, $2, $3, true, $4) ON CONFLICT (server_id) DO NOTHING", [serverId(e), await channel(e, "files"), VIEW, e.created_by]);
  try {
    const info = await runFs((await fileAccessOf(serverId(e)))!, "info");
    if (info.opsx_fsread !== 1 || info.root === true) return { state: "retry", detail: "The file reader answered, but not as an unprivileged reader." };
    await query("UPDATE server_file_access SET last_info = $2, last_info_at = NOW() WHERE server_id = $1", [serverId(e), JSON.stringify(info)]);
    return { state: "done", detail: `Read-only, as the user ${String(info.user)}. Keys and passwords never leave the server.` };
  } catch (x) {
    return { state: "retry", detail: x instanceof FsError ? x.message : textOf(x) };
  }
}

async function identify(e: Enrollment): Promise<StepResult> {
  const id = serverId(e);
  if (!(await agentOf(id)))
    await query("INSERT INTO recovery_agents (server_id, connection_id, view_roles, enabled, updated_by) VALUES ($1, $2, $3, true, $4) ON CONFLICT (server_id) DO NOTHING", [id, await channel(e, "discover"), VIEW, e.created_by]);
  try {
    const a = (await agentOf(id))!;
    const info = await runAgent(a, "info");
    if (info.opsx_recover !== 1 || info.root !== true) return { state: "retry", detail: "The discovery agent answered, but not as expected." };
    await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [id, JSON.stringify(info)]);
    const s = await runAgent(a, "discover", {}, 295_000);
    const b = briefOf(s);
    if (!b) return { state: "retry", detail: "Discovery returned nothing usable." };
    // The summary is enough here; the full inventory is read when someone discovers from the Recovery page.
    await query("UPDATE recovery_agents SET summary = $2, discovered_at = NOW(), discovery_state = 'done', discovery_error = NULL WHERE server_id = $1", [id, JSON.stringify(s)]);
    const splunk = b.apps.find((x) => /^Splunk Enterprise|^Splunk \(container/.test(x.name));
    return {
      state: "done",
      detail: `${b.os ?? "Linux"}. Found: ${b.apps.length ? b.apps.map((x) => x.name + (x.version ? ` ${x.version}` : "")).join(", ") : "no application OpsX knows"}.${b.unreadable ? ` ${b.unreadable} thing(s) couldn't be read.` : ""}`,
      facts: { splunk: splunk ? { name: splunk.name, version: splunk.version } : null, apps: b.apps.map((x) => x.name) },
    };
  } catch (x) {
    return { state: "retry", detail: x instanceof RecoveryError ? x.message : textOf(x) };
  }
}

/**
 * The Splunk connection of this server: the one this enrollment made, or one of the same customer that already points at
 * its address. Never another customer's: private addresses repeat between networks.
 */
async function splunkOf(e: Enrollment) {
  return one<{ id: string; name: string; status: string; tls_fingerprint: string | null; own: boolean }>(
    `SELECT id, name, status, tls_fingerprint, COALESCE(enrollment_id = $1, false) AS own FROM connections
     WHERE kind = 'splunk' AND (enrollment_id = $1 OR ($2::text IS NOT NULL AND host = $2 AND customer_id IS NOT DISTINCT FROM $3)) ORDER BY own DESC, created_at LIMIT 1`,
    [e.id, typeof e.facts.ip === "string" ? e.facts.ip : null, e.customer_id],
  );
}

async function linkSplunk(e: Enrollment): Promise<StepResult> {
  if (!e.facts.splunk) return { state: "unavailable", detail: "No Splunk Enterprise found on this server." };
  const k = await splunkOf(e);
  if (k) return { state: "done", detail: `Connected as "${k.name}".` };
  return linkHelp(e, "Splunk was found. OpsX needs a read-only user in it.");
}

async function linkHelp(e: Enrollment, detail: string): Promise<StepResult> {
  const key = await one<{ ciphertext: string }>("SELECT s.ciphertext FROM enrollments e JOIN secrets s ON s.id = e.key_secret_id WHERE e.id = $1", [e.id]);
  if (!key) return { state: "retry", detail: "This enrollment has no key yet." };
  return {
    state: "needs_you",
    detail,
    help: {
      why: "Only a Splunk admin can create a user. You type that sign-in on the server; it's used there once and never sent to OpsX.",
      where: `A terminal on ${e.name} (SSM session or SSH)`,
      command: linkCommand(publicOf(open(key.ciphertext)), e.id),
      instructions: ["Paste the command. It says what it will create and asks first.", "It ends with one line starting with OPSXLINK1. Paste that line below. Only this enrollment can read it."],
      paste: true,
    },
  };
}

/** Called by the API with the pasted, decrypted answer: the read-only user's token and the certificate to trust. */
export async function saveSplunkLink(e: Enrollment, l: SplunkLink): Promise<string> {
  const host = typeof e.facts.ip === "string" ? e.facts.ip : null;
  if (!host) throw new ConflictException("OpsX doesn't know this server's private address yet. Wait for the next AWS read, then click Check everything again.");
  const have = await splunkOf(e);
  if (have && !have.own && have.tls_fingerprint && have.tls_fingerprint !== l.fingerprint)
    throw new ConflictException(`"${have.name}" uses the same address with another certificate, so it may be another Splunk. Check it in Settings › Connections first; nothing was changed.`);
  return tx(async (c) => {
    const sid = (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('connection', $1) RETURNING id", [seal(l.token)])).rows[0]!.id;
    if (have) {
      const old = (await c.query<{ secret_id: string | null }>("SELECT secret_id FROM connections WHERE id = $1", [have.id])).rows[0]!.secret_id;
      await c.query("UPDATE connections SET secret_id = $2, port = $3, use_tls = true, username = $4, tls_fingerprint = $5, status = 'not_tested', last_test_result = NULL, updated_at = NOW() WHERE id = $1", [have.id, sid, l.port, l.username, l.fingerprint]);
      if (old) await c.query("DELETE FROM secrets WHERE id = $1", [old]);
      return have.id;
    }
    let name = `Splunk ${e.name}`;
    for (let i = 2; (await c.query("SELECT 1 FROM connections WHERE lower(name) = lower($1)", [name])).rows.length; i++) name = `Splunk ${e.name} ${i}`;
    return (await c.query<{ id: string }>("INSERT INTO connections (name, kind, customer_id, host, port, use_tls, username, secret_id, tls_fingerprint, enrollment_id) VALUES ($1, 'splunk', $2, $3, $4, true, $5, $6, $7, $8) RETURNING id", [name, e.customer_id, host, l.port, l.username, sid, l.fingerprint, e.id])).rows[0]!.id;
  });
}

async function verifySplunk(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  const t = (await one<{ host: string; port: number; use_tls: boolean; username: string | null; tls_fingerprint: string | null; ciphertext: string | null }>(
    "SELECT k.host, k.port, k.use_tls, k.username, k.tls_fingerprint, s.ciphertext FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1", [k.id]))!;
  const checks = await runDoctor({ host: t.host, port: t.port, useTls: t.use_tls, kind: "splunk", username: t.username, secret: t.ciphertext ? open(t.ciphertext) : null, tlsFingerprint: t.tls_fingerprint });
  const status = summarize(checks);
  await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1", [k.id, status, JSON.stringify(checks)]);
  const bad = checks.find((c) => c.state === "fail");
  if (bad?.name === "Network" || bad?.name === "DNS")
    return {
      state: "needs_you",
      detail: bad.detail,
      help: { why: "OpsX reads Splunk over its management port. Something between them blocks it.", where: "AWS console, security group of the Splunk server", instructions: [`Allow TCP ${t.port} only from the security group (or private address) of the OpsX server. Never from the internet.`, "OpsX checks again every 30 seconds."] },
    };
  // An expired or revoked token: the same command makes a new one (it reuses the role and the user).
  if (bad?.name === "Login") return linkHelp(e, `Splunk refused the login of "${k.name}": ${bad.detail} The command below replaces that login${k.own ? "" : ", which was set up by hand"}.`.slice(0, 350));
  if (bad) return { state: "retry", detail: `${bad.name}: ${bad.detail}`.slice(0, 350) };
  return { state: "done", detail: `${checks.filter((c) => c.state === "ok").length} of ${checks.length} Doctor checks passed. The certificate is the one the server itself reported.` };
}

async function verifyConfig(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  if (!(await configAccessOf(k.id)))
    await query("INSERT INTO splunk_config_access (splunk_connection_id, server_id, reader_connection_id, environment, view_roles, enabled, updated_by) VALUES ($1, $2, $3, $4, $5, true, $6) ON CONFLICT (splunk_connection_id) DO NOTHING", [k.id, serverId(e), await channel(e, "splunk_config_read"), e.environment, VIEW, e.created_by]);
  try {
    const info = await runReader((await configAccessOf(k.id))!, "info");
    await query("UPDATE splunk_config_access SET last_info = $2, last_info_at = NOW() WHERE splunk_connection_id = $1", [k.id, JSON.stringify(info)]);
    return { state: "done", detail: "The configuration reader answers. Read-only; secrets are hidden on the server." };
  } catch (x) {
    return { state: "retry", detail: textOf(x) };
  }
}

async function verifyControl(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  if (!(await controlOf(k.id)))
    await query("INSERT INTO splunk_controls (splunk_connection_id, server_id, control_connection_id, environment, enabled, created_by) VALUES ($1, $2, $3, $4, true, $5) ON CONFLICT (splunk_connection_id) DO NOTHING", [k.id, serverId(e), await channel(e, "splunk_control"), e.environment, e.created_by]);
  const r = await readService((await controlOf(k.id))!);
  return r.status
    ? { state: "done", detail: `Service state read: ${r.status.state}. Starting or stopping it still needs an operation policy and approval.` }
    : { state: "retry", detail: (r.error ?? "The control wrapper didn't answer.").slice(0, 350) };
}

async function monitor(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "done", detail: "The server is enrolled. No Splunk to monitor on it." };
  if (!["ok", "partial"].includes(k.status)) return { state: "retry", detail: "Splunk isn't verified yet." };
  const d = await runDiscovery(k.id);
  if (d.status === "failed") return { state: "retry", detail: `Splunk discovery failed: ${d.steps.find((s) => s.state === "fail")?.detail ?? "no detail"}`.slice(0, 350) };
  await proposeAll();
  const n = e.customer_id ? (await one<{ n: number }>("SELECT count(*)::int AS n FROM baseline_items WHERE customer_id = $1 AND status = 'proposed'", [e.customer_id]))!.n : 0;
  return { state: "done", detail: n ? `${n} proposed expectations wait for your approval. OpsX never approves a baseline by itself.` : "Discovery finished." };
}

export const linuxSsm: OnboardingAdapter = {
  id: "linux_ssm", label: "Linux server in AWS", kind: "server", available: true,
  what: "Pick a server of a connected AWS account. OpsX installs its agents, finds what runs there, and connects a Splunk if there is one.",
  capabilities: [
    { id: "discover", label: "Discovery", what: "What is installed, where, how big. Names and sizes only, never file content.", sensitive: false, default: true },
    { id: "files", label: "Files (read)", what: "Browse files as an unprivileged user; keys and passwords are hidden on the server.", sensitive: false, default: true },
    { id: "splunk_config_read", label: "Splunk and its configuration (read)", what: "Connect Splunk Enterprise with a read-only user, and read its configuration files.", sensitive: false, default: true },
    { id: "splunk_control", label: "Splunk service control", what: "Start, stop and restart. Every action still needs a policy and its own approval.", sensitive: true, default: false },
  ],
  steps: (e) => {
    const has = (c: string) => e.capabilities.includes(c);
    const splunk = has("splunk_config_read") || has("splunk_control");
    const s: StepSpec[] = [
      { key: "discover:agent", stage: "discover", title: "Reach the server through AWS", run: discover },
      { key: "connect:server", stage: "connect", title: "Register the server", run: register },
      { key: "install:recovery", stage: "install", title: "Install the discovery agent", run: install("OpsX-Install-Recovery", false) },
      { key: "verify:discover", stage: "verify", title: "Find what runs on it", run: identify },
    ];
    if (has("files")) s.push({ key: "install:files", stage: "install", title: "Install the file reader", run: install("OpsX-Install-Files", false) }, { key: "verify:files", stage: "verify", title: "Check the file reader", run: verifyFiles });
    if (splunk)
      s.push(
        { key: "install:splunk", stage: "install", title: "Install the Splunk tools", run: install("OpsX-Install-Splunk", true) },
        { key: "configure:splunk", stage: "configure", title: "Create OpsX's read-only Splunk user", run: linkSplunk },
        { key: "verify:splunk", stage: "verify", title: "Check the Splunk connection", run: verifySplunk },
      );
    if (has("splunk_config_read")) s.push({ key: "verify:splunk_config_read", stage: "verify", title: "Check the configuration reader", run: verifyConfig });
    if (has("splunk_control")) s.push({ key: "verify:splunk_control", stage: "verify", title: "Check service control", run: verifyControl });
    s.push({ key: "monitor:start", stage: "monitor", title: "Start monitoring", run: monitor });
    return s;
  },
};
