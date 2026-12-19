import { createHash } from "node:crypto";

// Splunk Search Studio (Phase 3, ADR-0012): the pure rules. Parameters and their safe substitution, Splunk macro
// parsing and expansion (OpsX expands macros itself, per target, so what runs is exactly what was checked), and the
// role limits. No I/O here: everything is tested in studio.test.ts.

// ---- Parameters ----------------------------------------------------------------------------------------------------

export type ParamType = "text" | "token" | "number" | "choice";
export interface ParamDef {
  name: string;
  label: string;
  type: ParamType;
  required: boolean;
  default: string | null;
  options?: string[];
  help?: string;
}

const PARAM_NAME = /^[a-z][a-z0-9_]{0,30}$/;
const TOKEN = /^[A-Za-z0-9_.:*\-/]{1,100}$/;
const NUMBER = /^-?\d{1,12}(\.\d{1,6})?$/;
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const MAX_PARAMS = 20;

export class StudioError extends Error {}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Validates parameter definitions from the editor; throws StudioError with a sentence the user can act on. */
export function parseParams(raw: unknown): ParamDef[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new StudioError("Parameters must be a list.");
  if (raw.length > MAX_PARAMS) throw new StudioError(`At most ${MAX_PARAMS} parameters.`);
  const seen = new Set<string>();
  return raw.map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const name = str(o.name, 40);
    if (!PARAM_NAME.test(name)) throw new StudioError(`Parameter ${i + 1}: the name is lowercase letters, digits and _ (starts with a letter).`);
    if (seen.has(name)) throw new StudioError(`Parameter "${name}" is declared twice.`);
    seen.add(name);
    const type = String(o.type ?? "") as ParamType;
    if (!["text", "token", "number", "choice"].includes(type)) throw new StudioError(`Parameter "${name}": the type is text, token, number or choice.`);
    const options = type === "choice" ? (Array.isArray(o.options) ? o.options.map((v) => str(v, 100)).filter(Boolean) : []) : undefined;
    if (options) {
      if (!options.length || options.length > 50) throw new StudioError(`Parameter "${name}": a choice needs 1 to 50 options.`);
      const bad = options.find((v) => !TOKEN.test(v));
      if (bad) throw new StudioError(`Parameter "${name}": option "${bad}" may only use letters, digits and _ . : * - /.`);
    }
    const p: ParamDef = {
      name,
      label: str(o.label, 80) || name,
      type,
      required: o.required !== false,
      default: o.default == null || o.default === "" ? null : String(o.default),
      ...(options ? { options } : {}),
      ...(str(o.help, 200) ? { help: str(o.help, 200) } : {}),
    };
    if (p.default !== null) {
      const problem = valueProblem(p, p.default);
      if (problem) throw new StudioError(`Parameter "${name}" default: ${problem}`);
    }
    return p;
  });
}

