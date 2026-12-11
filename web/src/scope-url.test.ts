// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
import { customerOf, customerParam, fillScope, hoursOf, withScope } from "./scope-url";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

const ID = "509a4169-2acb-4707-8d70-38c43abc1d18";
const q = (s: string) => new URLSearchParams(s);

describe("customer and time window in the address", () => {
  it("reads a customer id, All customers, or nothing", () => {
    expect(customerOf(q(`customer=${ID}`))).toBe(ID);
    expect(customerOf(q("customer=all"))).toBe(null);
    expect(customerOf(q(""))).toBe(undefined);
  });
  it("never trusts something that isn't an id", () => {
    expect(customerOf(q("customer=<script>"))).toBe(undefined);
    expect(customerParam(q("customer=all"))).toBe(null);
    expect(customerParam(q(`customer=${ID}`))).toBe(ID);
  });
  it("reads only the supported windows", () => {
    expect(hoursOf(q("hours=6"))).toBe(6);
    expect(hoursOf(q("hours=168"))).toBe(168);
    expect(hoursOf(q("hours=5"))).toBe(undefined);
    expect(hoursOf(q(""))).toBe(undefined);
  });
  it("writes All customers out, and keeps the page's own parameters", () => {
    expect(withScope("?tab=setup", null, 24)).toBe("?tab=setup&customer=all&hours=24");
    expect(withScope(`?customer=${ID}&view=logtypes`, null, 6)).toBe("?customer=all&view=logtypes&hours=6");
  });
  it("fills a bare address from the current choice, and leaves a complete one alone", () => {
    expect(fillScope("", ID, 24)).toBe(`?customer=${ID}&hours=24`);
    expect(fillScope("?view=quality", null, 168)).toBe("?view=quality&customer=all&hours=168");
    expect(fillScope(`?customer=${ID}&hours=6`, null, 24)).toBe(null);
  });
  it("adds only what the page uses (Part 4: no customer on AWS, nothing on settings)", () => {
    expect(fillScope("", ID, 24, { customer: false, time: true })).toBe("?hours=24");
    expect(fillScope("?view=x", ID, 24, { customer: false, time: false })).toBe(null);
    expect(fillScope("?hours=6", ID, 24, { customer: false, time: true })).toBe(null);
    // A stale value the page doesn't use leaves the address; the page's own parameters stay.
    expect(fillScope(`?tab=config&customer=${ID}&hours=24`, null, 24, { customer: false, time: false })).toBe("?tab=config");
    expect(fillScope(`?customer=${ID}`, null, 24, { customer: false, time: true })).toBe("?hours=24");
    expect(withScope("?tab=a", ID, 6, { customer: true, time: false })).toBe(`?tab=a&customer=${ID}`);
    expect(withScope("", ID, 6, { customer: false, time: false })).toBe("");
  });
  it("keeps what the address already says when filling the rest (a link from a customer card)", () => {
    expect(fillScope(`?customer=${ID}`, null, 24)).toBe(`?customer=${ID}&hours=24`);
    expect(fillScope("?hours=6", ID, 24)).toBe(`?hours=6&customer=${ID}`);
  });
});
