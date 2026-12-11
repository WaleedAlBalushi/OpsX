// Run with: npm test. Declares the vitest globals it uses (the web app has no test dependency; see nav.test.ts).
import { headerControls, workspaceCustomer } from "./nav";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toEqual: (w: unknown) => void; toBe: (w: unknown) => void };

const ID = "6f1c2a0e-9b7d-4c1e-8a55-2d3f4b5c6d7e";

describe("header controls show only where they change the page (Part 4)", () => {
  it("keeps customer and time on fleet lists that read both", () => {
    for (const p of ["/", "/issues", "/issues/situations", "/telemetry", "/telemetry/volume"])
      expect([p, headerControls(p)]).toEqual([p, { customer: true, time: true }]);
  });
  it("keeps the customer but not the time on customer-split lists without a period", () => {
    for (const p of ["/splunk", "/splunk/performance", "/servers", "/changes", "/reports", "/splunk/search", "/ingestion", "/topology/flow"])
      expect([p, headerControls(p)]).toEqual([p, { customer: true, time: false }]);
  });
  it("never offers the customer filter on AWS, one resource, a customer's own workspace or settings", () => {
    const off = ["/aws", "/aws/explore", "/aws/accounts", "/aws/resource/x", "/customers", `/customers/${ID}`, `/customers/${ID}/telemetry`, `/splunk/${ID}`, `/servers/${ID}/files`, "/recovery", "/admin/users", "/settings/playbooks", "/workflows", "/connections", `/changes/${ID}`, "/issues/abc"];
    for (const p of off) expect([p, headerControls(p).customer]).toEqual([p, false]);
  });
  it("keeps the time window where pages read it: the AWS overview and a customer's workspace", () => {
    expect(headerControls("/aws").time).toBe(true);
    expect(headerControls("/aws/cost").time).toBe(false);
    expect(headerControls(`/customers/${ID}/problems`).time).toBe(true);
  });
  it("reads the customer a workspace address is about", () => {
    expect(workspaceCustomer(`/customers/${ID}/environment`)).toBe(ID);
    expect(workspaceCustomer(`/customers/${ID}`)).toBe(ID);
    expect(workspaceCustomer("/customers")).toBe(null);
    expect(workspaceCustomer("/customers/not-an-id")).toBe(null);
  });
});