/** Every {{name}} used in the SPL, in order of first use. */
export function placeholders(spl: string): string[] {
  return [...new Set([...spl.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}

/** What's wrong with a template: placeholders that aren't declared (blocking) and declared ones never used (warning). */
export function templateProblems(spl: string, params: ParamDef[]): { errors: string[]; warnings: string[] } {
  const used = placeholders(spl);
  const declared = new Set(params.map((p) => p.name));
  return {
    errors: used.filter((u) => !declared.has(u)).map((u) => `{{${u}}} is used but not declared as a parameter.`),
    warnings: params.filter((p) => !used.includes(p.name)).map((p) => `Parameter "${p.name}" is declared but not used.`),
  };
}

export function valueProblem(p: ParamDef, v: string): string | null {
  switch (p.type) {
    case "text":
      if (v.length > 200) return "at most 200 characters.";
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(v)) return "no line breaks or control characters.";
      return null;
    case "token":
      return TOKEN.test(v) ? null : "letters, digits and _ . : * - / only (at most 100).";
    case "number":
      return NUMBER.test(v) ? null : "a number, like 5 or -2.5.";
    case "choice":
      return p.options?.includes(v) ? null : `one of: ${(p.options ?? []).join(", ")}.`;
  }
}

/** A text value as one quoted SPL string: it can't close the quote or start a new command. */
export const quoteSpl = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The SPL with every parameter replaced by its checked value. Throws StudioError on a missing or bad value. */
export function render(spl: string, params: ParamDef[], raw: Record<string, unknown>): { spl: string; values: Record<string, string> } {
  const { errors } = templateProblems(spl, params);
  if (errors.length) throw new StudioError(errors[0]!);
  const values: Record<string, string> = {};
  for (const p of params) {
    const given = raw[p.name];
    const v = given == null || given === "" ? p.default : String(given);
    if (v == null) {
      if (p.required && placeholders(spl).includes(p.name)) throw new StudioError(`Fill in "${p.label}".`);
      continue;
    }
    const problem = valueProblem(p, v);
    if (problem) throw new StudioError(`"${p.label}": ${problem}`);
    values[p.name] = v;
  }
  const out = spl.replace(PLACEHOLDER, (_m, name: string) => {
    const p = params.find((x) => x.name === name)!;
    const v = values[name] ?? "";
    return p.type === "text" ? quoteSpl(v) : v;
  });
  return { spl: out, values };
}

// ---- Splunk macros ---------------------------------------------------------------------------------------------------

export interface MacroDef {
  /** The stanza: `name` or `name(n)`. */
  stanza: string;
  name: string;
  arity: number;
  app: string;
  owner: string;
  sharing: string;
  args: string[];
  definition: string;
  iseval: boolean;
  disabled: boolean;
  validation: string | null;
  errormsg: string | null;
  description: string | null;
  readPerms: string[];
  writePerms: string[];
  canWrite: boolean;
  updated: string | null;
  /** Hash of everything that changes what the macro does: the "macro version" a run records. */
  hash: string;
}

const flag = (v: unknown) => v === true || v === 1 || v === "1" || v === "true" || v === "True";
const textOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export const splitArgs = (v: unknown) =>
  typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];

export function stanzaParts(stanza: string): { name: string; arity: number } {
  const m = /^(.+)\((\d+)\)$/.exec(stanza);
  return m ? { name: m[1]!, arity: Number(m[2]) } : { name: stanza, arity: 0 };
}

/** The fields that make a macro what it is, hashed: same hash = same behaviour. */
export function macroHash(m: Pick<MacroDef, "definition" | "args" | "iseval" | "validation" | "errormsg" | "description" | "disabled">): string {
  return createHash("sha256")
    .update(JSON.stringify([m.definition, m.args.join(","), m.iseval, m.validation ?? "", m.errormsg ?? "", m.description ?? "", m.disabled]))
    .digest("hex")
    .slice(0, 16);
}

/** `GET /servicesNS/-/-/configs/conf-macros?output_mode=json` → macros, or null when the answer isn't that shape. */
export function parseMacros(body: unknown): MacroDef[] | null {
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return null;
  return entries.flatMap((e): MacroDef[] => {
    const x = e as { name?: unknown; updated?: unknown; acl?: Record<string, unknown>; content?: Record<string, unknown> };
    if (typeof x.name !== "string" || !x.name) return [];
    const c = x.content ?? {};
    const acl = x.acl ?? {};
    const perms = (acl.perms ?? {}) as Record<string, unknown>;
    const { name, arity } = stanzaParts(x.name);
    const base = {
      definition: typeof c.definition === "string" ? c.definition : "",
      args: arity ? splitArgs(c.args) : [],
      iseval: flag(c.iseval),
      validation: textOrNull(c.validation),
      errormsg: textOrNull(c.errormsg),
      description: textOrNull(c.description),
      disabled: flag(c.disabled),
    };
    return [
      {
        stanza: x.name,
        name,
        arity,
        app: typeof acl.app === "string" ? acl.app : "",
        owner: typeof acl.owner === "string" ? acl.owner : "nobody",
        sharing: typeof acl.sharing === "string" ? acl.sharing : "",
        readPerms: list(perms.read),
        writePerms: list(perms.write),
        canWrite: flag(acl.can_write),
        updated: typeof x.updated === "string" ? x.updated : null,
        ...base,
        hash: macroHash(base),
      },
    ];
  });
}

/** Backtick macro calls outside double quotes (Splunk doesn't expand inside quoted values). */
export function macroCalls(spl: string): Array<{ start: number; end: number; inner: string }> {
  const out: Array<{ start: number; end: number; inner: string }> = [];
  let quote = false;
  for (let i = 0; i < spl.length; i++) {
    const c = spl[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === '"') {
      quote = !quote;
      continue;
    }
    if (quote || c !== "`") continue;
    const close = spl.indexOf("`", i + 1);
    if (close < 0) throw new StudioError("A macro backtick (`) isn't closed.");
    out.push({ start: i, end: close + 1, inner: spl.slice(i + 1, close) });
    i = close;
  }
  return out;
}

/** `name` or `name(a, "b, c", k=v)`: the name and its arguments, split on commas outside quotes and brackets. */
export function parseCall(inner: string): { name: string; args: string[] } {
  const s = inner.trim();
  const open = s.indexOf("(");
  if (open < 0) {
    if (!/^[A-Za-z0-9_.:-]+$/.test(s)) throw new StudioError(`"${s.slice(0, 60)}" isn't a macro name.`);
    return { name: s, args: [] };
  }
  if (!s.endsWith(")")) throw new StudioError(`The macro call \`${s.slice(0, 60)}\` has no closing bracket.`);
  const name = s.slice(0, open).trim();
  if (!/^[A-Za-z0-9_.:-]+$/.test(name)) throw new StudioError(`"${name.slice(0, 60)}" isn't a macro name.`);
  const body = s.slice(open + 1, -1);
  if (!body.trim()) return { name, args: [] };
  const args: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "\\" && i + 1 < body.length) {
      cur += c + body[++i];
      continue;
    }
    if (c === '"') quote = !quote;
    if (!quote) {
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "," && depth === 0) {
        args.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += c;
  }
  args.push(cur.trim());
  return { name, args };
}

