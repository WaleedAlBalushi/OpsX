import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { audit } from "../audit";
import { assumeRole, ATTEMPTS, HTTP } from "../aws/client";
import { one, query } from "../db";
import { registerStorage } from "../recovery/storage.controller";
import { ownRole, serversRole } from "./aws-account";
import { COMMAND_HOURS, enrollToken, readReport, reportName, serverCaps, TOKEN_SECONDS, verified, type Report } from "./aws-kit";
import { ensureSteps } from "./steps";
import type { HostAnswer } from "./splunk-link";
import { childPast, type EnrollmentState, type Stage, type StepResult, type StepState } from "./state";
import type { Enrollment, OnboardingAdapter } from "./types";

// One connection session (ADR-0021): the person clicks Add connection, copies one command and runs it. The session waits
// for what the script reports, starts an enrollment for everything it found (the AWS account, each server, its Splunk)
// and follows them. It decides nothing about health and connects nothing itself.
//
// How OpsX hears from the script: in AWS it reads one SSM parameter through the role the script created, so nothing has
// to reach OpsX from outside. Elsewhere the person pastes one line.

export interface Child {
  id: string;
  provider: string;
  name: string;
  state: EnrollmentState;
  server_id: string | null;
  steps: Array<{ stage: string; state: StepState; title: string; detail: string | null }>;
}
const childIds = (e: Enrollment): string[] => (Array.isArray(e.facts.children) ? e.facts.children.map(String) : []);
export const childrenOf = (ids: string[]) =>
  query<Child>(
    `SELECT e.id, e.provider, e.name, e.state, e.server_id, (SELECT json_agg(json_build_object('stage', s.stage, 'state', s.state, 'title', s.title, 'detail', s.detail) ORDER BY s.position) FROM enrollment_steps s WHERE s.enrollment_id = e.id) AS steps
     FROM enrollments e WHERE e.id = ANY($1) ORDER BY e.provider <> 'aws_account', e.created_at`,
    [ids],
  );

// ---- Hearing from the script ----------------------------------------------------------------------------------------------

/**
 * The enrollment codes of the commands copied for this session (ADR-0024). Before the script was first heard from, only
 * codes younger than an hour count (plus 10 minutes for slow clocks); after that, the session's lifetime decides.
 */
export function tokensOf(e: Pick<Enrollment, "id" | "facts">, started: boolean): string[] {
  const now = Date.now() / 1000;
  return (Array.isArray(e.facts.auth) ? e.facts.auth.map(Number) : []).filter((iat) => started || now < iat + TOKEN_SECONDS + 600).map((iat) => enrollToken(e.id, iat));
}

/** The Region the script reports in: where the OpsX server runs (opsxctl writes it), else what the metadata service says. */
async function hostRegion(): Promise<string | null> {
  if (process.env.OPSX_HOST_REGION) return process.env.OPSX_HOST_REGION;
  try {
    const at = "http://169.254.169.254/latest";
    const token = await (await fetch(`${at}/api/token`, { method: "PUT", headers: { "X-aws-ec2-metadata-token-ttl-seconds": "60" }, signal: AbortSignal.timeout(1500) })).text();
    const r = await (await fetch(`${at}/meta-data/placement/region`, { headers: { "X-aws-ec2-metadata-token": token }, signal: AbortSignal.timeout(1500) })).text();
    return /^[a-z]{2}(-[a-z]+)+-\d$/.test(r) ? r : null;
  } catch {
    return null;
  }
}

async function look(e: Enrollment): Promise<{ report: Report } | { why: string }> {
  const told = e.facts.aws as { account: string; region: string } | undefined;
  const account = told?.account ?? (await ownRole())?.account;
  const region = told?.region ?? (account ? await hostRegion() : null);
  if (!account || !region) return { why: "OpsX has no AWS identity yet. That's normal before the script ran." };
  const ssm = new SSMClient({ region, requestHandler: HTTP, maxAttempts: ATTEMPTS, credentials: assumeRole({ mode: "assume_role", ...serversRole(account) }, region, "opsx-connect") });
  try {
    const raw = (await ssm.send(new GetParameterCommand({ Name: reportName() }))).Parameter?.Value ?? "";
    const text = verified(raw.slice(64), raw.slice(0, 64), tokensOf(e, !!e.facts.report));
    const r = text === null ? null : readReport(text);
    if (!r || r.account !== account)
      return { why: text === null && raw ? "The progress there wasn't written by a command copied here in the last hour. Copy the command again and run it." : "The script's progress isn't readable yet." };
    return r.session === e.id ? { report: r } : { why: `Account ${account} is open to OpsX; waiting for this command to run.` };
  } catch (x) {
    return { why: (x as Error).message.slice(0, 200) };
  } finally {
    ssm.destroy();
  }
}

