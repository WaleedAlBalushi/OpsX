import { describe, expect, it } from "vitest";
import {
  Graph,
  impactOf,
  nodeForIssue,
  TopologyLink,
  TopologyNode,
} from "./topology-model";

const node = (key: string, over: Partial<TopologyNode> = {}): TopologyNode => ({
  key,
  kind: "other",
  name: key,
  evidence: "observed",
  state: null,
  sub: null,
  customerId: null,
  lastEvidence: null,
  checks: [],
  issues: [],
  facts: [],
  to: null,
  recordId: null,
  ...over,
});
const link = (
  from: string,
  to: string,
  relation: TopologyLink["relation"],
): TopologyLink => ({
  key: `${from}>${to}`,
  from,
  to,
  relation,
  evidence: "observed",
  note: null,
  recordId: null,
});

describe("impactOf", () => {
  const path: Graph = {
    nodes: ["fw", "col", "vpn", "spl", "idx", "other"].map((k) => node(k)),
    links: [
      link("fw", "col", "sends_to"),
      link("col", "vpn", "sends_to"),
      link("vpn", "spl", "sends_to"),
      link("spl", "idx", "stores"),
      link("other", "spl", "sends_to"),
    ],
  };

  it("reaches both ends of the data path through a failed stage", () => {
    const keys = impactOf(path, "vpn").map((e) => e.key);
    expect(keys.sort()).toEqual(["col", "fw", "idx", "spl"]);
  });

  it("never hops up one branch and down a neighbour", () => {
    const keys = impactOf(path, "col").map((e) => e.key);
    expect(keys).not.toContain("other");
  });

  it("follows a dependency only from what is needed to what needs it", () => {
    const g: Graph = {
      nodes: [node("spl"), node("ec2"), node("idx")],
      links: [link("spl", "ec2", "runs_on"), link("spl", "idx", "stores")],
    };
    expect(impactOf(g, "ec2").map((e) => e.key).sort()).toEqual(["idx", "spl"]);
    expect(impactOf(g, "spl").map((e) => e.key)).toEqual(["idx"]);
  });

  it("keeps confirmed, possible and clear apart by each node's own evidence", () => {
    const g: Graph = {
      nodes: [
        node("a"),
        node("bad", { state: "broken" }),
        node("ok", { state: "healthy" }),
        node("none"),
      ],
      links: [
        link("a", "bad", "sends_to"),
        link("a", "ok", "sends_to"),
        link("a", "none", "sends_to"),
      ],
    };
    const cls = Object.fromEntries(impactOf(g, "a").map((e) => [e.key, e.class]));
    expect(cls).toEqual({ bad: "confirmed", ok: "clear", none: "possible" });
  });

  it("treats Unknown as possible, never clear", () => {
    const g: Graph = {
      nodes: [node("a"), node("u", { state: "unknown" })],
      links: [link("a", "u", "sends_to")],
    };
    expect(impactOf(g, "a")[0]?.class).toBe("possible");
  });

  it("a link that carries no impact reaches nothing", () => {
    const g: Graph = {
      nodes: [node("ec2"), node("region")],
      links: [link("ec2", "region", "located_in")],
    };
    expect(impactOf(g, "region")).toEqual([]);
  });

  it("survives a loop", () => {
    const g: Graph = {
      nodes: [node("a"), node("b")],
      links: [link("a", "b", "sends_to"), link("b", "a", "sends_to")],
    };
    expect(impactOf(g, "a").map((e) => e.key)).toEqual(["b"]);
  });

  it("answers nothing for an unknown start", () => {
    expect(impactOf({ nodes: [], links: [] }, "x")).toEqual([]);
  });
});

describe("nodeForIssue", () => {
  it("finds the resource holding the issue, otherwise its Splunk", () => {
    const g: Graph = {
      nodes: [
        node("host:1:a", {
          issues: [{ id: "i1", title: "t", condition: "broken" }],
        }),
      ],
      links: [],
    };
    expect(nodeForIssue(g, { id: "i1" })).toBe("host:1:a");
    expect(nodeForIssue(g, { id: "i2", connectionId: "9" })).toBe("splunk:9");
    expect(nodeForIssue(g, { id: "i3" })).toBeNull();
  });
});
