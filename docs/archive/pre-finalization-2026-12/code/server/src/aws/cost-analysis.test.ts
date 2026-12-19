import { describe, expect, it } from "vitest";
import { pointsOf } from "./billing";
import {
  budgetDefinition,
  explainIncreases,
  reconcile,
  typesBilledBy,
} from "./cost-analysis";

// Fixture billing numbers (test data only), shaped like Cost Explorer and Budgets answers.
const base = {
  unit: "USD",
  mtd: 40.004,
  mtdBeforeToday: 38,
  services: [
    { service: "Amazon Elastic Compute Cloud - Compute", mtd: 30 },
    { service: "EC2 - Other", mtd: 10 },
    { service: "AWS Key Management Service", mtd: 0.004 },
  ],
  window: { thisMonth: "2026-11-01", today: "2026-11-11" },
  recordTypes: [
    {
      period: "2026-11-01",
      dimension: "record_type",
      key: "Usage",
      amount: 48.004,
      unit: "USD",
      estimated: true,
      costs: {
        UnblendedCost: 48.004,
        NetUnblendedCost: 48.004,
        AmortizedCost: 48.004,
      },
    },
    {
      period: "2026-11-01",
      dimension: "record_type",
      key: "Credit",
      amount: -8,
      unit: "USD",
      estimated: true,
      costs: { UnblendedCost: -8, NetUnblendedCost: -8, AmortizedCost: -8 },
    },
  ],
  budgets: [
    {
      name: "Monthly",
      type: "COST",
      timeUnit: "MONTHLY",
      limit: 50,
      unit: "USD",
      actual: 48,
      forecast: 120,
      costTypes: { IncludeCredit: false, IncludeTax: true },
      filters: null,
      updated: "2026-11-11T06:00:00Z",
    },
  ],
  forecast: {
    from: "2026-11-11",
    to: "2026-12-01",
    amount: 80,
    unit: "USD",
    low: 70,
    high: 90,
  },
  readAt: { daily: "t", months: "t", budgets: "t", forecast: "t" },
};

describe("reconcile", () => {
  const r = reconcile(base);
  const fig = (id: string) => r.figures.find((f) => f.id === id)!;
  it("gives every figure its definition, scope, period and source", () => {
    for (const f of r.figures) {
      expect(f.definition.length).toBeGreaterThan(10);
      expect(f.scope).toBeTruthy();
      expect(f.period).toBeTruthy();
      expect(f.source).toBeTruthy();
    }
  });
  it("a budget that excludes credits matches Month to date (both before credits)", () => {
    const r1 = reconcile({ ...base, mtd: 48 });
    expect(
      r1.differences.find((x) => x.between[1] === "budget:Monthly"),
    ).toBeUndefined();
    expect(fig("budget:Monthly").definition).toMatch(/excluding credits/);
  });
  it("explains the budget difference by the credits the budget subtracts", () => {
    const r1 = reconcile({
      ...base,
      mtd: 48,
      budgets: [{ ...base.budgets[0]!, actual: 40, costTypes: {} }],
    });
    const d = r1.differences.find((x) => x.between[1] === "budget:Monthly")!;
    expect(d.amount).toBe(8);
    expect(d.explained).toEqual([
      expect.objectContaining({ part: "Credits", amount: 8 }),
    ]);
    expect(d.remainder).toBe(0);
  });
  it("credits fully explain Month to date (before credits) vs charge types; after credits is an OpsX sum", () => {
    const r1 = reconcile({ ...base, mtd: 48 });
    const d = r1.differences.find((x) => x.between[1] === "record_types")!;
    expect(d.explained[0]).toMatchObject({ part: "Credits", amount: 8 });
    expect(Math.abs(d.remainder)).toBeLessThan(0.01);
    expect(r1.figures.find((f) => f.id === "after_credits")).toMatchObject({
      value: 40,
      kind: "opsx",
    });
  });
  it("says the forecast covers only the rest of the month; the month total is an OpsX sum", () => {
    expect(fig("forecast").definition).toMatch(/not the whole month/);
    expect(fig("month_total")).toMatchObject({ value: 118, kind: "opsx" });
  });
  it("hidden sub-cent services make no difference worth showing; record types match Month to date", () => {
    expect(fig("services").value).toBe(40);
    expect(
      r.differences.find((x) => x.between[1] === "services"),
    ).toBeUndefined();
    const r2 = reconcile({
      ...base,
      services: [
        ...base.services,
        { service: "Tiny", mtd: 0.003 },
        { service: "Tiny 2", mtd: 0.004 },
      ],
      mtd: 40.011,
    });
    expect(
      r2.differences.find((x) => x.between[1] === "services")?.explained[0]
        ?.part,
    ).toMatch(/half a cent/);
    expect(
      r.differences.find((x) => x.between[1] === "record_types"),
    ).toBeUndefined();
    expect(r.components.credits).toBe(-8);
  });
  it("describes filtered and amortized budgets", () => {
    expect(
      budgetDefinition({
        ...base.budgets[0]!,
        costTypes: { UseAmortized: true, IncludeTax: false },
        filters: { Service: ["Amazon EC2"] },
      }),
    ).toMatch(/amortized cost, excluding tax, only Service = Amazon EC2/);
  });
});

