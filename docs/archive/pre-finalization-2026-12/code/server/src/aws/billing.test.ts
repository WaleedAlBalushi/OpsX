import { describe, expect, it } from "vitest";
import { failure, monthStart, pointsOf, summarize, ymd } from "./billing";
import { billingDue } from "./scheduler";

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
        Groups: [
          {
            Keys: ["AWS Lambda"],
            Metrics: { UnblendedCost: { Amount: "not-a-number", Unit: "USD" } },
          },
        ],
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
  const row = (
    period: string,
    key: string,
    amount: number,
    estimated = false,
  ) => ({ period, key, amount, unit: "USD", estimated });
  const days = [
    // Last month, first 10 days and later.
    ...Array.from({ length: 31 }, (_, i) => row(`2026-10-${String(i + 1).padStart(2, "0")}`, "EC2", 1)),
    // This month: EC2 steady, S3 jumps in the last 7 days.
    ...Array.from({ length: 10 }, (_, i) =>
      row(`2026-11-${String(i + 1).padStart(2, "0")}`, "EC2", 1, i === 9),
    ),
    ...Array.from({ length: 7 }, (_, i) =>
      row(`2026-11-${String(i + 3).padStart(2, "0")}`, "S3", i < 3 ? 0.1 : 2),
    ),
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

describe("billingDue", () => {
  const now = Date.parse("2026-11-10T12:00:00Z");
  const base = {
    status: "ok",
    last_refresh: null,
    refresh_requested_at: null,
    refresh_hours: 12,
    parts: {},
  } as const;
  it("refreshes when never tried, when asked, or when the interval passed", () => {
    expect(billingDue({ ...base }, now)).toBe(true);
    expect(
      billingDue(
        {
          ...base,
          parts: {
            daily: {
              at: "2026-11-10T11:00:00Z",
              state: "ok",
              error: null,
              requests: 1,
            },
          },
          last_refresh: "2026-11-10T11:00:00Z",
        },
        now,
      ),
    ).toBe(false);
    expect(
      billingDue(
        {
          ...base,
          parts: {
            daily: {
              at: "2026-11-10T11:00:00Z",
              state: "ok",
              error: null,
              requests: 1,
            },
          },
          last_refresh: "2026-11-10T11:00:00Z",
          refresh_requested_at: "2026-11-10T11:30:00Z",
        },
        now,
      ),
    ).toBe(true);
    expect(
      billingDue(
        {
          ...base,
          parts: {
            daily: {
              at: "2026-11-09T23:00:00Z",
              state: "ok",
              error: null,
              requests: 1,
            },
          },
          last_refresh: "2026-11-09T23:00:00Z",
        },
        now,
      ),
    ).toBe(true);
  });
  it("waits an hour after a failed or capped attempt, and never runs before the doctor passed", () => {
    expect(
      billingDue(
        {
          ...base,
          parts: {
            daily: {
              at: "2026-11-10T11:30:00Z",
              state: "cap",
              error: null,
              requests: 0,
            },
          },
        },
        now,
      ),
    ).toBe(false);
    expect(billingDue({ ...base, status: "failed" }, now)).toBe(false);
  });
  it("refreshes once 3 h into a new UTC month, even inside the interval", () => {
    const read = { daily: { at: "2026-11-30T22:53:00Z", state: "ok", error: null, requests: 1 } };
    const b = { ...base, parts: read, last_refresh: "2026-11-30T22:53:00Z" };
    expect(billingDue(b, Date.parse("2026-12-01T02:00:00Z"))).toBe(false);
    expect(billingDue(b, Date.parse("2026-12-01T03:30:00Z"))).toBe(true);
  });
});

describe("failure", () => {
  it("separates permission, not enabled, budget and other errors", () => {
    expect(
      failure(
        Object.assign(
          new Error("User is not authorized to perform: ce:GetCostAndUsage"),
          { name: "AccessDeniedException" },
        ),
      ).state,
    ).toBe("denied");
    expect(
      failure(
        Object.assign(new Error("User not enabled for cost explorer access"), {
          name: "AccessDeniedException",
        }),
      ).state,
    ).toBe("not_enabled");
    expect(
      failure(Object.assign(new Error("x"), { name: "CapReached" })).state,
    ).toBe("cap");
    expect(
      failure(Object.assign(new Error("boom"), { name: "InternalServerError" }))
        .state,
    ).toBe("failed");
  });
});
