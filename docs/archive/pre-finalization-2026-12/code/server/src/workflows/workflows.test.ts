import { describe, expect, it } from "vitest";
import { compare, resolve } from "./expressions";
import { loops, normalize, order, validate } from "./graph";
import { registerAll } from "./nodes";
import { register } from "./registry";
import { checkSpl, hasMacro, subsearches, windowHours } from "./spl";
import type { SplunkTarget } from "../connectors/splunk";

registerAll();

describe("expressions", () => {
  const scope = {
    params: { limit: 85 },
    target: { name: "web01" },
    nodes: { cpu: { output: { max: 91.5, rows: [{ a: 1 }] } } },
    input: null,
    run: {},
  };
  it("keeps the type of a single reference and interpolates text", () => {
    expect(resolve("{{ nodes.cpu.output.max }}", scope)).toBe(91.5);
    expect(
      resolve("CPU {{ nodes.cpu.output.max }}% on {{ target.name }}", scope),
    ).toBe("CPU 91.5% on web01");
    expect(resolve("{{ nodes.cpu.output.rows[0].a }}", scope)).toBe(1);
  });
  it("never reads outside the known roots or prototypes", () => {
    expect(resolve("{{ process.env }}", scope)).toBeUndefined();
    expect(resolve("{{ nodes.__proto__.constructor }}", scope)).toBeUndefined();
  });
  it("compares numbers as numbers and text as text", () => {
    expect(compare("91.5", ">", 85)).toBe(true);
    expect(compare("red", "==", "red")).toBe(true);
    expect(compare(["a", "b"], "contains", "b")).toBe(true);
    expect(compare(undefined, "empty", null)).toBe(true);
    expect(compare("abc", ">", 1)).toBe(false);
  });
});

describe("graph", () => {
  const good = normalize({
    params: [{ name: "limit", type: "number", default: 85 }],
    targets: { mode: "none" },
    nodes: [
      { id: "t", type: "trigger.manual@1" },
      {
        id: "if1",
        type: "logic.if@1",
        config: { left: "1", op: ">", right: "{{ params.limit }}" },
      },
      { id: "ok", type: "output.result@1", config: { status: "ok" } },
    ],
    edges: [
      { from: "t", to: "if1" },
      { from: "if1", port: "false", to: "ok" },
    ],
  });
  it("accepts a valid graph and orders it", () => {
    expect(validate(good)).toEqual([]);
    expect(order(good)).toEqual(["t", "if1", "ok"]);
  });
  it("names each problem", () => {
    const bad = normalize({
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        { id: "x", type: "nope@1" },
        {
          id: "if1",
          type: "logic.if@1",
          config: { left: "{{ nodes.ghost.output }}", op: ">" },
        },
        { id: "a", type: "output.result@1", config: { status: "ok" } },
        { id: "b", type: "output.result@1", config: { status: "ok" } },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
        { from: "if1", port: "maybe", to: "a" },
      ],
    });
    const msgs = validate(bad)
      .map((p) => p.message)
      .join(" | ");
    expect(msgs).toContain("Unknown node type nope@1");
    expect(msgs).toContain('unknown node "ghost"');
    expect(msgs).toContain('Unknown output "maybe"');
    expect(msgs).toContain("form a circle");
  });
  it("needs exactly one trigger", () => {
    expect(validate(normalize({ nodes: [] })).map((p) => p.message)).toContain(
      "Add a trigger (Manual run).",
    );
  });
  it("refuses external-change nodes (ADR-0009)", () => {
    expect(() =>
      register({
        type: "x.restart",
        version: 1,
        title: "",
        category: "Output",
        class: "change",
        description: "",
        fields: [],
        retrySafe: false,
        dryRun: () => ({ output: null }),
        execute: async () => ({ output: null }),
      }),
    ).toThrow(/ADR-0010/);
  });
});

// A fake Splunk parser that behaves like the real one (checked 2026-11-07): it lists top-level commands only and
// shows subsearches in rawargs.
const target = {
  host: "x",
  port: 8089,
  useTls: true,
  tlsFingerprint: null,
  token: "t",
} as unknown as SplunkTarget;
function fakeParser(_t: SplunkTarget, q: string) {
  const parts: Array<{ command: string; rawargs: string }> = [];
  let depth = 0;
  let cur = "";
  for (const ch of q.replace(/^\|\s*/, "")) {
    if (ch === "[") depth++;
    if (ch === "]") depth--;
    if (ch === "|" && depth === 0) {
      parts.push(split(cur));
      cur = "";
    } else cur += ch;
  }
  parts.push(split(cur));
  function split(s: string) {
    const t = s.trim();
    const i = t.indexOf(" ");
    return {
      command: i < 0 ? t : t.slice(0, i),
      rawargs: i < 0 ? "" : t.slice(i + 1),
    };
  }
  if (parts.some((p) => p.command === "bizzbuzz"))
    return Promise.resolve({
      ok: false as const,
      detail: "Unknown search command 'bizzbuzz'.",
    });
  return Promise.resolve({ ok: true as const, value: { commands: parts } });
}

