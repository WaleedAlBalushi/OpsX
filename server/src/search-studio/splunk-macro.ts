import { one } from "../db";
import { loadSplunkTarget } from "../assurance/discovery";
import type { Result } from "../connectors/http";
import type { SplunkTarget } from "../connectors/splunk";
import { open } from "../security/secretbox";
import type { Outcome } from "../operations/run";
import type { Risk } from "../operations/types";
import { readMacro, writeMacro } from "./splunk-jobs";
import { stanzaParts, type MacroDef } from "./studio";

// Native Splunk macro changes as operations (ADR-0012): same table, policy, approvals, operator and audit as AWS and
// Splunk service actions. Preview pins the stanza's state; the operator re-reads it with the macro-change token,
// refuses if it moved, writes, then reads it back with the read-only token. Only a read-back that matches is "succeeded".

export type MacroActionId = "splunk.macro.create" | "splunk.macro.update" | "splunk.macro.disable" | "splunk.macro.enable";
export interface MacroActionDef {
  id: MacroActionId;
  label: string;
  verb: "create" | "update" | "disable" | "enable";
  risk: Risk;
}
export const MACRO_ACTIONS: MacroActionDef[] = [
  { id: "splunk.macro.create", label: "Create macro", verb: "create", risk: "medium" },
  { id: "splunk.macro.update", label: "Change macro", verb: "update", risk: "medium" },
  { id: "splunk.macro.disable", label: "Disable macro", verb: "disable", risk: "medium" },
  { id: "splunk.macro.enable", label: "Enable macro", verb: "enable", risk: "medium" },
];
export const MACRO_ACTION = new Map(MACRO_ACTIONS.map((a) => [a.id, a]));
export const MACRO_RESOURCE = "splunk_macro";
export const isMacroAction = (a: string): a is MacroActionId => MACRO_ACTION.has(a as MacroActionId);

const UP: Record<Risk, Risk> = { low: "medium", medium: "high", high: "critical", critical: "critical" };
export const macroRisk = (a: MacroActionDef, env: string): Risk => (env === "production" ? UP[a.risk] : a.risk);

// ---- The requested change (pure) ------------------------------------------------------------------------------------

export interface MacroChange {
  owner: string;
  app: string;
  stanza: string;
  definition?: string;
  args?: string[];
  description?: string;
  validation?: string;
  errormsg?: string;
}

const NS = /^[A-Za-z0-9_.@-]{1,80}$/;
const STANZA = /^[A-Za-z0-9_.:-]{1,100}(\(\d{1,2}\))?$/;
const ARG = /^[A-Za-z0-9_-]{1,40}$/;
const opt = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

/** Reads and checks the request body; returns the change or a sentence saying what's wrong. */
export function macroChangeOf(a: MacroActionDef, b: Record<string, unknown> | undefined): MacroChange | string {
  const owner = a.verb === "create" ? "nobody" : String(b?.owner ?? "");
  const app = String(b?.app ?? "");
  const stanza = String(b?.stanza ?? "").trim();
  if (!NS.test(owner) || !NS.test(app)) return "Pick the app (and owner) the macro lives in.";
  if (!STANZA.test(stanza)) return "The macro name is letters, digits and _ . : -, with (n) when it takes n arguments.";
  if (a.verb === "disable" || a.verb === "enable") return { owner, app, stanza };
  const definition = typeof b?.definition === "string" ? b.definition : "";
  if (!definition.trim() || definition.length > 10_000) return "The definition is required (at most 10,000 characters).";
  const args = Array.isArray(b?.args) ? b.args.map((x) => String(x).trim()).filter(Boolean) : [];
  const { arity } = stanzaParts(stanza);
  if (args.length !== arity) return `The name says ${arity} argument${arity === 1 ? "" : "s"} but ${args.length} ${args.length === 1 ? "is" : "are"} listed.`;
  if (args.some((x) => !ARG.test(x))) return "Argument names are letters, digits, _ and - only.";
  if (new Set(args).size !== args.length) return "An argument name is listed twice.";
  const missing = args.filter((x) => !definition.includes(`$${x}$`));
  if (missing.length) return `The definition never uses ${missing.map((x) => `$${x}$`).join(", ")}.`;
  return {
    owner,
    app,
    stanza,
    definition,
    args,
    description: opt(b?.description, 500),
    validation: opt(b?.validation, 500),
    errormsg: opt(b?.errormsg, 500),
  };
}

/** The current state an approval covers: the stanza's hash, or "absent" for a create. */
export const macroStateHash = (m: MacroDef | null) => (m ? m.hash : "absent");

