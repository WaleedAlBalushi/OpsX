// Run with: npm test. Declares the vitest globals it uses (the web app has no test dependency; see nav.test.ts).
import { headerControls } from "./nav";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toEqual: (w: unknown) => void };

describe("header controls show only where they change the page (Phase 7)", () => {
  it("keeps customer and time on pages that read both", () => {
    for (const p of ["/", "/issues", "/issues/situations", "/telemetry", "/telemetry/matrix", "/customers/abc/telemetry", "/aws"])
      expect([p, headerControls(p)]).toEqual([p, { customer: true, time: true }]);
  });
  it("keeps the customer but not the time on customer-split pages without a period", () => {
    for (const p of ["/customers", "/splunk", "/servers", "/changes", "/reports", "/playbooks", "/splunk/search", "/connections"])
      expect([p, headerControls(p)]).toEqual([p, { customer: true, time: false }]);
  });
  it("drops both on pages not split by customer", () => {
    const id = "6f1c2a0e-9b7d-4c1e-8a55-2d3f4b5c6d7e";
    for (const p of ["/admin/users", "/account", "/lab", "/settings/access", "/recovery", "/workflows", "/workflows/servers", "/splunk/config/effective", "/servers/files", "/connect", "/changes/new", `/changes/${id}`, `/changes/${id}/edit`])
      expect([p, headerControls(p)]).toEqual([p, { customer: false, time: false }]);
  });
  it("does not mistake look-alike addresses", () => {
    expect(headerControls("/connections/manage")).toEqual({ customer: true, time: false });
    expect(headerControls("/changes/history")).toEqual({ customer: true, time: false });
  });
});
