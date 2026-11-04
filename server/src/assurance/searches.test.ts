import { describe, expect, it } from "vitest";
import { cronIntervalMinutes } from "./cron";
import { evaluateScheduledSearch, evaluateScheduler } from "./checks";
import { searchLateSeconds } from "./baseline";
import { lateCount } from "./runner";
import {
  analyse,
  linkBetween,
  Member,
  nodeOf,
  placeIssues,
} from "./situations";
import { choosePlaybook } from "./playbooks";
import { judgeRun, SCENARIOS } from "./lab";
import {
  parseSavedSearches,
  parseSchedulerRuns,
} from "../connectors/splunk-reads";

// R2 Scheduled Search Health: execution only (on time, not skipped, no errors), never detection quality.

describe("how often a cron schedule runs", () => {
  it.each([
    ["* * * * *", 1],
    ["*/5 * * * *", 5],
    ["15,45 * * * *", 30],
    ["0 * * * *", 60],
    ["0 */4 * * *", 240],
    ["30 2 * * *", 1440],
    ["0 8 * * 1-5", 3 * 1440 - 0],
  ])("%s → every %i min", (cron, min) => {
    expect(cronIntervalMinutes(cron)).toBe(min);
  });
  it("does not guess an unknown form", () => {
    expect(cronIntervalMinutes("@hourly")).toBeNull();
    expect(cronIntervalMinutes("0 0 1 * *")).toBeNull(); // monthly: fewer than 2 runs in a week
    expect(cronIntervalMinutes(null)).toBeNull();
  });
});

describe("late start", () => {
  it("is 5 min, or half the interval for searches running more often than every 10 min", () => {
    expect(searchLateSeconds(1)).toBe(30);
    expect(searchLateSeconds(5)).toBe(150);
    expect(searchLateSeconds(60)).toBe(300);
  });
  it("counts runs at the largest measured threshold not above the search's own", () => {
    const r = {
      app: "a",
      name: "n",
      runs: 10,
      skipped: 0,
      errored: 0,
      lastOk: null,
      lastRun: null,
      late: { 30: 6, 60: 5, 120: 4, 150: 3, 240: 2, 300: 1 },
      reason: null,
      error: null,
    };
    expect(lateCount(r, 5)).toBe(3); // 150 s
    expect(lateCount(r, 60)).toBe(1); // 300 s
  });
});