/** Why this change can't be requested against what Splunk has now (null = fine). */
export function macroPrecondition(a: MacroActionDef, current: MacroDef | null, change?: Pick<MacroChange, "owner" | "app">): string | null {
  if (a.verb === "create") return current ? `A macro with this name is already visible there (app ${current.app}). Change that one instead.` : null;
  if (!current) return "That macro doesn't exist (any more) in that app.";
  // Splunk may answer a namespace with an object shared from elsewhere; writing there would create a private copy.
  if (change && (current.app !== change.app || current.owner !== change.owner))
    return `This macro lives in app ${current.app} (owner ${current.owner}). OpsX changes a macro only where it lives.`;
  if (current.iseval) return "This is an eval-based macro. OpsX doesn't change those; change it in Splunk.";
  if (a.verb === "disable" && current.disabled) return "The macro is already disabled.";
  if (a.verb === "enable" && !current.disabled) return "The macro is already enabled.";
  return null;
}

/** The keys OpsX writes to the stanza. */
export function desiredFields(a: MacroActionDef, c: MacroChange): Record<string, string> {
  if (a.verb === "disable") return { disabled: "1" };
  if (a.verb === "enable") return { disabled: "0" };
  const { arity } = stanzaParts(c.stanza);
  return {
    definition: c.definition ?? "",
    ...(arity ? { args: (c.args ?? []).join(",") } : {}),
    description: c.description ?? "",
    validation: c.validation ?? "",
    errormsg: c.errormsg ?? "",
  };
}

/** What changes, field by field, for the preview and the approvers. */
export function macroDiff(a: MacroActionDef, current: MacroDef | null, c: MacroChange) {
  const want = desiredFields(a, c);
  const now: Record<string, string> = current
    ? { definition: current.definition, args: current.args.join(","), description: current.description ?? "", validation: current.validation ?? "", errormsg: current.errormsg ?? "", disabled: current.disabled ? "1" : "0" }
    : {};
  return Object.entries(want)
    .filter(([k, v]) => (now[k] ?? "") !== v)
    .map(([field, after]) => ({ field, before: current ? (now[field] ?? "") : null, after }));
}

/** Does what Splunk shows now match what was asked? */
export function matches(a: MacroActionDef, m: MacroDef | null, c: MacroChange): boolean {
  if (!m) return false;
  if (a.verb === "disable") return m.disabled;
  if (a.verb === "enable") return !m.disabled;
  const want = desiredFields(a, c);
  return (
    m.definition === want.definition &&
    (want.args === undefined || m.args.join(",") === want.args.split(",").map((s) => s.trim()).join(",")) &&
    (m.description ?? "") === want.description &&
    (m.validation ?? "") === want.validation &&
    (m.errormsg ?? "") === want.errormsg
  );
}

// ---- Access (the macro-change token is separate from the read connector) --------------------------------------------

export interface MacroAccess {
  connectionId: string;
  name: string;
  customerId: string | null;
  environment: string;
  read: SplunkTarget;
  /** The write target (same host, the separate macro-change token), or null when none is stored. */
  write: SplunkTarget | null;
}

export async function macroAccessOf(connectionId: string): Promise<MacroAccess | null> {
  const conn = await loadSplunkTarget(connectionId);
  if (!conn) return null;
  const a = await one<{ environment: string; ciphertext: string | null }>(
    `SELECT a.environment, s.ciphertext FROM splunk_search_access a LEFT JOIN secrets s ON s.id = a.macro_secret_id
     WHERE a.splunk_connection_id = $1`,
    [connectionId],
  );
  return {
    connectionId: conn.id,
    name: conn.name,
    customerId: conn.customerId,
    environment: a?.environment ?? "production",
    read: conn.target,
    write: a?.ciphertext ? { ...conn.target, token: open(a.ciphertext) } : null,
  };
}

// ---- Execution (operator) -------------------------------------------------------------------------------------------