async function waitForScript(e: Enrollment): Promise<StepResult> {
  if (e.facts.host) return { state: "done", detail: `The line from ${(e.facts.host as HostAnswer).name} was read.` };
  const age = await one<{ old: boolean }>(`SELECT created_at < NOW() - make_interval(hours => $2) AS old FROM enrollments WHERE id = $1`, [e.id, COMMAND_HOURS]);
  if (age?.old) return { state: "needs_you", detail: "This command is too old.", ms: 3_600_000, help: { why: `A command works for ${COMMAND_HOURS} hours.`, where: "", instructions: ["Click Add connection for a new one."] } };
  const r = await look(e);
  if ("report" in r) return { state: "done", detail: `The script runs in AWS account ${r.report.account}.`, facts: { report: r.report } };
  return { state: "needs_you", detail: "Waiting for the command to run.", ms: 8_000, help: { why: "Run the command in AWS CloudShell or on a Linux server. OpsX goes on by itself.", where: "", connect: true, instructions: [r.why] } };
}

// ---- Starting what was found ---------------------------------------------------------------------------------------------

interface NewEnrollment {
  provider: "aws_account" | "linux_ssm" | "linux_ssh";
  name: string;
  target: string;
  environment: Enrollment["environment"];
  capabilities: string[];
  input: Record<string, unknown>;
  parent?: string | null;
}

/** Finds the enrollment of this target or starts it. The same thing is never enrolled twice. */
async function ensureEnrollment(e: Enrollment, n: NewEnrollment): Promise<string> {
  const find = () => one<{ id: string; keys: string[] | null }>("SELECT id, input #> '{host,keys}' AS keys FROM enrollments WHERE provider = $1 AND target = $2 AND state <> 'cancelled'", [n.provider, n.target]);
  const have = await find();
  // Two networks can both have a "splunk-01" at 10.0.0.5. Another SSH host key is another machine; an AWS id is unique.
  const keys = (n.input.host as HostAnswer | undefined)?.keys ?? [];
  if (have?.keys?.length && keys.length && !keys.some((k) => have.keys!.includes(k)) && !n.target.includes("@")) return ensureEnrollment(e, { ...n, target: `${n.target}@${keys[0]!.slice(7, 23)}` });
  if (have) return have.id;
  // This session started it before and a person cancelled or disconnected it since: it stays ended. A new command starts over.
  const ended = await one<{ id: string }>("SELECT id FROM enrollments WHERE id = ANY($1::uuid[]) AND provider = $2 AND target = $3 ORDER BY created_at DESC LIMIT 1", [childIds(e), n.provider, n.target]);
  if (ended) return ended.id;
  // The customer picked at the top is only a suggestion for a server: the person confirms it per server (servers.ts askOwner).
  const server = n.provider !== "aws_account";
  const input = JSON.stringify({ ...n.input, session: e.id, ...(server && e.customer_id ? { suggestCustomer: e.customer_id } : {}) });
  const made = await one<{ id: string }>(
    `INSERT INTO enrollments (provider, name, customer_id, environment, parent_id, target, capabilities, input, state, key_secret_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'running', $9, $10)
     ON CONFLICT DO NOTHING RETURNING id`,
    [n.provider, n.name.slice(0, 100), server ? null : e.customer_id, n.environment, n.parent ?? null, n.target, n.capabilities, input, e.key_secret_id, e.created_by],
  );
  if (!made) return (await find())!.id;
  const row = await one<Enrollment>("SELECT * FROM enrollments WHERE id = $1", [made.id]);
  await ensureSteps(row!);
  await audit({ system: "onboarding" }, "enrollment.created", { type: "enrollment", id: made.id }, { session: e.id, provider: n.provider, name: n.name, target: n.target, capabilities: n.capabilities, environment: n.environment });
  return made.id;
}

/**
 * Adds what a later run of the script allowed, and wakes an enrollment that has something new to do. Takes nothing away.
 * `keepKey`: that run left OpsX's SSH key on the server, so the enrollment keeps its key instead of the new session's.
 */