describe("safe Splunk searches", () => {
  const check = (q: string) => checkSpl(target, q, fakeParser);
  it("allows read searches and lists every command", async () => {
    const r = await check("index=main | stats count by host | sort - count");
    expect(r).toMatchObject({
      ok: true,
      commands: ["search", "stats", "sort"],
    });
  });
  it("refuses a write command at the top level", async () => {
    expect(await check("index=main | collect index=summary")).toMatchObject({
      ok: false,
      layer: "allow-list",
    });
  });
  it("refuses a write command hidden in a subsearch", async () => {
    const r = await check(
      "index=main [search index=main | head 1 | collect index=x] | stats count",
    );
    expect(r).toMatchObject({ ok: false, layer: "subsearch" });
    expect(r.reason).toContain("collect");
    expect(
      await check(
        "| tstats count where index=main | append [| makeresults | outputlookup x.csv]",
      ),
    ).toMatchObject({ ok: false, layer: "subsearch" });
  });
  it("refuses macros, unknown commands, rest and deep nesting", async () => {
    expect(await check("index=main | `my_macro` | head 1")).toMatchObject({
      ok: false,
      layer: "macro",
    });
    expect(await check("index=main | bizzbuzz")).toMatchObject({
      ok: false,
      layer: "parser",
    });
    expect(await check("| rest /services/server/info")).toMatchObject({
      ok: false,
    });
    expect(
      await check("search a [search b [search c [search d [search e]]]]"),
    ).toMatchObject({ ok: false, layer: "subsearch" });
  });
  it("ignores brackets and backticks inside quotes", () => {
    expect(subsearches('a="[x]" [search y]')).toEqual(["search y"]);
    expect(hasMacro('eval x="`not a macro`"')).toBe(false);
  });
  it("checks the time window", () => {
    expect(windowHours("-24h", "now")).toBe(24);
    expect(windowHours("-15m", "now")).toBe(0.25);
    expect(windowHours("-7d@d", "-1d")).toBe(144);
    expect(windowHours("2026-01-01", "now")).toBeNull();
    expect(windowHours("now", "-1h")).toBeNull();
  });
});

describe("for each loops", () => {
  const loopDef = (extra: { nodes?: object[]; edges?: object[] } = {}) =>
    normalize({
      targets: { mode: "none" },
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        {
          id: "sel",
          type: "targets.select@1",
          config: { type: "aws_instance" },
        },
        {
          id: "each",
          type: "logic.foreach@1",
          config: { list: "{{ nodes.sel.output.targets }}" },
        },
        { id: "cpu", type: "aws.cloudwatch@1", config: { metric: "cpu" } },
        {
          id: "hi",
          type: "logic.if@1",
          config: { left: "{{ nodes.cpu.output.max }}", op: ">", right: "80" },
        },
        {
          id: "res",
          type: "output.result@1",
          config: {
            status: "warn",
            message: "{{ item.name }} {{ loop.index }}",
          },
        },
        { id: "all", type: "logic.collect@1" },
        {
          id: "end",
          type: "output.result@1",
          config: { status: "ok", message: "{{ nodes.all.output.failed }}" },
        },
        ...(extra.nodes ?? []),
      ],
      edges: [
        { from: "t", to: "sel" },
        { from: "sel", to: "each" },
        { from: "each", port: "each", to: "cpu" },
        { from: "cpu", to: "hi" },
        { from: "hi", port: "true", to: "res" },
        { from: "res", to: "all" },
        { from: "hi", port: "false", to: "all" },
        { from: "all", to: "end" },
        ...(extra.edges ?? []),
      ],
    });
  it("accepts a loop and finds its body and Collect", () => {
    const d = loopDef();
    expect(validate(d)).toEqual([]);
    expect(loops(d).get("each")).toEqual({
      body: ["cpu", "hi", "res"],
      collect: "all",
    });
  });
  it("needs a Collect and at least one step", () => {
    const d = normalize({
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        {
          id: "each",
          type: "logic.foreach@1",
          config: { list: "{{ params.x }}" },
        },
        { id: "all", type: "logic.collect@1" },
      ],
      params: [{ name: "x", type: "string" }],
      edges: [
        { from: "t", to: "each" },
        { from: "each", port: "each", to: "all" },
      ],
    });
    expect(validate(d).map((p) => p.message)).toContain(
      "Add at least one step between For each and Collect.",
    );
    const noCollect = normalize({
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        {
          id: "each",
          type: "logic.foreach@1",
          config: { list: "{{ params.x }}" },
        },
        { id: "r", type: "output.result@1", config: { status: "ok" } },
      ],
      params: [{ name: "x", type: "string" }],
      edges: [
        { from: "t", to: "each" },
        { from: "each", port: "each", to: "r" },
      ],
    });
    expect(validate(noCollect).map((p) => p.message)).toContain(
      "Add a Collect node where the steps of this For each end.",
    );
  });
  it("refuses a path into the body from outside, items outside a loop and nested loops", () => {
    const d = loopDef({
      nodes: [
        {
          id: "side",
          type: "data.set@1",
          config: { values: "a = {{ item.name }}" },
        },
        {
          id: "inner",
          type: "logic.foreach@1",
          config: { list: "{{ item.x }}" },
        },
      ],
      edges: [
        { from: "sel", to: "hi" },
        { from: "t", to: "side" },
        { from: "cpu", to: "inner" },
        { from: "inner", port: "each", to: "res" },
      ],
    });
    const msgs = validate(d).map((p) => `${p.node}: ${p.message}`);
    expect(msgs).toContain(
      "hi: A step inside a For each can only be reached from that For each.",
    );
    expect(msgs).toContain(
      "side: {{ item.name }} only exists inside a For each.",
    );
    expect(msgs).toContain(
      "inner: A For each inside a For each isn't supported yet.",
    );
  });
  it("refuses a Collect without a For each", () => {
    const d = normalize({
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        { id: "all", type: "logic.collect@1" },
      ],
      edges: [{ from: "t", to: "all" }],
    });
    expect(validate(d).map((p) => p.message)).toContain(
      "A Collect needs a For each before it.",
    );
  });
});
