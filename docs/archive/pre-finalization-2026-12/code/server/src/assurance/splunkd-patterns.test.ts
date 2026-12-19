import { describe, expect, it } from "vitest";
import type { Pattern } from "../connectors/splunkd-log";
import {
  isFilterText,
  isSigId,
  linesSpl,
  parseRange,
  patternsSpl,
} from "../connectors/splunkd-log";
import { classify, explain, noiseReason, worthALook } from "./splunkd-patterns";

const NOW = new Date("2026-10-29T12:00:00Z");
const p = (over: Partial<Pattern>): Pattern => ({
  id: "a".repeat(32),
  level: "ERROR",
  component: "TcpOutputProc",
  pattern: "Connection to <ip> failed",
  example: "",
  count: 10,
  last24h: 1,
  days: 3,
  first: new Date("2026-10-20T00:00:00Z"),
  last: NOW,
  hosts: ["s01"],
  ...over,
});

describe("splunkd.log patterns", () => {
  it("accepts only 4h or 1–30 days", () => {
    expect(parseRange("4h")).toEqual({ earliest: "-4h", hours: 4 });
    expect(parseRange("13d")).toEqual({ earliest: "-13d", hours: 312 });
    expect(parseRange("31d")).toBeNull();
    expect(parseRange("0d")).toBeNull();
    expect(parseRange("7d | delete")).toBeNull();
  });

  it("refuses filter values that could change the search", () => {
    expect(isSigId("a".repeat(32))).toBe(true);
    expect(isSigId('x" | delete')).toBe(false);
    expect(isFilterText("connection refused")).toBe(true);
    expect(isFilterText('a" OR 1=1')).toBe(false);
    expect(isFilterText("50%")).toBe(false);
  });

  it("builds searches without backslashes and with bounded output", () => {
    expect(patternsSpl()).not.toContain("\\");
    expect(patternsSpl()).toContain("head 300");
    const spl = linesSpl({
      level: "ERROR",
      sigId: "b".repeat(32),
      offset: 100,
      limit: 100,
    });
    expect(spl).toContain('where log_level="ERROR"');
    expect(spl).toContain(`where sig_id="${"b".repeat(32)}"`);
    expect(spl).toContain("head 201");
    expect(spl).toContain("where n > 100");
    expect(linesSpl({ level: "errors", offset: 0, limit: 10 })).toContain(
      'where log_level!="WARN"',
    );
  });

  it("marks a pattern first seen in the last 24 h as new", () => {
    expect(
      classify(p({ first: new Date("2026-10-29T08:00:00Z") }), 7 * 24, NOW),
    ).toBe("new");
  });

  it("marks a jump against the daily average as rising", () => {
    expect(classify(p({ count: 46, last24h: 40, days: 4 }), 7 * 24, NOW)).toBe(
      "rising",
    );
  });

  it("folds warnings unless new or rising, never an error", () => {
    expect(classify(p({ days: 7, count: 70, last24h: 10 }), 7 * 24, NOW)).toBe(
      "steady",
    );
    expect(worthALook("WARN", "steady")).toBe(false);
    expect(worthALook("WARN", "occasional")).toBe(false);
    expect(worthALook("WARN", "rising")).toBe(true);
    expect(worthALook("ERROR", "steady")).toBe(true);
    expect(worthALook("ERROR", "noise")).toBe(false);
  });

  it("recognises known noise and keeps the reason", () => {
    const n = p({
      component: "HttpListener",
      level: "WARN",
      pattern: "Socket error from <ip> while idling: Connection closed",
    });
    expect(classify(n, 24, NOW)).toBe("noise");
    expect(noiseReason(n)).toMatch(/closed its connection/);
  });

  it("explains components in plain words and admits when it cannot", () => {
    expect(explain("DateParserVerbose").area).toBe("Timestamps");
    expect(explain("IPCBroker").area).toBe("KV store");
    expect(explain("HttpClientRequest").area).toMatch(/own services/);
    expect(explain("SomethingNew").harm).toMatch(/No general description/);
  });
});
