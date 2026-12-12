// Which backup of each selected item Retrieve fetches (ADR-0026): the newest usable one (complete and checked), else the
// newest; what has none, may not be read by this role, or was left out of its backups (secrets) is named with the reason.

import { one, query } from "../db";
import { agentOf } from "./channel";
import { expandSelection, type Selection } from "./policies";
import { scopeServers } from "./policy-run";

export interface IndexFile { name: string; bytes: number; sha256: string | null; snapshot?: string; kind?: string; files?: number; paths?: string[] }
interface PkgRow {
  id: string; name: string; repo_id: string; created_at: string; state: string; integrity_ok: boolean | null; index: { files?: IndexFile[] };
  components: Array<{ completeness?: { checks?: Array<{ name: string; ok: boolean; detail: string }> } }>;
}
export interface Picked { serverId: string | null; server: string; key: string; name: string; pkg: PkgRow; missing: string[] }
export interface NotSaved { server: string; item: string; why: string }

export async function pickPackages(sel: Selection, who: { customers: ReadonlySet<string> | null; role: string }): Promise<{ items: Picked[]; notSaved: NotSaved[] }> {
  const servers = await scopeServers(who.customers);
  const x = expandSelection(sel, servers);
  const wanted = [...x.targets.map((t) => ({ serverId: t.serverId as string | null, server: t.serverName, key: t.key, name: t.name })),
    ...(x.opsx && !who.customers ? [{ serverId: null, server: "OpsX", key: "opsx:self", name: "OpsX itself" }] : [])];
  const items: Picked[] = [];
  const notSaved: NotSaved[] = x.skipped.map((s) => ({ server: s.serverName, item: s.key ?? "everything on it", why: s.why }));
  for (const w of wanted.slice(0, 500)) {
    const p = await one<PkgRow>(
      `SELECT id, name, repo_id, created_at, state, integrity_ok, index, components FROM recovery_packages
       WHERE server_id IS NOT DISTINCT FROM $1 AND target_key = $2 AND deleted_at IS NULL AND repo_id IS NOT NULL
       ORDER BY (state = 'complete' AND integrity_ok IS TRUE) DESC, created_at DESC LIMIT 1`, [w.serverId, w.key]);
    if (!p) { notSaved.push({ server: w.server, item: w.name, why: "not saved yet" }); continue; }
    if (w.serverId) {
      const a = await agentOf(w.serverId);
      if (a && !a.downloadRoles.includes(who.role)) { notSaved.push({ server: w.server, item: w.name, why: "your role may not read this server's backups" }); continue; }
    }
    const missing = p.components.flatMap((c) => (c.completeness?.checks ?? []).filter((k) => !k.ok).map((k) => `${k.name}: ${k.detail}`));
    items.push({ serverId: w.serverId, server: w.server, key: w.key, name: w.name, pkg: p, missing });
  }
  // Secrets inside what is selected that its backups left out (splunk.secret, keys…): named, so a retrieval never looks
  // more complete than it is.
  for (const sid of new Set(items.map((i) => i.serverId).filter((v): v is string => !!v))) {
    const mine = items.filter((i) => i.serverId === sid);
    const inv = (await one<{ inventory: { secrets?: Array<{ path: string; why?: string }> } | null }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [sid]))?.inventory;
    const kept = new Set((await query<{ p: string }>(
      "SELECT jsonb_array_elements_text(COALESCE(j.options->'secrets', '[]')) AS p FROM recovery_packages p JOIN recovery_jobs j ON j.id = p.job_id WHERE p.id = ANY($1::uuid[])",
      [mine.map((i) => i.pkg.id)])).map((r) => r.p));
    const roots = mine.flatMap((i) => (i.pkg.index.files ?? []).flatMap((f) => f.paths ?? []));
    for (const s of inv?.secrets ?? [])
      if (!kept.has(s.path) && roots.some((r) => s.path === r || s.path.startsWith(r.endsWith("/") ? r : `${r}/`)))
        notSaved.push({ server: mine[0]!.server, item: `secret ${s.path}`, why: `left out of its backups (included only when a SOC lead or admin includes secrets): ${s.why ?? "sensitive"}` });
  }
  return { items, notSaved };
}
