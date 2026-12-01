import { describe, expect, it } from "vitest";
import { isoOf, parseCredits, type Credit } from "./credits";
import {
  allocate,
  budgetsView,
  creditsView,
  freshness,
  history,
  monthChange,
  parseAllocationKey,
  thisMonth,
  type MonthPoint,
} from "./finance";
import { allocationKey } from "./tag-rules";

const m = (period: string, key: string, amount: number, estimated = false): MonthPoint => ({
  period,
  key,
  amount,
  unit: "USD",
  estimated,
});

describe("credits from the AWS Billing API", () => {
  it("reads amounts, dates in epoch seconds or Date, status and services", () => {
    const [c] = parseCredits([
      {
        creditId: "cr-1",
        creditType: "Promotion",
        description: "Activate credits",
        creditStatus: "ENABLED",
        initialAmount: { currencyCode: "USD", currencyAmount: "1000" },
        remainingAmount: { currencyCode: "USD", currencyAmount: "412.5" },
        startDate: 1735689600, // 2025-01-01
        endDate: new Date("2027-01-01T00:00:00Z"),
        applicableProductNames: ["Amazon EC2", 3],
      },
    ]);
    expect(c).toMatchObject({
      id: "cr-1",
      type: "Promotion",
      status: "ENABLED",
      initial: { amount: 1000, currency: "USD" },
      remaining: { amount: 412.5, currency: "USD" },
      estimated: { amount: null, currency: null },
      start: "2025-01-01T00:00:00.000Z",
      expires: "2027-01-01T00:00:00.000Z",
      exhausted: null,
      services: ["Amazon EC2"],
    });
  });
  it("never turns a missing or bad amount into zero", () => {
    const [c] = parseCredits([{ remainingAmount: { currencyAmount: "n/a" } }]);
    expect(c!.remaining.amount).toBeNull();
    expect(isoOf("garbage")).toBeNull();
    expect(isoOf(1735689600000)).toBe("2025-01-01T00:00:00.000Z");
  });
});

describe("allocation tag key", () => {
  it("uses the key most rules use, and lists the others as unused", () => {
    expect(
      allocationKey([{ tag_key: "team" }, { tag_key: "customer" }, { tag_key: "customer" }]),
    ).toEqual({ key: "customer", unused: ["team"] });
    expect(allocationKey([])).toEqual({ key: null, unused: [] });
  });
});

describe("13-month history", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const h = history({
    services: [m("2026-10-01", "EC2", 80), m("2026-10-01", "S3", 20), m("2026-11-01", "EC2", 110, true), m("2025-01-01", "EC2", 999)],
    recordTypes: [m("2026-10-01", "Usage", 100), m("2026-10-01", "Credit", -100), m("2026-11-01", "Usage", 110, true), m("2026-11-01", "Credit", -60, true), m("2026-11-01", "Tax", 0)],
    months: 13,
    now,
  });
  it("lists exactly 13 months ending this month, with gaps left empty, never zero", () => {
    expect(h.months).toHaveLength(13);
    expect(h.months[0]!.period).toBe("2025-11-01");
    expect(h.months.at(-1)!.period).toBe("2026-11-01");
    expect(h.months[0]!.gross).toBeNull();
    expect(h.months[0]!.credits).toBeNull();
  });
  it("keeps cost before credits, credits and the net apart, and compares months", () => {
    const oct = h.months.find((x) => x.period === "2026-10-01")!;
    const nov = h.months.at(-1)!;
    expect(oct).toMatchObject({ gross: 100, credits: -100, net: 0, closed: true, estimated: false });
    expect(nov).toMatchObject({ gross: 110, credits: -60, net: 50, closed: false, estimated: true });
    expect(nov.change).toBeCloseTo(0.1, 5);
    expect(h.services[0]).toMatchObject({ service: "EC2", total: 190 });
  });
});

describe("history uses one read for gross and credits", () => {
  it("takes gross from the record types when they exist, so an older service total never makes net negative", () => {
    // 30 Nov: services (read in the morning) said 154.25; record types (read at night) 156.34 usage, −156.34 credit.
    const h = history({
      services: [m("2026-11-01", "EC2", 154.25, true)],
      recordTypes: [m("2026-11-01", "Usage", 156.34, true), m("2026-11-01", "Credit", -156.34, true)],
      months: 2,
      now: new Date("2026-11-30T23:00:00Z"),
    });
    expect(h.months.at(-1)).toMatchObject({ gross: 156.34, credits: -156.34, net: 0 });
  });
});

describe("this month before any read of it", () => {
  it("says not read yet instead of zero when the last read predates the month", () => {
    const t = thisMonth({
      days: [],
      recordTypes: [],
      forecast: null,
      remainingCredit: null,
      creditsKnown: false,
      dailyReadAt: "2026-11-30T22:53:43.955Z",
      now: new Date("2026-12-01T06:00:00Z"),
    });
    expect(t.gross).toBeNull();
    expect(t.notRead?.reason).toMatch(/before the month began/);
  });
});

