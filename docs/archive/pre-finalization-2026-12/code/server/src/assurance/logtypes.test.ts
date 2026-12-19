import { describe, expect, it } from "vitest";
import {
  classifyPair,
  logtypeSubject,
  roleForType,
  splitLogtype,
} from "./baseline";
import { evaluateLogType, LogTypeExpectation } from "./checks";
import { analyse, isLateOnly, Member, nodeOf, placeIssues } from "./situations";
import { computeKpis } from "./kpis";
import { judgeRun, SCENARIOS } from "./lab";
import { settledLimit } from "./discovery";

// Advanced Telemetry Assurance (R1): a host keeps reporting while an expected log type has stopped.

const H = 3600;
const day = 24;

describe("learning a log type's pattern", () => {
  it("needs 2 days before proposing anything", () => {
    const c = classifyPair({
      hoursObserved: 2 * day - 1,
      activeHours: 2 * day - 1,
      daysObserved: 2,
      activeDays: 2,
      maxGapSeconds: H,
      medianGapSeconds: H,
      gaps: 46,
    });
    expect(c.pattern).toBe("learning");
    expect(c.provisional).toBe(false);
  });

  it("proposes provisionally from 2 days, finally from 7", () => {
    const steady = (d: number) =>
      classifyPair({
        hoursObserved: d * day,
        activeHours: d * day,
        daysObserved: d,
        activeDays: d,
        maxGapSeconds: H,
        medianGapSeconds: H,
        gaps: d * day - 1,
      });
    expect(steady(3).pattern).toBe("steady");
    expect(steady(3).provisional).toBe(true);
    expect(steady(3).why).toMatch(/provisional: 3 of 7 days/);
    expect(steady(7).provisional).toBe(false);
  });

  it("calls a log type in nearly every hour steady", () => {
    const c = classifyPair({
      hoursObserved: 14 * day,
      activeHours: 14 * day - 5,
      daysObserved: 14,
      activeDays: 14,
      maxGapSeconds: 3 * H,
      medianGapSeconds: H,
      gaps: 330,
    });
    expect(c.pattern).toBe("steady");
  });

  it("calls a batch every 4 h regular, with a limit of 1.5 × its gap plus an hour", () => {
    const c = classifyPair({
      hoursObserved: 14 * day,
      activeHours: 84,
      daysObserved: 14,
      activeDays: 14,
      maxGapSeconds: 4 * H,
      medianGapSeconds: 4 * H,
      gaps: 83,
    });
    expect(c.pattern).toBe("regular");
    expect(c.limitMinutes).toBe(7 * 60);
    expect(c.lateMinutes).toBe(5 * 60);
  });

  it("never gives random threat events an absence limit, even when they appear most days", () => {
    // Bursts with short and long gaps mixed: no repeating rhythm.
    const c = classifyPair({
      hoursObserved: 14 * day,
      activeHours: 40,
      daysObserved: 14,
      activeDays: 13,
      maxGapSeconds: 30 * H,
      medianGapSeconds: 3 * H,
      gaps: 39,
    });
    expect(c.pattern).toBe("event_driven");
    expect(c.limitMinutes).toBeNull();
  });

  it("does not watch a daily export by silence (its limit would pass 24 h)", () => {
    const c = classifyPair({
      hoursObserved: 14 * day,
      activeHours: 14,
      daysObserved: 14,
      activeDays: 14,
      maxGapSeconds: 24 * H,
      medianGapSeconds: 24 * H,
      gaps: 13,
    });
    expect(c.pattern).toBe("event_driven");
  });

  describe("fits customers of any size and rhythm", () => {
    const base = { hoursObserved: 14 * day, daysObserved: 14, activeDays: 14 };

    it("gives a source quiet every night a limit from its own pause", () => {
      const c = classifyPair({
        ...base,
        activeHours: 11 * 14,
        maxGapSeconds: 13 * H,
        medianGapSeconds: H,
        gaps: 150,
      });
      expect(c.pattern).toBe("mostly_steady");
      expect(c.limitMinutes).toBe(17 * 60);
    });

    it("judges a tiny source by its hours, not by its event count", () => {
      const c = classifyPair({
        ...base,
        activeHours: 0.85 * 14 * day,
        maxGapSeconds: 6 * H,
        medianGapSeconds: H,
        gaps: 280,
      });
      expect(c.pattern).toBe("mostly_steady");
      expect(c.limitMinutes).toBe(8 * 60);
    });

    it("keeps a working-week source watched across the weekend", () => {
      const c = classifyPair({
        ...base,
        activeHours: 10 * 12,
        activeDays: 10,
        maxGapSeconds: 60 * H,
        medianGapSeconds: H,
        gaps: 190,
      });
      expect(c.pattern).toBe("mostly_steady");
      expect(c.limitMinutes).toBe(75 * 60);
    });

    it("still leaves rare security events to event-driven", () => {
      const c = classifyPair({
        ...base,
        activeHours: 60,
        activeDays: 12,
        maxGapSeconds: 40 * H,
        medianGapSeconds: 4 * H,
        gaps: 59,
      });
      expect(c.pattern).toBe("event_driven");
    });

    it("gives no limit when the longest pause is too long to be useful", () => {
      const c = classifyPair({
        ...base,
        activeHours: 8 * 24,
        maxGapSeconds: 100 * H,
        medianGapSeconds: H,
        gaps: 190,
      });
      expect(c.pattern).toBe("event_driven");
    });
  });

  it("proposes a provisional limit again only when the final one differs", () => {
    const approved = { value: 30, note: "Learned … Provisional: fewer than 7 days seen; …" };
    const c = { kind: "telemetry_logtype", value: 45, provisional: false };
    expect(settledLimit(c, approved)).toBe(true);
    expect(settledLimit({ ...c, value: 30 }, approved)).toBe(false);
    expect(settledLimit({ ...c, provisional: true }, approved)).toBe(false);
    expect(settledLimit(c, { value: 30, note: "Learned over 14 days" })).toBe(false);
  });

  it("tells health logs from security logs by name", () => {
    expect(roleForType("pan:system")).toBe("health");
    expect(roleForType("pan:traffic")).toBe("security");
    expect(roleForType("pan:threat")).toBe("security");
    expect(roleForType("WinEventLog:Security")).toBe("security");
    expect(roleForType("WinEventLog:System")).toBe("health");
  });

  it("keeps host and log type apart in one subject", () => {
    const s = logtypeSubject("opsx_lab", "fw01", "pan:traffic");
    expect(s).toBe("opsx_lab/fw01|pan:traffic");
    expect(splitLogtype(s)).toEqual({
      index: "opsx_lab",
      host: "fw01",
      sourcetype: "pan:traffic",
    });
  });
});