export interface UsedMacro {
  stanza: string;
  app: string;
  owner: string;
  hash: string;
}
const MAX_MACRO_DEPTH = 10;

/** Picks the one macro a call means. Several visible copies with different definitions are ambiguous: refused. */
function resolve(macros: MacroDef[], name: string, arity: number): MacroDef {
  const stanza = arity ? `${name}(${arity})` : name;
  const found = macros.filter((m) => m.stanza === stanza);
  if (!found.length) throw new StudioError(`Macro \`${stanza}\` doesn't exist on this Splunk (or OpsX's account can't read it).`);
  const distinct = new Set(found.map((m) => m.hash));
  if (distinct.size > 1)
    throw new StudioError(`Macro \`${stanza}\` is defined differently in ${found.map((m) => m.app).join(", ")}. OpsX can't tell which one Splunk would use; rename one or run it in Splunk.`);
  const m = found[0]!;
  if (m.disabled) throw new StudioError(`Macro \`${stanza}\` is disabled in Splunk.`);
  if (m.iseval) throw new StudioError(`Macro \`${stanza}\` is an eval-based macro: Splunk computes its SPL at run time, so OpsX can't check it.`);
  return m;
}

/** Replaces `$arg$` with each argument; named arguments (`k=v`) only when every argument names a declared one. */
function substitute(m: MacroDef, given: string[]): string {
  const named = given.length > 0 && given.every((g) => {
    const k = /^([A-Za-z0-9_-]+)\s*=/.exec(g)?.[1];
    return !!k && m.args.includes(k);
  });
  const values = new Map<string, string>();
  if (named) {
    for (const g of given) {
      const i = g.indexOf("=");
      values.set(g.slice(0, i).trim(), g.slice(i + 1).trim());
    }
    const missing = m.args.filter((a) => !values.has(a));
    if (missing.length) throw new StudioError(`Macro \`${m.stanza}\` is missing ${missing.join(", ")}.`);
  } else m.args.forEach((a, i) => values.set(a, given[i] ?? ""));
  let out = m.definition;
  for (const [k, v] of values) out = out.split(`$${k}$`).join(v);
  return out;
}

