import { describe, expect, it } from "vitest";
import { summarize } from "./problems";

const row = (customer_id: string | null, condition = "degraded", recovering = false, aws = false) => ({ customer_id, condition, recovering, aws });

describe("summarize (R15: one open-problem count)", () => {
  it("counts problems, not alarms, and keeps shared apart from customers", () => {
    const s = summarize([row("a"), row("a", "broken"), row("b"), row(null)]);
    expect(s.open).toBe(4);
    expect(s.shared).toBe(1);
    expect(s.byCustomer).toEqual({ a: { open: 2, broken: 1 }, b: { open: 1, broken: 0 } });
  });

  it("counts AWS alarms once, with the AWS conditions, never as problems", () => {
    const s = summarize([row("a", "broken", false, true), row(null, "degraded", false, true), row("a")]);
    expect(s.open).toBe(1);
    expect(s.awsAlarms).toBe(2);
    expect(s.byCustomer.a).toEqual({ open: 1, broken: 0 });
  });

  it("keeps a recovering problem open, but not broken", () => {
    const s = summarize([row("a", "broken", true)]);
    expect(s.byCustomer.a).toEqual({ open: 1, broken: 0 });
  });

  it("returns zeros when nothing is open", () => {
    expect(summarize([])).toEqual({ open: 0, shared: 0, awsAlarms: 0, byCustomer: {} });
  });
});