async function widen(id: string, e: Enrollment, caps: string[], input: Record<string, unknown>, keepKey = false): Promise<void> {
  const cur = await one<Enrollment>("SELECT * FROM enrollments WHERE id = $1", [id]);
  if (!cur || cur.state === "cancelled") return;
  // Started without a customer, and this run names one. For a server it's a suggestion (askOwner).
  if (!cur.customer_id && e.customer_id && cur.provider === "aws_account") await query("UPDATE enrollments SET customer_id = $2 WHERE id = $1", [id, e.customer_id]);
  const capabilities = [...new Set([...cur.capabilities, ...caps])];
  const next: Record<string, unknown> = { ...cur.input, ...input, session: e.id, ...(cur.provider !== "aws_account" && e.customer_id ? { suggestCustomer: e.customer_id } : {}) };
  for (const k of ["regions", "serverRegions"]) if (Array.isArray(input[k])) next[k] = [...new Set([...((cur.input[k] as string[] | undefined) ?? []), ...(input[k] as string[])])];
  const changed = capabilities.length !== cur.capabilities.length || JSON.stringify(next) !== JSON.stringify(cur.input);
  if (changed) {
    await query("UPDATE enrollments SET capabilities = $2, input = $3, key_secret_id = $4, updated_at = NOW() WHERE id = $1", [id, capabilities, JSON.stringify(next), keepKey && cur.key_secret_id ? cur.key_secret_id : e.key_secret_id]);
    await ensureSteps({ ...cur, capabilities, input: next });
    if (cur.provider === "aws_account" && JSON.stringify(next.serverRegions) !== JSON.stringify(cur.input.serverRegions)) await query("UPDATE enrollment_steps SET state = 'pending', attempts = 0 WHERE enrollment_id = $1 AND key = 'verify:servers'", [id]);
    if (cur.provider !== "aws_account" && cur.input.session !== e.id) await query("UPDATE enrollment_steps SET state = 'pending', attempts = 0 WHERE enrollment_id = $1", [id]);
  }
  await query(
    `UPDATE enrollments SET state = 'running', next_run_at = NOW(), finished_at = NULL WHERE id = $1 AND state IN ('active', 'failed')
     AND EXISTS (SELECT 1 FROM enrollment_steps WHERE enrollment_id = $1 AND state = 'pending')`,
    [id],
  );
}

/** Starts (or widens) the account and every server the script made ready. Returns all ids. */
async function enrollReport(e: Enrollment, r: Report): Promise<string[]> {
  const ready = r.servers.filter((s) => s.state === "ready");
  const caps = ["inventory", ...(r.cost ? ["cost"] : []), ...(ready.length ? ["servers"] : []), ...(r.manage ? ["manage"] : [])];
  const serverRegions = [...new Set(ready.map((s) => s.region))];
  const account = await ensureEnrollment(e, { provider: "aws_account", name: `AWS ${r.account}`, target: `aws:${r.account}`, environment: r.environment, capabilities: caps, input: { account: r.account, regions: r.regions, serverRegions, control: r.control, commands: r.commands } });
  await widen(account, e, caps, { regions: r.regions, serverRegions, control: r.control, commands: r.commands });
  const ids = [account];
  for (const s of ready) {
    const input = { account: r.account, region: s.region, instanceId: s.id, ip: s.ip, changeAllowed: r.change };
    const id = await ensureEnrollment(e, { provider: "linux_ssm", name: s.name || s.id, target: `ec2:${s.id}`, environment: r.environment, capabilities: serverCaps(r.control, r.commands), input, parent: account });
    await widen(id, e, serverCaps(r.control, r.commands), input);
    ids.push(id);
  }
  return [...new Set([...childIds(e), ...ids])];
}

async function discover(e: Enrollment): Promise<StepResult> {
  if (e.facts.host) {
    const h = e.facts.host as HostAnswer;
    return { state: "done", detail: `${h.name}: ${h.os}${h.ec2 ? `, AWS EC2 ${h.ec2.instance}` : ""}${h.hasSplunk ? ", with Splunk Enterprise" : ""}.` };
  }
  const r = e.facts.report as Report;
  return { state: "done", detail: `AWS account ${r.account}, ${r.regions.length === 1 ? r.regions[0] : `${r.regions.length} Regions`}.` };
}

async function identify(e: Enrollment): Promise<StepResult> {
  if (!e.facts.host) return { state: "done", detail: "The AWS connection was started.", facts: { children: await enrollReport(e, e.facts.report as Report) } };
  const h = e.facts.host as HostAnswer;
  // A server of an account OpsX reaches already goes through AWS, so SSH stays closed.
  const account = h.ec2 ? await one<{ id: string; control: boolean | null; commands: boolean | null }>("SELECT id, (input->>'control')::boolean AS control, (input->>'commands')::boolean AS commands FROM enrollments WHERE provider = 'aws_account' AND target = $1 AND state = 'active'", [`aws:${h.ec2.account}`]) : null;
  const caps = serverCaps(account ? account.control === true : h.control, account ? account.commands === true : h.commands === true);
  const base = { name: h.name, environment: h.environment, capabilities: caps as string[] };
  const input: Record<string, unknown> = account ? { account: h.ec2!.account, region: h.ec2!.region, instanceId: h.ec2!.instance, ip: h.ips[0] } : { host: h };
  const id = account
    ? await ensureEnrollment(e, { ...base, provider: "linux_ssm", target: `ec2:${h.ec2!.instance}`, input, parent: account.id })
    : await ensureEnrollment(e, { ...base, provider: "linux_ssh", target: `ssh:${h.name}:${h.ips[0]}`, input });
  // A run that kept OpsX's SSH key there (and made no new Splunk sign-in) keeps the key OpsX holds: nothing is regenerated.
  await widen(id, e, caps, input, h.sshKept && !h.splunk);
  return { state: "done", detail: account ? "Reached through the AWS account you connected before." : "Reached over SSH.", facts: { children: [id] } };
}

