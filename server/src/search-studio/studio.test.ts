import { describe, expect, it } from "vitest";
import type { SplunkTarget } from "../connectors/splunk";
import { runOne, type RunnerDeps, type RunPatch } from "./runner";
import {
  changeOfInput,
  desiredFields,
  macroChangeOf,
  macroDiff,
  macroPrecondition,
  macroStateHash,
  MACRO_ACTION,
  runMacroOperation,
  verifyMacroOperation,
  type MacroAccess,
  type MacroDeps,
} from "./splunk-macro";
import { parseJob } from "./splunk-jobs";
import {
  expandMacros,
  fieldsOf,
  fitRows,
  heavyProblem,
  macroCalls,
  macroHash,
  maxWindowHours,
  parseCall,
  parseMacros,
  parseParams,
  render,
  StudioError,
  templateProblems,
  type MacroDef,
} from "./studio";

const macro = (stanza: string, definition: string, more: Partial<MacroDef> = {}): MacroDef => {
  const arity = /\((\d+)\)$/.exec(stanza)?.[1];
  const base = { definition, args: more.args ?? [], iseval: false, validation: null, errormsg: null, description: null, disabled: false, ...more };
  return {
    stanza,
    name: stanza.replace(/\(\d+\)$/, ""),
    arity: arity ? Number(arity) : 0,
    app: "search",
    owner: "nobody",
    sharing: "global",
    readPerms: ["*"],
    writePerms: ["admin"],
    canWrite: false,
    updated: null,
    ...base,
    hash: macroHash(base),
  };
};

describe("parameters", () => {
  const params = parseParams([
    { name: "host", label: "Host", type: "text" },
    { name: "idx", label: "Index", type: "token", default: "main" },
    { name: "n", label: "Top", type: "number", default: "10" },
    { name: "level", label: "Level", type: "choice", options: ["ERROR", "WARN"], default: "ERROR" },
  ]);

  it("quotes text values so they can't end the string or start a command", () => {
    const r = render('index={{idx}} host={{host}} | head {{n}}', params, { host: 'x" | delete' });
    expect(r.spl).toBe('index=main host="x\\" | delete" | head 10');
  });
  it("refuses a token with spaces or pipes, a non-number and an unknown choice", () => {
    expect(() => render("index={{idx}} {{host}}", params, { idx: "main | delete", host: "a" })).toThrow(StudioError);
    expect(() => render("head {{n}} {{host}}", params, { n: "1; x", host: "a" })).toThrow(/number/);
    expect(() => render("log_level={{level}} {{host}}", params, { level: "DEBUG", host: "a" })).toThrow(/one of/);
  });
  it("asks for a required value and refuses an undeclared placeholder", () => {
    expect(() => render("host={{host}}", params, {})).toThrow(/Fill in "Host"/);
    expect(templateProblems("x={{nope}}", params).errors[0]).toMatch(/not declared/);
    expect(templateProblems("x", params).warnings).toHaveLength(4);
  });
  it("refuses bad definitions", () => {
    expect(() => parseParams([{ name: "Bad Name", type: "text" }])).toThrow(/lowercase/);
    expect(() => parseParams([{ name: "a", type: "text" }, { name: "a", type: "text" }])).toThrow(/twice/);
    expect(() => parseParams([{ name: "c", type: "choice", options: ["a b"] }])).toThrow(/option/);
    expect(() => parseParams([{ name: "t", type: "token", default: "a|b" }])).toThrow(/default/);
  });
  it("engineers get 24 h, SOC leads and admins 7 days", () => {
    expect(maxWindowHours("engineer")).toBe(24);
    expect(maxWindowHours("soc_lead")).toBe(168);
  });
});

