// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
import { nextSort, pageOf, sortRows } from "./table-logic";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void; toEqual: (w: unknown) => void };

type R = { id: string; n: number | null; s: string | null };
const rows: R[] = [
  { id: "a", n: 3, s: "beta" },
  { id: "b", n: null, s: "Alpha" },
  { id: "c", n: 1, s: null },
  { id: "d", n: 3, s: "item 10" },
  { id: "e", n: 2, s: "item 9" },
];
const v = (r: R, k: string) => (k === "n" ? r.n : r.s);
const ids = (xs: R[]) => xs.map((x) => x.id).join("");

describe("sorting long lists", () => {
  it("sorts numbers both ways and keeps missing values last either way (a dash is not a zero)", () => {
    expect(ids(sortRows(rows, { key: "n", dir: "asc" }, v))).toBe("ceadb");
    expect(ids(sortRows(rows, { key: "n", dir: "desc" }, v))).toBe("adecb");
  });
  it("sorts text case-insensitively and numerically ('item 9' before 'item 10')", () => {
    expect(ids(sortRows(rows, { key: "s", dir: "asc" }, v))).toBe("baedc");
  });
  it("keeps the original order without a sort and for ties", () => {
    expect(ids(sortRows(rows, null, v))).toBe("abcde");
    expect(ids(sortRows(rows, { key: "n", dir: "asc" }, v)).indexOf("ad") >= 0).toBe(true);
  });
  it("first click uses the column's natural direction, the second flips it", () => {
    expect(nextSort(null, "at", "desc")).toEqual({ key: "at", dir: "desc" });
    expect(nextSort({ key: "at", dir: "desc" }, "at")).toEqual({ key: "at", dir: "asc" });
    expect(nextSort({ key: "at", dir: "desc" }, "who")).toEqual({ key: "who", dir: "asc" });
  });
});

describe("paging", () => {
  const many = Array.from({ length: 112 }, (_, i) => i);
  it("says which rows are shown", () => {
    const p = pageOf(many, 1, 50);
    expect([p.from, p.to, p.total, p.pages, p.rows.length]).toEqual([51, 100, 112, 3, 50]);
  });
  it("clamps the page when a filter shrinks the list", () => {
    const p = pageOf(many.slice(0, 20), 2, 50);
    expect([p.page, p.from, p.to]).toEqual([0, 1, 20]);
  });
  it("shows 0 of 0 for an empty list, never 1–0", () => {
    const p = pageOf([], 0, 50);
    expect([p.from, p.to, p.pages]).toEqual([0, 0, 1]);
  });
});
