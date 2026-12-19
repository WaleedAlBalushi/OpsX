import { describe, expect, it } from "vitest";
import { checkCalc, evaluate, resolveAll } from "./expressions";
import { normalize, validate } from "./graph";
import { registerAll } from "./nodes";
import { parseText, patternProblem } from "./parse";

registerAll();

const scope = {
  params: { limit: 80 },
  target: { name: "web01" },
  item: null,
  loop: null,
  input: null,
  run: {},
  nodes: {
    all: {
      output: {
        items: [
          { name: "a", status: "ok", output: { max: 91 } },
          { name: "b", status: "failed", output: { max: 20 } },
          { name: "c", status: "ok", output: { max: 85 } },
        ],
      },
    },
  },
};

describe("computed expressions", () => {
  it("keeps the type of a whole-field expression", async () => {
    expect(
      await resolveAll(
        "{{= $count(nodes.all.output.items[output.max > $$.params.limit]) }}",
        scope,
      ),
    ).toBe(2);
    expect(
      await resolveAll(
        '{{= nodes.all.output.items[status="failed"].name }}',
        scope,
      ),
    ).toBe("b");
    expect(
      await resolveAll("{{= nodes.all.output.items.name }}", scope),
    ).toEqual(["a", "b", "c"]);
  });
  it("interpolates expressions and references in text, in one pass", async () => {
    expect(
      await resolveAll(
        "{{ target.name }}: {{= $sum(nodes.all.output.items.output.max) }} total",
        scope,
      ),
    ).toBe("web01: 196 total");
    // A value that comes out of an expression is never read again as a reference or an expression.
    const tricky = { ...scope, params: { x: "{{ target.name }}" } };
    expect(await resolveAll("v={{= params.x }}", tricky)).toBe(
      "v={{ target.name }}",
    );
  });
  it("resolves nested settings", async () => {
    expect(
      await resolveAll({ a: ["{{= 1 + 1 }}", "{{ params.limit }}"] }, scope),
    ).toEqual({ a: [2, 80] });
  });
  it("stops runaway expressions and reads no JavaScript internals", async () => {
    await expect(
      evaluate("($f := function($x){ $f($x) }; $f(1))", scope, {
        ms: 200,
        depth: 500,
      }),
    ).rejects.toThrow(/ran longer than 200 ms/);
    await expect(
      evaluate("($f := function($x){ $x + $f($x) }; $f(1))", scope),
    ).rejects.toThrow(/nested deeper/);
    expect(await evaluate("nodes.constructor", scope)).toBeNull();
    expect(await evaluate("nodes.__proto__", scope)).toBeNull();
  });
  it("names syntax errors", () => {
    expect(checkCalc("items[")).toMatch(/at character/);
    expect(checkCalc("$count(items)")).toBeNull();
  });
});

describe("parse text", () => {
  it("reads command output with named groups and numbers", async () => {
    const r = await parseText({
      text: " 10:01:02 up 3 days,  2 users,  load average: 0.15, 0.10, 0.05",
      mode: "regex",
      pattern: "load average: (?<l1>[0-9.]+), (?<l5>[0-9.]+), (?<l15>[0-9.]+)",
    });
    expect(r.value).toEqual({ l1: 0.15, l5: 0.1, l15: 0.05 });
  });
  it("reads lines, key = value, tables and JSON", async () => {
    expect(
      (await parseText({ text: "a\n\n b \n", mode: "lines" })).value,
    ).toEqual(["a", "b"]);
    expect(
      (
        await parseText({
          text: "cpu=4\nname: web01\n__proto__=x\nPRETTY_NAME=\"Alpine Linux v3.20\"",
          mode: "keyvalue",
        })
      ).value,
    ).toEqual({
      cpu: 4,
      name: "web01",
      PRETTY_NAME: "Alpine Linux v3.20",
    });
    expect(
      (
        await parseText({
          text: "Filesystem Size Use% Mounted\n/dev/sda1 20G 41% /\n",
          mode: "table",
        })
      ).value,
    ).toEqual([
      { Filesystem: "/dev/sda1", Size: "20G", "Use%": "41%", Mounted: "/" },
    ]);
    expect(
      (await parseText({ text: '{"a":[1]}', mode: "json" })).value,
    ).toEqual({ a: [1] });
    expect(
      (
        await parseText({
          text: "ok web01\nfail db01\nok fw01",
          mode: "regex_lines",
          pattern: "^ok (?<host>\\S+)",
        })
      ).value,
    ).toEqual([{ host: "web01" }, { host: "fw01" }]);
  });
  it("stops a pattern that backtracks without end", async () => {
    await expect(
      parseText({
        text: "a".repeat(40) + "!",
        mode: "regex",
        pattern: "^(a+)+$",
      }),
    ).rejects.toThrow(/stopped after/);
  }, 10_000);
  it("checks patterns before running", () => {
    expect(patternProblem("(")).toMatch(/isn't valid/);
    expect(patternProblem("a".repeat(501))).toMatch(/longer than/);
    expect(patternProblem("(?<x>\\d+)")).toBeNull();
  });
});

describe("validation of expressions", () => {
  it("reports a broken expression on the node when saving", () => {
    const d = normalize({
      nodes: [
        { id: "t", type: "trigger.manual@1" },
        {
          id: "tr",
          type: "data.transform@1",
          config: { expression: "items[" },
        },
        {
          id: "r",
          type: "output.result@1",
          config: { status: "ok", message: "{{= $count( }}" },
        },
        {
          id: "p",
          type: "data.parse@1",
          config: { text: "x", mode: "regex", pattern: "(" },
        },
      ],
      edges: [
        { from: "t", to: "tr" },
        { from: "tr", to: "r" },
        { from: "r", to: "p" },
      ],
    });
    const msgs = validate(d).map((p) => `${p.node}: ${p.message}`);
    expect(msgs.some((m) => m.startsWith("tr: Expression:"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("r: Message:"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("p: The pattern isn't valid"))).toBe(
      true,
    );
  });
});
