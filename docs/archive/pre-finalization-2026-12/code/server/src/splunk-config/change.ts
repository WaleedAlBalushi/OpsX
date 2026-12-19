import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Outcome } from "../operations/run";
import type { Risk } from "../operations/types";
import { readRest, type RestStatus } from "../operations/splunk-control";
import { configAccessOf, runApplier, runReader, type ConfigAccess } from "./channel";
import { ConfigError, type Verb, type WriteVerb } from "./protocol";

// Splunk configuration changes as operations (Phase 4, P4.4, ADR-0014 addendum): same table, policy, approvals,
// Admin Override rules, operator and audit as every other operation. The approval covers one file's exact content
// (its SHA-256 before and the new content's SHA-256). The operator re-reads the file, refuses if it moved, sends the
// content in chunks through the separate apply channel, and calls it done only when the reader reads back the
// approved content. Rollback is a second operation that puts the server-side backup back.

export type ConfigActionId = "splunk.config.apply" | "splunk.config.rollback";
export interface ConfigActionDef {
  id: ConfigActionId;
  label: string;
  risk: Risk;
}
export const CONFIG_ACTIONS: ConfigActionDef[] = [
  { id: "splunk.config.apply", label: "Change a Splunk configuration file", risk: "medium" },
  { id: "splunk.config.rollback", label: "Roll back a Splunk configuration change", risk: "medium" },
];
export const CONFIG_ACTION = new Map(CONFIG_ACTIONS.map((a) => [a.id, a]));
export const CONFIG_RESOURCE = "splunk_config_file";
export const isConfigAction = (a: string): a is ConfigActionId => CONFIG_ACTION.has(a as ConfigActionId);
const UP: Record<Risk, Risk> = { low: "medium", medium: "high", high: "critical", critical: "critical" };
export const configRisk = (a: ConfigActionDef, env: string): Risk => (env === "production" ? UP[a.risk] : a.risk);

// ---- Pure rules ---------------------------------------------------------------------------------------------------

const EDITABLE = /^etc\/system\/local\/[A-Za-z0-9._-]{1,100}\.conf$|^etc\/apps\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}\/local\/[A-Za-z0-9._-]{1,100}\.conf$/;
export const MAX_CONTENT = 512 * 1024;
export const CHUNK = 3000;
const MASK = "********";

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
export const isEditablePath = (p: string) => EDITABLE.test(p) && !/(^|\/)passwords\.conf$/i.test(p);

/** Why this file can't be edited in OpsX (null = it can). `win` is what the reader returned for the whole file. */
export function editProblem(path: string, win: { hidden?: number; truncated?: boolean; binary?: boolean; sha256?: string | null } | null): string | null {
  if (!isEditablePath(path)) return "Only etc/system/local/*.conf and etc/apps/<app>/local/*.conf can be changed in OpsX (never default files).";
  if (!win) return null; // a new file
  if (win.binary) return "This file holds binary data.";
  if (win.truncated) return "This file is larger than one read, so OpsX can't show all of it for editing.";
  if ((win.hidden ?? 0) > 0) return "This file holds secret values that OpsX hides; saving it from OpsX would overwrite them. Change it on the server.";
  if (!win.sha256) return "The reader didn't return the file's SHA-256 (update the reader on the server: install.sh --config).";
  return null;
}

// The same secret-key rule as the reader on the server (splunkconf.py): such values never travel through OpsX.
const SECRET_KEY = /(pass(word|wd|4symmkey|phrase|key)?$|password|passwd|pass4symmkey|secret|token|credential|private_?key|api_?key|access_?key|auth_?key|sslpassword|bind_?dn_?password|clientcert_?password)/i;
const NOT_SECRET = new Set(["tokenizer", "passauth", "token_auth_enabled", "tokenauth"]);
const ENCRYPTED = /\$[0-9]\$[A-Za-z0-9+/=]{6,}/;

/** Lines that would put a secret into OpsX (its database, the operation, the approvers' diff). */
export function secretLines(text: string): number[] {
  const out: number[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith("#")) return;
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(l) || ENCRYPTED.test(l)) return void out.push(i + 1);
    const eq = l.indexOf("=");
    if (eq <= 0) return;
    const key = l.slice(0, eq).trim().toLowerCase();
    if (!NOT_SECRET.has(key) && SECRET_KEY.test(key.replace(/[-.]/g, "_")) && l.slice(eq + 1).trim()) out.push(i + 1);
  });
  return out;
}

