// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
// Topology data trust: a folded group never looks healthier than its members, and only a hop a check measures carries a
// delivery state.
import { flowView, hopState, worstState, type Graph, type TopoNode } from "./model";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void };

const node = (key: string, kind: string, state: string | null): TopoNode => ({
  key,
  kind,
  name: key,
  evidence: "monitored",
  state,
  sub: null,
  customerId: "c1",
  lastEvidence: null,
  checks: [],
  issues: [],
  facts: [],
  to: null,
  recordId: null,
});

describe("folded groups take their worst member's state", () => {
  it("is Broken when one member is broken (it read Healthy before)", () => {
    expect(worstState([{ state: "healthy" }, { state: "broken" }, { state: "healthy" }])).toBe("broken");
  });
  it("orders Broken, Degraded, Unknown", () => {
    expect(worstState([{ state: "unknown" }, { state: "degraded" }])).toBe("degraded");
    expect(worstState([{ state: "healthy" }, { state: "unknown" }])).toBe("unknown");
  });
  it("is Healthy only when every member has a Healthy result; no result is not Healthy", () => {
    expect(worstState([{ state: "healthy" }, { state: "healthy" }])).toBe("healthy");
    expect(worstState([{ state: "healthy" }, { state: null }])).toBe(null);
    expect(worstState([])).toBe(null);
  });
  it("applies to the telemetry flow's folded host box", () => {
    const g: Graph = {
      nodes: [node("ix", "index", "healthy"), node("h1", "host", "healthy"), node("h2", "host", "broken")],
      links: [
        { key: "a", from: "h1", to: "ix", relation: "reports_to", evidence: "monitored", note: null, recordId: null },
        { key: "b", from: "h2", to: "ix", relation: "reports_to", evidence: "monitored", note: null, recordId: null },
      ],
      layout: [],
    };
    const v = flowView(g, new Set());
    expect(v.nodes.find((n) => n.key === "group:ix")?.state).toBe("broken");
  });
});

describe("hop delivery state comes only from a measuring check", () => {
  it("maps the source's state onto its hop into Splunk", () => {
    expect(hopState("reports_to", node("h", "host", "broken"))).toBe("stopped");
    expect(hopState("received_by", node("g", "group", "degraded"))).toBe("late");
    expect(hopState("reports_to", node("h", "host", "healthy"))).toBe("arriving");
    expect(hopState("reports_to", node("h", "host", null))).toBe("unknown");
  });
  it("gives other links no state: OpsX doesn't measure them", () => {
    expect(hopState("stored_on", node("ix", "index", "broken"))).toBe(null);
    expect(hopState("sends_to", node("f", "forwarder", "broken"))).toBe(null);
    expect(hopState("reports_to", node("s", "splunk", "broken"))).toBe(null);
    expect(hopState("reports_to", undefined)).toBe(null);
  });
});