describe("judging one approved search", () => {
  const now = new Date("2026-11-04T20:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);
  const state = {
    exists: true,
    disabled: false,
    scheduled: true,
    intervalNow: 5,
    updated: ago(600),
    owner: "admin",
  };
  const runs = {
    runs: 12,
    skipped: 0,
    errored: 0,
    late: 0,
    lastOk: ago(3),
    lastRun: ago(3),
    reason: null,
    error: null,
  };
  const judge = (o: Partial<{ state: object; runs: object }>) =>
    evaluateScheduledSearch({
      name: "Brute force detection",
      intervalMinutes: 5,
      windowMinutes: 60,
      state: { ...state, ...(o.state ?? {}) },
      runs: { ...runs, ...(o.runs ?? {}) },
      now,
    });

  it("is Healthy when it ran on time, and says execution only", () => {
    const r = judge({});
    expect(r.condition).toBe("healthy");
    expect(r.explanation).toMatch(/Execution only/);
  });
  it("is Broken when an approved search is disabled — an alarm, not a quiet change", () => {
    const r = judge({ state: { disabled: true } });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toMatch(/is disabled — it no longer runs/);
    expect(r.detail.searchState).toBe("disabled");
  });
  it("is Broken when it was deleted or unscheduled", () => {
    expect(judge({ state: { exists: false } }).detail.searchState).toBe(
      "deleted",
    );
    expect(judge({ state: { scheduled: false } }).detail.searchState).toBe(
      "unscheduled",
    );
  });
  it("is Broken with no successful run for 2 × its interval, quoting Splunk's error", () => {
    const r = judge({
      runs: {
        lastOk: null,
        errored: 12,
        error: "The lookup table 'x' requires a lookup definition.",
      },
    });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toMatch(/Last error: The lookup table/);
  });
  it("is Degraded when it runs less often than approved", () => {
    const r = judge({ state: { intervalNow: 60 } });
    expect(r.condition).toBe("degraded");
    expect(r.explanation).toMatch(/runs less often than approved/);
  });
  it("recovers once the problems are older than 15 min (a fixed search)", () => {
    const r = judge({
      runs: { errored: 7, lastProblem: ago(20), error: "lookup missing" },
    });
    expect(r.condition).toBe("healthy");
    expect(judge({ runs: { errored: 7, lastProblem: ago(2) } }).condition).toBe(
      "degraded",
    );
  });
  it("is Degraded with 2 or more skipped, late or failed recent runs", () => {
    expect(judge({ runs: { skipped: 1 } }).condition).toBe("healthy");
    const r = judge({
      runs: { skipped: 1, late: 1, reason: "max concurrent reached" },
    });
    expect(r.condition).toBe("degraded");
    expect(r.explanation).toMatch(/1 skipped, 1 started late/);
  });
  it("is Unknown when Splunk cannot be read", () => {
    expect(
      evaluateScheduledSearch({
        name: "x",
        intervalMinutes: 5,
        windowMinutes: 60,
        state: { failed: "timeout" },
        runs,
        now,
      }).condition,
    ).toBe("unknown");
  });
});

describe("judging the scheduler of a Splunk", () => {
  const base = {
    runs: 40,
    skipped: 0,
    late: 0,
    errored: 0,
    reasons: [] as string[],
  };
  it("keeps up", () => {
    expect(
      evaluateScheduler({ server: "S1", runs: base, frequent: 3 }).condition,
    ).toBe("healthy");
  });
  it("falls behind (Degraded) and is overloaded (Broken), with Splunk's reason", () => {
    expect(
      evaluateScheduler({
        server: "S1",
        runs: { ...base, skipped: 4 },
        frequent: 3,
      }).condition,
    ).toBe("degraded");
    const r = evaluateScheduler({
      server: "S1",
      runs: {
        ...base,
        skipped: 30,
        reasons: [
          "The maximum number of concurrent historical scheduled searches on this instance has been reached",
        ],
      },
      frequent: 3,
    });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toMatch(/maximum number of concurrent/);
  });
  it("is Broken when nothing ran although frequent searches are due, Healthy when nothing is due", () => {
    expect(
      evaluateScheduler({
        server: "S1",
        runs: { ...base, runs: 0 },
        frequent: 2,
      }).condition,
    ).toBe("broken");
    expect(
      evaluateScheduler({
        server: "S1",
        runs: { ...base, runs: 0 },
        frequent: 0,
      }).condition,
    ).toBe("healthy");
  });
});

describe("reading Splunk", () => {
  it("reads saved searches, enabled or not", () => {
    const list = parseSavedSearches({
      entry: [
        {
          name: "Brute force detection",
          updated: "2026-11-04T19:26:02+00:00",
          acl: { app: "search", owner: "admin", sharing: "app" },
          content: {
            cron_schedule: "*/5 * * * *",
            disabled: true,
            is_scheduled: "1",
          },
        },
      ],
    });
    expect(list?.[0]).toMatchObject({
      app: "search",
      disabled: true,
      scheduled: true,
      cron: "*/5 * * * *",
    });
  });
  it("reads scheduler runs with errors joined by sid (a failing run is logged as success)", () => {
    const r = parseSchedulerRuns([
      {
        app: "search",
        name: "OpsX test fail",
        runs: "5",
        errored: "5",
        last_run: "1793820720",
        error:
          "The lookup table 'opsx_no_such_lookup.csv' requires a .csv or KV store lookup definition.",
      },
    ]);
    expect(r[0]).toMatchObject({
      runs: 5,
      errored: 5,
      lastOk: null,
      skipped: 0,
    });
  });
});

describe("situations and playbooks for searches", () => {
  const T = new Date("2026-11-04T19:00:00Z");
  let n = 0;
  const m = (o: Partial<Member>) =>
    nodeOf({
      id: `s${++n}`,
      title: "Scheduled search runs · search/Brute force",
      condition: "broken",
      evidence: "fresh",
      explanation: "No successful run",
      customerId: "aster",
      connectionId: "splunk01",
      kind: "scheduled_search",
      subject: "search/Brute force",
      openedAt: T,
      situationId: null,
      pinned: false,
      ...o,
    });
  const scheduler = m({
    kind: null,
    subject: null,
    scheduler: true,
    title: "Search scheduler · Splunk 01",
  });

  it("groups skipped searches under their Splunk's scheduler, which is the probable cause", () => {
    const a = m({});
    const b = m({ subject: "search/Port scan" });
    expect(new Set(placeIssues([scheduler, a, b]).place.values()).size).toBe(1);
    const an = analyse({
      members: [scheduler, a, b],
      now: T,
      connectionNames: ["Splunk 01"],
      items: [],
      rootSteps: [],
      changes: [],
    });
    expect(an.rootIssueId).toBe(scheduler.id);
    expect(an.cause).toMatch(
      /search scheduler on Splunk 01 is overloaded or stopped/,
    );
    expect(an.unknown.join(" ")).toMatch(/execution only/);
  });
  it("does not group searches that each have their own cause (disabled, own error)", () => {
    const disabled = m({ explanation: '"A" is disabled — it no longer runs.' });
    const failing = m({
      subject: "search/B",
      explanation:
        'No successful run of "B" for 4 min. Last error: lookup missing',
    });
    expect(linkBetween(disabled, failing)).toBeNull();
    expect(linkBetween(scheduler, disabled)).toBeNull();
  });
  it("never links a search to a silent source", () => {
    const src = m({ kind: "telemetry_host", subject: "opsx_aster/fw01" });
    expect(linkBetween(m({}), src)).toBeNull();
  });
  it("says a shared cause is likely for several searches, without proof", () => {
    const an = analyse({
      members: [m({}), m({ subject: "search/Port scan" })],
      now: T,
      connectionNames: ["Splunk 01"],
      items: [],
      rootSteps: [],
      changes: [],
    });
    expect(an.title).toBe("2 scheduled searches not running as approved");
    expect(an.cause).toMatch(/shared cause is likely .* not proven/);
  });
  it("runs the Scheduled Search Not Running playbook", () => {
    expect(
      choosePlaybook({
        kind: "scheduled_search",
        evidence: "fresh",
        health: false,
      }),
    ).toBe("search_not_running");
    expect(
      choosePlaybook({
        kind: null,
        evidence: "fresh",
        health: true,
        scheduler: true,
      }),
    ).toBe("search_not_running");
    expect(
      choosePlaybook({ kind: null, evidence: "fresh", health: true }),
    ).toBe("splunk_unhealthy");
  });
});

describe("lab scenarios", () => {
  it("the scheduler scenario is not passed by a Splunk health alarm", () => {
    const run = {
      started_at: new Date("2026-11-04T19:00:00Z"),
      finished_at: null,
    };
    const issue = {
      id: "h",
      title: "Splunk health · S1",
      condition: "degraded",
      evidence: "fresh",
      kind: null,
      health: true,
      opened_at: new Date("2026-11-04T19:05:00Z"),
    };
    const now = new Date("2026-11-04T19:10:00Z");
    expect(judgeRun(SCENARIOS.search_skipped, run, [issue], now).state).toBe(
      "waiting",
    );
    expect(
      judgeRun(
        SCENARIOS.search_skipped,
        run,
        [{ ...issue, health: false, scheduler: true }],
        now,
      ).state,
    ).toBe("detected");
  });
});