describe("month change", () => {
  it("lists the biggest movers between the two last full months, both directions", () => {
    const c = monthChange({
      services: [
        { service: "EC2", byMonth: { "2026-10-01": 33.76, "2026-11-01": 133.5 } },
        { service: "S3", byMonth: { "2026-10-01": 3, "2026-11-01": 1 } },
      ],
      usageTypes: [m("2026-10-01", "BoxUsage:t3.large", 30), m("2026-11-01", "BoxUsage:t3.large", 120)],
      now: new Date("2026-12-01T06:00:00Z"),
    });
    expect(c).toMatchObject({ from: "2026-10-01", to: "2026-11-01" });
    expect(c.services[0]).toMatchObject({ key: "EC2", diff: 99.74 });
    expect(c.services[1]).toMatchObject({ key: "S3", diff: -2 });
    expect(c.usageTypes[0]).toMatchObject({ key: "BoxUsage:t3.large", diff: 90 });
  });
});

describe("budgets", () => {
  it("shows what is left of each budget on its own, and when the forecast passes it", () => {
    const [b] = budgetsView([
      { name: "Monthly", type: "COST", timeUnit: "MONTHLY", limit: 50, unit: "USD", actual: 60, forecast: 90, costTypes: null, filters: null, updated: null },
    ]);
    expect(b).toMatchObject({ remaining: -10, overNow: true, overByForecast: true, used: 1.2 });
  });
});

describe("credits view", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  const credit = (over: Partial<Credit>): Credit => ({
    id: "c",
    type: "Promotion",
    description: null,
    status: "ENABLED",
    initial: { amount: 300, currency: "USD" },
    remaining: { amount: 120, currency: "USD" },
    estimated: { amount: null, currency: null },
    start: null,
    expires: "2027-03-01T00:00:00.000Z",
    exhausted: null,
    services: [],
    ...over,
  });
  const hist = [{ period: "2026-10-01", gross: 60, credits: -60, refunds: 0, tax: 0, net: 0, estimated: false, closed: true, change: null }];
  it("says unavailable, with AWS's reason, when credits weren't read", () => {
    const v = creditsView({ part: { at: "x", state: "unavailable", error: "needs the SDK" }, credits: null, history: hist, now });
    expect(v.state).toBe("unavailable");
    expect(v.reason).toBe("needs the SDK");
    expect(v.remainingByCurrency).toEqual({});
  });
  it("adds up only active, unexpired balances, and estimates how long one lasts at last month's use", () => {
    const v = creditsView({
      part: { at: "2026-11-30T00:00:00Z", state: "ok", error: null },
      credits: [credit({}), credit({ id: "old", expires: "2026-01-01T00:00:00.000Z" }), credit({ id: "off", status: "DISABLED" })],
      history: hist,
      now,
    });
    expect(v.remainingByCurrency).toEqual({ USD: 120 });
    const c = v.credits.find((x) => x.id === "c")!;
    expect(c.lastsDays).toBe(60); // 120 left at 60 a month
    expect(c.expiresIn).toBe(91);
    expect(c.runsOutBeforeExpiry).toBe(true);
  });
});

describe("this month and the payable range", () => {
  const now = new Date("2026-11-15T10:00:00Z");
  const days = Array.from({ length: 15 }, (_, i) => ({
    period: `2026-11-${String(i + 1).padStart(2, "0")}`,
    key: "EC2",
    amount: 2,
    unit: "USD",
    estimated: i >= 13,
  }));
  const rt = [m("2026-11-01", "Usage", 30), m("2026-11-01", "Credit", -20)];
  const forecast = { from: "2026-11-15", to: "2026-12-01", amount: 32, unit: "USD", low: 28, high: 36 };
  it("keeps cost, credits and after-credits as separate AWS figures", () => {
    const t = thisMonth({ days, recordTypes: rt, forecast, remainingCredit: null, creditsKnown: false, now });
    expect(t).toMatchObject({ gross: 30, credits: -20, afterCredits: 10, estimatedDays: ["2026-11-14", "2026-11-15"] });
    expect(t.expected).toEqual({ amount: 28 + 32, low: 28 + 28, high: 28 + 36 });
  });
  it("with the credit balance unknown, gives a range from 'credits cover the rest' to 'no more credits'", () => {
    const t = thisMonth({ days, recordTypes: rt, forecast, remainingCredit: null, creditsKnown: false, now });
    expect(t.payable).toMatchObject({ low: 10, high: 46 });
    expect(t.payable!.assumptions.join(" ")).toMatch(/unknown/);
  });
  it("with AWS's remaining credit known, the low end uses only that much", () => {
    const t = thisMonth({ days, recordTypes: rt, forecast, remainingCredit: { amount: 5, currency: "USD" }, creditsKnown: true, now });
    expect(t.payable).toMatchObject({ low: 10 + (28 - 5), high: 46 });
  });
  it("keeps a net below zero as AWS's numbers say, but never a payable below zero", () => {
    const t = thisMonth({ days, recordTypes: [m("2026-11-01", "Credit", -40)], forecast, remainingCredit: null, creditsKnown: false, now });
    expect(t.afterCredits).toBe(-10);
    expect(t.payable!.low).toBe(0);
    expect(t.payable!.high).toBe(36);
  });
  it("gives no payable figure without a forecast or charge types", () => {
    expect(thisMonth({ days, recordTypes: [], forecast, remainingCredit: null, creditsKnown: false, now }).payable).toBeNull();
    expect(thisMonth({ days, recordTypes: rt, forecast: null, remainingCredit: null, creditsKnown: false, now }).payable).toBeNull();
  });
});

