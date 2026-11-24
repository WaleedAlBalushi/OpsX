import { describe, expect, it } from "vitest";
import {
  billingFailure,
  billingStatement,
  monthStart,
  pointsOf,
  projectOwnCost,
  readBilling,
  requestGate,
  summarize,
  ymd,
} from "./billing";
import type { CollectCtx } from "./collectors/types";

// Ported from OpsX v2 `aws/billing.test.ts` (pointsOf, dates, summarize, failure), plus the cap gate, the billing read
// against a fake AWS, the opt-in policy statement and the own-cost projection.

describe("pointsOf", () => {
  it("reads AWS's grouped amounts with their period and Estimated flag", () => {
    const p = pointsOf([
      {
        TimePeriod: { Start: "2026-11-09", End: "2026-11-10" },
        Estimated: true,
        Groups: [
          {
            Keys: ["Amazon Elastic Compute Cloud - Compute"],
            Metrics: { UnblendedCost: { Amount: "1.2345", Unit: "USD" } },
          },
        ],
      },
      {
        TimePeriod: { Start: "2026-11-08", End: "2026-11-09" },
        Groups: [{ Keys: ["AWS Lambda"], Metrics: { UnblendedCost: { Amount: "not-a-number", Unit: "USD" } } }],
      },
    ]);
    expect(p).toEqual([
      {
        period: "2026-11-09",
        key: "Amazon Elastic Compute Cloud - Compute",
        amount: 1.2345,
        unit: "USD",
        estimated: true,
      },
    ]);
  });
});

describe("dates", () => {
  it("uses UTC month starts", () => {
    const d = new Date("2026-01-15T10:00:00Z");
    expect(ymd(monthStart(d))).toBe("2026-01-01");
    expect(ymd(monthStart(d, 1))).toBe("2025-12-01");
    expect(ymd(monthStart(d, -1))).toBe("2026-02-01");
  });
});

describe("summarize", () => {
  const now = new Date("2026-11-10T12:00:00Z");
  const row = (period: string, key: string, amount: number, estimated = false) => ({
    period,
    key,
    amount,
    unit: "USD",
    estimated,
  });
  const days = [
    ...Array.from({ length: 31 }, (_, i) => row(`2026-10-${String(i + 1).padStart(2, "0")}`, "EC2", 1)),
    ...Array.from({ length: 10 }, (_, i) => row(`2026-11-${String(i + 1).padStart(2, "0")}`, "EC2", 1, i === 9)),
    ...Array.from({ length: 7 }, (_, i) => row(`2026-11-${String(i + 3).padStart(2, "0")}`, "S3", i < 3 ? 0.1 : 2)),
    row("2026-10-28", "S3", 0.1),
  ];
  const s = summarize(days, now);
  it("compares month-to-date with the same days of last month", () => {
    expect(s.mtd).toBeCloseTo(10 + 0.3 + 8, 5);
    expect(s.prevSame).toBeCloseTo(10, 5);
    expect(s.prevMonth).toBeCloseTo(31.1, 5);
    expect(s.daily.find((d) => d.day === "2026-11-10")?.estimated).toBe(true);
  });
  it("flags a service whose last 7 days grew clearly, from AWS's daily numbers", () => {
    expect(s.increases.map((x) => x.service)).toEqual(["S3"]);
    expect(s.increases[0]!.last7).toBeGreaterThan(s.increases[0]!.prev7);
  });
});

describe("billing failures and the cap", () => {
  it("separates cap, not enabled, denied and other errors", () => {
    const gate = requestGate(2, 1);
    gate.take();
    let err: unknown;
    try {
      gate.take();
    } catch (e) {
      err = e;
    }
    expect(billingFailure(err).state).toBe("cap");
    expect(
      billingFailure(
        Object.assign(new Error("User not enabled for cost explorer access"), { name: "AccessDeniedException" }),
      ).state,
    ).toBe("not_enabled");
    expect(
      billingFailure(
        Object.assign(new Error("is not authorized to perform: ce:GetCostAndUsage"), { name: "AccessDeniedException" }),
      ).state,
    ).toBe("denied");
    expect(billingFailure(Object.assign(new Error("boom"), { name: "InternalError" })).state).toBe("failed");
  });

  it("billing actions are an opt-in statement, read-only", () => {
    expect(billingStatement().Action).toEqual(["ce:GetCostAndUsage", "ce:GetCostForecast", "budgets:ViewBudget"]);
  });
});

