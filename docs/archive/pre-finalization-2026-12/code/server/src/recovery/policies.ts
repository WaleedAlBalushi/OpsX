// Backup policies (ADR-0026 §4, §6): when a policy runs (time zones, days, intervals), what its scope covers in the
// newest discoveries, and which old backups retention may remove. Pure and unit-tested; the worker does the rest.

import { targetsOf, type AppSummary } from "./planner";

type Obj = Record<string, unknown>;
const arr = <T = Obj>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export type ScheduleKind = "interval" | "daily" | "weekly" | "monthly";
export interface Schedule { kind: ScheduleKind; everyHours?: number; times?: string[]; weekdays?: number[]; monthDays?: number[]; tz: string }
export type ScopeLevel = "target" | "server" | "servers" | "customer" | "unassigned" | "environment" | "opsx" | "selection";
export interface PolicyScope { level: ScopeLevel; serverIds?: string[]; customerId?: string; targets?: Array<{ serverId: string; key: string }>; includeFolders?: boolean; exclude?: string[];
  selection?: Selection }

/**
 * What an engineer ticked in the environment tree. A ticked group or server stays live: what discovery finds there later
 * is covered too. Single items are kept as they are; unticked items under a ticked parent are exclusions.
 */
export interface Selection {
  all?: boolean;
  /** "customer:<id>", "internal", "shared", "unassigned" */
  groups?: string[];
  servers?: string[];
  targets?: Array<{ serverId: string; key: string }>;
  exclude?: Array<{ serverId: string; key: string }>;
  /** OpsX itself (also covered by `all` and by the "internal" group). */
  opsx?: boolean;
}

/** The server's group in the tree: its customer, else what its tags say (internal, shared), else unassigned. */
export function groupOf(s: { customerId: string | null; tags?: Record<string, unknown> | null }): string {
  if (s.customerId) return `customer:${s.customerId}`;
  const o = String((s.tags ?? {}).ownership ?? (s.tags ?? {}).scope ?? "").toLowerCase();
  return o === "internal" || o === "shared" ? o : "unassigned";
}

/** Targets a whole server contributes when it is ticked: everything that can be saved, folders included. A database in
 *  a container goes with its project; OpsX's own install is OpsX itself; "all of Docker" is its projects one by one. */
export function eligibleTargets(inv: Obj, custom: string[] = []): AppSummary[] {
  const inDb = new Set(arr(inv.apps).filter((a) => typeof a.container === "string").map((a) => `${String(a.adapter)}:${String(a.container)}`));
  return targetsOf(inv, custom).filter((t) => t.key !== "docker:docker" && t.adapter !== "opsx" && !inDb.has(t.key) && (t.support !== "generic" || t.key.startsWith("dir:")));
}