describe("cost types and usage quantities", () => {
  it("keeps every cost type and the usage quantity of a group", () => {
    const p = pointsOf([
      {
        TimePeriod: { Start: "2026-11-01", End: "2026-12-01" },
        Estimated: true,
        Groups: [
          {
            Keys: ["EC2 - Other", "EUN1-EBS:VolumeUsage.gp3"],
            Metrics: {
              UnblendedCost: { Amount: "8", Unit: "USD" },
              NetUnblendedCost: { Amount: "8", Unit: "USD" },
              AmortizedCost: { Amount: "8", Unit: "USD" },
              UsageQuantity: { Amount: "100", Unit: "GB-Mo" },
            },
          },
        ],
      },
    ]);
    expect(p[0]).toMatchObject({
      key: "EC2 - Other / EUN1-EBS:VolumeUsage.gp3",
      amount: 8,
      quantity: 100,
      quantityUnit: "GB-Mo",
      costs: { NetUnblendedCost: 8 },
    });
  });
});

describe("explainIncreases", () => {
  it("links an increase to AWS anomalies and resource changes of the types that service bills, as possible causes", () => {
    const [x] = explainIncreases({
      increases: [
        {
          service: "Amazon Elastic Compute Cloud - Compute",
          last7: 20,
          prev7: 10,
        },
      ],
      window: { d14: "2026-10-28", today: "2026-11-11" },
      anomalies: [
        {
          start: "2026-11-05",
          dimension: null,
          impact: 9,
          causes: [
            {
              service: "Amazon Elastic Compute Cloud - Compute",
              usageType: "BoxUsage:t3.large",
              region: "eu-north-1",
            },
          ],
        },
      ],
      usage: [
        {
          key: "Amazon Elastic Compute Cloud - Compute / EUN1-BoxUsage:t3.large",
          amount: 25,
          quantity: 300,
          quantityUnit: "Hrs",
          period: "2026-11-01",
        },
      ],
      changes: [
        {
          type: "ec2_instance",
          resource_id: "i-1",
          name: "a",
          kind: "changed",
          at: "2026-11-05T10:00:00Z",
          region: "eu-north-1",
          row_id: "r1",
          fields: ["instanceType"],
        },
        {
          type: "ec2_instance",
          resource_id: "i-2",
          name: "b",
          kind: "changed",
          at: "2026-11-05T10:00:00Z",
          region: "eu-north-1",
          row_id: "r2",
          fields: ["tags"],
        },
        {
          type: "s3_bucket",
          resource_id: "b",
          name: "b",
          kind: "created",
          at: "2026-11-05T10:00:00Z",
          region: "eu-north-1",
          row_id: null,
          fields: [],
        },
      ],
    });
    expect(x!.awsAnomalies).toHaveLength(1);
    expect(x!.changesNear.map((c) => c.resource_id)).toEqual(["i-1"]);
    expect(x!.topUsage[0]).toMatchObject({
      usageType: "EUN1-BoxUsage:t3.large",
      quantity: 300,
      unit: "Hrs",
    });
    expect(x!.verdict).toMatch(/doesn't prove/);
  });
  it("maps services back to resource types", () => {
    expect(typesBilledBy("EC2 - Other")).toContain("ebs_volume");
  });
});