describe("macro parsing", () => {
  it("finds backtick calls outside quotes only", () => {
    expect(macroCalls('index=x `a` "not `b` here" | `c(1,2)`').map((c) => c.inner)).toEqual(["a", "c(1,2)"]);
    expect(() => macroCalls("index=x `open")).toThrow(/isn't closed/);
  });
  it("splits arguments on commas outside quotes and brackets", () => {
    expect(parseCall('m(a, "b, c", f(x,y))')).toEqual({ name: "m", args: ["a", '"b, c"', "f(x,y)"] });
    expect(parseCall("plain")).toEqual({ name: "plain", args: [] });
    expect(() => parseCall("bad name")).toThrow(StudioError);
  });
  it("reads Splunk's conf-macros answer", () => {
    const m = parseMacros({
      entry: [
        {
          name: "errors(2)",
          updated: "2026-11-01T00:00:00Z",
          acl: { app: "search", owner: "admin", sharing: "app", can_write: "1", perms: { read: ["*"], write: ["admin"] } },
          content: { definition: "index=$idx$ log_level=$lvl$", args: "idx, lvl", iseval: "0", disabled: false, validation: "" },
        },
      ],
    })!;
    expect(m[0]).toMatchObject({ stanza: "errors(2)", name: "errors", arity: 2, args: ["idx", "lvl"], app: "search", owner: "admin", canWrite: true, validation: null });
    expect(parseMacros({ nope: 1 })).toBeNull();
  });
});

describe("macro expansion", () => {
  const macros = [
    macro("base", "index=main sourcetype=x"),
    macro("lvl(1)", "log_level=$level$", { args: ["level"] }),
    macro("pair(2)", "$a$ AND $b$", { args: ["a", "b"] }),
    macro("nested", "`base` `lvl(ERROR)`"),
    macro("loop", "`loop2`"),
    macro("loop2", "`loop`"),
    macro("evalm", '"index=" . "x"', { iseval: true }),
    macro("off", "x", { disabled: true }),
    macro("checked(1)", "x=$v$", { args: ["v"], validation: "isnum(v)" }),
  ];
  it("expands nested macros with positional and named arguments, recording each one used", () => {
    const r = expandMacros("`nested` | where `pair(b=2, a=1)`", macros);
    expect(r.spl).toBe("index=main sourcetype=x log_level=ERROR | where 1 AND 2");
    expect(r.used.map((u) => u.stanza).sort()).toEqual(["base", "lvl(1)", "nested", "pair(2)"]);
  });
  it("treats k=v as a positional value when k isn't one of the macro's arguments", () => {
    expect(expandMacros("`lvl(index=main)`", macros).spl).toBe("log_level=index=main");
  });
  it("refuses cycles, eval macros, disabled and unknown macros", () => {
    expect(() => expandMacros("`loop`", macros)).toThrow(/calls itself/);
    expect(() => expandMacros("`evalm`", macros)).toThrow(/eval-based/);
    expect(() => expandMacros("`off`", macros)).toThrow(/disabled/);
    expect(() => expandMacros("`missing`", macros)).toThrow(/doesn't exist/);
    expect(() => expandMacros("`lvl`", macros)).toThrow(/doesn't exist/);
  });
  it("refuses a macro defined differently in two apps, accepts identical copies", () => {
    const two = [macro("m", "a"), { ...macro("m", "b"), app: "other" }];
    expect(() => expandMacros("`m`", two)).toThrow(/defined differently in search, other/);
    expect(expandMacros("`m`", [macro("m", "a"), { ...macro("m", "a"), app: "other" }]).spl).toBe("a");
  });
  it("warns that a macro's validation rule isn't applied by OpsX", () => {
    expect(expandMacros("`checked(5)`", macros).warnings[0]).toMatch(/validation/);
  });
});

describe("limits", () => {
  it("heavy commands are for SOC leads and admins", () => {
    expect(heavyProblem(["search", "join", "stats"], "engineer")).toMatch(/join is allowed for SOC leads/);
    expect(heavyProblem(["search", "join"], "soc_lead")).toBeNull();
    expect(heavyProblem(["search", "stats"], "engineer")).toBeNull();
  });
  it("keeps rows within the row and byte budget and says when it cut", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ i, pad: "x".repeat(100) }));
    expect(fitRows(rows, 5).rows).toHaveLength(5);
    const tight = fitRows(rows, 10, 400);
    expect(tight.cut).toBe(true);
    expect(tight.rows.length).toBeLessThan(10);
  });
  it("shows _time and _raw but hides other internal fields", () => {
    expect(fieldsOf([{ _time: 1, _cd: 2, host: "a" }], undefined)).toEqual(["_time", "host"]);
    expect(fieldsOf([], [{ name: "count" }, { name: "_bkt" }])).toEqual(["count"]);
  });
  it("reads Splunk's job status", () => {
    expect(parseJob({ entry: [{ content: { dispatchState: "DONE", isDone: true, isFailed: "0", resultCount: "12", runDuration: 1.5, messages: [{ type: "INFO", text: "ok" }] } }] })).toEqual({
      state: "DONE", done: true, failed: false, resultCount: 12, runSeconds: 1.5, messages: ["ok"],
    });
  });
});

