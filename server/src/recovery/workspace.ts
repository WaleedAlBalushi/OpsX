// The Recovery workspace (ADR-0026 amendment 1), pure: the environment as a tree an engineer ticks. Groups (each customer,
// internal, shared, unassigned) → servers → categories (applications, databases, configurations, containers and volumes,
// files and directories) → items. An item is something saved on its own (a backup target); each has one plain status,
// with details underneath. What can't be saved as files, and secrets, are listed too, with the reason. Nothing is hidden.

import { eligibleTargets, groupOf, type ScopeServer } from "./policies";
import { resourcesOf, type Resource } from "./resources";
import type { Signature } from "./signatures";
import { simpleStatus, tkey, type ItemStatus, type Simple } from "./status";

type Obj = Record<string, unknown>;

export type Category = "applications" | "databases" | "config" | "containers" | "files";
export const CATEGORIES: Array<[Category, string]> = [
  ["applications", "Applications"], ["databases", "Databases"], ["config", "Configurations"], ["containers", "Containers and volumes"], ["files", "Files and directories"],
];

export function categoryOf(key: string, adapter: string): Category {
  if (key.startsWith("system:")) return "config";
  if (/^(compose|container|docker):/.test(key)) return "containers";
  if (key.startsWith("dir:")) return "files";
  if (["postgresql", "mysql"].includes(adapter)) return "databases";
  return "applications";
}

export interface WsItem {
  serverId: string; key: string; name: string; category: Category; size: number | null; custom: boolean;
  /** How it is saved, in a few words, and whether that copy is known to be consistent. */
  method: string; consistent: boolean; notes: string[]; contains: string[];
  status: { state: Simple; label: string; why: string };
  lastAt: string | null; lastGoodAt: string | null; nextRunAt: string | null; storedBytes: number | null; packageId: string | null;
  missing: Array<{ name: string; detail: string }>; job: ItemStatus["job"]; schedules: string[];
}
export interface WsOther { serverId: string; name: string; kind: string; state: "excluded" | "needs_method" | "unknown"; why: string }
export interface WsServer {
  id: string; name: string; group: string; customer: string | null; environment: string | null; os: string | null; arch: string | null; provider: string | null;
  agentVersion: string | null; discoveredAt: string | null; discovery: string; discoveryError: string | null; ready: boolean; problems: string[];
}

export interface WsInput {
  servers: Array<ScopeServer & { customer: string | null; environment: string | null; agentVersion: string | null; discoveredAt: string | null; discovery: string; discoveryError: string | null }>;
  statuses: Map<string, ItemStatus>;
  sigs: Signature[];
  stored: Map<string, number>;
  customers: Map<string, string>;
  now?: number;
  latestAgent: string;
}

const older = (v: string | null, min: string) => !v || v.localeCompare(min, undefined, { numeric: true }) < 0;

export function groupLabel(g: string, customers: Map<string, string>): string {
  if (g.startsWith("customer:")) return customers.get(g.slice(9)) ?? "A customer";
  return g === "internal" ? "Internal infrastructure" : g === "shared" ? "Shared infrastructure" : "Unassigned";
}