const busy = (c: Child) => c.steps.find((s) => s.state === "needs_you" || s.state === "running" || s.state === "failed") ?? c.steps.find((s) => s.state === "pending");
/** Waits until every child is past these stages, saying what is happening now. */
async function follow(e: Enrollment, stages: Stage[]): Promise<StepResult | null> {
  const open = (await childrenOf(childIds(e))).filter((c) => !childPast(c, stages));
  if (!open.length) return null;
  const c = open.find((x) => x.state === "needs_you") ?? open[0]!;
  return { state: "wait", ms: 3_000, detail: `${c.name}: ${c.state === "needs_you" ? "needs you. " : ""}${busy(c)?.title ?? "starting"}${open.length > 1 ? ` (and ${open.length - 1} more)` : ""}` };
}

async function configure(e: Enrollment): Promise<StepResult> {
  let facts: Record<string, unknown> | undefined;
  if (!e.facts.host) {
    const r = await look(e);
    const report = "report" in r ? r.report : (e.facts.report as Report);
    facts = { report, children: await enrollReport(e, report) };
    if (report.stage === "failed")
      return { state: "needs_you", ms: 8_000, detail: `The script stopped: ${report.message || "no reason given"}`, facts, help: { why: "The script in CloudShell didn't finish. What it did so far is kept.", where: "AWS CloudShell", connect: true, instructions: ["Fix the reason, then run the same command again. It goes on where it was."] } };
    if (report.stage !== "done") return { state: "wait", ms: 4_000, detail: report.message || "The script is preparing the servers.", facts };
    // The backup bucket it set up: registered and tested once per run (this step repeats while servers finish).
    const s = report.storage;
    if (s?.ok && e.facts.storageNote === undefined) {
      facts.storageNote = await registerStorage(s.bucket, s.region, `connection ${e.id}`).catch((err: unknown) => `Backup storage ${s.bucket} not registered: ${err instanceof Error ? err.message : String(err)}`);
    } else if (s && !s.ok) facts.storageNote = `Backup storage ${s.bucket} not set up: ${s.detail}`;
  }
  const f = await follow({ ...e, facts: { ...e.facts, ...facts } }, ["discover", "install", "authorize", "identify"]);
  const note = (facts?.storageNote ?? e.facts.storageNote) as string | undefined;
  return f ? { ...f, facts } as StepResult : { state: "done", detail: `The agents are installed where they're wanted.${note ? ` ${note}` : ""}`.slice(0, 400), facts };
}

async function connect(e: Enrollment): Promise<StepResult> {
  return (await follow(e, ["connect", "configure"])) ?? { state: "done", detail: "Every connection is registered." };
}

async function verify(e: Enrollment): Promise<StepResult> {
  const f = await follow(e, ["verify", "monitor"]);
  if (f) return f;
  const all = (await childrenOf(childIds(e))).filter((c) => c.state !== "cancelled");
  const ok = all.filter((c) => c.state === "active");
  if (!ok.length) return { state: "wait", ms: 15_000, detail: "Nothing is connected yet: see what stopped below, fix it and click Retry there." };
  return { state: "done", detail: `${ok.length} of ${all.length} connected: ${ok.map((c) => c.name).join(", ")}.`.slice(0, 400) };
}

export const session: OnboardingAdapter = {
  id: "session", label: "Connection", kind: "session", available: true, what: "One command that finds out what it runs on.", capabilities: [],
  steps: () => [
    { key: "authorize:script", stage: "authorize", title: "Waiting for the command", run: waitForScript },
    { key: "discover:environment", stage: "discover", title: "Discovering", run: discover },
    { key: "identify:environment", stage: "identify", title: "Identifying", run: identify },
    { key: "configure:environment", stage: "configure", title: "Configuring", run: configure },
    { key: "connect:environment", stage: "connect", title: "Connecting", run: connect },
    { key: "verify:environment", stage: "verify", title: "Verifying", run: verify },
  ],
};
