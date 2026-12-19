import { describe, expect, it } from "vitest";
import { runCode } from "./code";

const input = {
  items: [
    { name: "web01", load: 3.2 },
    { name: "db01", load: 0.4 },
    { name: "fw01", load: 1.7 },
  ],
};

describe("code node sandbox", () => {
  it("runs code on the input and returns JSON", async () => {
    const r = await runCode(
      `const hot = input.items.filter(i => i.load > 1).sort((a, b) => b.load - a.load);
       log("hot", hot.length);
       return { hot: hot.map(i => i.name), max: Math.max(...input.items.map(i => i.load)) };`,
      input,
      1000,
    );
    expect(r.value).toEqual({ hot: ["web01", "fw01"], max: 3.2 });
    expect(r.logs).toEqual(["hot 2"]);
  });
  it("has nothing from Node: no require, process, fetch, timers, files", async () => {
    const r = await runCode(
      "return [typeof require, typeof process, typeof fetch, typeof setTimeout, typeof std, typeof os, typeof globalThis.module]",
      null,
      1000,
    );
    expect(r.value).toEqual(Array(7).fill("undefined"));
  });
  it("stops an endless loop at the time limit", async () => {
    const t = Date.now();
    await expect(runCode("while (true) {}", null, 300)).rejects.toThrow(
      /stopped after 300 ms/,
    );
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it("survives code that crashes the engine (deep recursion) and stays usable", async () => {
    await expect(
      runCode("function f() { return f() } return f()", null, 1000),
    ).rejects.toThrow();
    expect((await runCode("return 1 + 1", null, 1000)).value).toBe(2);
  });
  it("limits memory", async () => {
    await expect(
      runCode(
        "const a = []; for (;;) a.push(new Array(100000).fill(7));",
        null,
        4000,
      ),
    ).rejects.toThrow(/more than 32 MB|stopped after|crashed/);
  }, 15_000);
  it("names errors with their line", async () => {
    await expect(
      runCode("const x = 1;\nreturn x.y.z;", null, 1000),
    ).rejects.toThrow(/TypeError.*\(line 2\)/);
    await expect(runCode("return (", null, 1000)).rejects.toThrow(
      /SyntaxError/,
    );
  });
  it("can't change what it was given outside the sandbox", async () => {
    const data = { a: 1 };
    await runCode("input.a = 99; return input.a", data, 1000);
    expect(data.a).toBe(1);
  });
});
