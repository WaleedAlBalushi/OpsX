import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { billingDoctor, billings } from "../aws/billing";
import { ATTEMPTS, assumeRole, HTTP } from "../aws/client";
import { COLLECTORS } from "../aws/collectors";
import { runAwsDoctor } from "../aws/doctor";
import { one, query, tx } from "../db";
import { execDoctor } from "../execution/run";
import { seal } from "../security/secretbox";
import { summarize } from "../setup/doctor";
import { externalIdFor, roleNames, SERVER_DOCS, type ConnectPlan, type ServerCapability } from "./aws-kit";
import type { StepResult } from "./state";
import type { Enrollment, OnboardingAdapter, StepSpec } from "./types";

// Connecting an AWS account (ADR-0018). The person runs one script in CloudShell; OpsX waits until the role it created
// can be assumed, then connects, checks and starts reading by itself.

export const accountOf = (e: Enrollment) => String(e.input.account ?? "");
export const regionsOf = (e: Enrollment) => (Array.isArray(e.input.regions) ? e.input.regions.map(String) : []);
const SERVER_CAPS: Record<string, ServerCapability[]> = { servers: ["files", "discover", "splunk_config_read"], splunk_control: ["splunk_control"] };
export const serverCapsOf = (capabilities: string[]): ServerCapability[] => capabilities.flatMap((c) => SERVER_CAPS[c] ?? []);

export const planOf = (e: Enrollment, principal: string | null): ConnectPlan => ({
  account: accountOf(e), regions: regionsOf(e), principal, cost: e.capabilities.includes("cost"), servers: serverCapsOf(e.capabilities),
});

const roleArn = (account: string, name: string) => `arn:aws:iam::${account}:role/${name}`;
export const serversRole = (account: string) => ({ roleArn: roleArn(account, roleNames().servers), externalId: externalIdFor(account) });

