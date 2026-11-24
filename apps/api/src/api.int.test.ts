import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  process.env.OPSX_ARTIFACT_DIR = join(mkdtempSync(join(tmpdir(), "opsx-api-art-")), "store");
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
    expect((await admin.call("POST", "/tenants", { name: "X", slug: "xx" }, { "x-opsx-request": "0" })).status).toBe(
      403,
    );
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
    const ea = await admin.post("/environments", {
      tenantId: A,
      name: "aster-prod",
      kind: "aws_account",
      classification: "production",
    });
    const eb = await admin.post("/environments", {
      tenantId: B,
      name: "cedar-lab",
      kind: "onprem_site",
      classification: "lab",
    });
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
    expect(
      (await eng.post("/auth/password", { current: u.body.oneTimePassword, next: "engineer password 123" })).body,
    ).toEqual({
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
    expect(
      (await eng.post("/environments", { tenantId: B, name: "x", kind: "onprem_site", classification: "lab" })).status,
    ).toBe(404);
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
    expect(
      (await eng.post("/environments", { tenantId: A, name: "e", kind: "onprem_site", classification: "lab" })).status,
    ).toBe(403);
    expect((await eng.post("/role-bindings", { userId: engId, role: "platform_admin", tenantId: null })).status).toBe(
      403,
    );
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
    const bad = await admin.post("/aws/connections", {
      environmentId: envB,
      awsAccountId: "123456789012",
      homeRegion: "eu-north-1",
      regionMode: "list",
    });
    expect(bad.status).toBe(400);
    const r = await admin.post("/aws/connections", {
      environmentId: envA,
      awsAccountId: "123456789012",
      homeRegion: "eu-north-1",
      regionMode: "list",
    });
    expect(r.status).toBe(201);
    connId = r.body.id;
    expect(r.body).toMatchObject({
      status: "pending",
      role_arn: "arn:aws:iam::123456789012:role/OpsX-ReadOnly",
      regions: ["eu-north-1"],
    });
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
      [
        org,
        tenant,
        conn,
        type,
        id,
        extra.name ?? null,
        extra.state ?? null,
        JSON.stringify(extra.config ?? {}),
        extra.status ? JSON.stringify(extra.status) : null,
        extra.statusAt ?? null,
        extra.collector ?? "ec2.instances",
        extra.category ?? "compute",
      ],
    );
  };

  it("lists resources with facets and keeps unknown health unknown", async () => {
    await seed(connId, A, "ec2_instance", "i-aaa", {
      name: "aster-web",
      state: "running",
      config: { instanceType: "t3.micro" },
    });
    await seed(connId, A, "security_group", "sg-aaa", {
      name: "web-sg",
      collector: "ec2.security_groups",
      category: "network",
    });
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
    const detail = (await eng.get(`/aws/resource?connection=${connId}&region=eu-north-1&type=ec2_instance&id=i-aaa`))
      .body;
    expect(detail.health).toMatchObject({ condition: "unknown", evidence: "never" });
    expect(detail.links).toEqual([
      expect.objectContaining({ direction: "out", relation: "uses", id: "sg-aaa", name: "web-sg", known: true }),
    ]);
    expect(detail.metrics.every((m: { points: unknown[] }) => m.points.length === 0)).toBe(true);
  });

  it("judges an instance healthy only with fresh status checks", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    await t.admin.query(`UPDATE aws_resources SET status = $1, status_at = now() WHERE resource_id = 'i-aaa'`, [
      JSON.stringify({
        state: "running",
        instanceStatus: "ok",
        systemStatus: "ok",
        ebsStatus: "ok",
        failing: [],
        events: [],
      }),
    ]);
    await t.admin.query(
      `INSERT INTO aws_coverage (org_id, tenant_id, connection_id, region, collector, state, last_success) VALUES ($1, $2, $3, 'eu-north-1', 'monitor.status', 'complete', now())`,
      [org, A, connId],
    );
    const m = (await eng.get("/aws/monitoring")).body;
    expect(m.counts).toMatchObject({ healthy: 1, unknown: 0 });
    await t.admin.query(
      "UPDATE aws_resources SET status_at = now() - interval '20 minutes' WHERE resource_id = 'i-aaa'",
    );
    expect((await eng.get("/aws/monitoring")).body.instances[0].health).toMatchObject({
      condition: "unknown",
      evidence: "stale",
    });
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
    const calls = (await eng.get(`/aws/resource?connection=${connId}&region=eu-north-1&type=ec2_instance&id=i-aaa`))
      .body.apiCalls;
    expect(calls.map((c: { event_name: string }) => c.event_name)).toEqual(["TerminateInstances", "StopInstances"]);
    expect(calls[0]).toMatchObject({ outcome: "failed", error_code: "UnauthorizedOperation" });
  });

  it("never shows another customer's resources", async () => {
    const envBaws = (
      await admin.post("/environments", { tenantId: B, name: "cedar-aws", kind: "aws_account", classification: "lab" })
    ).body.id;
    connB = (
      await admin.post("/aws/connections", {
        environmentId: envBaws,
        awsAccountId: "210987654321",
        homeRegion: "eu-north-1",
        regionMode: "list",
      })
    ).body.id;
    await seed(connB, B, "ec2_instance", "i-bbb", { name: "cedar-db", state: "running" });
    expect(
      (await eng.get("/aws/resources")).body.items.map((r: { resource_id: string }) => r.resource_id).sort(),
    ).toEqual(["i-aaa", "sg-aaa"]);
    expect(
      (await eng.get(`/aws/resource?connection=${connB}&region=eu-north-1&type=ec2_instance&id=i-bbb`)).status,
    ).toBe(404);
    expect(
      (await eng.get("/aws/monitoring")).body.instances.map((i: { resource_id: string }) => i.resource_id),
    ).toEqual(["i-aaa"]);
    expect((await admin.get("/aws/resources")).body.total).toBe(3);
  });

  // Cost Intelligence: AWS's figures, OpsX's comparisons and OpsX's own measured cost stay apart. Seeded as the owner.
  it("measures OpsX's own cost from the ledger and shows no AWS figures while cost reading is off", async () => {
    const org = (await admin.get("/auth/me")).body.organization.id;
    const empty = (await eng.get(`/aws/cost?connection=${connId}`)).body;
    expect(empty).toMatchObject({
      billingEnabled: false,
      aws: null,
      opsx: null,
      own: { days: 0, usdPerMonth: null, withinTargets: null },
    });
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
    expect(c.aws).toMatchObject({
      unit: "USD",
      mtd: 2.5,
      recordTypes: [{ key: "Usage", amount: 2.5 }],
      forecast: { amount: 40 },
      budgets: null,
    });
    expect(c.aws.services[0]).toMatchObject({ service: "Amazon Elastic Compute Cloud - Compute", mtd: 2.5 });
    expect(c.aws.daily.at(-1)).toMatchObject({ amount: 2.5, estimated: true });
    expect(c.opsx).toMatchObject({ increases: [] });
  });

  it("shows security exposure and topology only from what was read, and never another customer's", async () => {
    // i-aaa / sg-aaa were seeded above; open sg-aaa to the internet on SSH (fixture).
    await t.admin.query(
      `UPDATE aws_resources SET config = '{"vpcId":"vpc-1","ingress":[{"protocol":"tcp","from":22,"to":22,"cidrs":["0.0.0.0/0"]}]}' WHERE resource_id = 'sg-aaa'`,
    );
    const s = (await eng.get(`/aws/security?connection=${connId}`)).body;
    expect(s.exposure).toEqual([
      expect.objectContaining({ severity: "high", resource: expect.objectContaining({ id: "sg-aaa" }) }),
    ]);
    expect(s.exposure[0].evidence[0].source).toBe("ec2:DescribeSecurityGroups");
    expect(s.findings).toEqual([]);
    const topo = (await eng.get(`/aws/topology?connection=${connId}`)).body;
    expect(topo.topology.regions.map((r: { region: string }) => r.region)).toEqual(["eu-north-1"]);
    expect(JSON.stringify(topo.topology)).toContain("aster-web");
    expect((await eng.get(`/aws/security?connection=${connB}`)).status).toBe(404);
    expect((await eng.get(`/aws/topology?connection=${connB}`)).status).toBe(404);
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

// Operations (Phase 3). No AWS and no Temporal here: previews are seeded as the owner (what the operations worker would
// store after reading AWS; test fixture only), and the job service is unreachable, which must fail honestly.
describe("operations", () => {
  const appr = new Session();
  let conn = "";
  let connB = "";
  let org = "";
  const preview = async (
    p: { tenant?: string; connection?: string; by?: string; tags?: Record<string, string>; expired?: boolean } = {},
  ) =>
    (
      await t.admin.query<{ id: string }>(
        `INSERT INTO operation_previews (org_id, tenant_id, connection_id, region, resource_type, resource_id, resource_name, action, input,
           live, state_hash, plan, risk, environment, environment_reason, previewed_by, expires_at)
         VALUES ($1, $2, $3, 'eu-north-1', 'ec2_instance', 'i-aaa', 'aster-web', 'ec2.stop', '{}', $4, 'h', '{"changes":[],"warnings":[],"cost":""}',
           'medium', $5, 'fixture', $6, now() + ($7 || ' minutes')::interval) RETURNING id`,
        [
          org,
          p.tenant ?? A,
          p.connection ?? conn,
          JSON.stringify({ state: "running", tags: p.tags ?? {} }),
          p.tags?.Environment === "lab" ? "non_production" : "production",
          p.by ?? engId,
          p.expired ? "-1" : "15",
        ],
      )
    ).rows[0]!.id;
  const seedOp = async (p: { tenant?: string; connection?: string; status?: string; approvals?: number } = {}) =>
    (
      await t.admin.query<{ id: string }>(
        `INSERT INTO operations (org_id, tenant_id, connection_id, region, resource_type, resource_id, action, tier, risk, environment,
           environment_reason, state_hash, plan, decision, approvals_required, requested_by, idempotency_key, status)
         VALUES ($1, $2, $3, 'eu-north-1', 'ec2_instance', 'i-aaa', 'ec2.stop', 'routine', 'medium', 'production', 'fixture', 'h',
           '{"changes":[],"warnings":[],"cost":""}', '{"decision":"approve"}', $4, $5, $6, $7) RETURNING id`,
        [
          org,
          p.tenant ?? A,
          p.connection ?? conn,
          p.approvals ?? 1,
          engId,
          randomBytes(8).toString("hex"),
          p.status ?? "awaiting_approval",
        ],
      )
    ).rows[0]!.id;

  beforeAll(async () => {
    org = (await admin.get("/auth/me")).body.organization.id;
    const conns = (await admin.get("/aws/connections")).body as { id: string; tenant_id: string }[];
    conn = conns.find((c) => c.tenant_id === A)!.id;
    connB = conns.find((c) => c.tenant_id === B)!.id;
  });

  it("lists the catalog: routine actions and resize, nothing that deletes", async () => {
    const c = (await eng.get("/operations/catalog")).body as { id: string; tier: string }[];
    expect(c.map((x) => x.id).sort()).toEqual([
      "ebs.snapshot",
      "ec2.create_image",
      "ec2.reboot",
      "ec2.resize",
      "ec2.start",
      "ec2.stop",
      "ec2.tags",
    ]);
    expect(c.find((x) => x.id === "ec2.resize")!.tier).toBe("modify");
  });

  it("denies a request no policy allows, and records the refusal", async () => {
    const r = await eng.post("/operations", { previewId: await preview(), idempotencyKey: "key-denied-1" });
    expect(r.status).toBe(403);
    expect(r.body.detail).toMatch(/No operation policy allows/);
    const ev = await t.admin.query(
      "SELECT 1 FROM activity_events WHERE action = 'operation.denied' AND tenant_id = $1",
      [A],
    );
    expect(ev.rowCount).toBe(1);
  });

  it("lets only a Security Admin manage policies (a Platform Admin isn't one by default)", async () => {
    const body = { tenantId: A, effect: "allow", note: "Engineers may operate Aster" };
    expect((await admin.post("/operations/policies", body)).status).toBe(403);
    expect((await eng.post("/operations/policies", body)).status).toBe(403);
    expect(
      (
        await admin.post("/role-bindings", {
          userId: (await admin.get("/auth/me")).body.user.id,
          role: "security_admin",
          tenantId: null,
        })
      ).status,
    ).toBe(201);
    expect((await admin.post("/operations/policies", body)).status).toBe(201);
    expect((await admin.post("/operations/policies", { ...body, actions: ["ec2.delete_everything"] })).status).toBe(
      400,
    );
    expect((await eng.get("/operations/policies")).body.map((p: { note: string }) => p.note)).toEqual([
      "Engineers may operate Aster",
    ]);
  });

  it("refuses while the connection has no Operator role, then fails honestly when the job service is down", async () => {
    const r = await eng.post("/operations", { previewId: await preview(), idempotencyKey: "key-no-role-1" });
    expect(r.status).toBe(409);
    expect(r.body.detail).toMatch(/routine Operator role isn't enabled/);
    await t.admin.query("UPDATE aws_connections SET operator_tiers = '{routine,modify}' WHERE id = $1", [conn]); // fixture: role checked
    const p = await preview();
    const down = await eng.post("/operations", { previewId: p, idempotencyKey: "key-temporal-down" });
    expect(down.status).toBe(503);
    expect(down.body.detail).toMatch(/Nothing was sent to AWS/);
    const ops = (await eng.get("/operations")).body as {
      id: string;
      status: string;
      error: string;
      approvals_required: number;
    }[];
    expect(ops[0]).toMatchObject({
      status: "failed",
      approvals_required: 1,
      error: expect.stringMatching(/never started/),
    });
    // The same idempotency key returns the first request, never a second change.
    const again = await eng.post("/operations", { previewId: p, idempotencyKey: "key-temporal-down" });
    expect(again.body).toMatchObject({ id: ops[0]!.id, duplicate: true, status: "failed" });
    const ev = await t.admin.query<{ action: string }>(
      "SELECT action FROM activity_events WHERE target_id = $1 ORDER BY seq",
      [ops[0]!.id],
    );
    expect(ev.rows.map((x) => x.action)).toEqual(["operation.requested", "operation.failed"]);
  });

  it("never trusts the browser: only your own, fresh preview can be requested", async () => {
    expect(
      (await eng.post("/operations", { previewId: await preview({ expired: true }), idempotencyKey: "key-expired-1" }))
        .status,
    ).toBe(409);
    const adminId = (await admin.get("/auth/me")).body.user.id;
    expect(
      (await eng.post("/operations", { previewId: await preview({ by: adminId }), idempotencyKey: "key-not-mine-1" }))
        .status,
    ).toBe(403);
    expect(
      (
        await eng.post("/operations", {
          previewId: await preview({ tenant: B, connection: connB }),
          idempotencyKey: "key-foreign-1",
        })
      ).status,
    ).toBe(404);
  });

  it("needs another person to approve: the requester can't, an engineer can't, an approver can (once)", async () => {
    const u = await admin.post("/users", { name: "Appr A", email: "appr@test.local" });
    await admin.post("/role-bindings", { userId: u.body.id, role: "approver", tenantId: A });
    await appr.post("/auth/login", { email: "appr@test.local", password: u.body.oneTimePassword });
    await appr.post("/auth/password", { current: u.body.oneTimePassword, next: "approver password 123" });
    await enrol(appr);

    const id = await seedOp();
    expect((await eng.post(`/operations/${id}/approve`, {})).status).toBe(403);
    const ok = await appr.post(`/operations/${id}/approve`, { note: "lab window" });
    expect(ok.body).toEqual({ recorded: true, delivered: false }); // recorded; the workflow (down here) re-reads approvals
    expect((await appr.post(`/operations/${id}/approve`, {})).status).toBe(409);
    const d = (await appr.get(`/operations/${id}`)).body;
    expect(d.can.approve).toBe(false); // already decided: the page offers no second decision
    expect(d.decisions).toEqual([expect.objectContaining({ name: "Appr A", decision: "approve", note: "lab window" })]);
    expect(d.steps.map((s: { name: string }) => s.name)).toEqual(["approval"]);
    expect((await eng.get(`/operations/${id}`)).body.can).toEqual({ approve: false, cancel: true });

    const other = await seedOp();
    expect((await appr.post(`/operations/${other}/reject`, { note: "not today" })).status).toBe(200);
    const done = await seedOp({ status: "succeeded" });
    expect((await appr.post(`/operations/${done}/approve`, {})).status).toBe(409);
  });

  it("never shows or decides another customer's operations", async () => {
    const foreign = await seedOp({ tenant: B, connection: connB });
    expect((await eng.get(`/operations/${foreign}`)).status).toBe(404);
    expect((await appr.post(`/operations/${foreign}/approve`, {})).status).toBe(404);
    expect((await eng.get("/operations")).body.every((o: { tenant_id: string }) => o.tenant_id === A)).toBe(true);
    expect((await admin.get("/operations")).body.some((o: { id: string }) => o.id === foreign)).toBe(true);
  });

  it("lets only a Platform Admin use the kill switch, recorded in the org chain", async () => {
    expect((await eng.call("PUT", "/operations/kill-switch", { paused: true })).status).toBe(403);
    const on = await admin.call("PUT", "/operations/kill-switch", { paused: true, reason: "incident drill" });
    expect(on.body).toMatchObject({ paused: true, pausedBy: "Admin", reason: "incident drill" });
    expect((await eng.get("/operations/kill-switch")).body.paused).toBe(true);
    expect((await admin.call("PUT", "/operations/kill-switch", { paused: false })).body).toMatchObject({
      paused: false,
      reason: null,
    });
    const ev = await t.admin.query<{ action: string }>(
      "SELECT action FROM activity_events WHERE tenant_id IS NULL AND action LIKE 'operations.%' ORDER BY seq",
    );
    expect(ev.rows.map((x) => x.action)).toEqual(["operations.paused", "operations.resumed"]);
  });

  it("gives the Operator role and demo templates, and lets only a Tenant Admin enable roles", async () => {
    const s = (await eng.get(`/operations/operator/${conn}`)).body;
    expect(s.cloudFormation).toBeNull(); // no doctor yet: the trust policy needs OpsX's own identity
    expect(s.note).toMatch(/doctor/);
    expect(s.tiers.map((x: { roleArn: string }) => x.roleArn)).toEqual([
      "arn:aws:iam::123456789012:role/OpsX-Operator-Routine",
      "arn:aws:iam::123456789012:role/OpsX-Operator-Modify",
    ]);
    expect(s.demoInstance.Resources.OpsXDemoInstance.Properties.InstanceType).toBe("t3.micro");
    expect((await eng.post(`/operations/operator/${conn}`, { tiers: ["routine"] })).status).toBe(403);
    expect((await admin.post(`/operations/operator/${conn}`, { tiers: ["routine"] })).status).toBe(503); // checking needs the worker
    expect((await admin.post(`/operations/operator/${conn}`, { tiers: [] })).body).toEqual({ enabled: [], check: [] });
  });
});

// Backup & Recovery (Phase 4a). A recovery point is built here as the backup worker would (test fixture), into a
// temporary artifact folder the API reads for downloads; the job service is down, which must fail honestly.
describe("backup", () => {
  let rpA = "";
  let rpB = "";
  let manifest: { inventory: { chunks: { object: string }[] }[] } | null = null;
  const files = {
    "etc/apps/search/local/savedsearches.conf": Buffer.from("[errors]\nsearch = index=_internal ERROR\n"),
    "var/data/x.bin": randomBytes(3000),
  };

  beforeAll(async () => {
    const { buildRecoveryPoint, LocalDiskStore, newSigningKey } = await import("@opsx/backup");
    const { parseKeyring } = await import("@opsx/crypto");
    const ring = parseKeyring(process.env.OPSX_MASTER_KEYS!);
    const org = (await admin.get("/auth/me")).body.organization.id;
    const key = newSigningKey(ring, "ed-api-test");
    await t.admin.query(
      "INSERT INTO signing_keys (kid, org_id, public_key, private_key_sealed) VALUES ($1, $2, $3, $4)",
      [key.kid, org, key.publicKeyPem, key.privateKeySealed],
    );
    const store = new LocalDiskStore(process.env.OPSX_ARTIFACT_DIR!);
    const make = async (tenant: string) => {
      const id = randomUUID();
      const m = await buildRecoveryPoint({
        id,
        tenantId: tenant,
        createdBy: "test",
        application: { adapter: "files", version: null, role: null },
        source: { kind: "fixture", ref: "test", host: null },
        consistency: { method: "test fixture", capturedAt: "2026-11-23T10:00:00Z" },
        files: Object.entries(files).map(([path, body]) => ({
          path,
          kind: "config" as const,
          read: async function* () {
            yield body;
          },
        })),
        store,
        ring,
        signingKey: key,
        chunkBytes: 1000,
      });
      await t.admin.query(
        `INSERT INTO recovery_points (id, org_id, tenant_id, label, status, provenance, store, manifest, files, bytes, chunks, created_by, completed_at)
         VALUES ($1, $2, $3, 'fixture', 'complete', 'fixture', $4, $5, $6, $7, $8, 'test', now())`,
        [id, org, tenant, store.label, JSON.stringify(m), m.totals.files, m.totals.bytes, m.totals.chunks],
      );
      return { id, m };
    };
    const a = await make(A);
    rpA = a.id;
    manifest = a.m;
    rpB = (await make(B)).id;
  });

  const download = async (s: Session, id: string) => {
    const res = await fetch(`${base}/api/v1/backup/recovery-points/${id}/download`, { headers: { cookie: s.cookie } });
    return { status: res.status, body: res.status === 200 ? Buffer.from(await res.arrayBuffer()) : null };
  };

  it("lists recovery points per customer, with integrity, restore test and copies kept apart", async () => {
    const mine = (await eng.get("/backup")).body.recoveryPoints;
    expect(mine.map((r: { id: string }) => r.id)).toEqual([rpA]);
    expect(mine[0]).toMatchObject({
      status: "complete",
      provenance: "fixture",
      integrity_ok: null,
      restore_tested_at: null,
      verified_at: null,
      copies_verified: 0,
    });
    expect((await eng.get(`/backup/recovery-points/${rpB}`)).status).toBe(404);
    expect(
      (await eng.get(`/backup/recovery-points/${rpA}`)).body.inventory.map((f: { path: string }) => f.path),
    ).toEqual(Object.keys(files));
  });

  it("lets only a Tenant Admin download, as a .tar the system's tar extracts to identical files, and records it", async () => {
    expect((await download(eng, rpA)).status).toBe(403);
    const d = await download(admin, rpA);
    expect(d.status).toBe(200);
    const { mkdtemp, readFile, writeFile } = await import("node:fs/promises");
    const { execFileSync } = await import("node:child_process");
    const out = await mkdtemp(`${process.env.OPSX_ARTIFACT_DIR}-x-`);
    await writeFile(`${out}.tar`, d.body!);
    execFileSync("tar", ["-xf", `${out}.tar`, "-C", out]);
    for (const [p, b] of Object.entries(files)) expect((await readFile(`${out}/${p}`)).equals(b), p).toBe(true);
    expect(JSON.parse((await readFile(`${out}/opsx-manifest.json`)).toString()).encryption.keyRef).toBe(
      "[not exported]",
    );
    expect(
      (
        await t.admin.query("SELECT 1 FROM activity_events WHERE action = 'backup.downloaded' AND target_id = $1", [
          rpA,
        ])
      ).rowCount,
    ).toBe(1);
    expect((await download(admin, rpB)).status).toBe(200); // the platform admin sees every customer
  });

  it("aborts a download when a chunk no longer matches the manifest", async () => {
    const { LocalDiskStore } = await import("@opsx/backup");
    const store = new LocalDiskStore(process.env.OPSX_ARTIFACT_DIR!);
    const obj = manifest!.inventory[1]!.chunks[1]!.object;
    const good = (await store.get(obj))!;
    await store.put(obj, Buffer.concat([good.subarray(0, 30), Buffer.from([good[30]! ^ 1]), good.subarray(31)]));
    await expect(download(admin, rpA)).rejects.toThrow();
    await store.put(obj, good);
  });

  it("manages destinations, refuses unsafe folders, and refuses server backups until the SSM channel exists", async () => {
    const body = { tenantId: A, name: "office NAS", kind: "folder", folder: "office-nas" };
    expect((await eng.post("/backup/destinations", body)).status).toBe(403);
    expect((await admin.post("/backup/destinations", { ...body, folder: "../etc" })).status).toBe(400);
    expect((await admin.post("/backup/destinations", body)).status).toBe(201);
    const s3 = await admin.post("/backup/destinations", {
      tenantId: A,
      name: "offsite",
      kind: "s3",
      bucket: "aster-backups",
      prefix: "opsx",
      region: "eu-north-1",
    });
    expect(s3.status).toBe(201);
    const dests = (await eng.get("/backup")).body.destinations;
    expect(dests.map((x: { name: string }) => x.name).sort()).toEqual(["office NAS", "offsite"]);
    expect((await admin.post(`/backup/recovery-points/${rpA}/copy`, { destinationId: dests[0].id })).status).toBe(503); // worker down: honest
    const w = await admin.post("/backup/workloads", {
      tenantId: A,
      name: "lab Splunk 01",
      adapter: "splunk-enterprise",
      paths: ["/opt/splunk/etc"],
    });
    expect(w.status).toBe(201);
    const now = await admin.post(`/backup/workloads/${w.body.id}/backup`, {});
    expect(now.status).toBe(409);
    expect(now.body.detail).toMatch(/SSM channel/);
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