describe("readBilling", () => {
  const fake = (answers: Record<string, (input: any) => unknown>): CollectCtx => ({
    region: "global",
    apiRegion: "us-east-1",
    awsAccountId: "123456789012",
    client: () =>
      ({
        send: async (cmd: { constructor: { name: string }; input: unknown }) => {
          const f = answers[cmd.constructor.name];
          if (!f) throw Object.assign(new Error(`not mocked: ${cmd.constructor.name}`), { name: "NotMocked" });
          return f(cmd.input);
        },
        destroy: () => undefined,
      }) as never,
  });
  const result = (start: string, key: string, amount: string) => ({
    TimePeriod: { Start: start, End: start },
    Groups: [{ Keys: [key], Metrics: { UnblendedCost: { Amount: amount, Unit: "USD" } } }],
  });

  it("reads costs, record types, forecast and budgets, counting only Cost Explorer requests", async () => {
    const inputs: any[] = [];
    const gate = requestGate(10, 0);
    const r = await readBilling(
      fake({
        GetCostAndUsageCommand: (i) => {
          inputs.push(i);
          return { ResultsByTime: [result("2026-11-01", i.GroupBy[0].Key === "SERVICE" ? "EC2" : "Credit", "3.5")] };
        },
        GetCostForecastCommand: () => ({
          Total: { Amount: "40", Unit: "USD" },
          ForecastResultsByTime: [{ PredictionIntervalLowerBound: "30", PredictionIntervalUpperBound: "50" }],
        }),
        DescribeBudgetsCommand: () => ({
          Budgets: [
            {
              BudgetName: "Monthly",
              BudgetLimit: { Amount: "100", Unit: "USD" },
              CalculatedSpend: { ActualSpend: { Amount: "102.5", Unit: "USD" } },
            },
          ],
        }),
      }),
      "123456789012",
      gate,
      new Date("2026-11-22T12:00:00Z"),
    );
    expect(gate.used()).toBe(3); // daily + record types + forecast; budgets aren't Cost Explorer
    expect(inputs[0].Filter).toEqual({ Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } } });
    expect(r.daily).toEqual([{ period: "2026-11-01", key: "EC2", amount: 3.5, unit: "USD", estimated: false }]);
    expect(r.forecast).toMatchObject({ amount: 40, low: 30, high: 50, to: "2026-12-01" });
    expect(r.budgets![0]).toMatchObject({ name: "Monthly", limit: 100, actual: 102.5 });
    expect(Object.values(r.parts).every((p) => p.state === "ok")).toBe(true);
  });

  it("stops Cost Explorer at the cap and still reads budgets", async () => {
    const gate = requestGate(10, 9);
    const r = await readBilling(
      fake({
        GetCostAndUsageCommand: () => ({ ResultsByTime: [] }),
        DescribeBudgetsCommand: () => ({ Budgets: [] }),
      }),
      "123456789012",
      gate,
    );
    expect(r.parts.daily!.state).toBe("ok");
    expect(r.parts.record_types!.state).toBe("cap");
    expect(r.parts.forecast!.state).toBe("cap");
    expect(r.parts.budgets!.state).toBe("ok");
    expect(r.recordTypes).toBeNull();
  });
});

describe("OpsX's own cost projection", () => {
  it("projects 30 days from measured days and judges the targets only after a full week", () => {
    const week = Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-${10 + i}`, calls: 3000, usd: 0.1 }));
    const p = projectOwnCost(week);
    expect(p.eventsPerMonth).toBeCloseTo(90_000, 5);
    expect(p.usdPerMonth).toBeCloseTo(3, 5);
    expect(p.withinTargets).toBe(true);
    expect(projectOwnCost(week.slice(0, 3)).withinTargets).toBeNull();
    expect(projectOwnCost([]).usdPerMonth).toBeNull();
  });
});
