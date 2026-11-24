// End-to-end smoke test against a running stack (driven by deploy/smoke-test.sh). Uses only the public API, like a
// browser would. Exit code 0 = every check passed.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { currentStep, totpAt } = require("../packages/crypto/dist/index.js");

const BASE = process.env.SMOKE_BASE;
const SETUP = process.env.SMOKE_SETUP_TOKEN;
const COMPOSE = JSON.parse(process.env.SMOKE_COMPOSE); // ["docker","compose","-p",...]
const PASSWORD = process.env.SMOKE_ADMIN_PASSWORD;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

let cookie = "";
async function call(method, path, body) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(method === "GET" ? {} : { "x-opsx-request": "1" }),
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function compose(...args) {
  return execFileSync(COMPOSE[0], [...COMPOSE.slice(1), ...args], { encoding: "utf8" });
}

async function waitFor(what, fn, timeoutMs, everyMs = 1000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

async function runVerification(query) {
  const r = await call("POST", `/evidence/verifications${query}`);
  check("verification starts", r.status === 201, `status ${r.status}`);
  return r.body.id;
}

const run = async (id) => (await call("GET", `/evidence/verifications/${id}`)).body;

console.log(`Smoke test against ${BASE}`);

// 1. Platform health
const health = await waitFor(
  "healthy platform",
  async () => {
    // The API may not be listening yet while the stack starts: treat connection errors as "not yet".
    const h = await call("GET", "/health").then(
      (r) => r.body,
      () => null,
    );
    return h?.status === "ok" ? h : null;
  },
  180_000,
  3000,
);
check("platform healthy", health.status === "ok", health.checks.map((c) => `${c.name}:${c.ok}`).join(" "));

// 2. First setup + MFA enrolment
const setup = await call("POST", "/auth/setup", {
  setupToken: SETUP,
  organization: "Smoke Test Org",
  name: "Smoke Admin",
  email: "smoke-admin@opsx.test",
  password: PASSWORD,
});
check("setup creates the first admin", setup.status === 200 && setup.body.stage === "mfa_enroll");
check("product locked before MFA", (await call("GET", "/tenants")).status === 403);
const enrol = await call("POST", "/auth/mfa/enroll");
const confirm = await call("POST", "/auth/mfa/confirm", { code: totpAt(enrol.body.secret, currentStep()) });
check("MFA enrolment completes sign-in", confirm.body?.stage === "full");

// 3. Customers and environments
const a = (await call("POST", "/tenants", { name: "Aster Finance", slug: "aster" })).body;
const b = (await call("POST", "/tenants", { name: "Cedar Logistics", slug: "cedar" })).body;
check("two customers created", !!a?.id && !!b?.id);
for (const [t, n] of [
  [a, "aster-prod"],
  [b, "cedar-lab"],
])
  check(
    `environment ${n}`,
    (await call("POST", "/environments", { tenantId: t.id, name: n, kind: "aws_account", classification: "lab" }))
      .status === 201,
  );

const chains = (await call("GET", "/activity/chains")).body;
const total = chains.reduce((s, c) => s + c.events, 0);
check("three evidence chains exist", chains.length === 3, `${total} events`);

// 4. Durable verification survives a killed worker
const id1 = await runVerification("?batch=1&pauseMs=2500");
const before = await waitFor(
  "first progress",
  async () => {
    const r = await run(id1);
    return r.events_checked > 0 ? r : null;
  },
  60_000,
);
compose("kill", "worker");
console.log(`       worker killed after ${before.events_checked} event(s) verified`);
await sleep(8000);
const during = await run(id1);
check("run stays 'running' while no worker exists", during.status === "running", `checked ${during.events_checked}`);
compose("up", "-d", "worker");
let lowest = Infinity;
const done = await waitFor(
  "run completion after restart",
  async () => {
    const r = await run(id1);
    lowest = Math.min(lowest, r.events_checked);
    return r.status !== "running" ? r : null;
  },
  180_000,
);
check(
  "run continued from its saved progress (never reset)",
  lowest >= during.events_checked,
  `lowest after restart ${lowest}`,
);
check("run completed after the restart", done.status === "completed", `status ${done.status}`);
check("every event verified once", done.events_checked >= total, `${done.events_checked} checked, ${total} at start`);
check("no broken chain", done.broken_chains === 0);

// 5. AWS discovery wiring: API → Temporal → discovery worker. The smoke stack has no AWS identity, so the honest
//    answer is a failed doctor that names the missing base identity (never "connected", never "0 resources").
const awsEnv = (
  await call("POST", "/environments", {
    tenantId: a.id,
    name: "aster-aws",
    kind: "aws_account",
    classification: "lab",
    externalRef: "123456789012",
  })
).body;
const conn = await call("POST", "/aws/connections", {
  environmentId: awsEnv.id,
  awsAccountId: "123456789012",
  homeRegion: "eu-north-1",
  regionMode: "list",
});
check("AWS connection created", conn.status === 201, conn.body?.status);
const doc = await call("POST", `/aws/connections/${conn.body.id}/doctor`);
check("doctor ran in the discovery worker", doc.status === 200, `status ${doc.status}`);
check(
  "no AWS identity is reported as such",
  doc.body?.status === "failed" && doc.body.steps[0]?.name === "Base identity" && doc.body.steps[0]?.state === "fail",
  doc.body?.steps?.[0]?.detail?.slice(0, 80),
);
const after = (await call("GET", `/aws/connections/${conn.body.id}`)).body;
check(
  "a failed doctor starts no discovery",
  after.connection.status === "failed" && after.connection.resources === 0 && after.coverage.length === 0,
);
const explorer = (await call("GET", "/aws/resources")).body;
check("Explorer lists nothing it didn't read", explorer.total === 0 && explorer.oldestRead === null);
const mon = (await call("GET", "/aws/monitoring")).body;
check(
  "Monitoring shows nothing healthy without evidence",
  mon.connections === 1 && mon.instances.length === 0 && mon.counts.healthy === 0,
);

// 6. Operations wiring (Phase 3): API → Temporal → operations worker. Still no AWS identity, so every request must end
//    honestly (failed at the read before acting, nothing sent), and the kill switch must hold a request durably, even
//    across a killed operations worker.
const db = (sql) =>
  compose("exec", "-T", "db", "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "opsx_admin", "-d", "opsx", "-tAc", sql);
const me = (await call("GET", "/auth/me")).body;
await call("POST", "/role-bindings", { userId: me.user.id, role: "engineer", tenantId: a.id }); // admin ≠ operator unless bound (D9)
await call("POST", "/role-bindings", { userId: me.user.id, role: "security_admin", tenantId: null });
check(
  "operation policy added by a Security Admin",
  (await call("POST", "/operations/policies", { tenantId: a.id, effect: "allow", note: "smoke: lab changes" }))
    .status === 201,
);
// Fixtures (labelled): the Operator role marked as checked, and a preview as the operations worker stores it after a read.
db(`UPDATE aws_connections SET operator_tiers = '{routine}' WHERE id = '${conn.body.id}'`);
const seedPreview = () =>
  db(
    `INSERT INTO operation_previews (org_id, tenant_id, connection_id, region, resource_type, resource_id, resource_name, action, input, live,
       state_hash, plan, risk, environment, environment_reason, previewed_by)
     VALUES ('${me.organization.id}', '${a.id}', '${conn.body.id}', 'eu-north-1', 'ec2_instance', 'i-0smoke', 'smoke', 'ec2.stop', '{}',
       '{"state":"running","tags":{"Environment":"lab"}}', 'fixture', '{"changes":[],"warnings":[],"cost":""}', 'medium', 'non_production',
       'fixture', '${me.user.id}') RETURNING id`,
  )
    .trim()
    .split("\n")[0];
const finalOp = (id) =>
  waitFor(
    `operation ${id} to finish`,
    async () => {
      const o = (await call("GET", `/operations/${id}`)).body;
      return ["succeeded", "failed", "unknown", "rejected", "expired", "cancelled"].includes(o.status) ? o : null;
    },
    120_000,
  );

const op1 = await call("POST", "/operations", { previewId: seedPreview(), idempotencyKey: "smoke-op-1" });
check(
  "change request accepted (202, not done)",
  op1.status === 202 && op1.body.status === "ready",
  `${op1.status} ${op1.body?.status}`,
);
const o1 = await finalOp(op1.body.id);
check(
  "without AWS access it fails at the read before acting",
  o1.status === "failed" && /Couldn't read the resource/.test(o1.error ?? ""),
  o1.error?.slice(0, 90),
);
check("nothing was sent to AWS", !o1.steps.some((s) => s.name === "sending") && o1.sent_at === null);
check("its lock is released", db("SELECT count(*) FROM resource_locks").trim() === "0");

await call("PUT", "/operations/kill-switch", { paused: true, reason: "smoke drill" });
const op2 = await call("POST", "/operations", { previewId: seedPreview(), idempotencyKey: "smoke-op-2" });
await waitFor(
  "operation paused by the kill switch",
  async () => (await call("GET", `/operations/${op2.body.id}`)).body.status === "paused",
  60_000,
);
check("the kill switch holds a request before anything is sent", true);
compose("kill", "worker-operations");
await sleep(5000);
check(
  "still paused while no operations worker exists",
  (await call("GET", `/operations/${op2.body.id}`)).body.status === "paused",
);
compose("up", "-d", "worker-operations");
await call("PUT", "/operations/kill-switch", { paused: false });
const o2 = await finalOp(op2.body.id);
check(
  "after resume it continues from where it waited (new worker)",
  o2.status === "failed" && o2.steps.some((s) => s.name === "paused"),
  o2.steps.map((s) => s.name).join(","),
);
check("and still sent nothing", !o2.steps.some((s) => s.name === "sending"));

// 7. Tampering directly in the database is detected
db("ALTER TABLE activity_events DISABLE TRIGGER activity_events_append_only");
db(
  `UPDATE activity_events SET outcome = 'failed' WHERE id = (SELECT min(id) FROM activity_events WHERE tenant_id = '${b.id}')`,
);
db("ALTER TABLE activity_events ENABLE TRIGGER activity_events_append_only");
const id2 = await runVerification("");
const tampered = await waitFor(
  "tamper run",
  async () => {
    const r = await run(id2);
    return r.status !== "running" ? r : null;
  },
  120_000,
);
check("tampered chain detected", tampered.broken_chains === 1, `broken ${tampered.broken_chains}`);
check(
  "the broken chain is Cedar's",
  tampered.result.some((x) => x.tenantId === b.id),
);

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll smoke checks passed.");
process.exit(failures ? 1 : 0);
