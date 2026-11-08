import { describe, expect, it } from "vitest";
import { detectFile, safeName } from "./change-files";

describe("change attachments", () => {
  it("accepts files whose content matches their type", () => {
    expect(detectFile("report.pdf", Buffer.from("%PDF-1.7\n..."))).toEqual({
      mime: "application/pdf",
    });
    expect(
      detectFile(
        "shot.PNG",
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
      ),
    ).toEqual({ mime: "image/png" });
    expect(
      detectFile(
        "splunkd.log",
        Buffer.from("11-07-2026 ERROR TcpOutputProc - blocked\n"),
      ),
    ).toEqual({ mime: "text/plain" });
    expect(
      detectFile("hosts.csv", Buffer.from("host,count\nweb01,5\n")),
    ).toEqual({ mime: "text/csv" });
  });
  it("refuses renamed or unsupported files", () => {
    expect(detectFile("tool.exe", Buffer.from("MZ"))).toHaveProperty("problem");
    expect(detectFile("page.html", Buffer.from("<script>"))).toHaveProperty(
      "problem",
    );
    expect(detectFile("fake.pdf", Buffer.from("MZ\x90\x00"))).toMatchObject({
      problem: expect.stringMatching(/isn't a PDF/),
    });
    expect(
      detectFile("bin.log", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1])),
    ).toHaveProperty("problem");
    expect(
      detectFile("big.txt", Buffer.alloc(10 * 1024 * 1024 + 1, 0x61)),
    ).toMatchObject({ problem: expect.stringMatching(/10 MB/) });
    expect(detectFile("empty.csv", Buffer.alloc(0))).toHaveProperty("problem");
  });
  it("keeps only a plain file name", () => {
    expect(safeName("../../etc/passwd")).toBe("passwd");
    expect(safeName('C:\\Users\\x\\evil"<>.txt')).toBe("evil___.txt");
  });
});
