import { describe, expect, it } from "vitest";
import { docCsv, isWay, isWide, paginate, splitColumns, squash, tidy, worstOf, type Piece, type ReportDoc } from "./model";

const whole = (h: number, keepWithNext = false): Piece => ({ head: 0, rows: [], rest: h, keepWithNext });
const table = (n: number, h = 20): Piece => ({ head: 30, rows: Array(n).fill(h) as number[], rest: 10 });

describe("isWay", () => {
  it("leaves out ways to other pages and keeps every title, whatever it starts with", () => {
    for (const t of ["Details", "Why? →", "Open the alarm", "Show all 52", "Open", "Change how it is reached"]) expect(isWay(t)).toBe(true);
    for (const t of ["Open SSH port to the internet", "Change of the index stopped arriving", "More than 5 hosts silent", "Show-window host silent", "Set up account locked"]) expect(isWay(t)).toBe(false);
  });
});

describe("squash", () => {
  it("drops screen instructions and empty separators, never evidence", () => {
    expect(squash("1 · click to list only these")).toBe("1");
    expect(squash("AWS lab ·  · eu-north-1 ·")).toBe("AWS lab · eu-north-1");
    expect(squash("User click to download blocked · high")).toBe("User click to download blocked · high");
  });
});

describe("worstOf", () => {
  it("never lets a good state hide a worse one, and unknown is worse than healthy", () => {
    expect(worstOf(["ok", "bad", "warn"])).toBe("bad");
    expect(worstOf(["ok", "warn", "ok"])).toBe("warn");
    expect(worstOf(["ok", "unk"])).toBe("unk");
    expect(worstOf([undefined, "ok", "info"])).toBe("ok");
    expect(worstOf([undefined])).toBeUndefined();
  });
});

describe("paginate", () => {
  it("splits a long table over pages, every row once, with its head counted on each page", () => {
    const pages = paginate([table(100)], 400, 200);
    const parts = pages.flat();
    expect(parts[0]).toMatchObject({ from: 0, to: 8, more: true });
    expect(parts.map((p) => p.to - p.from).reduce((a, b) => a + b, 0)).toBe(100);
    parts.slice(1).forEach((p, i) => expect(p.from).toBe(parts[i]!.to));
    expect(pages.length).toBe(1 + Math.ceil(92 / 18));
  });
  it("never leaves a heading alone at the foot of a page", () => {
    const pages = paginate([whole(360), whole(30, true), table(5)], 400, 400);
    expect(pages[0]!.map((f) => f.i)).toEqual([0]);
    expect(pages[1]!.map((f) => f.i)).toEqual([1, 2]);
  });
  it("makes no blank page, also when one thing is taller than a page", () => {
    for (const p of [[whole(900), whole(50)], [table(1, 900)], [whole(400), whole(400)], [whole(10, true)]]) {
      const pages = paginate(p, 400, 300);
      // Only the first page may hold no piece: it has the letterhead.
      expect(pages.slice(1).every((x) => x.length > 0)).toBe(true);
      expect(new Set(pages.flat().map((f) => f.i)).size).toBe(p.length);
    }
  });
});

describe("a legend under the last row", () => {
  it("stays on the page with at least one row, and doesn't push the first rows away", () => {
    const pages = paginate([{ head: 100, rows: Array(5).fill(40) as number[], rest: 10, tail: 90 }], 400, 250);
    expect(pages[0]![0]).toMatchObject({ from: 0, to: 3 });
    expect(pages[1]![0]).toMatchObject({ from: 3, to: 5, more: false });
    const tight = paginate([{ head: 0, rows: Array(4).fill(100) as number[], rest: 0, tail: 90 }], 400, 400);
    expect(tight.map((p) => p[0]!.to)).toEqual([3, 4]);
  });
});

describe("a picture", () => {
  it("shrinks into the space left instead of leaving its heading or half a page behind", () => {
    const picture: Piece = { head: 0, rows: [], rest: 500, min: 240 };
    const [first] = paginate([whole(30, true), picture], 600, 330);
    expect(first!.map((f) => f.i)).toEqual([0, 1]);
    expect(first![1]!.fit).toBe(300);
    // Too little room even for the smallest: heading and picture go to the next page together.
    expect(paginate([whole(30, true), picture], 600, 200).map((p) => p.map((f) => f.i))).toEqual([[], [0, 1]]);
  });
});

describe("splitColumns", () => {
  it("keeps every column once and repeats the first in each part", () => {
    const parts = splitColumns(25, 10);
    expect(parts.every((p) => p[0] === 0 && p.length <= 10)).toBe(true);
    expect(parts.flatMap((p) => p.slice(1))).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(splitColumns(5, 10)).toEqual([[0, 1, 2, 3, 4]]);
  });
});

const doc = (over: Partial<ReportDoc> = {}): ReportDoc => ({ title: "T", kind: "K", timeZone: "UTC", filters: [], sections: [], ...over });

describe("tidy", () => {
  it("drops empty sections but keeps a heading whose sub-sections have content", () => {
    const t = tidy([
      { title: "Empty", blocks: [{ k: "list", items: [] }] },
      { title: "Parent", blocks: [] },
      { title: "Child", level: 2, blocks: [{ k: "text", text: "x" }] },
      { title: "Alone", blocks: [] },
    ]);
    expect(t.map((s) => s.title)).toEqual(["Parent", "Child"]);
  });
});

describe("docCsv", () => {
  const csv = docCsv(
    doc({
      title: "Matrix\nx",
      sections: [
        { title: "M", blocks: [{ k: "matrix", rowHead: "Host", cols: ["sec", "sys"], na: "not sent", states: { lost: { word: "Not reporting", means: "", mark: "✕", s: "bad" } }, rows: [{ label: "=cmd", cells: ["lost", null] }] }] },
        { title: "B", blocks: [{ k: "bars", label: "Events", points: [{ l: "10:00", v: null, s: "unk" }, { l: "11:00", v: 0, s: "info" }] }] },
      ],
    }),
    "RPT-00001",
  );
  it("writes states as words, a missing value as not measured, and never a formula", () => {
    expect(csv).toContain("'=cmd,Not reporting,not sent");
    expect(csv).toContain("10:00,not measured");
    expect(csv).toContain("11:00,0");
    expect(csv.split("\r\n")[0]).toBe("# Matrix x");
  });
});

describe("isWide", () => {
  it("turns the paper for wide tables and matrices only", () => {
    const t = (n: number) => doc({ sections: [{ title: "", blocks: [{ k: "table", head: Array(n).fill("h") as string[], rows: [["a"]] }] }] });
    expect(isWide(t(7))).toBe(false);
    expect(isWide(t(8))).toBe(true);
  });
});
