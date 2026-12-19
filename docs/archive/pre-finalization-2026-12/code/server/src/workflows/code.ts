import { Worker } from "node:worker_threads";

// The Code node's sandbox. Each run gets a fresh QuickJS engine (WebAssembly; quickjs-emscripten-core 0.32.0, pinned)
// inside a fresh worker thread:
//  - QuickJS has no Node: no require, process, files, network, timers; the code sees only `input` and `log()`;
//  - time: QuickJS interrupts the code at the deadline; the worker is terminated shortly after if it doesn't stop;
//  - memory: QuickJS memory limit, plus the worker's own heap limit; stack limit;
//  - a crash of the engine (e.g. very deep recursion) ends only that worker, never the runner;
//  - input and result are JSON, both size-limited.

export const CODE_LIMITS = {
  maxMs: 5000,
  memBytes: 32 * 1024 * 1024,
  maxInput: 1024 * 1024,
  maxOutput: 1024 * 1024,
  maxCode: 20_000,
};

const WORKER = `
const { parentPort, workerData: w } = require("node:worker_threads");
const { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } = require("quickjs-emscripten-core");
const variant = require("@jitl/quickjs-wasmfile-release-sync");
(async () => {
  const Q = await newQuickJSWASMModuleFromVariant(variant.default || variant);
  const rt = Q.newRuntime();
  rt.setMemoryLimit(w.memBytes);
  rt.setMaxStackSize(256 * 1024);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + w.ms));
  const vm = rt.newContext();
  const logs = [];
  let logBytes = 0;
  const log = vm.newFunction("log", (...args) => {
    const line = args.map((a) => { const v = vm.dump(a); return typeof v === "string" ? v : JSON.stringify(v); }).join(" ").slice(0, 500);
    if (logs.length < 50 && logBytes < 8000) { logs.push(line); logBytes += line.length; }
  });
  vm.setProp(vm.global, "log", log);
  log.dispose();
  const src = '"use strict";\\nconst input = ' + w.input + ';\\nJSON.stringify((function () {\\n' + w.code + '\\n})() ?? null);';
  const r = vm.evalCode(src, "code.js");
  let out;
  if (r.error) {
    const e = vm.dump(r.error);
    r.error.dispose();
    const line = /code\\.js:(\\d+)/.exec(String(e && e.stack || ""));
    out = { ok: false, error: (e && e.name ? e.name + ": " : "") + (e && e.message || String(e)), line: line ? Number(line[1]) - 3 : null, logs };
  } else {
    const v = vm.dump(r.value);
    r.value.dispose();
    out = { ok: true, json: typeof v === "string" ? v : "null", logs };
  }
  parentPort.postMessage(out);
  try { vm.dispose(); rt.dispose(); } catch {}
})().catch((e) => parentPort.postMessage({ ok: false, error: String(e && e.message || e), logs: [] }));
`;

export interface CodeResult {
  value: unknown;
  logs: string[];
  durationMs: number;
}

export function codeProblem(code: string): string | null {
  if (!code.trim()) return "The code is empty.";
  if (code.length > CODE_LIMITS.maxCode)
    return `The code is longer than ${CODE_LIMITS.maxCode} characters.`;
  return null;
}

export function runCode(
  code: string,
  input: unknown,
  ms: number,
): Promise<CodeResult> {
  const bad = codeProblem(code);
  if (bad) return Promise.reject(new Error(bad));
  const json = JSON.stringify(input ?? null);
  if (json.length > CODE_LIMITS.maxInput)
    return Promise.reject(
      new Error(`The input is larger than ${CODE_LIMITS.maxInput / 1024} KB.`),
    );
  const limit = Math.min(CODE_LIMITS.maxMs, Math.max(10, ms));
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, {
      eval: true,
      workerData: {
        code,
        input: json,
        ms: limit,
        memBytes: CODE_LIMITS.memBytes,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: 96,
        maxYoungGenerationSizeMb: 16,
        stackSizeMb: 4,
      },
    });
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void w.terminate();
      fn();
    };
    // QuickJS stops the code at the deadline; this is the backstop if the engine itself doesn't answer.
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error(`The code was stopped after ${limit} ms.`)),
        ),
      limit + 1500,
    );
    w.once(
      "message",
      (m: {
        ok: boolean;
        json?: string;
        error?: string;
        line?: number | null;
        logs: string[];
      }) =>
        finish(() => {
          if (!m.ok) {
            const msg = /interrupted/.test(m.error ?? "")
              ? `The code was stopped after ${limit} ms.`
              : /out of memory/i.test(m.error ?? "")
                ? `The code used more than ${CODE_LIMITS.memBytes / 1024 / 1024} MB.`
                : `${m.error}${m.line ? ` (line ${m.line})` : ""}`;
            return reject(Object.assign(new Error(msg), { logs: m.logs }));
          }
          if ((m.json ?? "").length > CODE_LIMITS.maxOutput)
            return reject(
              new Error(
                `The result is larger than ${CODE_LIMITS.maxOutput / 1024} KB.`,
              ),
            );
          resolve({
            value: JSON.parse(m.json ?? "null"),
            logs: m.logs,
            durationMs: Date.now() - started,
          });
        }),
    );
    w.once("error", (e: Error) =>
      finish(() =>
        reject(
          new Error(
            `The code crashed its sandbox (${e.message.slice(0, 160)}); nothing else was affected.`,
          ),
        ),
      ),
    );
    w.once("exit", (c) =>
      finish(() =>
        reject(new Error(`The sandbox ended without a result (exit ${c}).`)),
      ),
    );
  });
}