// ---- The runner, with a fake Splunk -----------------------------------------------------------------------------------

const target: SplunkTarget = { host: "h", port: 8089, useTls: true, tlsFingerprint: null, username: null, token: "t" };
function fakeRunner(o: { commands?: string[]; statuses?: Array<{ done: boolean; failed?: boolean; messages?: string[] }>; macros?: MacroDef[]; cancelAt?: number; createFails?: boolean } = {}) {
  const saved: RunPatch[] = [];
  let clock = 0;
  let polls = 0;
  const calls: string[] = [];
  const d: RunnerDeps = {
    save: async (_id, p) => void saved.push(p),
    cancelRequested: async () => o.cancelAt !== undefined && polls >= o.cancelAt,
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    signal: new AbortController().signal,
    macros: async () => ({ ok: true, value: o.macros ?? [] }),
    check: async (_t, spl) => {
      calls.push(`check:${spl}`);
      const commands = o.commands ?? ["search", "stats"];
      return { ok: true, commands, reason: null, layer: null };
    },
    create: async (_t, spl) => {
      calls.push(`create:${spl}`);
      return o.createFails ? { ok: false, kind: "permission_denied", detail: "HTTP 403" } : { ok: true, value: "sid1" };
    },
    status: async () => {
      const s = o.statuses?.[Math.min(polls, (o.statuses?.length ?? 1) - 1)] ?? { done: true };
      polls++;
      return { ok: true, value: { state: s.done ? "DONE" : "RUNNING", done: s.done, failed: !!s.failed, resultCount: 3, runSeconds: 1, messages: s.messages ?? [] } };
    },
    results: async () => ({ ok: true, value: { rows: [{ host: "a", count: "1" }, { host: "b", count: "2" }, { host: "c", count: "3" }], fields: [{ name: "host" }, { name: "count" }] } }),
    cancel: async () => {
      calls.push("cancel");
      return { ok: true, value: {} };
    },
  };
  const last = () => Object.assign({}, ...saved) as RunPatch;
  return { d, saved, calls, last };
}
const row = { id: "r1", spl: "index=main | stats count by host", earliest: "-1h", latest: "now", max_rows: 1000 };

describe("runner", () => {
  it("runs, waits for Splunk to say done, and keeps the results", async () => {
    const f = fakeRunner({ statuses: [{ done: false }, { done: true }] });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("done");
    expect(f.last()).toMatchObject({ state: "done", result_count: 3, rows_kept: 3, capped: false, fields: ["host", "count"], finished: true });
    expect(f.calls[0]).toBe("check:search index=main | stats count by host");
  });
  it("expands macros with this Splunk's definitions before checking, and runs exactly what was checked", async () => {
    const f = fakeRunner({ macros: [macro("idx", "index=main")] });
    await runOne({ ...row, spl: "`idx` | stats count" }, { id: "c1", target }, "engineer", f.d);
    expect(f.calls).toEqual(["check:search index=main | stats count", "create:search index=main | stats count"]);
    expect(f.last().macros).toEqual([expect.objectContaining({ stanza: "idx", app: "search" })]);
  });
  it("refuses an unknown macro without starting a job", async () => {
    const f = fakeRunner({ macros: [] });
    expect(await runOne({ ...row, spl: "`nope`" }, { id: "c1", target }, "engineer", f.d)).toBe("refused");
    expect(f.calls.some((c) => c.startsWith("create"))).toBe(false);
  });
  it("refuses heavy commands for engineers, lets SOC leads run them", async () => {
    const f = fakeRunner({ commands: ["search", "transaction"] });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("refused");
    expect(f.last().error).toMatch(/transaction/);
    expect(await runOne(row, { id: "c1", target }, "soc_lead", fakeRunner({ commands: ["search", "transaction"] }).d)).toBe("done");
  });
  it("records a failed job with Splunk's message, never done", async () => {
    const f = fakeRunner({ statuses: [{ done: false, failed: true, messages: ["Unknown search command 'foo'."] }] });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("failed");
    expect(f.last().error).toMatch(/Unknown search command/);
  });
  it("cancels on request and tells Splunk to stop", async () => {
    const f = fakeRunner({ statuses: [{ done: false }], cancelAt: 2 });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("cancelled");
    expect(f.calls).toContain("cancel");
  });
  it("times out instead of waiting forever, and stops the job", async () => {
    const f = fakeRunner({ statuses: [{ done: false }] });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("timeout");
    expect(f.calls).toContain("cancel");
  });
  it("a job Splunk refuses to start is failed", async () => {
    const f = fakeRunner({ createFails: true });
    expect(await runOne(row, { id: "c1", target }, "engineer", f.d)).toBe("failed");
    expect(f.last().error).toMatch(/permission denied/);
  });
});

