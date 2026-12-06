// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
import { licencePercent, size, sizeOfBytes } from "./deck";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

const MiB = 1024 * 1024;

describe("data sizes", () => {
  it("never shows a small licence use as 0.0 GiB", () => {
    expect(sizeOfBytes(30 * MiB)).toBe("30 MiB");
    expect(sizeOfBytes(512 * MiB)).toBe("512 MiB");
    expect(sizeOfBytes(1024 * MiB)).toBe("1.00 GiB");
    expect(sizeOfBytes(null)).toBe("—");
  });
  it("switches MiB to GiB at 1024 MiB", () => {
    expect(size(100)).toBe("100 MiB");
    expect(size(6.04)).toBe("6 MiB");
    expect(size(1536)).toBe("1.50 GiB");
  });
  it("keeps a decimal for a small share of the licence", () => {
    expect(licencePercent(30 * MiB, 500 * MiB)).toBe("6%");
    expect(licencePercent(31 * MiB, 500 * MiB)).toBe("6.2%");
    expect(licencePercent(1, 500 * MiB)).toBe("<0.1%");
    expect(licencePercent(0, 500 * MiB)).toBe("0%");
    expect(licencePercent(400 * MiB, 500 * MiB)).toBe("80%");
  });
});
