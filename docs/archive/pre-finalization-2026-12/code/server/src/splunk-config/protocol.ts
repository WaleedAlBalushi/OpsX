import { inflateSync } from "node:zlib";

// Splunk Configuration Explorer (Phase 4, ADR-0014): the pure part. How OpsX talks to the read-only reader on the
// Splunk server (one verb + one base64url JSON argument; one compressed JSON answer), the same path rules the reader
// enforces (checked here first, as defence in depth), and how btool's answer becomes layers OpsX can explain.

export const VERBS = ["info", "list", "read", "find", "stat", "btool", "check"] as const;
export type Verb = (typeof VERBS)[number];
/** Only through the separate apply channel (P4.4). */
export const WRITE_VERBS = ["stage", "apply", "restore"] as const;
export type WriteVerb = (typeof WRITE_VERBS)[number];
export const MARK = "OPSXCONF1 ";

export const CONFIG_ROOTS = [
  // etc/system/README holds Splunk's own .spec files: what each setting means (setting explanations).
  "etc/system/local", "etc/system/default", "etc/system/README", "etc/apps", "etc/users", "etc/deployment-apps",
  "etc/manager-apps", "etc/master-apps", "etc/peer-apps", "etc/slave-apps", "etc/shcluster",
];
export const LOG_ROOTS = ["var/log/splunk"];
export const FILES = ["etc/splunk.version", "etc/splunk-launch.conf"];
const ALLOWED = [...CONFIG_ROOTS, ...LOG_ROOTS, ...FILES];
const ANCESTORS = new Set<string>([""]);
for (const r of ALLOWED) {
  const parts = r.split("/");
  for (let i = 1; i < parts.length; i++) ANCESTORS.add(parts.slice(0, i).join("/"));
}
const SEGMENT = /^[A-Za-z0-9 ._@+=,~()[\]-]{1,255}$/;
const NO_DIRS = new Set(["auth", "certs", "cert", "keys", "ssl"]);
const NO_NAMES = new Set(["splunk.secret", "passwords.conf", "passwd", ".htpasswd"]);
export const CONF_NAME = /^[a-z0-9_]{1,40}$/;
export const APP_NAME = /^[A-Za-z0-9._-]{1,100}$/;
export const STANZA = /^[^\r\n\]\x00]{1,300}$/;

