// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
import { categoryOf, everyText } from "./logtype-words";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

describe("log type words", () => {
  it("names common log types and keeps unknown ones", () => {
    expect(categoryOf("WinEventLog:Security")).toBe("Windows security events");
    expect(categoryOf("XmlWinEventLog:Microsoft-Windows-Sysmon/Operational")).toBe("Sysmon (process, network and file activity)");
    expect(categoryOf("stream:dns")).toBe("Network capture · DNS");
    expect(categoryOf("my:custom")).toBe("my:custom");
  });
  it("says how often in plain words", () => {
    expect(everyText(30)).toBe("about every 30 s");
    expect(everyText(600)).toBe("about every 10 min");
    expect(everyText(4 * 3600)).toBe("about every 4 h");
    expect(everyText(null)).toBe(null);
  });
});
