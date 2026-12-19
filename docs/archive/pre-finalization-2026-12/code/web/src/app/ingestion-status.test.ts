// Run with: npm test. Declares the vitest globals it uses (see nav.test.ts).
import { ingestionStatus } from "./ingestion-status";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

const row = (x: Partial<Parameters<typeof ingestionStatus>[0]>) => ({ usedMib: 100, percent: 10, allowedMib: 1000, condition: "healthy", signal: "normal", projection: { value: 400 }, ...x });
const key = (x: Parameters<typeof row>[0]) => ingestionStatus(row(x)).key;

describe("a customer's ingestion status in the summary", () => {
  it("never calls a missing or old reading within the allowance", () => {
    expect(key({ usedMib: null, percent: null, projection: null })).toBe("unknown");
    expect(key({ condition: "unknown" })).toBe("unknown");
    expect(key({ condition: "unknown", projection: { value: 5000 } })).toBe("unknown");
  });
  it("keeps an allowance already passed as passed, even when the reading is old", () => {
    expect(key({ percent: 100, condition: "unknown" })).toBe("over");
  });
  it("warns before the limit: the forecast, then 80 %, then an unusual day", () => {
    expect(key({ projection: { value: 1001 } })).toBe("may_pass");
    expect(key({ projection: { value: 1000 } })).toBe("within");
    expect(key({ percent: 80 })).toBe("watch");
    expect(key({ signal: "low" })).toBe("watch");
    expect(key({})).toBe("within");
  });
});