export interface Lint {
  errors: string[];
  warnings: Array<{ line: number; message: string }>;
}
/** What OpsX can tell about a draft without Splunk: hard errors block a request, warnings are shown. */
export function lint(text: string): Lint {
  const errors: string[] = [];
  const warnings: Lint["warnings"] = [];
  if (Buffer.byteLength(text, "utf8") > MAX_CONTENT) errors.push("The file is larger than 512 KB.");
  if (text.includes("\0")) errors.push("The file contains binary data (NUL).");
  if (text.includes(MASK)) errors.push(`The file contains ${MASK}: that's OpsX's mark for a hidden secret, never a real value.`);
  const secrets = secretLines(text);
  if (secrets.length)
    errors.push(`Line${secrets.length === 1 ? "" : "s"} ${secrets.slice(0, 5).join(", ")}: passwords, keys and tokens can't go through OpsX (they'd be stored and shown to approvers). Set secrets on the server.`);
  if (text.includes("\r")) warnings.push({ line: 0, message: "Windows line endings (CRLF): Splunk reads them, but most of its files use LF." });
  const lines = text.split(/\r?\n/);
  const stanzas = new Map<string, number>();
  let stanza = "(global)";
  let keys = new Map<string, number>();
  let cont = false;
  lines.forEach((raw, i) => {
    const n = i + 1;
    const l = raw.trim();
    const wasCont = cont;
    cont = /\\$/.test(raw);
    if (wasCont || !l || l.startsWith("#")) return;
    if (l.startsWith("[")) {
      if (!l.endsWith("]")) {
        errors.push(`Line ${n}: a stanza header must end with ].`);
        return;
      }
      stanza = l.slice(1, -1);
      if (stanzas.has(stanza)) warnings.push({ line: n, message: `[${stanza}] also starts on line ${stanzas.get(stanza)}: Splunk merges both.` });
      else stanzas.set(stanza, n);
      keys = new Map();
      return;
    }
    const eq = l.indexOf("=");
    if (eq <= 0) {
      warnings.push({ line: n, message: "No key = value here: Splunk ignores this line." });
      return;
    }
    const key = l.slice(0, eq).trim();
    if (keys.has(key)) warnings.push({ line: n, message: `${key} is already set on line ${keys.get(key)} in [${stanza}]: the later one wins.` });
    keys.set(key, n);
  });
  if (cont) warnings.push({ line: lines.length, message: "The last line ends with \\ (continues into nothing)." });
  return { errors, warnings };
}

export type DiffOp = { t: "same" | "add" | "del"; a: number | null; b: number | null; s: string };
/** Line diff (Myers), the same algorithm the viewer uses. null when too different or too large to show. */
export function diffLines(a: string[], b: string[], maxD = 3000): DiffOp[] | null {
  const n = a.length;
  const m = b.length;
  if (n + m > 40_000) return null;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        const ops: DiffOp[] = [];
        let px = n;
        let py = m;
        for (let dd = trace.length - 1; dd >= 0; dd--) {
          const t = trace[dd];
          const at = (kk: number) => t[kk + dd + 1];
          const kk = px - py;
          const prevK = kk === -dd || (kk !== dd && at(kk - 1) < at(kk + 1)) ? kk + 1 : kk - 1;
          const prevX = at(prevK);
          const prevY = prevX - prevK;
          while (px > prevX && py > prevY) {
            ops.push({ t: "same", a: px, b: py, s: a[px - 1] });
            px--;
            py--;
          }
          if (dd > 0) ops.push(px === prevX ? { t: "add", a: null, b: py, s: b[py - 1] } : { t: "del", a: px, b: null, s: a[px - 1] });
          px = prevX;
          py = prevY;
        }
        return ops.reverse();
      }
    }
  }
  return null;
}

const toLines = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split(/\r?\n/));
/** For approvers: counts and the changed lines with 3 lines of context (at most 400 lines kept). */
export function diffSummary(before: string, after: string) {
  const ops = diffLines(toLines(before), toLines(after));
  if (!ops) return { added: null, removed: null, lines: [] as DiffOp[], tooLarge: true };
  const keep = new Set<number>();
  ops.forEach((o, i) => {
    if (o.t !== "same") for (let j = Math.max(0, i - 3); j <= Math.min(ops.length - 1, i + 3); j++) keep.add(j);
  });
  const lines = ops.filter((_, i) => keep.has(i));
  return {
    added: ops.filter((o) => o.t === "add").length,
    removed: ops.filter((o) => o.t === "del").length,
    lines: lines.slice(0, 400),
    cut: lines.length > 400,
    tooLarge: false,
  };
}