/** What a selection covers now. */
export function expandSelection(sel: Selection, servers: ScopeServer[]): { targets: ScopeTarget[]; opsx: boolean; skipped: Array<{ serverId: string | null; serverName: string; key: string | null; why: string }> } {
  const targets: ScopeTarget[] = [];
  const skipped: Array<{ serverId: string | null; serverName: string; key: string | null; why: string }> = [];
  const ex = new Set((sel.exclude ?? []).map((e) => `${e.serverId}|${e.key}`));
  const groups = new Set(sel.groups ?? []);
  const whole = new Set(sel.servers ?? []);
  const seen = new Set<string>();
  const add = (s: ScopeServer, key: string, name: string) => {
    const k = `${s.id}|${key}`;
    if (ex.has(k) || seen.has(k)) return;
    seen.add(k);
    targets.push({ serverId: s.id, serverName: s.name, key, name });
  };
  for (const s of servers) {
    const all = sel.all || groups.has(s.group ?? groupOf(s)) || whole.has(s.id);
    if (all) {
      if (!s.inventory) { skipped.push({ serverId: s.id, serverName: s.name, key: null, why: "not discovered yet" }); continue; }
      if (!s.ready) skipped.push({ serverId: s.id, serverName: s.name, key: null, why: "its agent can't back up yet (run the connection command once)" });
      for (const t of eligibleTargets(s.inventory, s.customPaths ?? [])) add(s, t.key, t.name);
    }
  }
  for (const t of sel.targets ?? []) {
    if (t.serverId === "opsx") continue;
    const s = servers.find((x) => x.id === t.serverId);
    if (!s) { skipped.push({ serverId: t.serverId, serverName: "?", key: t.key, why: "the server is gone or out of your scope" }); continue; }
    const found = s.inventory ? targetsOf(s.inventory, s.customPaths ?? []).find((x) => x.key === t.key) : null;
    if (!found) { skipped.push({ serverId: s.id, serverName: s.name, key: t.key, why: s.inventory ? "not found in the newest discovery" : "not discovered yet" }); continue; }
    add(s, t.key, found.name);
  }
  const opsx = !ex.has("opsx|opsx:self") && (!!sel.all || !!sel.opsx || groups.has("internal") || (sel.targets ?? []).some((t) => t.serverId === "opsx"));
  return { targets, opsx, skipped };
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A schedule from user input, or a plain reason why not. */
export function parseSchedule(v: unknown): Schedule | string {
  const s = (v ?? {}) as Obj;
  const kind = String(s.kind ?? "");
  const tz = typeof s.tz === "string" && s.tz ? s.tz : "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    return `Unknown time zone ${tz}.`;
  }
  if (kind === "interval") {
    const h = Number(s.everyHours);
    if (!Number.isInteger(h) || h < 1 || h > 720) return "Every 1 to 720 hours.";
    return { kind, everyHours: h, tz };
  }
  if (!["daily", "weekly", "monthly"].includes(kind)) return "The schedule is interval, daily, weekly or monthly.";
  const times = arr<string>(s.times).map(String);
  if (!times.length || times.length > 24 || !times.every((t) => TIME.test(t))) return "Give 1 to 24 times as HH:MM.";
  const out: Schedule = { kind: kind as ScheduleKind, times: [...new Set(times)].sort(), tz };
  if (kind === "weekly") {
    const d = arr<number>(s.weekdays).map(Number);
    if (!d.length || !d.every((x) => Number.isInteger(x) && x >= 1 && x <= 7)) return "Weekly needs days 1 (Monday) to 7 (Sunday).";
    out.weekdays = [...new Set(d)].sort();
  }
  if (kind === "monthly") {
    const d = arr<number>(s.monthDays).map(Number);
    if (!d.length || !d.every((x) => Number.isInteger(x) && x >= 1 && x <= 31)) return "Monthly needs days 1 to 31 (a day a month doesn't have runs on its last day).";
    out.monthDays = [...new Set(d)].sort((a, b) => a - b);
  }
  return out;
}

/** Wall-clock parts of an instant in a time zone. */
function partsIn(t: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(String(p.weekday)) + 1;
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), wd };
}

/** The instant a wall-clock time in a time zone happens (DST: a skipped time runs an hour later, a repeated one once). */
export function zonedTime(y: number, m: number, d: number, h: number, mi: number, tz: string): number {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = partsIn(t, tz);
    const seen = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (seen === want) return t;
    t += want - seen;
  }
  return t;
}

/** Hours between runs, for "is the newest backup too old?" (daily = 24, weekly = 168 / days, monthly ≈ 744 / days). */
export function everyHoursOf(s: Schedule): number {
  const perDay = Math.max(1, s.times?.length ?? 1);
  if (s.kind === "interval") return s.everyHours ?? 24;
  if (s.kind === "daily") return 24 / perDay;
  if (s.kind === "weekly") return (168 / Math.max(1, s.weekdays?.length ?? 1)) / perDay;
  return (744 / Math.max(1, s.monthDays?.length ?? 1)) / perDay;
}

/** The first run strictly after `after`. Interval schedules count from the last run (or now). */
export function nextRun(s: Schedule, after: Date, lastRun?: Date | null): Date {
  if (s.kind === "interval") {
    const step = (s.everyHours ?? 24) * 3_600_000;
    const from = lastRun ? lastRun.getTime() + step : after.getTime() + 60_000;
    return new Date(Math.max(from, after.getTime() + 60_000));
  }
  const start = after.getTime();
  const today = partsIn(start, s.tz);
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const wd = ((day.getUTCDay() + 6) % 7) + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (s.kind === "weekly" && !s.weekdays!.includes(wd)) continue;
    if (s.kind === "monthly" && !s.monthDays!.some((md) => Math.min(md, last) === d)) continue;
    for (const t of s.times ?? []) {
      const [h, mi] = t.split(":").map(Number);
      const at = zonedTime(y, m, d, h, mi, s.tz);
      if (at > start) return new Date(at);
    }
  }
  return new Date(start + 86_400_000);
}

