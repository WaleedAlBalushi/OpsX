import { describe, expect, it } from "vitest";
import {
  bucketMinutes,
  canonical,
  findGaps,
  fingerprint,
  keptFrom,
  verdict,
} from "./delivery";

const T = Date.parse("2026-11-12T10:00:00Z");
const min = (m: number) => T + m * 60_000;
// One event per minute from `a` to `b` (exclusive), as Splunk returns buckets that have events.
const every = (a: number, b: number) =>
  Array.from({ length: b - a }, (_, i) => ({
    start: new Date(min(a + i)),
    count: 3,
  }));

describe("delivery · buckets and gaps", () => {
  it("finer buckets for shorter windows", () => {
    expect(bucketMinutes(T, min(240))).toBe(1);
    expect(bucketMinutes(T, min(3 * 1440))).toBe(5);
    expect(bucketMinutes(T, min(20 * 1440))).toBe(15);
  });
  it("a silence longer than the source's rhythm is a gap; a short pause is not", () => {
    const buckets = [...every(0, 80), ...every(115, 240)];
    const r = findGaps({
      buckets,
      fromMs: T,
      toMs: min(240),
      stepMinutes: 1,
      typicalGapSeconds: 60,
    });
    expect(r.gaps).toEqual([
      {
        from: "2026-11-12T11:20:00.000Z",
        to: "2026-11-12T11:55:00.000Z",
        minutes: 35,
      },
    ]);
    expect(r.minGapMinutes).toBe(5);
    const short = findGaps({
      buckets: [...every(0, 100), ...every(103, 240)],
      fromMs: T,
      toMs: min(240),
      stepMinutes: 1,
      typicalGapSeconds: 60,
    });
    expect(short.gaps).toEqual([]);
  });
  it("silence at the end of the window counts; nothing at all is one gap", () => {
    const end = findGaps({
      buckets: every(0, 200),
      fromMs: T,
      toMs: min(240),
      stepMinutes: 1,
      typicalGapSeconds: 60,
    });
    expect(end.gaps.map((g) => g.minutes)).toEqual([40]);
    const none = findGaps({
      buckets: [],
      fromMs: T,
      toMs: min(240),
      stepMinutes: 1,
      typicalGapSeconds: null,
    });
    expect(none.gaps.map((g) => g.minutes)).toEqual([240]);
  });
  it("time the index no longer keeps is not a gap", () => {
    const r = findGaps({
      buckets: every(120, 240),
      fromMs: T,
      toMs: min(240),
      stepMinutes: 1,
      typicalGapSeconds: 60,
      dataFromMs: min(120),
    });
    expect(r.gaps).toEqual([]);
  });
});

describe("delivery · retention and proof", () => {
  it("kept from the later of retention and the oldest event", () => {
    const now = Date.parse("2026-11-20T00:00:00Z");
    expect(keptFrom({ nowMs: now, retentionDays: 10, oldestEvent: null })).toBe(
      Date.parse("2026-11-10T00:00:00Z"),
    );
    expect(
      keptFrom({
        nowMs: now,
        retentionDays: 90,
        oldestEvent: "2026-11-15T00:00:00Z",
      }),
    ).toBe(Date.parse("2026-11-15T00:00:00Z"));
    expect(
      keptFrom({ nowMs: now, retentionDays: null, oldestEvent: null }),
    ).toBeNull();
  });
  it("the same answer always gives the same fingerprint; any change gives another", () => {
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(
      '{"a":[2,{"c":4,"d":3}],"b":1}',
    );
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ b: 2, a: 1 }));
    expect(fingerprint({ a: 1, b: 2 })).not.toBe(fingerprint({ a: 1, b: 3 }));
    expect(fingerprint({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
  it("answers in one sentence, honest about what cannot be verified", () => {
    expect(
      verdict({
        what: "host fw01 (index opsx_aster)",
        events: 12345,
        gaps: [{ from: "", to: "", minutes: 35 }],
        notKeptBefore: null,
        windowText:
          "between 12 Nov 2026, 13:00 and 12 Nov 2026, 17:00 (Asia/Bahrain)",
      }),
    ).toBe(
      "Yes: 12,345 events from host fw01 (index opsx_aster) were received between 12 Nov 2026, 13:00 and 12 Nov 2026, 17:00 (Asia/Bahrain), with 1 gap(s) longer than its usual rhythm (longest 35 min).",
    );
    expect(
      verdict({
        what: "index x",
        events: 0,
        gaps: [],
        notKeptBefore: "1 Nov 2026, 00:00",
        windowText: "today",
      }),
    ).toBe(
      "No events from index x were received today. Data before 1 Nov 2026, 00:00 is no longer kept by the index, so that part cannot be verified.",
    );
  });
});
