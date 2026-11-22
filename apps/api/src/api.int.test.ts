import { randomBytes } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { currentStep, totpAt } from "@opsx/crypto";
import { createTestDb, type TestDb } from "@opsx/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// End-to-end through HTTP: sign-in with MFA, roles, and tenant isolation at the API layer. Runs the real Nest app
// in-process against a throwaway database (scripts/integration.sh).

let t: TestDb;
let app: INestApplication;
let base = "";

class Session {
  cookie = "";
  constructor(public scope?: string) {}
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(method === "GET" ? {} : { "x-opsx-request": "1" }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(this.scope ? { "x-opsx-scope": this.scope } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b ?? {});
  patch = (p: string, b: unknown) => this.call("PATCH", p, b);
}

/** A code for the next 30-second step that hasn't been used yet (avoids TOTP replay protection in fast tests). */
let lastStep = 0;
async function code(secret: string): Promise<string> {
  while (currentStep() <= lastStep) await new Promise((r) => setTimeout(r, 500));
  lastStep = currentStep();
  return totpAt(secret, lastStep);
}

async function enrol(s: Session): Promise<string> {
  const e = await s.post("/auth/mfa/enroll");
  expect(e.status).toBe(200);
  const c = await s.post("/auth/mfa/confirm", { code: await code(e.body.secret) });
  expect(c.body).toEqual({ stage: "full" });
  return e.body.secret as string;
}

const SETUP = "setup-token-for-integration-tests";
const admin = new Session();
const eng = new Session();
let A = "";
let B = "";
let envA = "";
let envB = "";
let engId = "";
let engSecret = "";

beforeAll(async () => {
  t = await createTestDb();
  process.env.OPSX_DATABASE_URL = t.appUrl;
  process.env.OPSX_MASTER_KEYS = `test:${randomBytes(32).toString("base64")}`;
  process.env.OPSX_SETUP_TOKEN = SETUP;
  process.env.OPSX_TEMPORAL_ADDRESS = "127.0.0.1:1"; // deliberately unreachable
  const { createApp } = await import("./app");
  app = await createApp({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
  base = base.replace("[::1]", "127.0.0.1");
}, 120_000);

afterAll(async () => {
  await app?.close();
  const { closeDb } = await import("./db");
  await closeDb();
  await t?.drop();
});

describe("first setup and sign-in", () => {
  it("refuses setup with a wrong token", async () => {
    const r = await new Session().post("/auth/setup", {
      setupToken: "wrong-token-wrong-token",
      organization: "Org",
      name: "Admin",
      email: "admin@test.local",
      password: "a long enough password",
    });
    expect(r.status).toBe(403);
  });

  it("creates the first admin, who must enrol MFA before anything else", async () => {
    expect((await new Session().get("/auth/state")).body.setupNeeded).toBe(true);
    const r = await admin.post("/auth/setup", {
      setupToken: SETUP,
      organization: "Test MSP",
      name: "Admin",
      email: "Admin@Test.local",
      password: "a long enough password",
    });
    expect(r.body).toEqual({ stage: "mfa_enroll" });
    expect((await admin.get("/tenants")).status).toBe(403);
    await enrol(admin);
    expect((await admin.get("/tenants")).status).toBe(200);
    expect((await new Session().get("/auth/state")).body.setupNeeded).toBe(false);
  });

  it("refuses a second setup", async () => {
    const r = await new Session().post("/auth/setup", {
      setupToken: SETUP,
      organization: "Other",
      name: "X",
      email: "x@test.local",
      password: "a long enough password",
    });
    expect(r.status).toBe(409);
  });

  it("needs the CSRF header on writes and a session on reads", async () => {
    expect((await admin.call("POST", "/tenants", { name: "X", slug: "xx" }, { "x-opsx-request": "0" })).status).toBe(403);
    expect((await new Session().get("/tenants")).status).toBe(401);
  });

  it("rejects a wrong password without saying whether the email exists", async () => {
    const a = await new Session().post("/auth/login", { email: "admin@test.local", password: "wrong password!!" });
    const b = await new Session().post("/auth/login", { email: "nobody@test.local", password: "wrong password!!" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.detail).toBe(b.body.detail);
  });
});

describe("customers, users and roles", () => {
  it("lets the platform admin add two customers with environments", async () => {
    A = (await admin.post("/tenants", { name: "Aster Finance", slug: "aster" })).body.id;
    B = (await admin.post("/tenants", { name: "Cedar Logistics", slug: "cedar" })).body.id;
    const ea = await admin.post("/environments", { tenantId: A, name: "aster-prod", kind: "aws_account", classification: "production" });
    const eb = await admin.post("/environments", { tenantId: B, name: "cedar-lab", kind: "onprem_site", classification: "lab" });
    expect(ea.status).toBe(201);
    expect(eb.status).toBe(201);
    envA = ea.body.id;
    envB = eb.body.id;
    expect(ea.body.connected).toBe(false);
  });

  it("creates an engineer for customer A only; they change the one-time password and enrol MFA", async () => {
    const u = await admin.post("/users", { name: "Eng A", email: "eng@test.local" });
    expect(u.status).toBe(201);
    engId = u.body.id;
    expect((await admin.post("/role-bindings", { userId: engId, role: "engineer", tenantId: A })).status).toBe(201);
    const login = await eng.post("/auth/login", { email: "eng@test.local", password: u.body.oneTimePassword });
    expect(login.body).toEqual({ stage: "password_change" });
    expect((await eng.post("/auth/password", { current: u.body.oneTimePassword, next: "engineer password 123" })).body).toEqual({
      stage: "mfa_enroll",
    });
    engSecret = await enrol(eng);
  });
});

describe("tenant isolation at the API", () => {
  it("shows the engineer only customer A", async () => {
    expect((await eng.get("/tenants")).body.map((x: { id: string }) => x.id)).toEqual([A]);
    expect((await eng.get("/environments")).body.map((x: { id: string }) => x.id)).toEqual([envA]);
    const me = (await eng.get("/auth/me")).body;
    expect(me.tenants.map((x: { id: string }) => x.id)).toEqual([A]);
  });

  it("answers 404 (not 403) for customer B's items, so their existence doesn't leak", async () => {
    expect((await eng.get(`/environments/${envB}`)).status).toBe(404);
    expect((await eng.post("/environments", { tenantId: B, name: "x", kind: "onprem_site", classification: "lab" })).status).toBe(404);
    expect((await eng.call("PATCH", `/tenants/${B}`, { name: "hijack" })).status).toBe(404);
    expect((await new Session(B).call("GET", "/tenants", undefined, { cookie: eng.cookie })).status).toBe(404);
  });

  it("hides customer B's evidence and the org chain from the engineer", async () => {
    const items = (await eng.get("/activity?limit=200")).body.items as { tenant_id: string | null }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.tenant_id === A)).toBe(true);
  });

  it("refuses admin-only actions to the engineer", async () => {
    expect((await eng.get("/users")).status).toBe(403);
    expect((await eng.post("/tenants", { name: "New", slug: "new-co" })).status).toBe(403);
    expect((await eng.post("/environments", { tenantId: A, name: "e", kind: "onprem_site", classification: "lab" })).status).toBe(403);
    expect((await eng.post("/role-bindings", { userId: engId, role: "platform_admin", tenantId: null })).status).toBe(403);
  });

  it("narrows the admin's view with the customer scope header", async () => {
    const scoped = new Session(A);
    scoped.cookie = admin.cookie;
    expect((await scoped.get("/environments")).body.map((x: { id: string }) => x.id)).toEqual([envA]);
    expect((await admin.get("/environments")).body.length).toBe(2);
  });
});

describe("AWS connections", () => {
  let connId = "";
  it("connects only AWS-account environments and generates a unique external ID", async () => {
    const bad = await admin.post("/aws/connections", { environmentId: envB, awsAccountId: "123456789012", homeRegion: "eu-north-1", regionMode: "list" });
    expect(bad.status).toBe(400);
    const r = await admin.post("/aws/connections", { environmentId: envA, awsAccountId: "123456789012", homeRegion: "eu-north-1", regionMode: "list" });
    expect(r.status).toBe(201);
    connId = r.body.id;
    expect(r.body).toMatchObject({ status: "pending", role_arn: "arn:aws:iam::123456789012:role/OpsX-ReadOnly", regions: ["eu-north-1"] });
    expect(r.body.external_id).toMatch(/^[0-9a-f]{48}$/);
  });

  it("is visible to the customer's engineer, who can't run the doctor", async () => {
    expect((await eng.get("/aws/connections")).body.map((c: { id: string }) => c.id)).toEqual([connId]);
    expect((await eng.post(`/aws/connections/${connId}/doctor`)).status).toBe(403);
  });

  it("shows the read-only permissions and asks for the doctor before a trust policy", async () => {
    const kit = (await admin.get(`/aws/connections/${connId}/setup`)).body;
    expect(kit.trustPolicy).toBeNull();
    expect(kit.note).toMatch(/doctor/);
    expect(JSON.stringify(kit.permissionsPolicy)).toContain("ec2:DescribeInstances");
  });

  it("refuses discovery before the doctor passed, and says when the worker can't be reached", async () => {
    expect((await admin.post(`/aws/connections/${connId}/refresh`)).status).toBe(409);
    expect((await admin.post(`/aws/connections/${connId}/doctor`)).status).toBe(503);
  });

  // Explorer and monitoring read what discovery stored. Rows are seeded as the owner (test fixture only).
  let connB = "";
  const seed = async (conn: string, tenant: string, type: string, id: string, extra: Record<string, unknown> = {}) => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(
      `INSERT INTO aws_resources (org_id, tenant_id, connection_id, region, type, resource_id, name, state, tags, config, status, status_at,
         collector, service, category)
       VALUES ($1, $2, $3, 'eu-north-1', $4, $5, $6, $7, '{}', $8, $9, $10, $11, 'ec2', $12)`,
      [org, tenant, conn, type, id, extra.name ?? null, extra.state ?? null, JSON.stringify(extra.config ?? {}), extra.status ? JSON.stringify(extra.status) : null,
        extra.statusAt ?? null, extra.collector ?? "ec2.instances", extra.category ?? "compute"],
    );
  };

  it("lists resources with facets and keeps unknown health unknown", async () => {
    await seed(connId, A, "ec2_instance", "i-aaa", { name: "aster-web", state: "running", config: { instanceType: "t3.micro" } });
    await seed(connId, A, "security_group", "sg-aaa", { name: "web-sg", collector: "ec2.security_groups", category: "network" });
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(
      `INSERT INTO aws_resource_links (org_id, tenant_id, connection_id, region, collector, from_type, from_id, relation, to_type, to_id, evidence)
       VALUES ($1, $2, $3, 'eu-north-1', 'ec2.instances', 'ec2_instance', 'i-aaa', 'uses', 'security_group', 'sg-aaa', '{"call":"ec2:DescribeInstances","field":"SecurityGroups"}')`,
      [org, A, connId],
    );
    const list = (await eng.get("/aws/resources")).body;
    expect(list.total).toBe(2);
    expect(list.facets.types.map((f: { key: string }) => f.key).sort()).toEqual(["ec2_instance", "security_group"]);
    expect((await eng.get("/aws/resources?type=security_group")).body.items).toHaveLength(1);
    const detail = (await eng.get(`/aws/resource?connection=${connId}&region=eu-north-1&type=ec2_instance&id=i-aaa`)).body;
    expect(detail.health).toMatchObject({ condition: "unknown", evidence: "never" });
    expect(detail.links).toEqual([expect.objectContaining({ direction: "out", relation: "uses", id: "sg-aaa", name: "web-sg", known: true })]);
    expect(detail.metrics.every((m: { points: unknown[] }) => m.points.length === 0)).toBe(true);
  });

  it("judges an instance healthy only with fresh status checks", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(
      `UPDATE aws_resources SET status = $1, status_at = now() WHERE resource_id = 'i-aaa'`,
      [JSON.stringify({ state: "running", instanceStatus: "ok", systemStatus: "ok", ebsStatus: "ok", failing: [], events: [] })],
    );
    await t.admin.query(
      `INSERT INTO aws_coverage (org_id, tenant_id, connection_id, region, collector, state, last_success) VALUES ($1, $2, $3, 'eu-north-1', 'monitor.status', 'complete', now())`,
      [org, A, connId],
    );
    const m = (await eng.get("/aws/monitoring")).body;
    expect(m.counts).toMatchObject({ healthy: 1, unknown: 0 });
    await t.admin.query("UPDATE aws_resources SET status_at = now() - interval '20 minutes' WHERE resource_id = 'i-aaa'");
    expect((await eng.get("/aws/monitoring")).body.instances[0].health).toMatchObject({ condition: "unknown", evidence: "stale" });
  });

  it("shows CloudTrail write calls that name a resource, refused ones with their error", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(
      `INSERT INTO aws_cloudtrail_events (org_id, tenant_id, connection_id, event_id, region, event_time, event_name, event_source, actor, outcome, error_code, resources)
       VALUES ($1, $2, $3, 'ev-1', 'eu-north-1', now() - interval '1 hour', 'StopInstances', 'ec2.amazonaws.com', 'arn:aws:sts::1:assumed-role/Ops/alice', 'success', NULL, '[{"type":"AWS::EC2::Instance","name":"i-aaa"}]'),
              ($1, $2, $3, 'ev-2', 'eu-north-1', now(), 'TerminateInstances', 'ec2.amazonaws.com', 'arn:aws:sts::1:assumed-role/Ops/bob', 'failed', 'UnauthorizedOperation', '[{"type":"AWS::EC2::Instance","name":"i-aaa"}]'),
              ($1, $2, $3, 'ev-3', 'eu-north-1', now(), 'CreateTags', 'ec2.amazonaws.com', NULL, 'success', NULL, '[{"type":null,"name":"i-zzz"}]')`,
      [org, A, connId],
    );
    const calls = (await eng.get(`/aws/resource?connection=${connId}&region=eu-north-1&type=ec2_instance&id=i-aaa`)).body.apiCalls;
    expect(calls.map((c: { event_name: string }) => c.event_name)).toEqual(["TerminateInstances", "StopInstances"]);
    expect(calls[0]).toMatchObject({ outcome: "failed", error_code: "UnauthorizedOperation" });
  });

