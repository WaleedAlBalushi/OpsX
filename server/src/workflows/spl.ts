import { requestJson } from "../connectors/http";
import type { SplunkTarget } from "../connectors/splunk";

// Safe execution of custom Splunk searches (docs/WORKFLOW_STUDIO_DESIGN.md §8.1). Text checks are never trusted on
// their own: Splunk parses the search, OpsX checks the commands Splunk saw against an allow-list, at every subsearch
// level. The read-only role and Splunk-side quotas remain the hard boundary; OpsX adds window, count and time limits.

// Read commands only. Anything not listed is refused, so a new or unknown command is refused by default.
export const ALLOWED_COMMANDS = new Set([
  "search",
  "where",
  "eval",
  "fields",
  "table",
  "rename",
  "stats",
  "eventstats",
  "streamstats",
  "chart",
  "timechart",
  "top",
  "rare",
  "sort",
  "head",
  "tail",
  "dedup",
  "rex",
  "regex",
  "bin",
  "bucket",
  "fillnull",
  "makemv",
  "mvexpand",
  "mvcombine",
  "nomv",
  "spath",
  "xmlkv",
  "kv",
  "extract",
  "transaction",
  "tstats",
  "metadata",
  "metasearch",
  "inputlookup",
  "lookup",
  "makeresults",
  "append",
  "appendcols",
  "appendpipe",
  "join",
  "union",
  "convert",
  "addtotals",
  "addcoltotals",
  "addinfo",
  "eventcount",
  "dbinspect",
  "fieldformat",
  "format",
  "return",
  "untable",
  "xyseries",
  "reverse",
  "uniq",
  "accum",
  "delta",
  "autoregress",
  "predict",
  "trendline",
  "timewrap",
  "mstats",
  "mcatalog",
  "datamodel",
  "from",
  "iplocation",
  "geostats",
  "cluster",
  "multikv",
  "rangemap",
  "strcat",
  "fieldsummary",
]);
const MAX_DEPTH = 3;
const MAX_LENGTH = 20_000;

export interface SplCheck {
  ok: boolean;
  commands: string[]; // every command Splunk parsed, all levels
  reason: string | null;
  layer: "input" | "parser" | "allow-list" | "subsearch" | "macro" | null;
}

// Top-level "[ … ]" groups outside quotes in a command's raw arguments (the subsearches Splunk doesn't list).
export function subsearches(raw: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let quote = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quote = !quote;
    if (quote) continue;
    if (c === "[") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (c === "]" && depth > 0) {
      depth--;
      if (depth === 0) out.push(raw.slice(start, i).trim());
    }
  }
  return out;
}

// A backtick outside quotes is a macro: it expands at run time into SPL nobody checked.
export function hasMacro(spl: string): boolean {
  let quote = false;
  for (let i = 0; i < spl.length; i++) {
    if (spl[i] === "\\") {
      i++;
      continue;
    }
    if (spl[i] === '"') quote = !quote;
    else if (!quote && spl[i] === "`") return true;
  }
  return false;
}

export const normalizeSpl = (spl: string) => {
  const s = spl.trim();
  return s.startsWith("|") || /^search\s/i.test(s) ? s : `search ${s}`;
};

interface Parsed {
  commands?: Array<{ command?: string; rawargs?: unknown }>;
  messages?: Array<{ type?: string; text?: string }>;
}

async function parse(
  t: SplunkTarget,
  spl: string,
): Promise<{ ok: true; value: Parsed } | { ok: false; detail: string }> {
  const r = await requestJson(t, "/services/search/parser", {
    bearer: t.token ?? undefined,
    // parse_only=t is essential: without it Splunk runs subsearches while parsing.
    form: { q: spl, output_mode: "json", parse_only: "t" },
    limits: { connectMs: 5000, readMs: 15000, retries: 0 },
  });
  return r.ok
    ? { ok: true, value: r.value as Parsed }
    : { ok: false, detail: r.detail };
}

export async function checkSpl(
  t: SplunkTarget,
  spl: string,
  parser = parse,
): Promise<SplCheck> {
  if (!spl.trim())
    return {
      ok: false,
      commands: [],
      reason: "The search is empty.",
      layer: "input",
    };
  if (spl.length > MAX_LENGTH)
    return {
      ok: false,
      commands: [],
      reason: `The search is longer than ${MAX_LENGTH} characters.`,
      layer: "input",
    };
  if (hasMacro(spl))
    return {
      ok: false,
      commands: [],
      reason:
        "Macros (`…`) are not allowed: they expand into SPL that can't be checked.",
      layer: "macro",
    };
  const seen: string[] = [];
  const walk = async (q: string, depth: number): Promise<SplCheck | null> => {
    if (depth > MAX_DEPTH)
      return {
        ok: false,
        commands: seen,
        reason: `Subsearches nested deeper than ${MAX_DEPTH} levels are not allowed.`,
        layer: "subsearch",
      };
    const r = await parser(t, normalizeSpl(q));
    if (!r.ok)
      return {
        ok: false,
        commands: seen,
        reason: `Splunk couldn't parse the search: ${r.detail}`,
        layer: "parser",
      };
    const cmds = r.value.commands ?? [];
    if (!cmds.length)
      return {
        ok: false,
        commands: seen,
        reason: "Splunk returned no commands for this search.",
        layer: "parser",
      };
    for (const c of cmds) {
      const name = String(c.command ?? "").toLowerCase();
      seen.push(name);
      if (!ALLOWED_COMMANDS.has(name))
        return {
          ok: false,
          commands: seen,
          reason: `The command "${name}" is not allowed in workflow searches (read-only allow-list).`,
          layer: depth ? "subsearch" : "allow-list",
        };
      const raw =
        typeof c.rawargs === "string"
          ? c.rawargs
          : JSON.stringify(c.rawargs ?? "");
      for (const sub of subsearches(raw)) {
        const bad = await walk(sub, depth + 1);
        if (bad) return bad;
      }
    }
    return null;
  };
  const bad = await walk(spl, 0);
  return bad ?? { ok: true, commands: seen, reason: null, layer: null };
}

// Time window check: relative modifiers only ("-15m", "-24h", "-7d@d", "now"), within the configured maximum.
export function windowHours(earliest: string, latest: string): number | null {
  const rel = (v: string): number | null => {
    if (v === "now" || v === "") return 0;
    const m = /^-(\d+)(s|m|h|d)(@[smhdw]\d?)?$/.exec(v.trim());
    if (!m) return null;
    const n = Number(m[1]);
    return m[2] === "s"
      ? n / 3600
      : m[2] === "m"
        ? n / 60
        : m[2] === "h"
          ? n
          : n * 24;
  };
  const e = rel(earliest);
  const l = rel(latest);
  if (e === null || l === null || l > e) return null;
  return e - l;
}

// One limiter per Splunk connection inside the runner: workflow searches never exceed their share; monitoring
// searches run in the assurance worker and don't use this budget.
const active = new Map<string, number>();
export async function withSlot<T>(
  key: string,
  max: number,
  signal: AbortSignal,
  fn: () => Promise<T>,
): Promise<T> {
  while ((active.get(key) ?? 0) >= max) {
    if (signal.aborted)
      throw new Error("Cancelled while waiting for a Splunk search slot.");
    await new Promise((r) => setTimeout(r, 250));
  }
  active.set(key, (active.get(key) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    active.set(key, (active.get(key) ?? 1) - 1);
  }
}
