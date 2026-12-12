import { beforeEach, describe, expect, it, vi } from "vitest";

// A refresh against fake AWS clients and an in-memory stand-in for the few SQL statements it runs.
const db = vi.hoisted(() => ({
  used: 0,
  cap: 100,
  rules: [] as Array<{ tag_key: string }>,
  points: [] as Array<{ dimension: string; from: string; n: number }>,
  data: new Map<string, unknown>(),
  parts: null as Record<string, { state: string }> | null,
}));
vi.mock("../db", () => {
  const run = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("INSERT INTO aws_billing_usage")) {
      if (db.used >= db.cap) return [];
      db.used++;
      return [{ ce_requests: db.used }];
    }
    if (sql.includes("FROM aws_customer_tag_rules")) return db.rules;
    if (sql.includes("INSERT INTO aws_billing_data")) {
      db.data.set(String(params[1]), JSON.parse(String(params[2])));
      return [];
    }
    if (sql.includes("DELETE FROM aws_cost_points")) {
      db.points.push({ dimension: String(params[2]), from: String(params[3]), n: 0 });
      return [];
    }
    if (sql.includes("INSERT INTO aws_cost_points")) {
      db.points.at(-1)!.n = JSON.parse(String(params[3])).length;
      return [];
    }
    if (sql.includes("UPDATE aws_billing SET parts")) {
      db.parts = JSON.parse(String(params[1]));
      return [];
    }
    return [];
  };
  return {
    query: run,
    tx: async (fn: (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) =>
      fn({ query: async (s, p) => ({ rows: await run(s, p) }) }),
    one: async () => null,
  };
});
// As if the package were missing: the test must never reach AWS.
vi.mock("@aws-sdk/client-billing", () => ({}));
vi.mock("./inventory", () => ({ authOf: async () => ({ mode: "default_chain" }) }));

import { refreshBilling, type BillingRow } from "./billing";

interface Sent {
  name: string;
  input: Record<string, any>;
}
function fakes() {
  const sent: Sent[] = [];
  const client = (answer: (c: Sent) => unknown) => ({
    send: async (cmd: any) => {
      const s = { name: cmd.constructor.name as string, input: cmd.input as Record<string, any> };
      sent.push(s);
      return answer(s);
    },
    destroy() {},
  });
  const ce = client((s) =>
    s.name === "GetCostForecastCommand"
      ? { Total: { Amount: "10", Unit: "USD" }, ForecastResultsByTime: [] }
      : s.name === "GetAnomaliesCommand"
        ? { Anomalies: [] }
        : {
            ResultsByTime: [
              {
                TimePeriod: { Start: s.input.TimePeriod.Start },
                Groups: [{ Keys: ["k"], Metrics: { UnblendedCost: { Amount: "1", Unit: "USD" } } }],
              },
            ],
          },
  );
  const empty = client(() => ({}));
  class GetCreditsCommand {
    constructor(public input: Record<string, unknown>) {}
  }
  const billingClient = client(() => ({
    credits: [{ creditId: "c1", remainingAmount: { currencyCode: "USD", currencyAmount: "5" } }],
  }));
  return {
    sent,
    clients: {
      ce,
      budgets: empty,
      freetier: empty,
      coh: empty,
      billing: { client: billingClient, BillingClient: class {} as any, GetCreditsCommand },
    },
  };
}
const row = (parts: BillingRow["parts"] = {}): BillingRow => ({
  id: "b1",
  connection_id: "k1",
  name: "Lab billing",
  auth_mode: "default_chain",
  ciphertext: null,
  expected_account_id: null,
  account_id: "123456789012",
  daily_request_cap: 100,
  refresh_hours: 12,
  last_refresh: null,
  refresh_requested_at: null,
  status: "ok",
  parts,
});
const ce = (sent: Sent[]) => sent.filter((s) => s.name === "GetCostAndUsageCommand");

