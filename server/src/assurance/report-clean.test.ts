import { describe, expect, it } from "vitest";
import { checkDocument, cleanDocument, type CleanContext } from "./report-clean";

const ctx = (over: Partial<CleanContext> = {}): CleanContext => ({
  audience: "customer",
  customer: "Aster Finance",
  others: ["Cedar Logistics"],
  infrastructure: ["opsx-core-01"],
  staff: [["ada", "Ada Admin"]],
  ...over,
});
const doc = (...blocks: unknown[]) => checkDocument({ title: "Report", sections: [{ title: "Evidence", blocks }] });
const text = (r: { doc: unknown }) => JSON.stringify(r.doc);

describe("cleanDocument", () => {
  it("leaves a customer copy without other customers' rows, lines, blocks and sections", () => {
    const r = cleanDocument(
      checkDocument({
        title: "Report",
        filters: ["Customer: Cedar Logistics", "Index: main"],
        sections: [
          { title: "Cedar Logistics", blocks: [{ k: "text", text: "x" }] },
          { title: "All", blocks: [
            { k: "table", head: ["Customer", "State"], rows: [["Aster Finance", "Broken"], ["Cedar Logistics", "Healthy"]] },
            { k: "list", items: ["aster-dc01", { t: "shared with CEDAR LOGISTICS" }] },
            { k: "text", text: "Same fault as Cedar Logistics" },
          ] },
        ],
      }),
      ctx(),
    );
    expect(text(r)).not.toMatch(/cedar/i);
    expect(text(r)).toContain("aster-dc01");
    expect(text(r)).toContain("Aster Finance");
    expect(r.removed).toBe(5);
  });

  it("keeps the report's own name when another customer's name is part of it", () => {
    const r = cleanDocument(doc({ k: "text", text: "Aster Finance is healthy" }, { k: "text", text: "Aster is healthy" }), ctx({ others: ["Aster"] }));
    expect(text(r)).toContain("Aster Finance is healthy");
    expect(text(r)).not.toContain('"Aster is healthy"');
  });

  it("replaces addresses, AWS identifiers, paths, staff and shared servers, and drops searches and internal parts", () => {
    const r = cleanDocument(
      doc(
        { k: "text", text: "i-0abc12345678 at 10.1.2.3:9997 in 111122223333 reads /opt/splunk/etc/x.conf from s3://bucket/a, opsx-core-01, checked by ada · Ada Admin" },
        { k: "code", text: "index=main" },
        { k: "table", internal: true, head: ["a"], rows: [["secret plan"]] },
      ),
      ctx(),
    );
    expect(text(r)).not.toMatch(/i-0abc|10\.1\.2\.3|111122223333|\/opt\/|s3:|opsx-core|ada|Ada|index=main|secret plan/);
    expect(text(r)).toContain("[address]");
  });

  it("finds them next to any punctuation", () => {
    for (const t of ["111122223333, then", "(111122223333)", "acct 111122223333.", "10.1.2.3.", "10.1.2.3, 10.1.2.4", "i-0a51000000a5e7.", "/etc/passwd.", "fe, 10.0.0.0/16"])
      expect(text(cleanDocument(doc({ k: "text", text: t }), ctx()))).not.toMatch(/1111|10\.[01]|0a51|passwd/);
  });

  it("keeps numbers and versions that only look like identifiers", () => {
    const t = "Splunk 9.3.2 indexed 1,234,567,890,123 events, 12.5 GB, on 2026-12-12";
    expect(text(cleanDocument(doc({ k: "text", text: t }), ctx()))).toContain(t);
  });

  it("hides secrets in both copies and nothing else in an internal one", () => {
    const b = { k: "text", text: "Cedar Logistics 10.1.2.3 password=hunter22 AKIAABCDEFGHIJKLMNOP" };
    const r = cleanDocument(doc(b), ctx({ audience: "internal" }));
    expect(text(r)).toContain("Cedar Logistics 10.1.2.3 password=[hidden] [hidden]");
    expect(r.removed).toBe(0);
  });

  it("gives a customer a diagram only when its text needs no cleaning", () => {
    const svg = (s: string) => ({ k: "image", alt: "Map", src: `data:image/svg+xml;base64,${Buffer.from(`<svg><text>${s}</text></svg>`).toString("base64")}` });
    expect(text(cleanDocument(doc(svg("aster-dc01")), ctx()))).toContain("data:image/svg");
    for (const s of ["Cedar Logistics", "10.0.0.4"]) expect(text(cleanDocument(doc(svg(s)), ctx()))).not.toContain("data:image/svg");
    expect(text(cleanDocument(doc({ k: "image", alt: "x", src: "data:image/png;base64,AAAA" }), ctx()))).not.toContain("data:image/png");
  });
});

describe("checkDocument", () => {
  it("refuses unknown content and images loaded from an address", () => {
    expect(() => checkDocument({ title: "x", sections: [{ blocks: [{ k: "html", html: "<b>" }] }] })).toThrow();
    expect(() => checkDocument({ title: "x", sections: [{ blocks: [{ k: "image", src: "https://example.com/a.png" }] }] })).toThrow();
    expect(() => checkDocument({ title: "", sections: [] })).toThrow();
  });
});
