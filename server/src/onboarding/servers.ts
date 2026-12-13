import { createHash } from "node:crypto";
import { proposeAll, runDiscovery } from "../assurance/discovery";
import { audit } from "../audit";
import { one, query, tx } from "../db";
import { ExecError, sshExec, ssmExec, ssmInstance } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { serversWithAccess } from "../execution/inventory";
import { checkAccess, execDoctor } from "../execution/run";
import { controlOf, readService, requestFor, runWrapper, SPLUNK_ACTIONS, SPLUNK_RESOURCE } from "../operations/splunk-control";
import { agentOf, REC_USER, runAgent } from "../recovery/channel";
import { claimDiscovery, runDiscovery as discoverRecovery } from "../recovery/discovery";
import { briefOf, RecoveryError } from "../recovery/protocol";
import { open, seal } from "../security/secretbox";
import { fileAccessOf, FS_USER, runFs } from "../server-files/channel";
import { FsError } from "../server-files/protocol";
import { viaOf } from "../execution/tunnel";
import { runDoctor, summarize, type Check } from "../setup/doctor";
import { configAccessOf, READER_USER, runReader } from "../splunk-config/channel";
import { accountOf, ensureChannel, serversRole } from "./aws-account";
import { ENROLL_TAG, KNOWN_SERVERS, parseInstall, SERVER_DOCS, type KnownServer, type ServerCapability } from "./aws-kit";
import { linkCommand, newSshKey, publicOf, readLink, sshKeyOk, sshPublicOf, type HostAnswer, type SessionKeys, type SplunkLink } from "./splunk-link";
import type { StepResult } from "./state";
import type { Enrollment, OnboardingAdapter, StepSpec } from "./types";

// Enrolling one Linux server (ADR-0018, ADR-0021), by one of two routes:
// - linux_ssm: a server of a connected AWS account. No command on it: OpsX starts the installer documents the account's
//   administrator created.
// - linux_ssh: any other server. The connection script installed the agents and an SSH route that can only run them.
// The checks, the Splunk link and monitoring are the same. Started by a connection session (session.ts).

const VIEW = ["engineer", "soc_lead", "admin"];
const instanceOf = (e: Enrollment) => String(e.input.instanceId ?? "");
const regionOf = (e: Enrollment) => String(e.input.region ?? "");
const ssm = (e: Enrollment, document: string) => ({ region: regionOf(e), accountId: accountOf(e), ...serversRole(accountOf(e)), document });
const viaSsh = (e: Enrollment) => e.provider === "linux_ssh";
const host = (e: Enrollment) => e.input.host as unknown as HostAnswer;
const sessionOf = (e: Enrollment) => String(e.input.session ?? e.id);
export async function keysOf(e: Enrollment): Promise<SessionKeys | null> {
  const k = e.key_secret_id ? await one<{ ciphertext: string }>("SELECT ciphertext FROM secrets WHERE id = $1", [e.key_secret_id]) : null;
  return k ? (JSON.parse(open(k.ciphertext)) as SessionKeys) : null;
}
/**
 * A session's keys for its command. An unreadable SSH key (see newSshKey) is replaced here: no command was ever made with it,
 * so nothing outside OpsX knows it. The other key, the session and everything else stay. Returns whether it was replaced.
 */
export async function commandKeys(e: Enrollment): Promise<{ keys: SessionKeys; replaced: boolean } | null> {
  const row = e.key_secret_id ? await one<{ ciphertext: string }>("SELECT ciphertext FROM secrets WHERE id = $1", [e.key_secret_id]) : null;
  if (!row) return null;
  const keys = JSON.parse(open(row.ciphertext)) as SessionKeys;
  if (sshKeyOk(keys.ssh)) return { keys, replaced: false };
  const fixed = { ...keys, ssh: newSshKey() };
  // Only if nobody replaced it meanwhile; then that one counts.
  const mine = await one("UPDATE secrets SET ciphertext = $2 WHERE id = $1 AND ciphertext = $3 RETURNING id", [e.key_secret_id, seal(JSON.stringify(fixed)), row.ciphertext]);
  const now = mine ? fixed : await keysOf(e);
  return now ? { keys: now, replaced: !!mine } : null;
}
const textOf = (e: unknown) => (e as Error).message.slice(0, 350);

