import { audit } from "../audit";
import { one, query } from "../db";
import { agentOf, runAgent, type RecoveryAgent } from "./channel";
import { targetsOf } from "./planner";
import { assembleInventory, briefOf, MAX_INVENTORY_PAGES, RecoveryError, type InventoryPage } from "./protocol";

// Discovery (ADR-0016, ADR-0026 §1): the agent lists and measures; OpsX fetches the inventory in pages and checks its
// SHA-256. It runs when someone asks and on its own (continuous discovery): every server with an agent is discovered
// again after OPSX_DISCOVERY_HOURS (default 24), one at a time. What appeared or disappeared since the last discovery
// is recorded; policies with a wider scope take new eligible targets at their next run.

type Actor = Parameters<typeof audit>[0];
const SYSTEM = { system: "discovery" } as const;
const EVERY_H = Math.max(1, Math.min(720, Number(process.env.OPSX_DISCOVERY_HOURS ?? 24) || 24));

/** Target keys added and removed between two inventories (for the change log and "new since last discovery"). */
export function targetChanges(before: Record<string, unknown> | null, after: Record<string, unknown>): { added: string[]; removed: string[] } {
  const a = new Set(before ? targetsOf(before).map((t) => t.key) : []);
  const b = new Set(targetsOf(after).map((t) => t.key));
  return { added: [...b].filter((k) => !a.has(k)).sort(), removed: [...a].filter((k) => !b.has(k)).sort() };
}

export async function runDiscovery(a: RecoveryAgent, actor: Actor, ip?: string): Promise<void> {
  const t0 = Date.now();
  try {
    const s = await runAgent(a, "discover", {}, 295_000);
    if (s.opsx_recover !== 1) throw new RecoveryError("bad_answer", "The channel answered, but not as the OpsX recovery agent.");
    const ref = s.inventory as { sha256?: string; pages?: number } | undefined;
    const n = Number(ref?.pages ?? 0);
    if (!ref?.sha256 || !Number.isInteger(n) || n < 1 || n > MAX_INVENTORY_PAGES) throw new RecoveryError("bad_answer", "The discovery reported no usable inventory.");
    const pages: InventoryPage[] = [];
    for (let i = 0; i < n; i++) pages.push((await runAgent(a, "inventory", { page: i, sha256: ref.sha256 }, 60_000)) as unknown as InventoryPage);
    const inv = assembleInventory(pages, ref.sha256);
    const before = await one<{ inventory: Record<string, unknown> | null }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [a.serverId]);
    const changes = targetChanges(before?.inventory ?? null, inv);
    await query(
      `UPDATE recovery_agents SET discovery_state = 'done', discovered_at = NOW(), discovery_error = NULL, summary = $2, inventory = $3, inventory_sha256 = $4,
         changes = $5 WHERE server_id = $1`,
      [a.serverId, JSON.stringify(s), JSON.stringify(inv), ref.sha256, JSON.stringify({ ...changes, at: new Date().toISOString(), first: !before?.inventory })],
    );
    const b = briefOf(s);
    await audit(actor, "recovery.discovery.done", { type: "server", id: a.serverId },
      { server: a.serverName, seconds: Math.round((Date.now() - t0) / 1000), apps: b?.apps.map((x) => x.name), unreadable: b?.unreadable, pages: n,
        added: changes.added.slice(0, 30), removed: changes.removed.slice(0, 30) }, ip);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await query("UPDATE recovery_agents SET discovery_state = 'failed', discovery_error = $2 WHERE server_id = $1", [a.serverId, msg]).catch(() => undefined);
    await audit(actor, "recovery.discovery.failed", { type: "server", id: a.serverId }, { server: a.serverName, error: msg }, ip).catch(() => undefined);
  }
}

/** Claims a server's discovery (false when one runs already). */
export async function claimDiscovery(serverId: string, by: string | null): Promise<boolean> {
  return !!(await one(
    `UPDATE recovery_agents SET discovery_state = 'running', discovery_started_at = NOW(), discovery_started_by = $2, discovery_error = NULL
     WHERE server_id = $1 AND (discovery_state <> 'running' OR discovery_started_at < NOW() - INTERVAL '10 minutes') RETURNING server_id`, [serverId, by]));
}

let running = false;
/** The worker: the server whose discovery is oldest (or never ran), when due. One at a time. */
export async function discoverDue(): Promise<void> {
  if (running) return;
  const due = await one<{ server_id: string }>(
    `SELECT a.server_id FROM recovery_agents a JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL
     WHERE a.enabled AND a.agent_info IS NOT NULL AND (a.discovered_at IS NULL OR a.discovered_at < NOW() - make_interval(hours => $1))
       AND (a.discovery_state <> 'running' OR a.discovery_started_at < NOW() - INTERVAL '10 minutes')
       AND (a.discovery_state <> 'failed' OR a.discovery_started_at < NOW() - INTERVAL '6 hours')
     ORDER BY a.discovered_at NULLS FIRST LIMIT 1`, [EVERY_H]);
  if (!due) return;
  const a = await agentOf(due.server_id);
  if (!a || !(await claimDiscovery(a.serverId, null))) return;
  running = true;
  try {
    await runDiscovery(a, SYSTEM);
  } finally {
    running = false;
  }
}
