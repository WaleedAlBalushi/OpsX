import { describe, expect, it } from "vitest";
import { analyse, Member, nodeOf } from "./situations";
import { noiseFree, RunIssue } from "./lab";

// Fixes from the 2026-11-05 lab run on the AWS lab (FYODOR-L stopped with replay_control.py).

const T = new Date("2026-11-05T06:34:00Z");
let n = 0;
const m = (o: Partial<Member>) =>
  nodeOf({
    id: `m${++n}`,
    title: "Host keeps sending · opsx_aster/FYODOR-L",
    condition: "broken",
    evidence: "fresh",
    explanation:
      "No new events from host FYODOR-L in opsx_aster for 16 min — more than the 10 min allowed.",
    customerId: "aster",
    connectionId: "splunk01",
    kind: "telemetry_host",
    subject: "opsx_aster/FYODOR-L",
    openedAt: T,
    situationId: null,
    pinned: false,
    ...o,
  });
const run = (members: ReturnType<typeof m>[]) =>
  analyse({
    members,
    now: T,
    connectionNames: ["Splunk 01 – Aster"],
    items: [],
    rootSteps: [],
    changes: [],
  });

describe("one host and the log type that stopped with it", () => {
  it("is that host stopping, not a shared path before Splunk", () => {
    const a = run([
      m({}),
      m({
        kind: "telemetry_sourcetype",
        subject: "opsx_aster/WinEventLog:Security",
        condition: "degraded",
      }),
    ]);
    expect(a.title).toBe("FYODOR-L stopped sending · 1 log type with it");
    expect(a.cause).toMatch(
      /^FYODOR-L stopped sending — its log types stopped with it/,
    );
    expect(a.cause).not.toMatch(/network, a collector or a forwarder/);
  });
  it("two hosts stopping together is still a shared path", () => {
    const a = run([m({}), m({ subject: "opsx_aster/BSTOLL-L" })]);
    expect(a.cause).toMatch(/shared path before Splunk/);
  });
});

describe("a Splunk health warning off the data path", () => {
  it("names the warning without claiming an effect either way", () => {
    const a = run([
      m({
        kind: null,
        subject: null,
        title: "Splunk health · Splunk 01 – Aster",
        explanation: "Red on Splunk 01: Resource Usage › IOWait.",
        notGreen: ["IOWait"],
      }),
    ]);
    expect(a.cause).toMatch(
      /reported by .*\(IOWait\), with no effect on data arriving shown/,
    );
    expect(a.cause).not.toMatch(/on the data path$/);
  });
});

describe("lab: no noise when one source stops", () => {
  const at = new Date("2026-11-05T06:40:00Z");
  const issue = (o: Partial<RunIssue>): RunIssue => ({
    id: `r${++n}`,
    title: "t",
    condition: "broken",
    evidence: "fresh",
    kind: "telemetry_host",
    subject: "opsx_aster/FYODOR-L",
    health: false,
    opened_at: at,
    situation_id: "s1",
    ...o,
  });
  const hit = issue({});
  it("accepts the host's own log type that stopped with it", () => {
    const own = issue({
      kind: "telemetry_sourcetype",
      subject: "opsx_aster/WinEventLog:Security",
      condition: "degraded",
    });
    expect(noiseFree(hit, [hit, own])).toBe(true);
  });
  it("counts another host, a whole index, or an unrelated log type as noise", () => {
    expect(
      noiseFree(hit, [hit, issue({ subject: "opsx_aster/BSTOLL-L" })]),
    ).toBe(false);
    expect(
      noiseFree(hit, [
        hit,
        issue({ kind: "telemetry_index", subject: "opsx_aster" }),
      ]),
    ).toBe(false);
    expect(
      noiseFree(hit, [
        hit,
        issue({
          kind: "telemetry_sourcetype",
          subject: "opsx_aster/stream:dns",
          situation_id: "s2",
        }),
      ]),
    ).toBe(false);
  });
});