export interface ScopeServer { id: string; name: string; customerId: string | null; inventory: Obj | null; ready: boolean; group?: string; tags?: Obj | null; customPaths?: string[] }
export interface ScopeTarget { serverId: string; serverName: string; key: string; name: string }

/**
 * What a policy covers now: its scope against the newest discoveries. Levels above "target" take every recognised
 * application, each compose project and stand-alone container and the system settings (folders only if asked). A
 * database in a container goes with its project. Servers not discovered yet, or without a ready agent, are listed.
 */
export function expandScope(scope: PolicyScope, servers: ScopeServer[]): { targets: ScopeTarget[]; skipped: Array<{ serverId: string | null; serverName: string; key: string | null; why: string }> } {
  const targets: ScopeTarget[] = [];
  const skipped: Array<{ serverId: string | null; serverName: string; key: string | null; why: string }> = [];
  const exclude = new Set(scope.exclude ?? []);
  if (scope.level === "opsx") return { targets, skipped };
  if (scope.level === "selection") {
    const x = expandSelection(scope.selection ?? {}, servers);
    return { targets: x.targets, skipped: x.skipped };
  }
  if (scope.level === "target") {
    for (const t of scope.targets ?? []) {
      const s = servers.find((x) => x.id === t.serverId);
      if (!s) { skipped.push({ serverId: t.serverId, serverName: "?", key: t.key, why: "the server is gone or out of your scope" }); continue; }
      const found = s.inventory ? targetsOf(s.inventory).find((x) => x.key === t.key) : null;
      if (!found) { skipped.push({ serverId: s.id, serverName: s.name, key: t.key, why: s.inventory ? "not found in the newest discovery" : "not discovered yet" }); continue; }
      targets.push({ serverId: s.id, serverName: s.name, key: t.key, name: found.name });
    }
    return { targets, skipped };
  }
  const chosen = servers.filter((s) =>
    scope.level === "environment" ? true
      : scope.level === "customer" ? s.customerId === scope.customerId
        : scope.level === "unassigned" ? s.customerId === null
          : (scope.serverIds ?? []).includes(s.id));
  for (const s of chosen) {
    if (!s.inventory) { skipped.push({ serverId: s.id, serverName: s.name, key: null, why: "not discovered yet" }); continue; }
    if (!s.ready) skipped.push({ serverId: s.id, serverName: s.name, key: null, why: "its agent can't back up yet (run the connection command once)" });
    const inDb = new Set(arr(s.inventory.apps).filter((a) => typeof a.container === "string").map((a) => `${String(a.adapter)}:${String(a.container)}`));
    for (const t of targetsOf(s.inventory)) {
      if (exclude.has(t.key) || exclude.has(`${s.id}|${t.key}`)) continue;
      if (t.key === "docker:docker") continue; // its projects and containers are covered one by one
      if (t.adapter === "opsx") continue; // an OpsX install is covered by OpsX's own backup (scope "opsx")
      if (t.key.startsWith("dir:") && scope.includeFolders === false) continue; // folders are part of a server unless left out
      if (t.adapter !== "files" && t.key.split(":").length > 1 && inDb.has(t.key)) continue;
      if (t.support === "generic" && !t.key.startsWith("dir:")) continue;
      targets.push({ serverId: s.id, serverName: s.name, key: t.key, name: t.name });
    }
  }
  return { targets, skipped };
}

/**
 * Which backups retention may remove (newest first in, ids out). Only complete and verified backups count as usable;
 * a backup is removed only when `keepLast` usable ones newer than it exist, so the last usable backup is never removed,
 * whatever happened to newer runs. Held backups and ones still being verified are kept.
 */
export function retentionVictims(pkgs: Array<{ id: string; complete: boolean; verified: boolean | null; held: boolean }>, keepLast: number): string[] {
  let usable = 0;
  const out: string[] = [];
  for (const p of pkgs) {
    if (usable >= keepLast && !p.held && p.verified !== null) out.push(p.id);
    if (p.complete && p.verified === true) usable++;
  }
  return out;
}