// ---- Macro changes as operations ---------------------------------------------------------------------------------------

const create = MACRO_ACTION.get("splunk.macro.create")!;
const update = MACRO_ACTION.get("splunk.macro.update")!;
describe("macro change requests", () => {
  it("checks the request", () => {
    expect(macroChangeOf(create, { app: "search", stanza: "m(1)", definition: "x=$a$", args: ["a"] })).toMatchObject({ owner: "nobody", stanza: "m(1)" });
    expect(macroChangeOf(create, { app: "search", stanza: "m(2)", definition: "x=$a$", args: ["a"] })).toMatch(/2 arguments/);
    expect(macroChangeOf(create, { app: "search", stanza: "m(1)", definition: "x", args: ["a"] })).toMatch(/never uses \$a\$/);
    expect(macroChangeOf(update, { app: "../etc", owner: "nobody", stanza: "m", definition: "x" })).toMatch(/app/);
    expect(macroChangeOf(create, { app: "search", stanza: "bad name", definition: "x" })).toMatch(/name/);
  });
  it("preconditions: create needs absence, changes need a plain existing macro", () => {
    expect(macroPrecondition(create, macro("m", "x"))).toMatch(/already visible there/);
    expect(macroPrecondition(update, null)).toMatch(/doesn't exist/);
    expect(macroPrecondition(update, macro("m", "x", { iseval: true }))).toMatch(/eval-based/);
    expect(macroPrecondition(MACRO_ACTION.get("splunk.macro.disable")!, macro("m", "x", { disabled: true }))).toMatch(/already disabled/);
    // Splunk answered with a macro shared from another app/owner: writing here would make a private copy.
    expect(macroPrecondition(update, macro("m", "x"), { owner: "admin", app: "search" })).toMatch(/lives in app search \(owner nobody\)/);
    expect(macroPrecondition(update, macro("m", "x"), { owner: "nobody", app: "search" })).toBeNull();
  });
  it("diffs only what changes", () => {
    const c = macroChangeOf(update, { app: "search", owner: "nobody", stanza: "m", definition: "new" }) as ReturnType<typeof changeOfInput>;
    expect(macroDiff(update, macro("m", "old"), c)).toEqual([{ field: "definition", before: "old", after: "new" }]);
    expect(desiredFields(MACRO_ACTION.get("splunk.macro.disable")!, c)).toEqual({ disabled: "1" });
  });
});

function fakeMacroOps(o: { before: MacroDef | null; after?: MacroDef | null; writeFails?: boolean; noToken?: boolean; readFails?: boolean }) {
  const calls: string[] = [];
  const acc: MacroAccess = { connectionId: "s1", name: "Splunk 1", customerId: null, environment: "lab", read: { ...target, token: "read" }, write: o.noToken ? null : { ...target, token: "write" } };
  let wrote = false;
  const d: MacroDeps = {
    status: async (s) => void calls.push(`status:${s}`),
    step: async () => undefined,
    sleep: async () => undefined,
    access: async () => acc,
    read: async (t) => {
      calls.push(`read:${t.token}`);
      if (o.readFails && t.token === "read") return { ok: false, kind: "timeout", detail: "slow" };
      return { ok: true, value: wrote ? (o.after === undefined ? o.before : o.after) : o.before };
    },
    write: async (t, _o, _a, _s, fields, isCreate) => {
      calls.push(`write:${t.token}:${isCreate ? "create" : "update"}:${JSON.stringify(fields)}`);
      if (o.writeFails) return { ok: false, kind: "permission_denied", detail: "HTTP 403" };
      wrote = true;
      return { ok: true, value: {} };
    },
  };
  return { d, calls };
}
const op = (action: string, input: Record<string, unknown>, state: string) => ({ id: "o1", action, input: { connection_id: "s1", ...input }, state_hash: state, resource_id: "s1", result: {} });

describe("macro operations", () => {
  const input = { owner: "nobody", app: "search", stanza: "m", definition: "new", args: [] };
  it("writes with the macro token and calls it done only when the read-only account reads the change back", async () => {
    const f = fakeMacroOps({ before: macro("m", "old"), after: macro("m", "new") });
    const o = await runMacroOperation(op("splunk.macro.update", input, macroStateHash(macro("m", "old"))), f.d);
    expect(o.status).toBe("succeeded");
    expect(f.calls[0]).toBe("read:write");
    expect(f.calls).toContain('write:write:update:{"definition":"new","description":"","validation":"","errormsg":""}');
    expect(f.calls[f.calls.length - 1]).toBe("read:read");
  });
  it("refuses when the macro changed since the preview, without writing", async () => {
    const f = fakeMacroOps({ before: macro("m", "someone else's edit") });
    const o = await runMacroOperation(op("splunk.macro.update", input, macroStateHash(macro("m", "old"))), f.d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/changed in Splunk since/);
    expect(f.calls.some((c) => c.startsWith("write"))).toBe(false);
  });
  it("a refused write that left the macro unchanged is failed", async () => {
    const f = fakeMacroOps({ before: macro("m", "old"), writeFails: true });
    const o = await runMacroOperation(op("splunk.macro.update", input, macroStateHash(macro("m", "old"))), f.d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/permission denied.*unchanged/);
  });
  it("a read-back that doesn't match, or can't be made, is unknown, never succeeded", async () => {
    const mismatch = fakeMacroOps({ before: macro("m", "old"), after: macro("m", "something else") });
    expect((await runMacroOperation(op("splunk.macro.update", input, macroStateHash(macro("m", "old"))), mismatch.d)).status).toBe("unknown");
    const lost = fakeMacroOps({ before: macro("m", "old"), after: macro("m", "new"), readFails: true });
    expect((await runMacroOperation(op("splunk.macro.update", input, macroStateHash(macro("m", "old"))), lost.d)).status).toBe("unknown");
  });
  it("needs the separate macro token and the operation's own Splunk", async () => {
    const f = fakeMacroOps({ before: null, noToken: true });
    expect((await runMacroOperation(op("splunk.macro.create", input, "absent"), f.d)).error).toMatch(/No macro-change token/);
    const g = fakeMacroOps({ before: null });
    expect((await runMacroOperation({ ...op("splunk.macro.create", input, "absent"), resource_id: "other" }, g.d)).error).toMatch(/doesn't match/);
  });
  it("creates in the app's shared namespace and verifies", async () => {
    const f = fakeMacroOps({ before: null, after: macro("m", "new") });
    const o = await runMacroOperation(op("splunk.macro.create", input, "absent"), f.d);
    expect(o.status).toBe("succeeded");
    expect(f.calls.find((c) => c.startsWith("write"))).toMatch(/:create:/);
  });
  it("after a crash it only reads back, never writes again", async () => {
    const f = fakeMacroOps({ before: macro("m", "new") });
    expect((await verifyMacroOperation(op("splunk.macro.update", input, "x"), f.d)).status).toBe("succeeded");
    expect(f.calls.some((c) => c.startsWith("write"))).toBe(false);
  });
});