/** The IAM role OpsX runs as, or null when this machine has none. */
export async function ownRole(region: string): Promise<{ arn: string; account: string } | null> {
  const sts = new STSClient({ region, requestHandler: HTTP, maxAttempts: 1 });
  try {
    const me = await sts.send(new GetCallerIdentityCommand({}));
    const m = me.Arn?.match(/^arn:(aws[\w-]*):sts::(\d{12}):assumed-role\/([^/]+)\//);
    return m ? { arn: `arn:${m[1]}:iam::${m[2]}:role/${m[3]}`, account: m[2]! } : null;
  } catch {
    return null;
  } finally {
    sts.destroy();
  }
}

async function assumable(account: string, role: string, region: string): Promise<string | null> {
  const sts = new STSClient({ region, requestHandler: HTTP, maxAttempts: ATTEMPTS, credentials: assumeRole({ mode: "assume_role", roleArn: roleArn(account, role), externalId: externalIdFor(account) }, region, "opsx-connect") });
  try {
    const me = await sts.send(new GetCallerIdentityCommand({}));
    return me.Account === account ? null : `The role belongs to account ${me.Account}.`;
  } catch (e) {
    return (e as Error).message;
  } finally {
    sts.destroy();
  }
}

/** A name that is free: "AWS 123456789012", then " 2", " 3"… */
async function freeName(base: string): Promise<string> {
  for (let i = 1; ; i++) {
    const n = i === 1 ? base : `${base} ${i}`;
    if (!(await one("SELECT 1 FROM connections WHERE lower(name) = lower($1)", [n]))) return n;
  }
}

async function sealedRole(c: { query: (q: string, v: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }, account: string, role: string) {
  const { rows } = await c.query("INSERT INTO secrets (purpose, ciphertext) VALUES ('aws_role', $1) RETURNING id", [seal(JSON.stringify({ roleArn: roleArn(account, role), externalId: externalIdFor(account) }))]);
  return rows[0]!.id as string;
}

const accountRow = (account: string) =>
  one<{ id: string; connection_id: string; name: string }>(
    "SELECT a.id, a.connection_id, k.name FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE a.account_id = $1 OR a.expected_account_id = $1 ORDER BY a.created_at LIMIT 1",
    [account],
  );

async function discover(e: Enrollment): Promise<StepResult> {
  const me = await ownRole(regionsOf(e)[0]!);
  return {
    state: "done",
    detail: me ? `OpsX runs as ${me.arn.split("/").pop()} in account ${me.account}${me.account === accountOf(e) ? " (this account)" : ""}.` : "OpsX has no AWS role yet; the script sets one up on the instance OpsX runs on.",
    facts: { principal: me?.arn ?? null },
  };
}

async function authorize(e: Enrollment): Promise<StepResult> {
  const why = await assumable(accountOf(e), roleNames().read, regionsOf(e)[0]!);
  if (!why) return { state: "done", detail: `OpsX can use the role ${roleNames().read}.` };
  return {
    state: "needs_you",
    detail: "Waiting for the AWS side. OpsX checks every 30 seconds.",
    help: {
      why: "Only an AWS administrator can let OpsX in. The script runs with your own sign-in; OpsX never gets administrator rights.",
      where: `AWS CloudShell in account ${accountOf(e)}`,
      file: { name: "opsx-connect.sh" },
      command: "bash opsx-connect.sh",
      instructions: [
        "Download the script below. Open AWS CloudShell in that account.",
        "In CloudShell: Actions › Upload file, and pick opsx-connect.sh.",
        "Run the command. It lists what it will create and asks before doing it. Add --review to only read everything first.",
        `Last answer from AWS: ${why.slice(0, 220)}`,
      ],
    },
  };
}

async function connect(e: Enrollment): Promise<StepResult> {
  const account = accountOf(e);
  const have = await accountRow(account);
  if (have) {
    if (e.customer_id) await query("INSERT INTO aws_account_customers (account_id, customer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [have.id, e.customer_id]);
    return { state: "done", detail: `Account ${account} was already connected as "${have.name}". OpsX keeps that connection.`, facts: { accountRef: have.id } };
  }
  const regions = regionsOf(e);
  const name = await freeName(e.name);
  const id = await tx(async (c) => {
    const secret = await sealedRole(c, account, roleNames().read);
    const k = await c.query<{ id: string }>("INSERT INTO connections (name, kind, host, port, use_tls, secret_id, enrollment_id) VALUES ($1, 'aws', $2, 443, true, $3, $4) RETURNING id", [name, `sts.${regions[0]}.amazonaws.com`, secret, e.id]);
    const a = await c.query<{ id: string }>("INSERT INTO aws_accounts (connection_id, expected_account_id, auth_mode, regions, region_mode) VALUES ($1, $2, 'assume_role', $3, 'list') RETURNING id", [k.rows[0]!.id, account, regions]);
    if (e.customer_id) await c.query("INSERT INTO aws_account_customers (account_id, customer_id) VALUES ($1, $2)", [a.rows[0]!.id, e.customer_id]);
    return a.rows[0]!.id;
  });
  return { state: "done", detail: `Connected as "${name}".`, facts: { accountRef: id } };
}

async function verifyInventory(e: Enrollment): Promise<StepResult> {
  const a = await accountRow(accountOf(e));
  if (!a) return { state: "retry", detail: "The account's connection is missing." };
  const r = await runAwsDoctor({ auth: { mode: "assume_role", roleArn: roleArn(accountOf(e), roleNames().read), externalId: externalIdFor(accountOf(e)) }, regions: regionsOf(e), expectedAccountId: accountOf(e), collectors: COLLECTORS });
  await query("UPDATE aws_accounts SET doctor = $2, doctor_at = NOW(), account_id = COALESCE($3, account_id), identity = COALESCE($4, identity), updated_at = NOW() WHERE id = $1", [a.id, JSON.stringify(r.steps), r.accountId, r.identity]);
  await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1", [a.connection_id, r.status, JSON.stringify(r.steps)]);
  const ok = r.steps.filter((s) => s.state === "ok").length;
  if (r.status === "failed") return { state: "retry", detail: `The Doctor failed: ${r.steps.find((s) => s.state === "fail")?.detail ?? "no detail"}`.slice(0, 400) };
  const gaps = r.steps.length - ok;
  return { state: "done", detail: `${ok} of ${r.steps.length} checks passed${gaps ? `. ${gaps} reads aren't possible in this account; Accounts › Coverage says why` : ""}.`, evidence: { passed: ok, total: r.steps.length } };
}

async function verifyCost(e: Enrollment): Promise<StepResult> {
  const account = accountOf(e);
  let b = (await billings()).find((x) => x.account_id === account || x.expected_account_id === account);
  if (!b) {
    const name = await freeName(`${e.name} billing`);
    const id = await tx(async (c) => {
      const secret = await sealedRole(c, account, roleNames().read);
      const k = await c.query<{ id: string }>("INSERT INTO connections (name, kind, host, port, use_tls, secret_id, enrollment_id) VALUES ($1, 'aws_billing', 'ce.us-east-1.amazonaws.com', 443, true, $2, $3) RETURNING id", [name, secret, e.id]);
      return (await c.query<{ id: string }>("INSERT INTO aws_billing (connection_id, auth_mode, expected_account_id, daily_request_cap, refresh_hours) VALUES ($1, 'assume_role', $2, 20, 12) RETURNING id", [k.rows[0]!.id, account])).rows[0]!.id;
    });
    [b] = await billings(id);
  }
  const r = await billingDoctor(b!);
  await query("UPDATE aws_billing SET doctor = $2, doctor_at = NOW(), account_id = COALESCE($3, account_id), identity = COALESCE($4, identity), updated_at = NOW() WHERE id = $1", [b!.id, JSON.stringify(r.steps), r.accountId, r.identity]);
  await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1", [b!.connection_id, r.status, JSON.stringify(r.steps)]);
  if (r.status === "failed") return { state: "unavailable", detail: `Cost can't be read: ${r.steps.find((s) => s.state === "fail")?.detail ?? "no detail"} (Cost Explorer must be switched on once in the Billing console). Use Retry after that.`.slice(0, 400) };
  return { state: "done", detail: "Cost Explorer answers. At most 20 paid requests a day (AWS charges per request)." };
}

/** One SSM connection per document and Region, shared by every server of the account. */
export async function ensureChannel(e: Pick<Enrollment, "id">, account: string, region: string, document: string): Promise<string> {
  const role = serversRole(account);
  const have = await one<{ id: string }>(
    "SELECT id FROM connections WHERE kind = 'aws_ssm' AND settings->>'document' = $1 AND settings->>'region' = $2 AND settings->>'accountId' = $3 AND settings->>'roleArn' = $4 ORDER BY created_at LIMIT 1",
    [document, region, account, role.roleArn],
  );
  if (have) return have.id;
  const name = await freeName(`${document} · ${account} · ${region}`);
  return (await one<{ id: string }>("INSERT INTO connections (name, kind, port, use_tls, settings, enrollment_id) VALUES ($1, 'aws_ssm', 443, false, $2, $3) RETURNING id", [name, JSON.stringify({ region, accountId: account, ...role, document }), e.id]))!.id;
}

function verifyServers(id: string, caps: ServerCapability[]) {
  return async (e: Enrollment): Promise<StepResult> => {
    const bad: string[] = [];
    let n = 0;
    for (const region of regionsOf(e))
      for (const cap of caps) {
        const conn = await ensureChannel(e, accountOf(e), region, SERVER_DOCS[cap].channel);
        const checks = await execDoctor(conn);
        await query("UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1", [conn, summarize(checks), JSON.stringify(checks)]);
        const f = checks.find((c) => c.state === "fail");
        if (f) bad.push(`${SERVER_DOCS[cap].channel} in ${region}: ${f.detail}`);
        else n++;
      }
    return bad.length
      ? { state: "retry", detail: `Not ready yet. ${bad[0]}`.slice(0, 400) }
      : { state: "done", detail: `${n} channel${n === 1 ? "" : "s"} ready. Enroll servers from Connect › Linux server.`, facts: { [id]: true } };
  };
}

async function monitor(e: Enrollment): Promise<StepResult> {
  const a = await accountRow(accountOf(e));
  if (!a) return { state: "retry", detail: "The account's connection is missing." };
  const done = await one<{ last: string | null }>("SELECT max(last_success) AS last FROM aws_coverage WHERE account_id = $1", [a.id]);
  if (done?.last) return { state: "done", detail: "AWS is being read. The first full picture is ready in a few minutes." };
  if (!(await one("SELECT 1 FROM aws_refresh_requests WHERE account_id = $1", [a.id])))
    for (const col of [null, "monitoring"]) await query("INSERT INTO aws_refresh_requests (account_id, region, collector, reason) VALUES ($1, NULL, $2, 'manual')", [a.id, col]);
  return { state: "retry", detail: "The first read was asked for; waiting for the AWS collector." };
}

export const awsAccount: OnboardingAdapter = {
  id: "aws_account", label: "AWS account", kind: "cloud_account", available: true,
  what: "Inventory, security, cost and server access, from one script you run in AWS CloudShell.",
  capabilities: [
    { id: "inventory", label: "Inventory and security", what: "Read-only: resources, network, IAM and security settings, health, changes.", sensitive: false, default: true },
    { id: "cost", label: "Cost", what: "Read-only: Cost Explorer and budgets. AWS charges per Cost Explorer request; OpsX stays under 20 a day.", sensitive: false, default: true },
    { id: "servers", label: "Server access", what: "OpsX may install its read-only agents on servers you allow one by one (files, discovery, Splunk configuration).", sensitive: false, default: true },
    { id: "splunk_control", label: "Splunk service control", what: "Also the channel to start, stop and restart Splunk. Every action still needs its own approval.", sensitive: true, default: false },
  ],
  steps: (e) => {
    const has = (c: string) => e.capabilities.includes(c);
    const s: StepSpec[] = [
      { key: "discover:self", stage: "discover", title: "Find OpsX's own AWS identity", run: discover },
      { key: "authorize:role", stage: "authorize", title: "Let OpsX into the account", run: authorize },
      { key: "connect:account", stage: "connect", title: "Register the account", run: connect },
      { key: "verify:inventory", stage: "verify", title: "Check every AWS read", run: verifyInventory },
    ];
    if (has("cost")) s.push({ key: "verify:cost", stage: "verify", title: "Check cost reads", run: verifyCost });
    if (has("servers")) s.push({ key: "verify:servers", stage: "verify", title: "Check the server channels", run: verifyServers("servers", SERVER_CAPS.servers!) });
    if (has("splunk_control")) s.push({ key: "verify:splunk_control", stage: "verify", title: "Check the Splunk control channel", run: verifyServers("splunk_control", SERVER_CAPS.splunk_control!) });
    s.push({ key: "monitor:read", stage: "monitor", title: "Start reading the account", run: monitor });
    return s;
  },
};