const tagHelp = (e: Enrollment, why: string): StepResult => ({
  state: "needs_you",
  detail: "AWS doesn't let OpsX reach this server yet.",
  help: {
    why: "You decide in AWS which servers OpsX may install its agents on, by tagging them.",
    where: `AWS CloudShell in account ${accountOf(e)}`,
    command: `aws ec2 create-tags --region ${regionOf(e)} --resources ${instanceOf(e)} --tags Key=${ENROLL_TAG.key},Value=${ENROLL_TAG.value}`,
    instructions: [`Last answer from AWS: ${why}`, "If the tag is there already, click Add connection and run the command again in CloudShell: OpsX's documents may be missing."],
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

/** SSH: finds the address OpsX can reach, and trusts only a host key the script read on the server itself. */
async function reach(e: Enrollment): Promise<StepResult> {
  const h = host(e);
  const keys = await keysOf(e);
  if (!keys) return { state: "retry", detail: "This connection has no key any more. Click Add connection again." };
  const why: string[] = [];
  for (const ip of h.ips) {
    const offered = await sshExec({ host: ip, port: h.port, username: REC_USER, privateKey: keys.ssh, pin: null }, "true", { timeoutMs: 10_000, maxBytes: 100, signal: new AbortController().signal }).then(
      () => null, (x: ExecError) => (x.kind === "host_key_unknown" ? x.offeredHostKey : (why.push(`${ip}: ${x.message}`), null)));
    if (!offered) continue;
    if (!h.keys.includes(offered)) return { state: "retry", detail: `${ip} answers with a host key that isn't this server's. OpsX stopped: check the network between them.` };
    return { state: "done", detail: `Reached at ${ip}. Its host key is the one read on the server.`, facts: { ip, hostKey: offered } };
  }
  return {
    state: "needs_you",
    detail: "OpsX can't reach this server over SSH yet.",
    help: { why: "Something between them blocks SSH.", where: "The firewall or security group of that server", instructions: [`Allow TCP ${h.port} only from the OpsX server's address. Never from the internet.`, ...why.slice(0, 3)] },
  };
}

/**
 * The same machine, however it was connected before: its EC2 instance, or the same address with the same host key. An
 * address alone counts only for the same customer and while no host key is known, because private addresses repeat.
 */
async function knownServer(e: Enrollment, m: { ip: string | null; instance: string | null; hostKey?: string }) {
  return one<{ id: string; name: string; customer_id: string | null; customer: string | null }>(
    `SELECT s.id, s.name, s.customer_id, c.name AS customer FROM servers s LEFT JOIN customers c ON c.id = s.customer_id
     WHERE s.deleted_at IS NULL AND (s.aws_instance_id IS NULL OR $1::text IS NULL OR s.aws_instance_id = $1) AND (
       s.aws_instance_id = $1 OR s.id IN (SELECT server_id FROM enrollments WHERE input #>> '{host,ec2,instance}' = $1)
       OR ($3::text IS NOT NULL AND s.address = $2 AND (EXISTS (SELECT 1 FROM server_access_checks a WHERE a.server_id = s.id AND a.host_key = $3)
         OR (s.customer_id IS NOT DISTINCT FROM $4 AND NOT EXISTS (SELECT 1 FROM server_access_checks a WHERE a.server_id = s.id AND a.host_key IS NOT NULL)))))
     ORDER BY s.aws_instance_id = $1 DESC NULLS LAST, s.created_at LIMIT 1`,
    [m.instance, m.ip, m.hostKey ?? null, e.customer_id],
  );
}

/** Registers the server once. What was registered before is kept and completed, never added a second time. */
async function registerOnce(e: Enrollment, m: { ip: string | null; instance: string | null; hostKey?: string }, source: "aws" | "manual"): Promise<StepResult> {
  const have = await knownServer(e, m);
  if (have?.customer_id && e.customer_id && have.customer_id !== e.customer_id)
    return {
      state: "needs_you", detail: `This server is registered as "${have.name}" of ${have.customer}.`,
      help: { why: "OpsX never moves a server from one customer to another by itself.", where: "Settings › Automation access", instructions: [`Change the customer of "${have.name}" there if that's right, or cancel this connection and choose ${have.customer} at the top first.`] },
    };
  const id = have?.id ?? (await addServer(e, m.ip, m.instance, source));
  if (have) {
    await query("UPDATE servers SET address = COALESCE(address, $2), aws_instance_id = COALESCE(aws_instance_id, $3), updated_at = NOW() WHERE id = $1", [id, m.ip, m.instance]);
    if (!have.customer_id && e.customer_id) {
      const set = await one("UPDATE servers s SET customer_id = $2 WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM servers o WHERE o.customer_id = $2 AND lower(o.name) = lower(s.name) AND o.deleted_at IS NULL) RETURNING id", [id, e.customer_id]);
      if (set) await audit({ system: "onboarding" }, "server.customer_set", { type: "server", id }, { customer: e.customer_id, enrollment: e.id });
    }
  }
  await query("UPDATE enrollments SET server_id = $2, customer_id = COALESCE(customer_id, $3) WHERE id = $1", [e.id, id, have?.customer_id ?? null]);
  if (e.provider === "linux_ssm") {
    // Connected over SSH before: AWS is the way in from now on. The old entry ends; its connections and agents stay in use.
    const old = await query<{ id: string }>("UPDATE enrollments SET state = 'cancelled', finished_at = NOW(), updated_at = NOW() WHERE server_id = $1 AND id <> $2 AND provider = 'linux_ssh' AND state <> 'cancelled' RETURNING id", [id, e.id]);
    for (const o of old) await audit({ system: "onboarding" }, "enrollment.replaced", { type: "enrollment", id: o.id }, { by: e.id });
  }
  return { state: "done", detail: have ? `Registered before as "${have.name}". OpsX keeps that server.` : "Registered.", facts: { ip: m.ip } };
}

const registerSsh = (e: Enrollment) => registerOnce(e, { ip: String(e.facts.ip), instance: host(e).ec2?.instance ?? null, hostKey: String(e.facts.hostKey) }, "manual");

async function addServer(e: Enrollment, ip: string | null, instance: string | null, source: "aws" | "manual"): Promise<string> {
  let name = e.name;
  for (let i = 2; await one("SELECT 1 FROM servers WHERE lower(name) = lower($1) AND customer_id IS NOT DISTINCT FROM $2 AND deleted_at IS NULL", [name, e.customer_id]); i++) name = `${e.name} ${i}`;
  return (await one<{ id: string }>(
    "INSERT INTO servers (name, address, os, customer_id, environment, aws_instance_id, source, created_by) VALUES ($1, $2, 'linux', $3, $4, $5, $6, $7) RETURNING id",
    [name, ip, e.customer_id, e.environment, instance, source, e.created_by],
  ))!.id;
}

async function register(e: Enrollment): Promise<StepResult> {
  const r = await one<{ ip: string | null }>("SELECT config->>'privateIp' AS ip FROM aws_resources WHERE type = 'ec2_instance' AND resource_id = $1 AND gone_at IS NULL LIMIT 1", [instanceOf(e)]);
  return registerOnce(e, { ip: r?.ip ?? (typeof e.input.ip === "string" ? e.input.ip : null), instance: instanceOf(e) }, "aws");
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

const SSH_USERS: Partial<Record<ServerCapability, string>> = { files: FS_USER, discover: REC_USER, splunk_config_read: READER_USER, splunk_control: "opsx-splunkctl", commands: "opsx-diag" };
/** The connection for one capability. SSH: the session's key, the capability's own user, and the host key `reach` checked. */
async function channel(e: Enrollment, cap: ServerCapability): Promise<string> {
  if (!viaSsh(e)) return ensureChannel(e, accountOf(e), regionOf(e), SERVER_DOCS[cap].channel);
  const user = SSH_USERS[cap]!;
  const keys = await keysOf(e);
  if (!keys) throw new Error("This connection has no key any more. Click Add connection again.");
  // Made by an earlier connection of this same server, cancelled or not: it's taken over, so there is one per user.
  const have = await one<{ id: string; secret_id: string }>(
    "SELECT id, secret_id FROM connections WHERE kind = 'ssh' AND username = $2 AND enrollment_id IN (SELECT id FROM enrollments WHERE id = $1 OR server_id = $3) ORDER BY enrollment_id = $1 DESC, created_at DESC LIMIT 1", [e.id, user, serverId(e)]);
  let id = have?.id;
  // A later run of the command put the new session's key on the server, so the connection follows it.
  if (have) {
    await query("UPDATE secrets SET ciphertext = $2 WHERE id = $1", [have.secret_id, seal(keys.ssh)]);
    await query("UPDATE connections SET enrollment_id = $2, port = $3, updated_at = NOW() WHERE id = $1", [have.id, e.id, host(e).port]);
  }
  if (!id) {
    id = await tx(async (c) => {
      const secret = (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('connection', $1) RETURNING id", [seal(keys.ssh)])).rows[0]!.id;
      return (await c.query<{ id: string }>("INSERT INTO connections (name, kind, port, use_tls, username, secret_id, settings, enrollment_id) VALUES ($1, 'ssh', $2, false, $3, $4, '{}', $5) RETURNING id", [`${user} · ${e.name} · ${e.id.slice(0, 8)}`, host(e).port, user, secret, e.id])).rows[0]!.id;
    });
  }
  await query(
    `INSERT INTO server_access_checks (server_id, connection_id, status, detail, host_key, trusted_by) VALUES ($1, $2, 'ok', 'Host key read on the server by the connection script.', $3, $4)
     ON CONFLICT (server_id, connection_id) DO UPDATE SET status = 'ok', host_key = EXCLUDED.host_key, offered_host_key = NULL, checked_at = NOW()`,
    [serverId(e), id, String(e.facts.hostKey), e.created_by],
  );
  return id;
}
/**
 * Whether this run sets the channel: there is none yet, the script just renewed the SSH keys, or the server came in over
 * SSH by an earlier connection and is now reached through AWS. A channel someone made by hand is left alone.
 */
async function ours(e: Enrollment, cur: { connectionId: string; connectionKind: string } | null): Promise<boolean> {
  if (viaSsh(e) || !cur) return true;
  return cur.connectionKind === "ssh" && !!(await one("SELECT 1 FROM connections k JOIN enrollments x ON x.id = k.enrollment_id WHERE k.id = $1 AND x.server_id = $2", [cur.connectionId, serverId(e)]));
}
const serverId = (e: Enrollment) => {
  if (!e.server_id) throw new Error("The server isn't registered yet.");
  return e.server_id;
};

async function verifyFiles(e: Enrollment): Promise<StepResult> {
  if (await ours(e, await fileAccessOf(serverId(e))))
    await query("INSERT INTO server_file_access (server_id, connection_id, view_roles, enabled, updated_by) VALUES ($1, $2, $3, true, $4) ON CONFLICT (server_id) DO UPDATE SET connection_id = EXCLUDED.connection_id", [serverId(e), await channel(e, "files"), VIEW, e.created_by]);
  try {
    const info = await runFs((await fileAccessOf(serverId(e)))!, "info");
    if (info.opsx_fsread !== 1 || info.root === true) return { state: "retry", detail: "The file reader answered, but not as an unprivileged reader." };
    await query("UPDATE server_file_access SET last_info = $2, last_info_at = NOW() WHERE server_id = $1", [serverId(e), JSON.stringify(info)]);
    return { state: "done", detail: `Read-only, as the user ${String(info.user)}. Keys and passwords never leave the server.` };
  } catch (x) {
    return { state: "retry", detail: x instanceof FsError ? x.message : textOf(x) };
  }
}

/** Read-only starters, proposed by OpsX itself. None works before a SOC lead or admin approves it. */
const STARTER_RULES: Array<[string, string, string]> = [
  ["Uptime and load", "uptime", "How long the server runs, and its load."],
  ["Disk space", "df -h", "Free space on every file system."],
  ["Memory", "free -m", "Memory and swap in MB."],
  ["Busiest processes", "ps -eo pid,user,pcpu,pmem,etime,comm --sort=-pcpu", "Programs by CPU use. Names only, never their command lines."],
  ["A service's state", "systemctl status <unit> --no-pager", "One systemd service and its last log lines."],
  ["Failed services", "systemctl --failed --no-pager", "Every systemd service that failed."],
  ["A service's log", "journalctl -u <unit> -n <lines:1-500> --no-pager", "The last lines a service logged; secrets are hidden on the server."],
  ["A log file", "tail -n <lines:1-500> <file:/var/log/>", "The last lines of a file under /var/log; secrets are hidden on the server."],
];
async function proposeRules(): Promise<number> {
  let n = 0;
  for (const [name, pattern, description] of STARTER_RULES)
    // Proposed once ever: a rule someone disabled or removed isn't brought back for the next server.
    if (await one(`INSERT INTO command_rules (name, pattern, description) SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM command_rules WHERE os = 'linux' AND pattern = $2) ON CONFLICT DO NOTHING RETURNING id`, [name, pattern, description])) n++;
  if (n) await audit({ system: "onboarding" }, "command_rule.proposed", null, { rules: n });
  return n;
}

/** The command route: its connection, the binding for this one server, and a real `uname -s` through it. */
async function verifyCommands(e: Enrollment): Promise<StepResult> {
  const id = serverId(e);
  const conn = await channel(e, "commands");
  const checks = await execDoctor(conn);
  await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1", [conn, summarize(checks), JSON.stringify(checks)]);
  const bad = checks.find((c) => c.state !== "ok");
  if (bad) return { state: "retry", detail: `${bad.name}: ${bad.detail}`.slice(0, 350) };
  // Switched off by an admin stays off; a way someone set up by hand stays as it is, next to this one.
  const had = await one<{ enabled: boolean }>("SELECT enabled FROM execution_bindings WHERE server_id = $1 AND connection_id = $2 LIMIT 1", [id, conn]);
  if (!had) await query("INSERT INTO execution_bindings (connection_id, server_id, note, created_by) VALUES ($1, $2, 'Add connection: diagnostic commands', $3)", [conn, id, e.created_by]);
  else if (!had.enabled) return { state: "unavailable", detail: "An admin switched this server's command route off in Settings › Automation access. It stays off." };
  const [v] = await serversWithAccess(id);
  const route = v?.routes.find((r) => r.connectionId === conn);
  if (!route?.checkable) return { state: "retry", detail: route?.why ?? "The command route isn't there yet." };
  const r = await checkAccess(v!, route);
  if (r.status !== "ok") return { state: "retry", detail: r.detail.slice(0, 350) };
  await proposeRules();
  const open = (await one<{ n: number }>("SELECT count(*)::int AS n FROM command_rules WHERE status = 'draft'"))!.n;
  return { state: "done", detail: `Works, as the unprivileged user opsx-diag. ${open ? `${open} command rule${open > 1 ? "s wait" : " waits"} for a SOC lead's approval (Settings › Automation access › Allowed commands); none runs before that.` : "Only commands with an approved rule run."}` };
}

async function identify(e: Enrollment): Promise<StepResult> {
  const id = serverId(e);
  if (await ours(e, await agentOf(id)))
    await query("INSERT INTO recovery_agents (server_id, connection_id, view_roles, enabled, updated_by) VALUES ($1, $2, $3, true, $4) ON CONFLICT (server_id) DO UPDATE SET connection_id = EXCLUDED.connection_id", [id, await channel(e, "discover"), VIEW, e.created_by]);
  try {
    const a = (await agentOf(id))!;
    const info = await runAgent(a, "info");
    if (info.opsx_recover !== 1 || info.root !== true) return { state: "retry", detail: "The discovery agent answered, but not as expected." };
    await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [id, JSON.stringify(info)]);
    // The full discovery (summary and inventory together): storing only the summary once left an old inventory
    // looking fresh, so the Recovery page kept showing what an older agent had found.
    if (!(await claimDiscovery(id, null))) return { state: "retry", detail: "A discovery is already running on this server." };
    await discoverRecovery(a, { system: "connection" });
    const d = await one<{ discovery_state: string; discovery_error: string | null; summary: Record<string, unknown> | null }>("SELECT discovery_state, discovery_error, summary FROM recovery_agents WHERE server_id = $1", [id]);
    if (d?.discovery_state !== "done") return { state: "retry", detail: d?.discovery_error ?? "Discovery didn't finish." };
    const b = briefOf(d.summary);
    if (!b) return { state: "retry", detail: "Discovery returned nothing usable." };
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
 * The Splunk connection of this server: the one an enrollment of this same server made, or one of the same customer that
 * already points at its address. Never another customer's: private addresses repeat between networks.
 */
async function splunkOf(e: Enrollment) {
  return one<{ id: string; name: string; status: string; tls_fingerprint: string | null; own: boolean }>(
    `SELECT k.id, k.name, k.status, k.tls_fingerprint, o.own FROM connections k
     CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM enrollments x WHERE x.id = k.enrollment_id AND (x.id = $1 OR x.server_id = $4)) AS own) o
     WHERE k.kind = 'splunk' AND (o.own OR ($2::text IS NOT NULL AND k.host = $2 AND k.customer_id IS NOT DISTINCT FROM $3)) ORDER BY o.own DESC, k.created_at LIMIT 1`,
    [e.id, typeof e.facts.ip === "string" ? e.facts.ip : null, e.customer_id, e.server_id],
  );
}

/** EC2 instances whose Splunk OpsX holds a connection for (made by Add connection). */
export async function linkedInstances(): Promise<string[]> {
  const r = await query<{ id: string | null }>(
    `SELECT DISTINCT COALESCE(s.aws_instance_id, e.input #>> '{host,ec2,instance}') AS id FROM connections k
     JOIN enrollments e ON e.id = k.enrollment_id JOIN servers s ON s.id = e.server_id AND s.deleted_at IS NULL WHERE k.kind = 'splunk' LIMIT 25`);
  return r.flatMap((x) => (x.id ? [x.id] : []));
}

/** First 16 characters of an SSH public key's SHA-256 fingerprint (base64), as the script reads it from authorized_keys. */
export const keyFp = (publicLine: string): string => createHash("sha256").update(Buffer.from(publicLine.split(" ")[1] ?? "", "base64")).digest("base64").slice(0, 16);

/**
 * The servers OpsX connected, for the connection command: a run of the script on one of them updates and repairs instead
 * of asking again (connect.py update_server). Newest first.
 */
export async function knownServers(): Promise<KnownServer[]> {
  const rows = await query<{ provider: string; environment: string; capabilities: string[]; instance: string | null; keys: string[] | null; key_secret_id: string | null; splunk: string | null }>(
    `SELECT * FROM (SELECT DISTINCT ON (COALESCE(e.server_id::text, e.id::text)) e.updated_at, e.provider, e.environment, e.capabilities, COALESCE(e.input->>'instanceId', e.input #>> '{host,ec2,instance}', s.aws_instance_id) AS instance,
       ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.input #> '{host,keys}') = 'array' THEN e.input #> '{host,keys}' ELSE '[]'::jsonb END)) AS keys, e.key_secret_id,
       (SELECT k.status FROM connections k JOIN enrollments x ON x.id = k.enrollment_id WHERE k.kind = 'splunk' AND x.server_id = e.server_id ORDER BY k.created_at LIMIT 1) AS splunk
     FROM enrollments e LEFT JOIN servers s ON s.id = e.server_id
     WHERE e.provider IN ('linux_ssm', 'linux_ssh') AND e.state <> 'cancelled' AND s.deleted_at IS NULL
     ORDER BY COALESCE(e.server_id::text, e.id::text), e.updated_at DESC) d ORDER BY d.updated_at DESC LIMIT $1`, [KNOWN_SERVERS]);
  const out: KnownServer[] = [];
  for (const r of rows) {
    const keys = r.provider === "linux_ssh" ? await keysOf({ key_secret_id: r.key_secret_id } as Enrollment).catch(() => null) : null;
    const flags = (r.capabilities.includes("splunk_control") ? 1 : 0) | (r.splunk === "ok" || r.splunk === "partial" ? 2 : 0) | (r.provider === "linux_ssh" ? 4 : 0) | (r.splunk ? 8 : 0) | (r.capabilities.includes("commands") ? 16 : 0);
    out.push([r.instance, (r.keys ?? []).map((k) => k.slice(7, 23)), r.environment.slice(0, 1), flags, keys ? keyFp(sshPublicOf(keys.ssh)) : null]);
  }
  return out;
}

const hashOf = (line: string) => createHash("sha256").update(line).digest("hex").slice(0, 16);

/** The encrypted answer the Splunk sign-in left for OpsX: on the server (SSM), or in the line a person pasted (SSH). */
async function takeLink(e: Enrollment): Promise<{ hash: string; name: string } | null> {
  const line = viaSsh(e) ? (host(e).splunk ?? null) : (parseInstall((await send(e, "OpsX-Install-Splunk", "check")).stdout)?.link ?? null);
  if (!line || hashOf(line) === e.facts.linkHash) return null;
  const keys = await keysOf(e);
  if (!keys) return null;
  let link: SplunkLink;
  try {
    link = readLink(line, keys.pem, sessionOf(e));
  } catch {
    return null; // left by another session: this one can't read it, so a new sign-in is asked for
  }
  const id = await saveSplunkLink(e, link);
  await audit({ system: "onboarding" }, "enrollment.splunk_linked", { type: "enrollment", id: e.id }, { connection: id, splunk: link.serverName, version: link.version, user: link.username, certificate: link.fingerprint });
  return { hash: hashOf(line), name: link.serverName };
}

async function linkSplunk(e: Enrollment): Promise<StepResult> {
  if (!e.facts.splunk) return { state: "unavailable", detail: "No Splunk Enterprise found on this server." };
  try {
    const l = await takeLink(e);
    if (l) return { state: "done", detail: `Splunk "${l.name}" is linked with its read-only user.`, facts: { linkHash: l.hash } };
  } catch (x) {
    return { state: "retry", detail: textOf(x) };
  }
  const k = await splunkOf(e);
  if (k) return { state: "done", detail: `Connected before as "${k.name}".` };
  return linkHelp(e, "Splunk was found. It needs a read-only user for OpsX.");
}

async function linkHelp(e: Enrollment, detail: string): Promise<StepResult> {
  const keys = await keysOf(e);
  if (!keys || viaSsh(e))
    return { state: "needs_you", detail, help: { why: "Only a Splunk admin can create a user. You type that sign-in on the server; it's never sent to OpsX.", where: `A terminal on ${e.name}`, instructions: ["Click Add connection, run the command on that server again and paste its line. It keeps what is there and makes a new Splunk token."] } };
  return {
    state: "needs_you",
    detail,
    help: {
      why: "Only a Splunk admin can create a user. You type that sign-in on the server; it's used there once and never sent to OpsX.",
      where: `A terminal on ${e.name} (SSM session or SSH)`,
      command: linkCommand(publicOf(keys.pem), sessionOf(e)),
      instructions: ["It says what it will create and asks first. If the connection script is still running in CloudShell, answer its Splunk question there instead.", "OpsX notices by itself."],
    },
  };
}

/** Stores the read-only user's token and the certificate to trust. */
async function saveSplunkLink(e: Enrollment, l: SplunkLink): Promise<string> {
  const ip = typeof e.facts.ip === "string" ? e.facts.ip : null;
  if (!ip) throw new Error("OpsX doesn't know this server's address yet.");
  const have = await splunkOf(e);
  if (have && !have.own && have.tls_fingerprint && have.tls_fingerprint !== l.fingerprint)
    throw new Error(`"${have.name}" uses the same address with another certificate, so it may be another Splunk. Check it in Settings › Connections; nothing was changed.`);
  return tx(async (c) => {
    const sid = (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('connection', $1) RETURNING id", [seal(l.token)])).rows[0]!.id;
    if (have) {
      const old = (await c.query<{ secret_id: string | null }>("SELECT secret_id FROM connections WHERE id = $1", [have.id])).rows[0]!.secret_id;
      await c.query("UPDATE connections SET secret_id = $2, port = $3, use_tls = true, username = $4, tls_fingerprint = $5, customer_id = COALESCE(customer_id, $6), status = 'not_tested', last_test_result = NULL, updated_at = NOW() WHERE id = $1", [have.id, sid, l.port, l.username, l.fingerprint, e.customer_id]);
      if (old) await c.query("DELETE FROM secrets WHERE id = $1", [old]);
      return have.id;
    }
    let name = `Splunk ${e.name}`;
    for (let i = 2; (await c.query("SELECT 1 FROM connections WHERE lower(name) = lower($1)", [name])).rows.length; i++) name = `Splunk ${e.name} ${i}`;
    return (await c.query<{ id: string }>("INSERT INTO connections (name, kind, customer_id, host, port, use_tls, username, secret_id, tls_fingerprint, enrollment_id) VALUES ($1, 'splunk', $2, $3, $4, true, $5, $6, $7, $8) RETURNING id", [name, e.customer_id, ip, l.port, l.username, sid, l.fingerprint, e.id])).rows[0]!.id;
  });
}

async function verifySplunk(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  const t = (await one<{ host: string; port: number; use_tls: boolean; username: string | null; tls_fingerprint: string | null; settings: Record<string, unknown> | null; ciphertext: string | null }>(
    "SELECT k.host, k.port, k.use_tls, k.username, k.tls_fingerprint, k.settings, s.ciphertext FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1", [k.id]))!;
  const doctor = (settings: Record<string, unknown>) =>
    runDoctor({ host: t.host, port: t.port, useTls: t.use_tls, kind: "splunk", username: t.username, secret: t.ciphertext ? open(t.ciphertext) : null, tlsFingerprint: t.tls_fingerprint, via: viaOf(settings, t.port) });
  const blocked = (c: Check[]) => c.find((x) => x.state === "fail" && (x.name === "Network" || x.name === "DNS"));
  // Over SSH: through the server's own SSH route first, so no Splunk port has to be open on the network; directly where that
  // isn't allowed. Through AWS: directly, and over an SSH route from before only when the port is closed.
  const { tunnel: before, ...direct } = t.settings ?? {};
  const tunnel = viaSsh(e) && k.own ? { serverId: serverId(e), connectionId: await channel(e, "splunk_config_read") } : before;
  const ways: Array<Record<string, unknown>> = !tunnel ? [direct] : viaSsh(e) ? [{ ...direct, tunnel }, direct] : [direct, { ...direct, tunnel }];
  let settings = ways[0]!;
  let checks = await doctor(settings);
  const refused = blocked(checks)?.detail;
  if (refused && ways[1]) {
    const other = await doctor(ways[1]);
    if (!blocked(other)) [settings, checks] = [ways[1], other];
  }
  const status = summarize(checks);
  await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, settings = $4, enrollment_id = CASE WHEN $5 THEN $6::uuid ELSE enrollment_id END, updated_at = NOW() WHERE id = $1", [k.id, status, JSON.stringify(checks), JSON.stringify(settings), k.own, e.id]);
  const bad = checks.find((c) => c.state === "fail");
  if (bad?.name === "Network" || bad?.name === "DNS")
    return {
      state: "needs_you",
      detail: bad.detail,
      help: viaSsh(e)
        ? { why: "OpsX reads Splunk's management port through the SSH route of this server, and that doesn't work yet.", where: `A terminal on ${e.name}`, instructions: [`Last answer: ${refused || bad.detail}`, "If it was connected by an older OpsX: click Add connection and run the command on it again. It renews the SSH key's rights.", `If sshd forbids forwarding (AllowTcpForwarding no): allow "local", or allow TCP ${t.port} only from the OpsX server's address.`] }
        : { why: "OpsX reads Splunk over its management port. Something between them blocks it.", where: "AWS CloudShell", instructions: ["Click Add connection and run the command again in CloudShell. It opens the port for the OpsX server's security group only, when you say yes.", `By hand: allow TCP ${t.port} only from the security group (or private address) of the OpsX server. Never from the internet.`, "OpsX checks again every 30 seconds."] },
    };
  // An expired or revoked token: the same command makes a new one (it reuses the role and the user).
  if (bad?.name === "Login") {
    const l = await takeLink(e).catch(() => null);
    if (l) return { state: "wait", detail: "A new Splunk sign-in was found; checking it.", ms: 1_000, facts: { linkHash: l.hash } };
  }
  if (bad?.name === "Login") return linkHelp(e, `Splunk refused the login of "${k.name}": ${bad.detail} A new sign-in replaces it${k.own ? "" : " (it was set up by hand)"}.`.slice(0, 350));
  if (bad) return { state: "retry", detail: `${bad.name}: ${bad.detail}`.slice(0, 350) };
  return { state: "done", detail: `${checks.filter((c) => c.state === "ok").length} of ${checks.length} Doctor checks passed. The certificate is the one the server itself reported.` };
}

async function verifyConfig(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  if (await ours(e, await configAccessOf(k.id)))
    await query("INSERT INTO splunk_config_access (splunk_connection_id, server_id, reader_connection_id, environment, view_roles, enabled, updated_by) VALUES ($1, $2, $3, $4, $5, true, $6) ON CONFLICT (splunk_connection_id) DO UPDATE SET server_id = EXCLUDED.server_id, reader_connection_id = EXCLUDED.reader_connection_id", [k.id, serverId(e), await channel(e, "splunk_config_read"), e.environment, VIEW, e.created_by]);
  try {
    const info = await runReader((await configAccessOf(k.id))!, "info");
    await query("UPDATE splunk_config_access SET last_info = $2, last_info_at = NOW() WHERE splunk_connection_id = $1", [k.id, JSON.stringify(info)]);
    return { state: "done", detail: "The configuration reader answers. Read-only; secrets are hidden on the server." };
  } catch (x) {
    return { state: "retry", detail: textOf(x) };
  }
}

/** Status and logs are really read. Start, stop and restart are never tried: they run only as approved operations. */
async function verifyControl(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k) return { state: "unavailable", detail: "No Splunk is connected for this server." };
  if (await ours(e, await controlOf(k.id)))
    await query(
      `INSERT INTO splunk_controls (splunk_connection_id, server_id, control_connection_id, environment, enabled, created_by) VALUES ($1, $2, $3, $4, true, $5)
       ON CONFLICT (splunk_connection_id) DO UPDATE SET server_id = EXCLUDED.server_id, control_connection_id = EXCLUDED.control_connection_id, updated_at = NOW()`,
      [k.id, serverId(e), await channel(e, "splunk_control"), e.environment, e.created_by]);
  const c = (await controlOf(k.id))!;
  const r = await readService(c);
  if (!r.status) return { state: "retry", detail: (r.error ?? "The control wrapper didn't answer.").slice(0, 350) };
  await query("UPDATE splunk_controls SET last_status = $2, last_status_at = NOW() WHERE splunk_connection_id = $1", [k.id, JSON.stringify(r.status)]);
  let logs: string;
  try {
    const l = await runWrapper(c, requestFor("logs", 5), 90_000, 64_000);
    logs = l.exitCode === 0 ? "splunkd.log read" : `splunkd.log couldn't be read (${(l.stderr || l.stdout).trim().slice(0, 120)})`;
  } catch (x) {
    return { state: "retry", detail: textOf(x) };
  }
  const rule = await allowRequests(e, k.id, k.name);
  return { state: "done", detail: `Service ${r.status.state}; ${logs}. ${rule ? "Start, stop and restart can be requested; another person approves each one." : "Start, stop and restart stay off until an admin adds an operation rule."}` };
}

/** The rule a person agreed to on the ownership card: requests for this Splunk only, each with an approval. Made once. */
async function allowRequests(e: Enrollment, splunkId: string, name: string): Promise<boolean> {
  if (await one("SELECT 1 FROM operation_policies WHERE resource_id = $1 AND resource_type = $2 AND effect <> 'deny'", [splunkId, SPLUNK_RESOURCE])) return true;
  const by = (e.facts.owner as { by?: string; requests?: boolean } | undefined) ?? {};
  if (!by.requests || !by.by) return false;
  await addRequestRule(splunkId, name, by.by);
  return true;
}

/** Start, stop and restart of this one Splunk may be requested by engineers and up; another person approves each one. */
export async function addRequestRule(splunkId: string, name: string, by: string): Promise<void> {
  if (await one("SELECT 1 FROM operation_policies WHERE resource_id = $1 AND resource_type = $2 AND effect <> 'deny'", [splunkId, SPLUNK_RESOURCE])) return;
  const actions = SPLUNK_ACTIONS.map((a) => a.id);
  const note = `${name}: start, stop and restart may be requested; another person approves (Add connection)`.slice(0, 500);
  const row = await one<{ id: string }>(
    "INSERT INTO operation_policies (effect, roles, actions, resource_type, resource_id, note, created_by) VALUES ('approve', '{engineer,soc_lead,admin}', $1, $2, $3, $4, $5) RETURNING id", [actions, SPLUNK_RESOURCE, splunkId, note, by]);
  await audit({ system: "onboarding" }, "operation.policy_added", { type: "operation_policy", id: row!.id }, { effect: "approve", actions, splunk: name, agreedBy: by });
}

/** Who it belongs to. Asked once, with what is known filled in; the pipeline goes on by itself after the answer. */
async function askOwner(e: Enrollment): Promise<StepResult> {
  const s = await one<{ customer_id: string | null; name: string | null }>("SELECT s.customer_id, c.name FROM servers s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1", [serverId(e)]);
  if (e.facts.owner) return { state: "done", detail: s?.name ? `Belongs to ${s.name}.` : "Shared: it belongs to no single customer." };
  const suggested = s?.customer_id ?? (typeof e.input.suggestCustomer === "string" ? e.input.suggestCustomer : null);
  return {
    state: "needs_you", ms: 10_000, detail: "Confirm who this server belongs to.",
    help: { why: "Its Splunk, baselines, alerts and reports go to this customer.", where: "", owner: { suggested, askControl: e.capabilities.includes("splunk_control") && !!e.facts.splunk } },
  };
}

async function verifyApply(e: Enrollment): Promise<StepResult> {
  const k = await splunkOf(e);
  if (!k || !(await configAccessOf(k.id))) return { state: "unavailable", detail: "The configuration reader isn't set up for this Splunk." };
  const conn = await channel(e, "splunk_config_apply");
  try {
    const r = await ssmExec(ssm(e, SERVER_DOCS.splunk_config_apply.channel), instanceOf(e), commandLine(["uname", "-s"]), { timeoutMs: 60_000, maxBytes: 2_000, signal: new AbortController().signal, comment: "OpsX onboarding: check the apply step" });
    if (r.stdout.trim() !== "Linux") return { state: "retry", detail: "The apply step didn't answer as expected." };
  } catch (x) {
    return { state: "retry", detail: textOf(x) };
  }
  await query("UPDATE splunk_config_access SET applier_connection_id = $2, edit_roles = CASE WHEN cardinality(edit_roles) = 0 THEN ARRAY['soc_lead', 'admin'] ELSE edit_roles END, updated_by = $3, updated_at = NOW() WHERE splunk_connection_id = $1", [k.id, conn, e.created_by]);
  return { state: "done", detail: "The apply step answers; nothing was written. Every change still needs its own approval." };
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

const CAPS: OnboardingAdapter["capabilities"] = [
  { id: "discover", label: "Discovery", what: "What is installed, where, how big. Names and sizes only, never file content.", sensitive: false, default: true },
  { id: "files", label: "Files (read)", what: "Browse files as an unprivileged user; keys and passwords are hidden on the server.", sensitive: false, default: true },
  { id: "splunk_config_read", label: "Splunk and its configuration (read)", what: "Splunk Enterprise with a read-only user, and its configuration files.", sensitive: false, default: true },
];
/** Allowed by the person who runs the script. Reading is immediate; every start, stop and restart needs its own approval. */
const CONTROL: OnboardingAdapter["capabilities"] = [
  { id: "splunk_control", label: "Splunk service control", what: "Status and logs. Start, stop and restart, each with its own approval.", sensitive: true, default: false },
];
/** Allowed by the person who runs the script, separately from files and Splunk. */
const COMMANDS: OnboardingAdapter["capabilities"] = [
  { id: "commands", label: "Diagnostic commands", what: "Read-only commands from a fixed list on the server, as an unprivileged user. Each also needs an approved rule.", sensitive: true, default: false },
];
/** Switched on later, by an admin with their password (and a second person in production). */
const CHANGE: OnboardingAdapter["capabilities"] = [
  { id: "splunk_config_apply", label: "Splunk configuration changes", what: "The apply step for approved configuration changes.", sensitive: true, default: false },
];

function steps(ssh: boolean) {
  return (e: Pick<Enrollment, "capabilities">): StepSpec[] => {
    const has = (c: string) => e.capabilities.includes(c);
    const add = (on: boolean, ...s: StepSpec[]) => (on ? s : []);
    const inst = (key: string, title: string, doc: string, splunk: boolean): StepSpec[] => add(!ssh, { key, stage: "install", title, run: install(doc, splunk) });
    return [
      ...(ssh
        ? [{ key: "discover:agent", stage: "discover" as const, title: "Reach the server over SSH", run: reach }, { key: "connect:server", stage: "connect" as const, title: "Register the server", run: registerSsh }]
        : [{ key: "discover:agent", stage: "discover" as const, title: "Reach the server through AWS", run: discover }, { key: "connect:server", stage: "connect" as const, title: "Register the server", run: register }]),
      ...inst("install:recovery", "Install the discovery agent", "OpsX-Install-Recovery", false),
      { key: "verify:discover", stage: "identify", title: "Find what runs on it", run: identify },
      { key: "configure:owner", stage: "configure", title: "Confirm who it belongs to", run: askOwner },
      ...add(has("files"), ...inst("install:files", "Install the file reader", "OpsX-Install-Files", false), { key: "verify:files", stage: "verify", title: "Check the file reader", run: verifyFiles }),
      ...add(has("commands"), ...inst("install:commands", "Install the diagnostic commands", "OpsX-Install-Diagnostic", false), { key: "verify:commands", stage: "verify", title: "Check the command route", run: verifyCommands }),
      ...add(has("splunk_config_read"), ...inst("install:splunk", "Install the Splunk tools", "OpsX-Install-Splunk", true),
        { key: "configure:splunk", stage: "configure", title: "Link Splunk with a read-only user", run: linkSplunk },
        { key: "verify:splunk", stage: "verify", title: "Check the Splunk connection", run: verifySplunk },
        { key: "verify:splunk_config_read", stage: "verify", title: "Check the configuration reader", run: verifyConfig }),
      ...add(has("splunk_control"), { key: "verify:splunk_control", stage: "verify", title: "Check service control", run: verifyControl }),
      ...add(has("splunk_config_apply"), ...inst("install:splunk_change", "Install the Splunk change tools", "OpsX-Install-SplunkChange", true)),
      ...add(has("splunk_config_apply"), { key: "verify:splunk_config_apply", stage: "verify", title: "Check the apply step", run: verifyApply }),
      { key: "monitor:start", stage: "monitor", title: "Start monitoring", run: monitor },
    ];
  };
}

export const linuxSsm: OnboardingAdapter = { id: "linux_ssm", label: "Linux server in AWS", kind: "server", available: true, what: "A server of a connected AWS account, reached through Systems Manager.", capabilities: [...CAPS, ...COMMANDS, ...CONTROL, ...CHANGE], steps: steps(false) };
export const linuxSsh: OnboardingAdapter = { id: "linux_ssh", label: "Linux server", kind: "server", available: true, what: "Any other Linux server, reached over a restricted SSH route.", capabilities: [...CAPS, ...COMMANDS, ...CONTROL], steps: steps(true) };