function itemOf(serverId: string, key: string, name: string, category: Category, size: number | null, custom: boolean, res: Resource[], st: ItemStatus | undefined,
  stored: number | null, now: number): WsItem {
  const mine = res.filter((r) => r.target === key);
  const main = mine.find((r) => r.parent?.endsWith(`|server|${serverId}`)) ?? mine[0];
  const consistent = !!main && (main.method.kind === "dump" || main.method.kind === "settings" || (main.recognized && main.method.safe));
  // Secrets inside this item's folders are left out unless a backup includes secrets: said on the item itself.
  const within = (p: string, d: string) => !!d && (p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`));
  const secrets = res.filter((r) => r.kind === "secret" && mine.some((m) => [...m.paths.config, ...m.paths.data].some((d) => within(r.paths.config[0] ?? "", d))));
  return {
    serverId, key, name, category, size, custom,
    method: main ? (main.method.consistency || main.method.kind) : "files, copied live",
    consistent, notes: [...secrets.map((s) => `Left out unless a backup includes secrets (SOC lead or admin): ${s.paths.config[0]}. ${s.protection.why.split(":")[0]}.`),
      ...new Set(mine.flatMap((r) => r.limitations))].slice(0, 5),
    contains: mine.filter((r) => r !== main && !["image"].includes(r.kind)).map((r) => r.name).slice(0, 30),
    status: simpleStatus(st, now), lastAt: st?.last?.at ?? null, lastGoodAt: st?.lastGood?.at ?? null, nextRunAt: st?.nextRunAt ?? null,
    storedBytes: stored, packageId: st?.lastGood?.id ?? st?.last?.id ?? null, missing: st?.missing ?? [], job: st?.job ?? null,
    schedules: (st?.policies ?? []).filter((p) => p.active).map((p) => p.name),
  };
}

export function buildWorkspace(i: WsInput) {
  const now = i.now ?? Date.now();
  const servers: WsServer[] = [];
  const items: WsItem[] = [];
  const other: WsOther[] = [];
  for (const s of i.servers) {
    const inv = s.inventory;
    const host = ((inv?.host ?? {}) as Obj);
    const problems = [
      ...(!inv ? ["Not discovered yet: discovery runs on its own within a day, or now (Discover everything)."] : []),
      ...(s.discovery === "failed" && s.discoveryError ? [`The last discovery failed: ${s.discoveryError}`] : []),
      ...(older(s.agentVersion, i.latestAgent) ? [`Agent ${s.agentVersion ?? "not installed"}: run OpsX's connection command once to update it to ${i.latestAgent}.`] : []),
      ...(!s.ready && inv ? ["Backups aren't enabled on this server yet: run OpsX's connection command once."] : []),
    ];
    servers.push({ id: s.id, name: s.name, group: s.group ?? groupOf(s), customer: s.customer, environment: s.environment, os: String(((host.os ?? {}) as Obj).pretty ?? "") || null,
      arch: (host.arch as string) ?? null, provider: String(((host.provider ?? {}) as Obj).name ?? "") || null, agentVersion: s.agentVersion, discoveredAt: s.discoveredAt,
      discovery: s.discovery, discoveryError: s.discoveryError, ready: s.ready, problems });
    if (!inv) continue;
    const res = resourcesOf({ id: s.id, name: s.name, customer: s.customer, discoveredAt: s.discoveredAt, agentVersion: s.agentVersion }, inv, i.sigs,
      (k) => i.statuses.get(tkey(s.id, k)), now);
    const keys = new Set<string>();
    for (const t of eligibleTargets(inv, s.customPaths ?? [])) {
      keys.add(t.key);
      items.push(itemOf(s.id, t.key, t.name, categoryOf(t.key, t.adapter), t.bytes, (s.customPaths ?? []).includes(t.key.slice(4)) && t.key.startsWith("dir:"),
        res, i.statuses.get(tkey(s.id, t.key)), i.stored.get(tkey(s.id, t.key)) ?? null, now));
    }
    // What isn't an item, and why: secrets, programs a live copy can't save consistently, things OpsX doesn't recognise.
    for (const r of res) {
      if (r.kind === "secret") other.push({ serverId: s.id, name: r.paths.config[0] ?? r.name, kind: "secret", state: "excluded", why: r.protection.why });
      else if (["program", "container", "service"].includes(r.kind) && (!r.target || !keys.has(r.target)) && r.protection.state !== "reference")
        other.push({ serverId: s.id, name: r.name, kind: r.kind, state: r.protection.state === "not_backupable" ? "needs_method" : "unknown", why: r.protection.why });
    }
  }
  return { servers, items, other };
}

/** OpsX itself, as an item of the internal group. */
export function opsxItem(st: ItemStatus | undefined, stored: number | null, now = Date.now()): WsItem {
  return {
    serverId: "opsx", key: "opsx:self", name: "OpsX itself (database, settings, history, schedules; master key kept for your recovery keys)", category: "applications",
    size: null, custom: false, method: "application-consistent (its database's own dump)", consistent: true,
    notes: ["Rebuild: install the same OpsX version, open the escrowed master key with a recovery key, restore the database (docs/operations/recovery.md)."], contains: [],
    status: simpleStatus(st, now), lastAt: st?.last?.at ?? null, lastGoodAt: st?.lastGood?.at ?? null, nextRunAt: st?.nextRunAt ?? null, storedBytes: stored,
    packageId: st?.lastGood?.id ?? st?.last?.id ?? null, missing: st?.missing ?? [], job: st?.job ?? null, schedules: (st?.policies ?? []).filter((p) => p.active).map((p) => p.name),
  };
}