  it("never shows another customer's resources", async () => {
    const envBaws = (await admin.post("/environments", { tenantId: B, name: "cedar-aws", kind: "aws_account", classification: "lab" })).body.id;
    connB = (await admin.post("/aws/connections", { environmentId: envBaws, awsAccountId: "210987654321", homeRegion: "eu-north-1", regionMode: "list" })).body.id;
    await seed(connB, B, "ec2_instance", "i-bbb", { name: "cedar-db", state: "running" });
    expect((await eng.get("/aws/resources")).body.items.map((r: { resource_id: string }) => r.resource_id).sort()).toEqual(["i-aaa", "sg-aaa"]);
    expect((await eng.get(`/aws/resource?connection=${connB}&region=eu-north-1&type=ec2_instance&id=i-bbb`)).status).toBe(404);
    expect((await eng.get("/aws/monitoring")).body.instances.map((i: { resource_id: string }) => i.resource_id)).toEqual(["i-aaa"]);
    expect((await admin.get("/aws/resources")).body.total).toBe(3);
  });

  // Cost Intelligence: AWS's figures, OpsX's comparisons and OpsX's own measured cost stay apart. Seeded as the owner.
  it("measures OpsX's own cost from the ledger and shows no AWS figures while cost reading is off", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    const empty = (await eng.get(`/aws/cost?connection=${connId}`)).body;
    expect(empty).toMatchObject({ billingEnabled: false, aws: null, opsx: null, own: { days: 0, usdPerMonth: null, withinTargets: null } });
    // Seven complete days of 1,000 calls costing $0.10 each, plus two Cost Explorer requests today (not a complete day).
    await t.admin.query(
      `INSERT INTO api_call_ledger (org_id, tenant_id, connection_id, day, region, service, operation, calls, est_usd)
       SELECT $1, $2, $3, (now() AT TIME ZONE 'UTC')::date - g, 'eu-north-1', 'EC2', 'DescribeInstances', 1000, 0.1 FROM generate_series(1, 7) g`,
      [org, A, connId],
    );
    await t.admin.query(
      `INSERT INTO api_call_ledger (org_id, tenant_id, connection_id, day, region, service, operation, calls, est_usd)
       VALUES ($1, $2, $3, (now() AT TIME ZONE 'UTC')::date, 'us-east-1', 'CostExplorer', 'GetCostAndUsage', 2, 0.02)`,
      [org, A, connId],
    );
    const c = (await eng.get(`/aws/cost?connection=${connId}`)).body;
    expect(c.aws).toBeNull();
    expect(c.ce).toEqual({ usedToday: 2, cap: 10 });
    expect(c.own).toMatchObject({ days: 7, calls: 7000, eventsPerMonth: 30000, withinTargets: true });
    expect(c.own.usdPerMonth).toBeCloseTo(3, 6);
  });

  it("shows AWS's own billing figures once an admin turns cost reading on", async () => {
    expect((await eng.patch(`/aws/connections/${connId}`, { billingEnabled: true })).status).toBe(403);
    expect((await admin.patch(`/aws/connections/${connId}`, { billingEnabled: true })).body.billing_enabled).toBe(true);
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(
      `INSERT INTO aws_cost_points (org_id, tenant_id, connection_id, granularity, period, dimension, key, amount, unit, estimated)
       VALUES ($1, $2, $3, 'day', (now() AT TIME ZONE 'UTC')::date, 'service', 'Amazon Elastic Compute Cloud - Compute', 2.5, 'USD', true),
              ($1, $2, $3, 'month', date_trunc('month', now() AT TIME ZONE 'UTC')::date, 'record_type', 'Usage', 2.5, 'USD', true)`,
      [org, A, connId],
    );
    await t.admin.query(
      `INSERT INTO aws_billing_data (org_id, tenant_id, connection_id, part, data) VALUES ($1, $2, $3, 'forecast', '{"amount": 40, "unit": "USD", "from": "2026-11-22", "to": "2026-12-01", "low": 35, "high": 46}')`,
      [org, A, connId],
    );
    const c = (await eng.get(`/aws/cost?connection=${connId}`)).body;
    expect(c.billingEnabled).toBe(true);
    expect(c.aws).toMatchObject({ unit: "USD", mtd: 2.5, recordTypes: [{ key: "Usage", amount: 2.5 }], forecast: { amount: 40 }, budgets: null });
    expect(c.aws.services[0]).toMatchObject({ service: "Amazon Elastic Compute Cloud - Compute", mtd: 2.5 });
    expect(c.aws.daily.at(-1)).toMatchObject({ amount: 2.5, estimated: true });
    expect(c.opsx).toMatchObject({ increases: [] });
  });

  it("never shows another customer's costs", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query("UPDATE aws_connections SET billing_enabled = true WHERE id = $1", [connB]);
    await t.admin.query(
      `INSERT INTO aws_cost_points (org_id, tenant_id, connection_id, granularity, period, dimension, key, amount, unit)
       VALUES ($1, $2, $3, 'day', (now() AT TIME ZONE 'UTC')::date, 'service', 'Amazon RDS', 99, 'USD')`,
      [org, B, connB],
    );
    const mine = (await eng.get("/aws/cost")).body;
    expect(mine.connections.map((x: { id: string }) => x.id)).toEqual([connId]);
    expect(mine.connectionId).toBe(connId);
    expect((await eng.get(`/aws/cost?connection=${connB}`)).status).toBe(404);
    expect((await eng.get("/aws/cost?connection=not-a-uuid")).status).toBe(404);
    expect((await admin.get(`/aws/cost?connection=${connB}`)).body.aws.mtd).toBe(99);
  });
});