/** Expands every macro (recursively, cycles and depth refused). Returns the SPL to run and the macros it used. */
export function expandMacros(spl: string, macros: MacroDef[]): { spl: string; used: UsedMacro[]; warnings: string[] } {
  const used = new Map<string, UsedMacro>();
  const warnings = new Set<string>();
  const walk = (text: string, stack: string[]): string => {
    const calls = macroCalls(text);
    if (!calls.length) return text;
    let out = "";
    let at = 0;
    for (const call of calls) {
      const { name, args } = parseCall(call.inner);
      const m = resolve(macros, name, args.length);
      if (stack.includes(m.stanza)) throw new StudioError(`Macro \`${m.stanza}\` calls itself (${[...stack, m.stanza].join(" → ")}).`);
      if (stack.length >= MAX_MACRO_DEPTH) throw new StudioError(`Macros are nested deeper than ${MAX_MACRO_DEPTH} levels.`);
      used.set(`${m.app}/${m.stanza}`, { stanza: m.stanza, app: m.app, owner: m.owner, hash: m.hash });
      if (m.validation) warnings.add(`Macro \`${m.stanza}\` has a validation rule; OpsX expands macros itself and does not apply it.`);
      out += text.slice(at, call.start) + walk(substitute(m, args), [...stack, m.stanza]);
      at = call.end;
    }
    return out + text.slice(at);
  };
  const expanded = walk(spl, []);
  return { spl: expanded, used: [...used.values()], warnings: [...warnings] };
}

// ---- Role limits -----------------------------------------------------------------------------------------------------

/** Read-only but expensive: allowed for SOC leads and admins, not engineers (role policy on top of the allow-list). */
export const HEAVY_COMMANDS = new Set(["join", "transaction", "append", "appendcols", "appendpipe", "union", "cluster", "predict", "geostats"]);

export const isLead = (role: string) => role === "soc_lead" || role === "admin";

export function heavyProblem(commands: string[], role: string): string | null {
  if (isLead(role)) return null;
  const heavy = [...new Set(commands.filter((c) => HEAVY_COMMANDS.has(c)))];
  return heavy.length ? `${heavy.join(", ")} ${heavy.length > 1 ? "are" : "is"} allowed for SOC leads and admins only (expensive on Splunk).` : null;
}

export const maxWindowHours = (role: string) => (isLead(role) ? 168 : 24);

export const LIMITS = {
  concurrencyPerSplunk: 2,
  maxTargets: 10,
  maxOpenPerUser: 20,
  maxSeconds: 120,
  maxRows: 5000,
  maxResultBytes: 1_000_000,
  retentionDays: 7,
  pollMs: 1500,
  /** A running row whose heartbeat is older than this belonged to a process that stopped. */
  staleSeconds: 90,
};

/** Keeps the first rows that fit in the byte budget. */
export function fitRows(rows: Array<Record<string, unknown>>, maxRows: number, maxBytes = LIMITS.maxResultBytes) {
  const kept: Array<Record<string, unknown>> = [];
  let size = 2;
  for (const r of rows.slice(0, maxRows)) {
    const n = Buffer.byteLength(JSON.stringify(r)) + 1;
    if (size + n > maxBytes) return { rows: kept, cut: true };
    size += n;
    kept.push(r);
  }
  return { rows: kept, cut: rows.length > kept.length };
}

/** The columns to show: Splunk's own field list when it sent one, else the keys seen; internal fields hidden but _time. */
export function fieldsOf(rows: Array<Record<string, unknown>>, given: unknown): string[] {
  const named = Array.isArray(given)
    ? given.map((f) => (typeof f === "string" ? f : typeof (f as { name?: unknown })?.name === "string" ? (f as { name: string }).name : "")).filter(Boolean)
    : [];
  const all = named.length ? named : [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return all.filter((f) => !f.startsWith("_") || f === "_time" || f === "_raw").slice(0, 100);
}