beforeEach(() => {
  db.used = 0;
  db.cap = 100;
  db.rules = [];
  db.points = [];
  db.data.clear();
  db.parts = null;
});

describe("billing refresh", () => {
  it("when the history is due, reads 13 months once and the new parts after the existing ones", async () => {
    const f = fakes();
    db.rules = [{ tag_key: "customer" }, { tag_key: "customer" }, { tag_key: "team" }];
    const parts = await refreshBilling(row(), f.clients as any);
    expect(Object.entries(parts).filter(([, p]) => p.state !== "ok")).toEqual([]);
    const reads = ce(f.sent);
    // daily, region, account, record type, usage type, then history and allocation.
    expect(reads.map((r) => r.input.GroupBy.map((g: any) => g.Key).join("+"))).toEqual([
      "SERVICE",
      "REGION",
      "LINKED_ACCOUNT",
      "RECORD_TYPE",
      "SERVICE+USAGE_TYPE",
      "SERVICE",
      "LINKED_ACCOUNT+customer",
    ]);
    const monthStarts = reads.slice(1, 4).map((r) => r.input.TimePeriod.Start);
    const history = reads[5]!;
    expect(new Set([...monthStarts, history.input.TimePeriod.Start]).size).toBe(1); // all 13 months back
    expect(history.input.Filter).toEqual({ Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } } });
    const alloc = reads[6]!;
    expect(alloc.input.GroupBy[1]).toEqual({ Type: "TAG", Key: "customer" });
    expect(alloc.input.Metrics).not.toContain("UsageQuantity");
    expect(alloc.input.Filter).toEqual(history.input.Filter);
    expect(db.points.find((p) => p.dimension === "tag")?.n).toBe(1);
    expect(db.data.get("credits")).toEqual([expect.objectContaining({ id: "c1", remaining: { amount: 5, currency: "USD" } })]);
  });

  it("skips the once-a-day parts when they were read recently, and allocates by account when no tag rule exists", async () => {
    const f = fakes();
    const recent = { at: new Date().toISOString(), state: "ok", error: null, requests: 1 };
    const parts = await refreshBilling(row({ history: recent, anomalies: recent, credits: recent } as any), f.clients as any);
    expect(parts.history).toBeUndefined();
    expect(parts.anomalies).toBeUndefined();
    expect(parts.credits).toBeUndefined();
    const reads = ce(f.sent);
    expect(reads.some((r) => r.input.GroupBy.length === 1 && r.input.GroupBy[0].Key === "SERVICE" && r.input.Granularity === "MONTHLY")).toBe(false);
    expect(reads.at(-1)!.input.GroupBy).toEqual([{ Type: "DIMENSION", Key: "LINKED_ACCOUNT" }]);
    // Region, account and record type read 3 months only.
    const starts = new Set(reads.slice(1, 4).map((r) => r.input.TimePeriod.Start));
    const d = new Date();
    const threeBack = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1)).toISOString().slice(0, 10);
    expect([...starts]).toEqual([threeBack]);
    expect(f.sent.some((s) => s.name === "GetAnomaliesCommand")).toBe(false);
  });

  it("says credits are unavailable without the Billing SDK, never a balance", async () => {
    const f = fakes();
    const clients = { ...f.clients, billing: undefined };
    const parts = await refreshBilling(row(), clients as any);
    expect(parts.credits!.state).toBe("unavailable");
    expect(parts.credits!.error).toMatch(/isn't installed/);
    expect(db.data.has("credits")).toBe(false);
  });

  it("when the request budget runs out, the new parts stop first and say so", async () => {
    const f = fakes();
    db.cap = 8; // daily..usage type (5) + forecast + anomalies (2) + history (1) = 8; allocation has none left
    const parts = await refreshBilling(row(), f.clients as any);
    expect(parts.daily!.state).toBe("ok");
    expect(parts.forecast!.state).toBe("ok");
    expect(parts.history!.state).toBe("ok");
    expect(parts.allocation!.state).toBe("cap");
  });
});
