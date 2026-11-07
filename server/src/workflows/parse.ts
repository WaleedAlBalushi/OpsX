import { Worker } from "node:worker_threads";

// Text parsing for the Parse text node (U2). It runs in a short-lived worker thread with a memory limit and is
// stopped after a timeout, so a pattern that backtracks without end (e.g. "^(a+)+$") can never block the runner.
// The worker code is fixed; only the text and the pattern are data.

export const PARSE_MODES = [
  "json",
  "lines",
  "keyvalue",
  "table",
  "regex",
  "regex_lines",
] as const;
export type ParseMode = (typeof PARSE_MODES)[number];

export const PARSE_LIMITS = { ms: 2000, maxText: 512 * 1024, maxPattern: 500 };

const CODE = `
const { parentPort, workerData: w } = require("node:worker_threads");
const BAD = new Set(["__proto__", "constructor", "prototype"]);
const num = (v) => w.numbers && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : v;
const groups = (m) => {
  if (!m.groups) return m.slice(1).map(num);
  const o = {};
  for (const k of Object.keys(m.groups)) if (!BAD.has(k)) o[k] = num(m.groups[k] ?? null);
  return o;
};
const lines = w.text.split(/\\r?\\n/);
function run() {
  switch (w.mode) {
    case "json": return JSON.parse(w.text);
    case "lines": return lines.map((l) => l.trim()).filter(Boolean);
    case "keyvalue": {
      const o = {};
      for (const l of lines) {
        const m = /^\\s*([^=:]+?)\\s*[=:]\\s*(.*?)\\s*$/.exec(l);
        if (m && !BAD.has(m[1])) o[m[1]] = num(m[2].replace(/^(["'])(.*)\\1$/, "$2"));
      }
      return o;
    }
    case "table": {
      const rows = lines.filter((l) => l.trim());
      if (!rows.length) return [];
      const head = rows[0].trim().split(/\\s+/);
      return rows.slice(1).map((l) => {
        const cells = l.trim().split(/\\s+/);
        const o = {};
        head.forEach((h, i) => {
          if (BAD.has(h)) return;
          o[h] = num(i === head.length - 1 ? cells.slice(i).join(" ") || null : cells[i] ?? null);
        });
        return o;
      });
    }
    case "regex": {
      const m = new RegExp(w.pattern, w.flags).exec(w.text);
      return m ? groups(m) : null;
    }
    case "regex_lines": {
      const re = new RegExp(w.pattern, w.flags);
      const out = [];
      for (const l of lines) { const m = re.exec(l); if (m) out.push(groups(m)); }
      return out;
    }
  }
  throw new Error("Unknown parse mode " + w.mode);
}
try { parentPort.postMessage({ ok: true, value: run() }); }
catch (e) { parentPort.postMessage({ ok: false, error: String((e && e.message) || e) }); }
`;

export function patternProblem(pattern: string): string | null {
  if (!pattern) return "A pattern is needed.";
  if (pattern.length > PARSE_LIMITS.maxPattern)
    return `The pattern is longer than ${PARSE_LIMITS.maxPattern} characters.`;
  try {
    new RegExp(pattern); // compiling never backtracks; only matching can
    return null;
  } catch (e) {
    return `The pattern isn't valid: ${(e as Error).message}`;
  }
}

export function parseText(input: {
  text: string;
  mode: ParseMode;
  pattern?: string;
  ignoreCase?: boolean;
  numbers?: boolean;
}): Promise<{ value: unknown; truncated: boolean }> {
  const truncated = input.text.length > PARSE_LIMITS.maxText;
  const data = {
    mode: input.mode,
    text: truncated ? input.text.slice(0, PARSE_LIMITS.maxText) : input.text,
    pattern: input.pattern ?? "",
    flags: input.ignoreCase ? "i" : "",
    numbers: input.numbers !== false,
  };
  return new Promise((resolve, reject) => {
    const w = new Worker(CODE, {
      eval: true,
      workerData: data,
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
      },
    });
    const timer = setTimeout(() => {
      void w.terminate();
      reject(
        new Error(
          `Parsing was stopped after ${PARSE_LIMITS.ms / 1000} s (a pattern that backtracks too much, or too much text).`,
        ),
      );
    }, PARSE_LIMITS.ms);
    w.once("message", (m: { ok: boolean; value?: unknown; error?: string }) => {
      clearTimeout(timer);
      void w.terminate();
      if (m.ok) resolve({ value: m.value ?? null, truncated });
      else reject(new Error(`Couldn't parse: ${m.error}`));
    });
    w.once("error", (e: Error) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't parse: ${e.message}`));
    });
  });
}