describe("judging a host's log types", () => {
  const now = new Date("2026-11-04T10:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);
  const e = (
    sourcetype: string,
    role: "security" | "health" = "security",
  ): LogTypeExpectation => ({
    sourcetype,
    role,
    limitMinutes: 10,
    lateMinutes: 5,
  });
  const approved = [e("pan:traffic"), e("pan:url"), e("pan:system", "health")];

  it("is Healthy while the log type arrives", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[0],
      approved,
      latest: [{ sourcetype: "pan:traffic", last: ago(1) }],
      now,
    });
    expect(r.condition).toBe("healthy");
  });

  it("is Late (screen only) before the limit", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[1],
      approved,
      latest: [
        { sourcetype: "pan:url", last: ago(7) },
        { sourcetype: "pan:traffic", last: ago(0) },
      ],
      now,
    });
    expect(r.condition).toBe("degraded");
    expect(r.detail.late).toBe(true);
  });

  it("is Degraded · Partial reporting when one security log type stops and the host still sends", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[1],
      approved,
      latest: [
        { sourcetype: "pan:url", last: ago(14) },
        { sourcetype: "pan:traffic", last: ago(0) },
        { sourcetype: "pan:system", last: ago(2) },
        { sourcetype: "pan:threat", last: ago(300) },
      ],
      now,
    });
    expect(r.condition).toBe("degraded");
    expect(r.detail.late).toBeUndefined();
    expect(r.explanation).toMatch(
      /^Partial reporting on fw01: pan:url missing/,
    );
    expect(r.detail.arriving).toEqual(["pan:system", "pan:traffic"]);
  });

  it("is Broken when every security log type stops, though health logs still arrive", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[0],
      approved,
      latest: [
        { sourcetype: "pan:url", last: ago(15) },
        { sourcetype: "pan:traffic", last: ago(12) },
        { sourcetype: "pan:system", last: ago(1) },
      ],
      now,
    });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toMatch(/^Security visibility lost on fw01/);
    expect(r.detail.securityLost).toBe(true);
    expect(r.detail.hostSending).toBe(true);
  });

  it("is Broken when the host sends nothing at all", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[0],
      approved,
      latest: [{ sourcetype: "pan:traffic", last: ago(30) }],
      now,
    });
    expect(r.condition).toBe("broken");
    expect(r.detail.hostSending).toBe(false);
  });

  it("is Unknown when Splunk cannot be read", () => {
    const r = evaluateLogType({
      host: "fw01",
      self: approved[0],
      approved,
      latest: [],
      error: "timeout on Splunk 01",
      now,
    });
    expect(r.condition).toBe("unknown");
  });
});

