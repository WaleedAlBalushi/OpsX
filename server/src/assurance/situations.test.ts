import { describe, expect, it } from "vitest";
import {
  analyse,
  eventFor,
  isLateOnly,
  linkBetween,
  Member,
  nodeOf,
  placeIssues,
  rootOf,
} from "./situations";

const T = new Date("2026-11-02T09:41:00Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
let n = 0;
const issue = (o: Partial<Member>) =>
  nodeOf({
    id: `i${++n}`,
    title: "t",
    condition: "broken",
    evidence: "fresh",
    explanation: "e",
    customerId: "aster",
    connectionId: "splunk01",
    kind: "telemetry_host",
    subject: "opsx_aster/fw01",
    openedAt: T,
    situationId: null,
    pinned: false,
    ...o,
  });
const forwarder = (o: Partial<Member> = {}) =>
  issue({ kind: "telemetry_forwarder", subject: "uf-01", ...o });
const health = (o: Partial<Member> = {}) =>
  issue({ kind: null, subject: null, ...o });

describe("situations · links", () => {
  it("names the path level of each kind of issue", () => {
    expect(
      [
        issue({ evidence: "integration_failed" }),
        health(),
        forwarder(),
        issue({ kind: "telemetry_index", subject: "opsx_aster" }),
        issue({ kind: "telemetry_volume", subject: "opsx_aster" }),
        issue({ kind: "ingestion_allowance", subject: "opsx_aster" }),
      ].map((x) => x.level),
    ).toEqual([
      "access",
      "server",
      "forwarder",
      "source",
      "signal",
      "allowance",
    ]);
  });
  it("all open 'cannot read' alarms of one Splunk are one problem, whenever they opened", () => {
    const old = issue({ evidence: "integration_failed", openedAt: at(-120) });
    expect(linkBetween(old, issue({ evidence: "integration_failed" }))).toBe(
      "same Splunk, OpsX cannot read it",
    );
    expect(
      linkBetween(
        old,
        issue({ evidence: "integration_failed", connectionId: "splunk02" }),
      ),
    ).toBeNull();
  });
  it("links within 30 minutes only", () => {
    const a = issue({ subject: "opsx_aster/fw01" });
    expect(
      linkBetween(a, issue({ subject: "opsx_aster/web02", openedAt: at(30) })),
    ).toBe("same index");
    expect(
      linkBetween(a, issue({ subject: "opsx_aster/web02", openedAt: at(31) })),
    ).toBeNull();
  });
  it("never links across Splunks, except OpsX losing several at once", () => {
    expect(
      linkBetween(issue({}), issue({ connectionId: "splunk02" })),
    ).toBeNull();
    expect(linkBetween(issue({}), issue({ connectionId: null }))).toBeNull();
    expect(
      linkBetween(
        issue({ evidence: "integration_failed" }),
        issue({
          evidence: "integration_failed",
          connectionId: "splunk02",
          customerId: "cedar",
        }),
      ),
    ).toBe("several Splunks unreadable at the same time");
    // OpsX cannot read ≠ an outage: an unreadable Splunk does not explain a Broken source.
    expect(
      linkBetween(issue({ evidence: "integration_failed" }), issue({})),
    ).toBeNull();
  });
  it("a server problem on the data path explains sources; a forwarder its own host or the same time", () => {
    const queues = health({
      condition: "degraded",
      notGreen: ["Index Processor › Buckets"],
    });
    expect(linkBetween(queues, issue({}))).toBe("on this Splunk server");
    // Seen live: IOWait yellow, then red, while the hosts had stopped sending — never the cause.
    for (const condition of ["degraded", "broken"] as const)
      expect(
        linkBetween(
          health({ condition, notGreen: ["Resource Usage › IOWait"] }),
          issue({}),
        ),
      ).toBeNull();
    expect(linkBetween(health(), issue({}))).toBeNull();
    expect(
      linkBetween(issue({ subject: "opsx_aster/UF-01.corp" }), forwarder()),
    ).toBe("same host");
    expect(linkBetween(forwarder(), issue({}))).toBe("same Splunk, same time");
    expect(
      linkBetween(
        forwarder(),
        issue({ kind: "telemetry_quality", subject: "opsx_aster" }),
      ),
    ).toBeNull();
  });
  it("sources stop together; volume joins its own index; licence stays alone", () => {
    expect(
      linkBetween(
        issue({}),
        issue({ kind: "telemetry_sourcetype", subject: "other/syslog" }),
      ),
    ).toBe("stopped together on the same Splunk");
    expect(
      linkBetween(
        issue({}),
        issue({ kind: "telemetry_volume", subject: "opsx_aster" }),
      ),
    ).toBe("same index");
    expect(
      linkBetween(
        issue({}),
        issue({ kind: "telemetry_volume", subject: "other" }),
      ),
    ).toBeNull();
    expect(
      linkBetween(
        health(),
        issue({ kind: "ingestion_allowance", subject: "opsx_aster" }),
      ),
    ).toBeNull();
  });
});

describe("situations · root and placement", () => {
  it("the highest broken link is the root; when equal, the earliest", () => {
    const h = issue({ openedAt: at(-5) });
    const f = forwarder({ openedAt: at(5) });
    expect(rootOf([h, f, issue({})]).id).toBe(f.id);
    expect(rootOf([issue({ openedAt: at(3) }), h]).id).toBe(h.id);
    const idx = issue({
      kind: "telemetry_index",
      subject: "opsx_aster",
      openedAt: at(2),
    });
    expect(rootOf([h, idx]).id).toBe(idx.id);
  });
  it("one forwarder failure becomes one situation; an unrelated one stays apart", () => {
    const f = forwarder();
    const hosts = [1, 2, 3].map((k) =>
      issue({ subject: `opsx_aster/h${k}`, openedAt: at(k * 4) }),
    );
    const other = issue({ connectionId: "splunk02", customerId: "cedar" });
    const { place, merges } = placeIssues([f, ...hosts, other]);
    expect(new Set([f, ...hosts].map((x) => place.get(x.id))).size).toBe(1);
    expect(place.get(other.id)).not.toBe(place.get(f.id));
    expect(merges).toEqual([]);
  });
  it("issues already placed stay; a new issue linking two situations merges them into the oldest", () => {
    const a = issue({
      subject: "idx1/a",
      situationId: "S1",
      openedAt: at(-20),
      kind: "telemetry_volume",
    });
    const b = issue({
      subject: "idx2",
      kind: "telemetry_volume",
      situationId: "S2",
      openedAt: at(-10),
    });
    const server = health({ openedAt: at(0), notGreen: ["Disk Space"] });
    const r = placeIssues([a, b, server]);
    expect(r.place.get(server.id)).toBe("S1");
    expect(r.place.get(b.id)).toBe("S1");
    expect(r.merges).toEqual([{ from: "S2", into: "S1" }]);
  });
  it("a situation a person split is never merged back by the worker", () => {
    // A split pins both sides.
    const a = issue({
      subject: "idx1",
      kind: "telemetry_volume",
      situationId: "S1",
      pinned: true,
      openedAt: at(-20),
    });
    const b = issue({
      subject: "idx2",
      kind: "telemetry_volume",
      situationId: "S2",
      pinned: true,
      openedAt: at(-10),
    });
    const server = health({ notGreen: ["Disk Space"] });
    const r = placeIssues([a, b, server]);
    expect(r.place.get(a.id)).toBe("S1");
    expect(r.place.get(b.id)).toBe("S2");
    expect(r.place.get(server.id)).toBe("S1");
    expect(r.merges).toEqual([]);
  });
  it("regrouped every cycle: alarms that become 'cannot read' leave their old situation for one access situation", () => {
    // Earlier: 2 silent hosts in S1. Now OpsX cannot read the Splunk: both, and the health check, are access alarms.
    const h1 = issue({
      subject: "opsx_aster/h1",
      situationId: "S1",
      evidence: "integration_failed",
      condition: "unknown",
    });
    const h2 = issue({
      subject: "opsx_aster/h2",
      situationId: "S1",
      evidence: "integration_failed",
      condition: "unknown",
    });
    const hc = health({
      situationId: "S2",
      evidence: "integration_failed",
      condition: "unknown",
      openedAt: at(-60),
    });
    const late = issue({ subject: "opsx_aster/h3", openedAt: at(10) });
    const r = placeIssues([h1, h2, hc, late]);
    expect(r.place.get(h1.id)).toBe("S1");
    expect(r.place.get(hc.id)).toBe("S1");
    expect(r.merges).toEqual([{ from: "S2", into: "S1" }]);
    // A Broken source is never grouped with "cannot read": it gets its own situation.
    expect(r.place.get(late.id)).toBe("new:0");
  });
  it("a person's merge holds even when no rule links the alarms", () => {
    const a = issue({ subject: "idx/a", situationId: "S1", pinned: true });
    const lic = issue({
      kind: "ingestion_allowance",
      subject: "idx",
      situationId: "S1",
      pinned: true,
    });
    const r = placeIssues([a, lic]);
    expect([r.place.get(a.id), r.place.get(lic.id)]).toEqual(["S1", "S1"]);
    expect(r.merges).toEqual([]);
  });
  it("an alarm whose link broke leaves for its own situation; the old id stays with the majority", () => {
    const a = issue({ subject: "idx/a", situationId: "S1" });
    const b = issue({ subject: "idx/b", situationId: "S1" });
    const c = issue({
      subject: "idx/c",
      situationId: "S1",
      kind: "ingestion_allowance",
    });
    const r = placeIssues([a, b, c]);
    expect([r.place.get(a.id), r.place.get(b.id), r.place.get(c.id)]).toEqual([
      "S1",
      "S1",
      "new:0",
    ]);
    expect(r.merges).toEqual([]);
  });
});

describe("situations · analysis", () => {
  const base = {
    now: at(47),
    connectionNames: ["Splunk 01"],
    rootSteps: [
      { name: "Splunk health", state: "ok", detail: "All features green." },
      { name: "Forwarder", state: "fail", detail: "uf-01 not connected." },
      {
        name: "Is any source in the index still sending?",
        state: "ok",
        detail: "4 of 4 sent data in the last 15 min.",
      },
    ],
    changes: [],
  };
  it("names the root, links each effect, measures the blind time, lists what was ruled out", () => {
    const f = forwarder({ title: "Forwarder connected · uf-01" });
    const hosts = [1, 2].map((k) =>
      issue({
        title: `Host keeps sending · h${k}`,
        subject: `opsx_aster/h${k}`,
        openedAt: at(10),
      }),
    );
    const a = analyse({ ...base, members: [hosts[0], f, hosts[1]], items: [] });
    expect(a.level).toBe("forwarder");
    expect(a.title).toBe("Forwarder uf-01 lost · 2 related alarms");
    expect(a.chain.map((c) => c.link)).toEqual([
      null,
      "same Splunk, same time",
      "same Splunk, same time",
    ]);
    expect(a.summary).toBe(
      "Probable cause (not confirmed): forwarder uf-01 lost its connection to Splunk 01. First alarm: Forwarder connected · uf-01, 09:41 UTC. 2 related alarms on the same path.",
    );
    expect(a.unknown).toContain(
      "The network between the forwarder and Splunk.",
    );
    expect(a.impact[0]).toBe(
      "2 sources blind for 37 min (alarm since 09:51 UTC). Detections that rely on them receive no data while this lasts.",
    );
    expect(a.ruledOut).toEqual([
      { name: "Splunk health", detail: "All features green." },
    ]);
  });
  it("potentially affected: same-path checks with no alarm, closest to their limit first", () => {
    const h = issue({ subject: "opsx_aster/h1" });
    const items = [
      {
        id: "a",
        kind: "telemetry_host",
        subject: "opsx_aster/h2",
        threshold: 15,
        condition: "healthy",
        silentMinutes: 3,
      },
      {
        id: "b",
        kind: "telemetry_host",
        subject: "opsx_aster/h3",
        threshold: 15,
        condition: "healthy",
        silentMinutes: 12,
      },
      {
        id: "c",
        kind: "telemetry_host",
        subject: "other/h4",
        threshold: 15,
        condition: "healthy",
        silentMinutes: 14,
      },
    ];
    const p = analyse({ ...base, members: [h], items }).potential;
    expect(p.total).toBe(2);
    expect(p.top.map((x) => x.itemId)).toEqual(["b", "a"]);
    expect(p.top[0].note).toBe("last event 12 min ago · alarm at 15 min");
  });
  it("an AWS alarm is worded for AWS, never as a Splunk health warning, and reaches no source (R17)", () => {
    const budget = health({
      aws: true,
      customerId: null,
      connectionId: null,
      condition: "degraded",
      title: "AWS budget · My Monthly Cost Budget",
      explanation: "Budget My Monthly Cost Budget is 120% used.",
    });
    const items = [
      { id: "a", kind: "telemetry_host", subject: "opsx_aster/h2", threshold: 15, condition: "healthy", silentMinutes: 3 },
    ];
    const a = analyse({ ...base, members: [budget], items });
    expect(a.cause).toMatch(/condition AWS reports on the account/);
    expect(a.cause).not.toMatch(/Splunk server|health warning/);
    expect(a.potential.total).toBe(0);
    // A Splunk health report without the AWS mark keeps its own wording.
    const splunk = analyse({ ...base, members: [health({ notGreen: ["IOWait"] })], items: [] });
    expect(splunk.cause).toMatch(/health warning reported by/);
  });
  it("one unreadable Splunk: named plainly, never called an outage", () => {
    const a = analyse({
      ...base,
      members: [
        issue({
          evidence: "integration_failed",
          condition: "unknown",
          explanation: "Could not read: unreachable.",
        }),
        health({
          evidence: "integration_failed",
          condition: "unknown",
          explanation: "Health report: unreachable.",
        }),
      ],
      items: [],
    });
    expect(a.level).toBe("access");
    expect(a.title).toBe("OpsX cannot read Splunk 01");
    expect(a.summary).toBe(
      "Probable cause (not confirmed): OpsX cannot read Splunk 01. 1 related alarm on the same path.",
    );
    expect(a.evidence).toEqual(["Health report: unreachable."]);
    expect(a.unknown[0]).toContain("This is not an outage at the customer.");
  });
  it("sources stopping together with Splunk healthy: a shared path before Splunk, with what OpsX cannot see", () => {
    const a = analyse({
      ...base,
      splunkHealth: "healthy",
      members: [
        issue({
          subject: "opsx_aster/fw01",
          title: "Host keeps sending · fw01",
        }),
        issue({
          subject: "opsx_aster/vpn01",
          title: "Host keeps sending · vpn01",
          openedAt: at(1),
        }),
        issue({
          subject: "opsx_aster/edr01",
          title: "Host keeps sending · edr01",
          openedAt: at(2),
        }),
      ],
      items: [],
    });
    expect(a.cause).toBe(
      "a shared path before Splunk — the network, a collector or a forwarder",
    );
    expect(a.evidence).toEqual([
      "3 sources stopped within 2 min of each other.",
      "Splunk 01 reports itself healthy (its own health report).",
      "Checked, nothing found: Splunk health.",
    ]);
    expect(a.unknown).toEqual([
      "The network between the sources and Splunk.",
      "The collector or forwarder in between (no forwarder alarm, but not every path has a forwarder check).",
      "The source devices themselves.",
    ]);
    expect(a.summary.startsWith("Probable cause (not confirmed): ")).toBe(true);
  });
  it("several unreadable Splunks: one OpsX-side situation, stated as a hypothesis", () => {
    const a = analyse({
      ...base,
      connectionNames: ["Splunk 01", "Splunk 03"],
      members: [
        issue({ evidence: "integration_failed", condition: "unknown" }),
        issue({
          evidence: "integration_failed",
          condition: "unknown",
          connectionId: "splunk03",
          customerId: "nova",
        }),
      ],
      items: [],
    });
    expect(a.level).toBe("opsx");
    expect(a.title).toBe("OpsX cannot read 2 Splunk servers");
    expect(a.summary).toContain(
      "Probable cause (not confirmed): a problem on OpsX's side",
    );
    expect(a.impact[0]).toContain("not assumed healthy");
  });
});

describe("situations · Slack", () => {
  const s = {
    notifiedAt: null,
    notifiedLevel: null,
    notifiedCondition: null,
    level: "source" as const,
    condition: "degraded",
  };
  it("opened once; again only when worse", () => {
    expect(eventFor(s)).toBe("opened");
    const told = {
      ...s,
      notifiedAt: T,
      notifiedLevel: "source",
      notifiedCondition: "degraded",
    };
    expect(eventFor(told)).toBeNull();
    expect(eventFor({ ...told, condition: "broken" })).toBe("worse");
    expect(eventFor({ ...told, level: "server" })).toBe("worse");
    expect(eventFor({ ...told, level: "signal" })).toBeNull();
    // Late sources are on screen only; Slack hears when they stop reporting.
    expect(eventFor({ ...s, lateOnly: true })).toBeNull();
    const late = issue({ condition: "degraded" });
    expect(isLateOnly([late])).toBe(true);
    expect(isLateOnly([late, issue({})])).toBe(false);
  });
});