describe("customer allocation", () => {
  const accounts = [
    { awsAccountId: "111111111111", name: "Aster prod", customers: [{ id: "a", name: "Aster" }] },
    { awsAccountId: "222222222222", name: "Lab", customers: [{ id: "a", name: "Aster" }, { id: "c", name: "Cedar" }] },
    { awsAccountId: "333333333333", name: "Tools", customers: [] },
  ];
  const rules = [
    { awsAccountId: null, tagKey: "customer", tagValue: "aster", customerId: "a", customer: "Aster" },
    { awsAccountId: "222222222222", tagKey: "customer", tagValue: "cedar", customerId: "c", customer: "Cedar" },
    { awsAccountId: null, tagKey: "customer", tagValue: "both", customerId: "a", customer: "Aster" },
    { awsAccountId: null, tagKey: "customer", tagValue: "both", customerId: "c", customer: "Cedar" },
  ];
  const p = "2026-11-01";
  const row = (key: string, amount: number) => ({ period: p, key, amount, unit: "USD", estimated: true });
  const a = allocate({
    rows: [
      row("111111111111 / customer$", 40), // one-customer account: tag not needed
      row("222222222222 / customer$aster", 10),
      row("222222222222 / customer$cedar", 7),
      row("222222222222 / customer$", 5), // shared account, no tag
      row("222222222222 / customer$both", 2), // conflict
      row("333333333333 / customer$cedar", 3), // rule is for another account only
      row("444444444444 / customer$aster", 1), // unknown account, global rule applies
      row("2026-10-01", 99), // other month: ignored
    ].map((r) => (r.key === "2026-10-01" ? { ...r, period: "2026-10-01", key: "111111111111" } : r)),
    period: p,
    accounts,
    rules,
    key: "customer",
    unusedKeys: ["team"],
  });
  it("assigns by account first, then by approved tag rule", () => {
    const aster = a.customers.find((c) => c.id === "a")!;
    const cedar = a.customers.find((c) => c.id === "c")!;
    expect(aster).toMatchObject({ amount: 51, byAccount: 40, byTag: 11 });
    expect(cedar).toMatchObject({ amount: 7, byAccount: 0, byTag: 7 });
  });
  it("keeps shared and unattributed cost apart, never split by a guess", () => {
    expect(a.shared.amount).toBe(5);
    expect(a.shared.accounts[0]!.reason).toMatch(/shared by Aster, Cedar/);
    expect(a.unattributed.amount).toBe(5); // conflict 2 + no-rule 3
    expect(a.unattributed.items.map((u) => u.reason).join(" | ")).toMatch(/conflict/);
    expect(a.unattributed.items.map((u) => u.reason).join(" | ")).toMatch(/no customer; tag customer = cedar has no rule/);
  });
  it("adds up to the total and reports tag coverage", () => {
    expect(a.total).toBe(68);
    expect(a.checks).toBe(0);
    // Needing a tag: 10+7+5+2+3+1 = 28, of which rules assigned 10+7+1 = 18.
    expect(a.tagCoverage).toBeCloseTo(18 / 28, 5);
    expect(a.unusedKeys).toEqual(["team"]);
  });
  it("reads Cost Explorer's tag group keys", () => {
    expect(parseAllocationKey("111111111111")).toEqual({ account: "111111111111", tagKey: null, tagValue: null });
    expect(parseAllocationKey("111111111111 / customer$")).toEqual({ account: "111111111111", tagKey: "customer", tagValue: null });
    expect(parseAllocationKey("111111111111 / customer$a$b")).toEqual({ account: "111111111111", tagKey: "customer", tagValue: "a$b" });
  });
});

describe("freshness", () => {
  it("lists every part, including ones never read", () => {
    const f = freshness({ daily: { at: "2026-11-30T10:00:00Z", state: "ok", error: null, requests: 2 } }, new Date("2026-11-30T12:00:00Z"));
    expect(f.find((x) => x.id === "daily")).toMatchObject({ state: "ok", ageHours: 2, requests: 2 });
    expect(f.find((x) => x.id === "credits")).toMatchObject({ state: "never", at: null });
  });
});