describe("situations and Slack for missing log types", () => {
  const T = new Date("2026-11-04T09:00:00Z");
  let n = 0;
  const m = (o: Partial<Member>) =>
    nodeOf({
      id: `l${++n}`,
      title: "t",
      condition: "degraded",
      evidence: "fresh",
      explanation: "Partial reporting on fw01: pan:url missing",
      customerId: "aster",
      connectionId: "splunk01",
      kind: "telemetry_logtype",
      subject: "opsx_lab/fw01|pan:url",
      openedAt: T,
      situationId: null,
      pinned: false,
      ...o,
    });

  it("groups the same log type lost on several hosts, without claiming where", () => {
    const nodes = [
      m({}),
      m({
        subject: "opsx_lab/fw02|pan:url",
        openedAt: new Date(T.getTime() + 120_000),
      }),
      m({
        subject: "opsx_lab/fw03|pan:url",
        openedAt: new Date(T.getTime() + 240_000),
      }),
    ];
    const place = placeIssues(nodes).place;
    expect(new Set(place.values()).size).toBe(1);
    const a = analyse({
      members: nodes,
      now: new Date(T.getTime() + 600_000),
      connectionNames: ["Splunk 01"],
      items: [],
      rootSteps: [
        {
          name: "Is pan:url missing on other hosts too?",
          state: "warn",
          detail: "Also missing on fw02, fw03",
        },
        {
          name: "When did pan:url from fw01 last arrive?",
          state: "warn",
          detail: "Last event 12 min ago",
        },
      ],
      changes: [],
    });
    expect(a.title).toBe("pan:url missing on 3 hosts");
    expect(a.cause).toMatch(/shared problem is likely, where is not known yet/);
    expect(a.cause).not.toMatch(/Splunk side|device side/i);
    expect(
      a.evidence.some((x) => x.startsWith("Is pan:url missing on other hosts")),
    ).toBe(true);
    expect(a.evidence.some((x) => x.startsWith("When did"))).toBe(false);
  });

  it("keeps the log-type cause when the index-wide check of that log type joins, and drops stale 'fine' lines", () => {
    const nodes = [
      m({ subject: "opsx_lab/fw01|pan:url" }),
      m({ subject: "opsx_lab/fw02|pan:url" }),
      m({
        kind: "telemetry_sourcetype",
        subject: "opsx_lab/pan:url",
        condition: "broken",
      }),
    ];
    const a = analyse({
      members: nodes,
      now: new Date(T.getTime() + 600_000),
      connectionNames: ["Splunk 01"],
      items: [],
      rootSteps: [
        {
          name: "Is pan:url missing on other hosts too?",
          state: "ok",
          detail: "Still arriving from 2 other host(s)",
        },
        { name: "Parsing warnings for pan:url?", state: "ok", detail: "None" },
      ],
      changes: [],
    });
    expect(a.title).toBe("pan:url missing on 2 hosts");
    expect(a.cause).not.toMatch(/network, a collector or a forwarder/);
    expect(a.ruledOut.map((r) => r.name)).toEqual([
      "Parsing warnings for pan:url?",
    ]);
    expect(a.evidence.join(" ")).not.toMatch(/missing on other hosts/);
  });

  it("notifies Slack for Partial reporting but not for Late", () => {
    expect(isLateOnly([m({ late: true })])).toBe(true);
    expect(isLateOnly([m({ late: undefined })])).toBe(false);
  });
});

