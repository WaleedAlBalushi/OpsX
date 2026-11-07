import { describe, expect, it } from "vitest";
import { judgeRun, reactions, SCENARIOS } from "./lab";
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
        splunkOnPath: true,
      }),
    ).toMatch(/^Splunk itself reports a problem on the data path/);
  });
  it("a Splunk problem off the data path is named, not blamed", () => {
    expect(
      concludeSilent({
        source: "host fw01",
        index: "opsx_lab",
        wholeIndex: false,
        freshOthers: 0,
        totalOthers: 3,
        splunk: "broken",
        splunkOnPath: false,
      }),
    ).toMatch(
      /^The whole feed into opsx_lab stopped .* while Splunk has a health warning, with no effect on the data path shown/,
    );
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

describe("lab reaction checklist", () => {
  it("passes when the source issue was investigated and recovered", async () => {
    const { reactions } = await import("./lab");
    const hit = {
      id: "i1",
      title: "Host keeps sending",
      condition: "broken",
      evidence: "fresh",
      kind: "telemetry_host",
      health: false,
      opened_at: at(20),
      closed_at: at(50),
      playbook: "source_silent",
      conclusion: "Only host X stopped: 40 of 41 other sources …",
    };
    const r = reactions(
      "one_source_silent",
      {
        state: "detected",
        minutes: 20,
        issue: { id: "i1", title: "t" },
        violations: [],
      },
      [hit],
    );
    expect(r.map((x) => x.state)).toEqual(["ok", "ok", "ok", "ok"]);
  });
  it("stays pending before anything happens, and fails on noise", async () => {
    const { reactions } = await import("./lab");
    expect(
      reactions(
        "one_source_silent",
        { state: "waiting", violations: [] },
        [],
      ).every((x) => x.state === "pending"),
    ).toBe(true);
    const noisy = [1, 2].map((n) => ({
      id: `i${n}`,
      title: "t",
      condition: "broken",
      evidence: "fresh",
      kind: "telemetry_host",
      health: false,
      opened_at: at(n),
      playbook: "source_silent",
      conclusion: "Only …",
    }));
    const r = reactions(
      "one_source_silent",
      {
        state: "detected",
        minutes: 1,
        issue: { id: "i1", title: "t" },
        violations: [],
      },
      noisy,
    );
    expect(r[1].state).toBe("fail");
  });
});

describe("lab proof · situations", () => {
  const run = { started_at: T, finished_at: null };
  const judge = (id: string, list: ReturnType<typeof issue>[]) =>
    reactions(id, judgeRun(SCENARIOS[id], run, list, at(30)), list);
  it("forwarder lost: proven only when the forwarder is the situation's root", () => {
    const fw = issue({
      id: "f",
      kind: "telemetry_forwarder",
      title: "Forwarder · uf-01",
    });
    const line = (list: ReturnType<typeof issue>[]) =>
      judge("forwarder_lost", list).find((r) =>
        r.text.includes("probable root cause"),
      )!.state;
    expect(line([{ ...fw, situation_id: null }])).toBe("pending");
    expect(line([{ ...fw, situation_id: "S", is_root: true }])).toBe("ok");
    expect(line([{ ...fw, situation_id: "S", is_root: false }])).toBe("fail");
  });
  it("whole feed: every silent source in one situation", () => {
    const idx = issue({ id: "x", kind: "telemetry_index", situation_id: "S" });
    const line = (list: ReturnType<typeof issue>[]) =>
      judge("whole_feed_silent", list).find((r) =>
        r.text.includes("one situation"),
      )!.state;
    expect(line([idx, issue({ id: "y", situation_id: "S" })])).toBe("ok");
    expect(line([idx, issue({ id: "y", situation_id: "T" })])).toBe("fail");
  });
});