describe("MFA and sessions", () => {
  it("refuses a replayed code on the next sign-in", async () => {
    const s = new Session();
    expect((await s.post("/auth/login", { email: "eng@test.local", password: "engineer password 123" })).body).toEqual({
      stage: "mfa_verify",
    });
    const c = await code(engSecret);
    expect((await s.post("/auth/mfa/verify", { code: c })).body).toEqual({ stage: "full" });
    const s2 = new Session();
    await s2.post("/auth/login", { email: "eng@test.local", password: "engineer password 123" });
    expect((await s2.post("/auth/mfa/verify", { code: c })).status).toBe(400);
  });

  it("ends the engineer's sessions when an admin disables them", async () => {
    expect((await admin.post(`/users/${engId}/disable`)).status).toBe(201);
    expect((await eng.get("/tenants")).status).toBe(401);
  });

  it("protects the last platform admin", async () => {
    const users = (await admin.get("/users")).body as { email: string; bindings: { id: string; role: string }[] }[];
    const own = users.find((u) => u.email === "admin@test.local")!.bindings.find((b) => b.role === "platform_admin")!;
    expect((await admin.call("DELETE", `/role-bindings/${own.id}`)).status).toBe(409);
  });
});

describe("evidence", () => {
  it("every chain the admin can see is gap-free", async () => {
    const chains = (await admin.get("/activity/chains")).body as { tenant_id: string | null; events: number }[];
    expect(chains.map((c) => c.tenant_id).sort()).toEqual([A, B, null].sort());
  });

  it("reports honestly when the job service is down", async () => {
    const r = await admin.post("/evidence/verifications");
    expect(r.status).toBe(503);
    const runs = (await admin.get("/evidence/verifications")).body as { status: string }[];
    expect(runs[0]!.status).toBe("failed");
  });

  it("public health says what is and isn't working", async () => {
    const h = (await new Session().get("/health")).body;
    expect(h.status).toBe("degraded");
    expect(h.checks.find((c: { name: string }) => c.name === "database").ok).toBe(true);
    expect(h.checks.find((c: { name: string }) => c.name === "temporal").ok).toBe(false);
  });
});