describe("partial security visibility in the KPIs", () => {
  const at = (h: number, mi = 0) => new Date(Date.UTC(2026, 10, 10, h, mi));
  const base = {
    sensitivity: "critical",
    limitMinutes: 10,
    missingMinutes: null as number | null,
  };
  const run = (alarms: Parameters<typeof computeKpis>[0]["alarms"]) =>
    computeKpis({
      from: new Date(Date.UTC(2026, 10, 1)),
      to: new Date(Date.UTC(2026, 11, 1)),
      now: new Date(Date.UTC(2026, 11, 2)),
      alarms,
      situations: [],
      watched: [
        {
          kind: "telemetry_host",
          subject: "opsx_lab/fw01",
          from: new Date(Date.UTC(2026, 9, 1)),
          to: null,
        },
      ],
    });

  it("counts two missing log types of one host once, and never as full blindness", () => {
    const k = run([
      {
        ...base,
        kind: "telemetry_logtype",
        subject: "opsx_lab/fw01|pan:url",
        problemStartedAt: at(9),
        openedAt: at(9, 10),
        closedAt: at(9, 40),
      },
      {
        ...base,
        kind: "telemetry_logtype",
        subject: "opsx_lab/fw01|pan:traffic",
        problemStartedAt: at(9, 10),
        openedAt: at(9, 20),
        closedAt: at(9, 30),
      },
    ]);
    expect(k.partial.hostMinutes).toBe(40);
    expect(k.partial.hosts).toBe(1);
    expect(k.blind.sourceMinutes).toBe(0);
  });

  it("does not count a minute as partial when the host was already fully blind", () => {
    const k = run([
      {
        ...base,
        kind: "telemetry_host",
        subject: "opsx_lab/fw01",
        problemStartedAt: at(9),
        openedAt: at(9, 10),
        closedAt: at(9, 30),
      },
      {
        ...base,
        kind: "telemetry_logtype",
        subject: "opsx_lab/fw01|pan:url",
        problemStartedAt: at(9),
        openedAt: at(9, 10),
        closedAt: at(9, 40),
      },
    ]);
    expect(k.blind.sourceMinutes).toBe(30);
    expect(k.partial.hostMinutes).toBe(10);
  });
});

describe("the quiet lab scenario", () => {
  const s = SCENARIOS.event_driven_quiet;
  const run = {
    started_at: new Date("2026-11-04T10:00:00Z"),
    finished_at: new Date("2026-11-04T10:31:00Z"),
  };
  it("passes when no expected-log-type alarm opens", () => {
    expect(judgeRun(s, run, [], new Date("2026-11-04T10:40:00Z")).state).toBe(
      "held",
    );
  });
  it("fails on a false alarm", () => {
    const j = judgeRun(
      s,
      run,
      [
        {
          id: "x",
          title: "Expected log type · opsx_lab/fw01 · pan:threat",
          condition: "degraded",
          evidence: "fresh",
          kind: "telemetry_logtype",
          health: false,
          opened_at: new Date("2026-11-04T10:12:00Z"),
        },
      ],
      new Date("2026-11-04T10:40:00Z"),
    );
    expect(j.state).toBe("missed");
    expect(j.violations[0]).toMatch(/false alarm/);
  });
});
