// Run with: npm test (uses the server's vitest with globals; the web app adds no test dependency).
import { duration, readResult, siemVerdict } from "./facts";

declare const test: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => {
  toBe: (w: unknown) => void;
  toEqual: (w: unknown) => void;
};
const assert = {
  equal: (a: unknown, b: unknown) => expect(a).toBe(b),
  deepEqual: (a: unknown, b: unknown) => expect(a).toEqual(b),
};

test("volume drop: short verdict, numbers as facts, a minimum limit", () => {
  const r = readResult({
    kind: "telemetry_volume",
    condition: "degraded",
    evidence: "fresh",
    value: 50,
    detail: { count: 2260, normal: 7190, percent: 31, days: 7 },
  });
  assert.equal(r.verdict, "Down 69% from normal");
  assert.deepEqual(
    r.facts.map((f) => [f.label, f.value]),
    [
      ["This hour", "2,260"],
      ["Normal", "7,190"],
      ["Allowed", "≥ 3,595"],
    ],
  );
  assert.equal(r.limit?.direction, "min");
  assert.equal(r.limit?.limit, 3595);
});

test("volume still learning is never called normal", () => {
  const r = readResult({
    kind: "telemetry_volume",
    condition: "unknown",
    evidence: "never_observed",
    detail: { count: 10, days: 1 },
  });
  assert.equal(r.verdict, "Still learning what is normal");
  assert.equal(r.limit, undefined);
});

test("silence: Not reporting names how long", () => {
  const r = readResult({
    kind: "telemetry_host",
    condition: "broken",
    evidence: "fresh",
    value: 10,
    late_minutes: 5,
    detail: { silentMinutes: 125 },
  });
  assert.equal(r.verdict, "Not reporting for 2 h 5 min");
  assert.equal(r.facts[0].value, "2 h 5 min ago");
  assert.equal(r.limit?.direction, "max");
});

test("cannot read is said as such, never as down", () => {
  const r = readResult({
    kind: "telemetry_index",
    condition: "unknown",
    evidence: "integration_failed",
    value: 30,
    detail: {},
    explanation: "Could not search the customer's Splunk (timeout).",
  });
  assert.equal(r.verdict, "OpsX cannot read the Splunk");
});

test("allowance over the limit", () => {
  const r = readResult({
    kind: "ingestion_allowance",
    condition: "broken",
    evidence: "fresh",
    detail: {
      usedMib: 34.67,
      approvedMib: 20,
      percent: 173.35,
      day: "2026-10-28",
    },
  });
  assert.equal(r.verdict, "Over the allowance by 14.7 MiB");
});

test("quality names the first problem", () => {
  const r = readResult({
    kind: "telemetry_quality",
    condition: "degraded",
    evidence: "fresh",
    value: 5,
    detail: { count: 3960, p50Minutes: 0, p95Minutes: 0, future: 400, old: 0 },
  });
  assert.equal(r.verdict, "400 events dated in the future");
});

test("unknown kind falls back to the first sentence", () => {
  const r = readResult({
    kind: null,
    condition: "degraded",
    explanation: "Yellow: IOWait. Something else.",
  });
  assert.equal(r.verdict, "Yellow: IOWait.");
});

test("durations", () => {
  assert.equal(duration(45), "45 min");
  assert.equal(duration(120), "2 h");
  assert.equal(duration(2880), "2 d");
});

test("siem: a red IOWait is not on the data path", () => {
  assert.equal(
    siemVerdict("broken", [{ name: "Resource Usage › IOWait", health: "red" }]),
    "IOWait red · not on the data path",
  );
  assert.equal(
    siemVerdict("degraded", [{ name: "Data Forwarding › TCPOutAutoLB", health: "yellow" }]),
    "On the data path: TCPOutAutoLB yellow",
  );
});
