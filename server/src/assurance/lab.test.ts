import { describe, expect, it } from "vitest";
import { judgeRun, SCENARIOS } from "./lab";
import { concludeHealth, concludeSilent, choosePlaybook } from "./playbooks";

const T = new Date("2026-10-28T10:00:00Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
const issue = (o: Partial<Parameters<typeof judgeRun>[2][0]>) => ({
  id: "i1",
  title: "Host keeps sending · opsx_aster/PCERF-L",
  condition: "broken",
  evidence: "fresh",
  kind: "telemetry_host",
  health: false,
  opened_at: at(20),
  ...o,
});

describe("lab proof", () => {
  const run = { started_at: T, finished_at: null };
  it("detected = matching issue opened after the start, with minutes to detect", () => {
    expect(
      judgeRun(SCENARIOS.one_source_silent, run, [issue({})], at(30)),
    ).toMatchObject({
      state: "detected",
      minutes: 20,
    });
  });
  it("an issue already open before the start proves nothing", () => {
    expect(
      judgeRun(
        SCENARIOS.one_source_silent,
        run,
        [issue({ opened_at: at(-5) })],
        at(30),
      ).state,
    ).toBe("already_open");
  });
  it("waiting inside the window, missed after it", () => {
    expect(judgeRun(SCENARIOS.whole_feed_silent, run, [], at(10)).state).toBe(
      "waiting",
    );
    expect(judgeRun(SCENARIOS.whole_feed_silent, run, [], at(31)).state).toBe(
      "missed",
    );
  });
  it("connection loss must be Unknown — a Broken during the run is a violation", () => {
    const j = judgeRun(
      SCENARIOS.splunk_unreachable,
      run,
      [
        issue({
          condition: "unknown",
          evidence: "integration_failed",
          opened_at: at(5),
        }),
        issue({ id: "i2", opened_at: at(6) }),
      ],
      at(10),
    );
    expect(j.state).toBe("detected");
    expect(j.violations).toHaveLength(1);
  });
});

describe("playbooks", () => {
  it.each([
    [
      { kind: "telemetry_host", evidence: "fresh", health: false },
      "source_silent",
    ],
    [
      { kind: "telemetry_host", evidence: "integration_failed", health: false },
      "cannot_read",
    ],
    [
      { kind: "ingestion_allowance", evidence: "fresh", health: false },
      "ingestion_over",
    ],
    [{ kind: null, evidence: "fresh", health: true }, "splunk_unhealthy"],
  ])("%j → %s", (i, id) => expect(choosePlaybook(i)).toBe(id));

  it("one quiet host while the rest arrives points at that sender", () => {
    expect(
      concludeSilent({
        source: "host PCERF-L",
        index: "opsx_aster",
        wholeIndex: false,
        freshOthers: 40,
        totalOthers: 41,
        splunk: "healthy",
      }),
    ).toMatch(/^Only host PCERF-L stopped: 40 of 41 other sources/);
  });
  it("nothing arriving points at the data path", () => {
    expect(
      concludeSilent({
        source: "host X",
        index: "opsx_aster",
        wholeIndex: false,
        freshOthers: 0,
        totalOthers: 41,
        splunk: "healthy",
      }),
    ).toMatch(/^The whole feed into opsx_aster stopped/);
  });
  it("an unhealthy Splunk comes first", () => {
    expect(
      concludeSilent({
        source: "host X",
        index: "i",
        wholeIndex: false,
        freshOthers: 0,
        totalOthers: 1,
        splunk: "broken",
      }),
    ).toMatch(/^Splunk itself reports problems/);
  });
  it("low disk is named as the likely cause", () => {
    expect(
      concludeHealth({
        notGreen: [
          { name: "Index Processor › Disk Space", health: "red", reasons: [] },
        ],
        lowDisk: [{ host: "s02", mount: "/", availableMb: 4900 }],
        busy: [],
      }),
    ).toMatch(/^Disk is the likely cause: 4\.8 GB free on \/ \(s02\)/);
  });
});