export interface MacroOpRow {
  id: string;
  action: string;
  input: Record<string, unknown>;
  state_hash: string;
  resource_id: string;
  result: Record<string, unknown>;
}
export interface MacroDeps {
  status(s: "executing" | "verifying", patch?: { result?: Record<string, unknown> }): Promise<void>;
  step(name: string, detail?: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  access?(connectionId: string): Promise<MacroAccess | null>;
  read?(t: SplunkTarget, owner: string, app: string, stanza: string): Promise<Result<MacroDef | null>>;
  write?(t: SplunkTarget, owner: string, app: string, stanza: string, fields: Record<string, string>, create: boolean): Promise<Result<unknown>>;
}

const failed = (error: string, before: MacroDef | null = null): Outcome => ({ status: "failed", result: {}, error, before: before ? view(before) : null, after: null });
const view = (m: MacroDef | null) =>
  m ? { stanza: m.stanza, app: m.app, owner: m.owner, definition: m.definition, args: m.args, disabled: m.disabled, description: m.description, hash: m.hash } : null;

export function changeOfInput(input: Record<string, unknown>): MacroChange {
  return {
    owner: String(input.owner ?? ""),
    app: String(input.app ?? ""),
    stanza: String(input.stanza ?? ""),
    definition: typeof input.definition === "string" ? input.definition : undefined,
    args: Array.isArray(input.args) ? input.args.map(String) : undefined,
    description: typeof input.description === "string" ? input.description : undefined,
    validation: typeof input.validation === "string" ? input.validation : undefined,
    errormsg: typeof input.errormsg === "string" ? input.errormsg : undefined,
  };
}

async function readBack(op: MacroOpRow, a: MacroActionDef, c: MacroChange, acc: MacroAccess, d: MacroDeps, before: MacroDef | null, writeError: string | null): Promise<Outcome> {
  const read = d.read ?? readMacro;
  let after: MacroDef | null = null;
  let lastError: string | null = null;
  // Splunk applies conf writes at once; three reads cover a slow answer.
  for (let i = 0; i < 3; i++) {
    const r = await read(acc.read, c.owner, c.app, c.stanza);
    if (r.ok) {
      after = r.value;
      lastError = null;
      if (matches(a, after, c)) break;
    } else lastError = `${r.kind.replace("_", " ")}: ${r.detail}`;
    await d.sleep(2000);
  }
  if (matches(a, after, c)) return { status: "succeeded", result: { verified: "read back with the read-only account" }, error: null, before: view(before), after: view(after) };
  if (lastError)
    return { status: "unknown", result: {}, error: `${writeError ? `${writeError} ` : ""}OpsX couldn't read the macro back (${lastError}). Check it in Splunk.`, before: view(before), after: null };
  const unchanged = before ? after?.hash === before.hash : !after;
  if (writeError && unchanged) return { status: "failed", result: {}, error: `${writeError} The macro is unchanged.`, before: view(before), after: view(after) };
  return {
    status: "unknown",
    result: {},
    error: after
      ? `${writeError ? `${writeError} ` : ""}The macro in Splunk doesn't match the change. Check it in Splunk.`
      : `${writeError ? `${writeError} ` : ""}OpsX's read-only account can't see the macro after the change (permissions?). Check it in Splunk.`,
    before: view(before),
    after: view(after),
  };
}

export async function runMacroOperation(op: MacroOpRow, d: MacroDeps): Promise<Outcome> {
  const a = MACRO_ACTION.get(op.action as MacroActionId);
  if (!a) return failed(`Unknown action ${op.action}.`);
  if (op.input.connection_id !== op.resource_id) return failed("The request's Splunk doesn't match the operation. Nothing was done.");
  const acc = await (d.access ?? macroAccessOf)(op.resource_id);
  if (!acc) return failed("That Splunk connection no longer exists.");
  if (!acc.write) return failed("No macro-change token is stored for this Splunk (Search studio › Access). Nothing was done.");
  const c = changeOfInput(op.input);
  const read = d.read ?? readMacro;
  // Precheck with the write token: the stanza must be exactly as it was when the change was previewed and approved.
  const cur = await read(acc.write, c.owner, c.app, c.stanza);
  if (!cur.ok) return failed(`OpsX couldn't read the macro before changing it (${cur.kind.replace("_", " ")}: ${cur.detail}). Nothing was done.`);
  const before = cur.value;
  if (macroStateHash(before) !== op.state_hash) return failed("The macro changed in Splunk since this was previewed. Nothing was done; request it again.", before);
  const pre = macroPrecondition(a, before, c);
  if (pre) return failed(`${pre} Nothing was done.`, before);
  await d.step("precheck", "The macro is as it was when previewed.");
  await d.status("executing", { result: { sent_at: new Date().toISOString() } });
  const w = await (d.write ?? writeMacro)(acc.write, c.owner, c.app, c.stanza, desiredFields(a, c), a.verb === "create");
  const writeError = w.ok ? null : `Splunk answered: ${w.kind.replace("_", " ")} — ${w.detail}.`;
  await d.step("sent", writeError ?? "Splunk accepted the change.");
  await d.status("verifying");
  return readBack(op, a, c, acc, d, before, writeError);
}

/** After a crash while verifying: read back only, never write again. */
export async function verifyMacroOperation(op: MacroOpRow, d: MacroDeps): Promise<Outcome> {
  const a = MACRO_ACTION.get(op.action as MacroActionId);
  if (!a) return failed(`Unknown action ${op.action}.`);
  const acc = await (d.access ?? macroAccessOf)(op.resource_id);
  if (!acc) return { status: "unknown", result: {}, error: "The Splunk connection is gone; the change can't be read back.", before: null, after: null };
  return readBack(op, a, changeOfInput(op.input), acc, d, null, null);
}