export type ConfigErrorCode = "refused" | "failed" | "not_set_up" | "bad_answer";
export class ConfigError extends Error {
  constructor(
    readonly code: ConfigErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** A request path: relative to SPLUNK_HOME, plain segments, inside the allowed locations. Throws when not. */
export function cleanPath(p: unknown): string {
  if (typeof p !== "string" || p.length > 1024 || p.includes("\0")) throw new ConfigError("refused", "Not a valid path.");
  const rel = p.trim().replace(/^\/+|\/+$/g, "");
  if (rel === "") return "";
  const parts = rel.split("/");
  for (const s of parts) if (s === "." || s === ".." || !SEGMENT.test(s)) throw new ConfigError("refused", "Not a valid path.");
  if (!ANCESTORS.has(rel) && !ALLOWED.some((r) => rel === r || rel.startsWith(`${r}/`)))
    throw new ConfigError("refused", "That path is outside the Splunk locations OpsX may read.");
  const segs = parts.slice(0, -1);
  if (segs.some((s) => s.startsWith(".") || NO_DIRS.has(s.toLowerCase())) || NO_NAMES.has(parts[parts.length - 1].toLowerCase()))
    throw new ConfigError("refused", "That file or folder is protected (it may hold secrets).");
  return rel;
}

export function encodeArg(o: Record<string, unknown>, max = 2000): string {
  const s = Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
  if (s.length > max) throw new ConfigError("refused", "The request is too long.");
  return s;
}

/** The request words (each single-quoted by commandLine()). Write verbs allow longer arguments (content chunks). */
export const requestArgv = (verb: Verb | WriteVerb, args: Record<string, unknown> = {}) =>
  [verb, encodeArg(args, (WRITE_VERBS as readonly string[]).includes(verb) ? 4400 : 2000)];

/** The reader's answer, or a ConfigError that says plainly what went wrong. */
export function decodeAnswer(r: { exitCode: number | null; stdout: string; stderr: string; truncated?: boolean }): Record<string, unknown> {
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith(MARK));
  if (!line) {
    const why = (r.stderr || r.stdout).trim().slice(0, 300);
    if (r.exitCode === 3) throw new ConfigError("not_set_up", `The configuration reader isn't set up on the server: ${why || "no detail"}.`);
    if (r.exitCode === 2) throw new ConfigError("refused", `The reader refused the request: ${why || "no detail"}.`);
    if (r.truncated) throw new ConfigError("bad_answer", "The reader's answer was cut off (too large for the channel).");
    throw new ConfigError("bad_answer", `The channel answered, but not as the OpsX configuration reader (exit ${r.exitCode}): ${why || "no output"}.`);
  }
  let v: unknown;
  try {
    v = JSON.parse(inflateSync(Buffer.from(line.slice(MARK.length).trim(), "base64")).toString("utf8"));
  } catch {
    throw new ConfigError("bad_answer", "The reader's answer couldn't be decoded (cut off or damaged).");
  }
  if (!v || typeof v !== "object") throw new ConfigError("bad_answer", "The reader's answer wasn't an object.");
  const o = v as Record<string, unknown>;
  if (typeof o.error === "string")
    throw new ConfigError(o.code === "refused" ? "refused" : "failed", o.code === "refused" ? `Refused on the server: ${o.error}.` : `The reader failed: ${o.error}.`);
  return o;
}

// ---- Layers and precedence ----------------------------------------------------------------------------------------

export interface Layer {
  /** e.g. "system/local", "app local", "app default", "user", "system/default". */
  kind: "system_local" | "app_local" | "app_default" | "user" | "system_default" | "cluster" | "other";
  label: string;
  app: string | null;
  user: string | null;
}

/** Where a configuration file sits in Splunk's directory layout (describes, never decides precedence: btool does). */
export function layerOf(rel: string): Layer {
  const p = rel.split("/");
  if (p[0] !== "etc") return { kind: "other", label: rel, app: null, user: null };
  if (p[1] === "system") return p[2] === "local" ? { kind: "system_local", label: "system/local", app: null, user: null } : { kind: "system_default", label: "system/default", app: null, user: null };
  if (p[1] === "apps" && p[2]) {
    if (p[3] === "local") return { kind: "app_local", label: `${p[2]}/local`, app: p[2], user: null };
    if (p[3] === "default") return { kind: "app_default", label: `${p[2]}/default`, app: p[2], user: null };
    return { kind: "other", label: `${p[2]}/${p[3] ?? ""}`, app: p[2], user: null };
  }
  if (p[1] === "users" && p[2] && p[3]) return { kind: "user", label: `user ${p[2]} / ${p[3]}`, app: p[3], user: p[2] };
  if (["slave-apps", "peer-apps", "manager-apps", "master-apps", "shcluster", "deployment-apps"].includes(p[1]))
    return { kind: "cluster", label: `${p[1]}/${p.slice(2, 4).join("/")}`, app: p[2] ?? null, user: null };
  return { kind: "other", label: rel, app: null, user: null };
}

export interface BtoolAnswer {
  conf: string;
  stanza: string | null;
  app: string | null;
  files: string[];
  stanzas: Array<{ name: string; file: number; settings?: Array<[string, string, number]>; count?: number }>;
  hidden: number;
  exit: number;
  stderr: string;
  partial: null | "names" | "some-names";
}

export interface EffectiveSetting {
  key: string;
  value: string;
  file: string;
  layer: Layer;
  /** What Splunk's REST interface reports for this key, when it was asked. */
  reported?: { state: "same" | "different" | "not_reported"; value?: string };
}
export interface EffectiveStanza {
  name: string;
  file: string;
  layer: Layer;
  settings: EffectiveSetting[];
  count: number;
}

/** btool's merged answer as stanzas with, per setting, the file it came from (btool's own --debug attribution). */
export function effectiveOf(b: BtoolAnswer): EffectiveStanza[] {
  const f = (i: number) => b.files[i] ?? "?";
  return b.stanzas.map((s) => ({
    name: s.name,
    file: f(s.file),
    layer: layerOf(f(s.file)),
    count: s.settings?.length ?? s.count ?? 0,
    settings: (s.settings ?? []).map(([key, value, fi]) => ({ key, value, file: f(fi), layer: layerOf(f(fi)) })),
  }));
}

const HIDDEN = "********";
/** Compares btool's merged values with what Splunk's REST conf endpoint reports for the same stanza. */
export function compareReported(settings: EffectiveSetting[], reported: Record<string, unknown> | null): EffectiveSetting[] {
  if (!reported) return settings;
  return settings.map((s) => {
    const r = reported[s.key];
    if (r === undefined || r === null) return { ...s, reported: { state: "not_reported" } };
    const rv = typeof r === "string" ? r : typeof r === "boolean" ? (r ? "1" : "0") : String(r);
    if (s.value === HIDDEN) return { ...s, reported: { state: "same", value: HIDDEN } }; // never compare or show secrets
    const norm = (x: string) => x.trim().replace(/\s+/g, " ");
    const same = norm(rv) === norm(s.value) || (isBool(s.value) && isBool(rv) && boolOf(s.value) === boolOf(rv));
    return { ...s, reported: same ? { state: "same", value: rv } : { state: "different", value: rv } };
  });
}
const BOOLS: Record<string, boolean> = { true: true, false: false, "1": true, "0": false, yes: true, no: false, t: true, f: false };
const isBool = (x: string) => x.trim().toLowerCase() in BOOLS;
const boolOf = (x: string) => BOOLS[x.trim().toLowerCase()];

/** REST values that are Splunk's own metadata, not settings. */
export function restSettings(content: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(content).filter(([k]) => !k.startsWith("eai:")));
}

export interface FileFact {
  path: string;
  mtime?: number;
  size?: number;
  error?: string;
}
/** Files changed after splunkd's last start: their settings may not be loaded yet (until a reload or restart). */
export function changedSinceStart(files: FileFact[], startupSec: number | null): string[] {
  if (!startupSec) return [];
  return files.filter((f) => typeof f.mtime === "number" && f.mtime > startupSec).map((f) => f.path);
}

/** Splunk's own "restart required" messages from /services/messages. */
export function restartMessages(v: unknown): string[] {
  const entries = (v as { entry?: Array<{ name?: string; content?: Record<string, unknown> }> })?.entry ?? [];
  return entries
    .filter((e) => /restart/i.test(String(e.name ?? "")) || /restart/i.test(String(e.content?.message ?? Object.values(e.content ?? {})[0] ?? "")))
    .map((e) => String(e.content?.message ?? e.name ?? "").slice(0, 300))
    .filter(Boolean)
    .slice(0, 10);
}
