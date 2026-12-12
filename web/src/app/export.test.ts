import { describe, expect, it } from "vitest";
import { cell, fileName } from "./export";

describe("exports", () => {
  it("quotes CSV values and never lets a spreadsheet run a formula", () => {
    expect(cell("WIN-SRV-003")).toBe("WIN-SRV-003");
    expect(cell('a "quoted", value')).toBe('"a ""quoted"", value"');
    expect(cell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(cell("+1")).toBe("'+1");
    expect(cell("-2")).toBe("'-2");
    expect(cell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(cell(null)).toBe("");
    expect(cell(42)).toBe("42");
  });
  it("names files after what and whom they hold, with the date", () => {
    expect(fileName("Host and log type matrix Cedar", "csv")).toMatch(/^opsx-host-and-log-type-matrix-cedar-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
