// Run with: npm test. Declares the vitest globals it uses (the web app has no test dependency; see nav.test.ts).
import { firstLine } from "./explain-text";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toEqual: (w: unknown) => void; toBe: (w: unknown) => void };

describe("long explanations fold to their first sentence (owner review 11 Dec)", () => {
  it("leaves a short text alone", () => {
    expect(firstLine("Exactly the reads switched on.")).toBe(null);
  });
  it("keeps the first sentence of a long text, without its full stop", () => {
    const t = "Tag rules decide whose resources are whose. Without a match the account's customer applies, or the resource is shared, and rules never change AWS.";
    expect(firstLine(t)).toBe("Tag rules decide whose resources are whose");
  });
  it("cuts a long first sentence at a word, with an ellipsis", () => {
    const t = "word ".repeat(60).trim();
    const out = firstLine(t) as string;
    expect(out.endsWith("…")).toBe(true);
    expect(out.length <= 97).toBe(true);
    expect(out.includes("  ")).toBe(false);
  });
  it("collapses line breaks written into JSX", () => {
    const t = "OpsX reads AWS with its read-only role.\n        To change anything it uses a second role, assumed only by the operator process, after approval.";
    expect(firstLine(t)).toBe("OpsX reads AWS with its read-only role");
  });
});
