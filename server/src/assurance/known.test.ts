import { describe, expect, it } from "vitest";
import { CAUSE_LIST, knownLine, matchKnown, PastCase, sideOf } from "./known";
import { formatSituation } from "../notify";

// R3 Known Problem Matching: past verified situations with a confirmed cause, same customer only, a hint not proof.

const now = new Date("2026-11-05T10:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
let n = 0;
const past = (o: Partial<PastCase>): PastCase => ({
  id: `p${++n}`,
  title: "fw01: 1 log type missing",
  customerId: "aster",
  connectionId: "splunk01",
  level: "source",
  scheduler: false,
  members: [
    { kind: "telemetry_logtype", subject: "opsx_aster/fw01|pan:traffic" },
  ],
  openedAt: daysAgo(10),
  closedAt: new Date(daysAgo(10).getTime() + 25 * 60_000),
  cause: "Customer configuration change (logging profile, policy)",
  side: "customer",
  note: "sent the customer the gap times",
  ...o,
});
const current = {
  id: "now",
  customerId: "aster",
  connectionId: "splunk01",
  level: "source",
  scheduler: false,
  members: [
    { kind: "telemetry_logtype", subject: "opsx_aster/fw01|pan:traffic" },
  ],
};

describe("confirmed causes", () => {
  it("every cause has a side; the customer owns its devices, we own what reaches us", () => {
    expect(sideOf("Customer device or agent stopped sending")).toBe("customer");
    expect(sideOf("Our collector or forwarder")).toBe("ours");
    expect(sideOf("Splunk resources (disk, queues, licence)")).toBe("ours");
    expect(sideOf("Something recorded before R3")).toBe("undetermined");
    expect(
      CAUSE_LIST.every((c) =>
        ["customer", "ours", "undetermined"].includes(c.side),
      ),
    ).toBe(true);
  });
});

describe("matching past situations", () => {
  it("finds the same check as a strong match, with what was done then", () => {
    const r = matchKnown(current, [past({})], now);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]).toMatchObject({
      strength: "strong",
      side: "customer",
      minutes: 25,
    });
    expect(r.matches[0].why).toBe("same check: fw01 · pan:traffic");
    expect(r.repeats).toBe(1);
  });
  it("finds the same log type on another host as a possible match", () => {
    const r = matchKnown(
      current,
      [
        past({
          members: [
            {
              kind: "telemetry_logtype",
              subject: "opsx_aster/fw02|pan:traffic",
            },
          ],
        }),
      ],
      now,
    );
    expect(r.matches[0]).toMatchObject({
      strength: "possible",
      why: "same log type (pan:traffic) on another host",
    });
    expect(r.repeats).toBe(0);
  });
  it("never shows another customer's cases", () => {
    expect(
      matchKnown(current, [past({ customerId: "nova" })], now).matches,
    ).toHaveLength(0);
  });
  it("matches a shared Splunk's problems only on the same Splunk", () => {
    const shared = {
      ...current,
      customerId: null,
      level: "server",
      members: [{ kind: null, subject: null }],
    };
    const p = past({
      customerId: null,
      level: "server",
      members: [{ kind: null, subject: null }],
      cause: "Splunk resources (disk, queues, licence)",
      side: "ours",
    });
    expect(matchKnown(shared, [p], now).matches[0]?.why).toBe(
      "same kind of problem on the same Splunk",
    );
    expect(
      matchKnown(shared, [{ ...p, connectionId: "splunk02" }], now).matches,
    ).toHaveLength(0);
  });
  it("keeps the scheduler apart from Splunk health", () => {
    const sched = {
      ...current,
      level: "server",
      scheduler: true,
      members: [{ kind: null, subject: null }],
    };
    const health = past({
      level: "server",
      scheduler: false,
      members: [{ kind: null, subject: null }],
    });
    expect(matchKnown(sched, [health], now).matches).toHaveLength(0);
    expect(
      matchKnown(sched, [{ ...health, scheduler: true }], now).matches[0]?.why,
    ).toBe("same search scheduler");
  });
  it("forgets cases older than 180 days, ignores itself, shows strong and newest first, at most 3", () => {
    const list = [
      past({ closedAt: daysAgo(200) }),
      past({ id: "now" }),
      past({
        members: [
          { kind: "telemetry_logtype", subject: "opsx_aster/fw09|pan:traffic" },
        ],
        closedAt: daysAgo(1),
      }),
      past({ closedAt: daysAgo(30) }),
      past({ closedAt: daysAgo(5) }),
      past({ closedAt: daysAgo(60) }),
    ];
    const r = matchKnown(current, list, now);
    expect(r.matches.map((m) => m.strength)).toEqual([
      "strong",
      "strong",
      "strong",
    ]);
    expect(new Date(r.matches[0].closedAt).getTime()).toBeGreaterThan(
      new Date(r.matches[1].closedAt).getTime(),
    );
    expect(r.repeats).toBe(3);
  });
});

describe("how it is said", () => {
  it("leads with the side and says it is not proof", () => {
    const line = knownLine(matchKnown(current, [past({}), past({})], now))!;
    expect(line).toMatch(
      /^Seen before \(2×\): customer side — Customer configuration change/,
    );
    expect(line).toMatch(/Done then: sent the customer the gap times/);
    expect(line).toMatch(/Not proof it is the same cause\.$/);
  });
  it("adds one Seen before line to the Slack message", () => {
    const text = formatSituation("opened", {
      title: "fw01: 1 log type missing",
      condition: "degraded",
      who: "Aster Finance",
      members: 1,
      analysis: {
        summary: "Probable cause (not confirmed): x.",
        seenBefore: matchKnown(current, [past({})], now),
      },
    });
    expect(
      text.split("\n").filter((l) => l.startsWith("Seen before")),
    ).toHaveLength(1);
  });
});