/** The new content as the apply step expects it: zlib-compressed, base64, in chunks of at most CHUNK characters. */
export function chunksOf(text: string): string[] {
  const b = deflateSync(Buffer.from(text, "utf8"), { level: 9 }).toString("base64");
  const out: string[] = [];
  for (let i = 0; i < b.length; i += CHUNK) out.push(b.slice(i, i + CHUNK));
  if (out.length > 64) throw new ConfigError("refused", "The file is too large to send (over 64 chunks).");
  return out.length ? out : [deflateSync(Buffer.alloc(0)).toString("base64")];
}

/** Lines `btool check` reported after the change that it didn't report before (line numbers may shift: compared without them). */
export function newCheckLines(before: string[] | null, after: string[] | null): string[] {
  if (!after) return [];
  const norm = (s: string) => s.replace(/line \d+/gi, "line ?");
  const had = new Set((before ?? []).map(norm));
  return after.filter((l) => !had.has(norm(l)));
}

// ---- The operation (operator) --------------------------------------------------------------------------------------

export interface ConfigOpRow {
  id: string;
  action: string;
  input: Record<string, unknown>;
  state_hash: string;
  resource_id: string;
  result: Record<string, unknown>;
}
export interface ConfigDeps {
  status(s: "executing" | "verifying", patch?: { result?: Record<string, unknown> }): Promise<void>;
  step(name: string, detail?: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  access?(splunkId: string): Promise<ConfigAccess | null>;
  reader?(a: ConfigAccess, verb: Verb, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  applier?(a: ConfigAccess, verb: WriteVerb, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  rest?(splunkId: string): Promise<RestStatus>;
}

const failed = (error: string, before: Record<string, unknown> | null = null): Outcome => ({ status: "failed", result: {}, error, before, after: null });
const short = (s: unknown) => (typeof s === "string" ? (s === "absent" ? "absent" : s.slice(0, 12)) : null);

/** Why the operator must not act: the set-up moved after the request (another server, channel or environment). */
export function setupMoved(input: Record<string, unknown>, a: Pick<ConfigAccess, "serverId" | "environment" | "applier">): string | null {
  if (input.server_id !== a.serverId || input.environment !== a.environment || input.applier_id !== (a.applier?.id ?? null))
    return "The configuration set-up changed after this was requested (another server, apply channel or environment). Nothing was done; request it again.";
  return null;
}

async function shaNow(a: ConfigAccess, path: string, read: NonNullable<ConfigDeps["reader"]>): Promise<string> {
  const s = await read(a, "stat", { path });
  if (s.absent === true) return "absent";
  if (typeof s.sha256 !== "string") throw new ConfigError("bad_answer", "The reader didn't return the file's SHA-256.");
  return s.sha256;
}
const checkLines = async (a: ConfigAccess, path: string, read: NonNullable<ConfigDeps["reader"]>): Promise<string[] | null> => {
  try {
    const r = await read(a, "check", { path });
    return Array.isArray(r.lines) ? r.lines.map(String) : null;
  } catch {
    return null;
  }
};

export async function runConfigOperation(op: ConfigOpRow, d: ConfigDeps): Promise<Outcome> {
  const def = CONFIG_ACTION.get(op.action as ConfigActionId);
  if (!def) return failed(`Unknown action ${op.action}.`);
  const a = await (d.access ?? configAccessOf)(op.resource_id);
  if (!a) return failed("The configuration set-up for this Splunk was removed.");
  if (!a.enabled) return failed("Configuration access to this Splunk was switched off by an admin.");
  if (!a.applier) return failed("No apply channel is set for this Splunk any more. Nothing was done.");
  const moved = setupMoved(op.input, a);
  if (moved) return failed(moved);
  const path = String(op.input.path ?? "");
  if (!isEditablePath(path)) return failed("That file can't be changed through OpsX. Nothing was done.");
  const read = d.reader ?? runReader;
  const write = d.applier ?? runApplier;
  const rollback = def.id === "splunk.config.rollback";
  const target = rollback ? String(op.input.restore_to ?? "") : String(op.input.sha ?? "");
  let before: string;
  try {
    before = await shaNow(a, path, read);
  } catch (e) {
    return failed(`OpsX couldn't read the file before changing it: ${(e as Error).message} Nothing was done.`);
  }
  const was = { file: path, sha256: short(before) };
  if (before !== op.state_hash) return failed("The file changed on the server since this was requested and approved. Nothing was done; start from the current file.", was);
  const checkBefore = rollback ? null : await checkLines(a, path, read);
  await d.step("precheck", `${path} is exactly as approved (${short(before)}).`);
  await d.status("executing", { result: { sent_at: new Date().toISOString(), path } });
  let answer: Record<string, unknown> | null = null;
  let sendError: string | null = null;
  try {
    if (rollback) {
      answer = await write(a, "restore", { op: String(op.input.backup_op ?? ""), path, expect: op.state_hash });
    } else {
      const content = String(op.input.content ?? "");
      if (sha256(content) !== target) return failed("The stored content doesn't match its approved SHA-256. Nothing was done.", was);
      const chunks = chunksOf(content);
      for (let i = 0; i < chunks.length; i++) await write(a, "stage", { op: op.id, i, n: chunks.length, data: chunks[i] });
      await d.step("staged", `Content sent in ${chunks.length} part${chunks.length === 1 ? "" : "s"}; nothing written yet.`);
      answer = await write(a, "apply", { op: op.id, path, n: chunks.length, sha: target, expect: op.state_hash });
    }
  } catch (e) {
    if (e instanceof ConfigError && e.code === "refused") return failed(`The server refused: ${e.message.replace(/^Refused on the server: /, "")} Nothing was written.`, was);
    sendError = (e as Error).message;
  }
  await d.step("sent", sendError ? `No clear answer from the server (${sendError}). Reading the file back.` : rollback ? "The server put the backup back." : "The server wrote the file and kept a backup.");
  await d.status("verifying");
  return verifyConfigOperation(op, d, { a, before, checkBefore, answer, sendError });
}

/** Reads the file back; also used after an operator restart (then it never writes again). */
export async function verifyConfigOperation(
  op: ConfigOpRow,
  d: ConfigDeps,
  ctx: { a?: ConfigAccess; before?: string; checkBefore?: string[] | null; answer?: Record<string, unknown> | null; sendError?: string | null } = {},
): Promise<Outcome> {
  const def = CONFIG_ACTION.get(op.action as ConfigActionId);
  const a = ctx.a ?? (await (d.access ?? configAccessOf)(op.resource_id));
  if (!def || !a) return { status: "unknown", result: {}, error: "The action or the configuration set-up is gone; check the file on the server.", before: null, after: null };
  const read = d.reader ?? runReader;
  const path = String(op.input.path ?? "");
  const rollback = def.id === "splunk.config.rollback";
  const target = rollback ? String(op.input.restore_to ?? "") : String(op.input.sha ?? "");
  let now: string | null = null;
  let readError: string | null = null;
  for (let i = 0; i < 3 && now === null; i++) {
    try {
      now = await shaNow(a, path, read);
    } catch (e) {
      readError = (e as Error).message;
      await d.sleep(2000);
    }
  }
  const beforeView = ctx.before ? { file: path, sha256: short(ctx.before) } : null;
  if (now === null) return { status: "unknown", result: {}, error: `OpsX couldn't read the file back (${readError}). Check ${path} on the server.`, before: beforeView, after: null };
  const after = { file: path, sha256: short(now) };
  if (now !== target) {
    if (now === op.state_hash)
      return { status: "failed", result: {}, error: `${ctx.sendError ? `${ctx.sendError} ` : ""}The file is unchanged.`, before: beforeView, after };
    return { status: "unknown", result: {}, error: `The file doesn't have the approved content (now ${short(now)}, expected ${short(target)}). Check ${path} on the server.`, before: beforeView, after };
  }
  const checkAfter = rollback ? null : await checkLines(a, path, read);
  const added = newCheckLines(ctx.checkBefore ?? null, checkAfter);
  const rest = await (d.rest ?? readRest)(a.splunkId).catch(() => null);
  const result: Record<string, unknown> = {
    path,
    before_sha: op.state_hash,
    after_sha: now,
    backup: rollback ? null : op.id,
    verified: "read back through the reader: SHA-256 matches the approved content",
    btool_check_new: added,
    btool_check_after: checkAfter,
    splunk_started_at: rest?.startedAt ?? null,
    note: `${rollback ? "Rolled back." : "Written."} Splunk loads most configuration changes only after a reload or restart${rest?.startedAt ? ` (it last started ${rest.startedAt})` : ""}; OpsX didn't restart it.${added.length ? ` btool check reports ${added.length} new line${added.length === 1 ? "" : "s"} for this file.` : ""}`,
  };
  return { status: "succeeded", result, error: null, before: beforeView, after };
}
