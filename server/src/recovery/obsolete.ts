// Repositories no longer used (ADR-0026 amendment 3): their item isn't in the server's newest discovery any more (a folder
// now inside another saved folder, an application removed). They are listed with the item that holds their files now.
// An admin may retire one, and only after OpsX has proved, from Restic's own listings, that every file of its newest
// backup is in a newer complete, checked backup of that item. Then its snapshots are forgotten and pruned; the repository
// row stays as history. Nothing here runs by itself.

import { audit } from "../audit";
import { one, query } from "../db";
import { backupStorage, busyRepo, maintainRepo, readerOf, repoOf, scopeOf, upkeepFor, type RepoRow } from "./backup";
import { targetsOf } from "./planner";
import { repoUrl, resticStream, restic, type Creds } from "./s3";
import { open } from "../security/secretbox";

const under = (p: string, base: string) => p === base || p.startsWith(base.replace(/\/$/, "") + "/");

export interface Obsolete { id: string; serverId: string; serverName: string; key: string; lastBackupAt: string | null; s3Bytes: number | null; coveredBy: string | null }

export async function obsoleteRepos(): Promise<Obsolete[]> {
  const rows = await query<RepoRow & { server_name: string; inventory: Record<string, unknown> | null; last: string | null }>(
    `SELECT r.*, s.name AS server_name, a.inventory, (SELECT max(p.created_at) FROM recovery_packages p WHERE p.repo_id = r.id AND p.deleted_at IS NULL) AS last
     FROM backup_repos r JOIN servers s ON s.id = r.server_id LEFT JOIN recovery_agents a ON a.server_id = r.server_id
     WHERE r.retired_at IS NULL AND r.server_id IS NOT NULL ORDER BY s.name, r.app_key`);
  const custom = await query<{ server_id: string; path: string }>("SELECT server_id, path FROM recovery_custom_paths");
  const out: Obsolete[] = [];
  for (const r of rows) {
    if (!r.inventory) continue; // not discovered: unknown, never called obsolete
    const keys = targetsOf(r.inventory, custom.filter((c) => c.server_id === r.server_id).map((c) => c.path)).map((t) => t.key);
    if (keys.includes(r.app_key)) continue;
    const path = r.app_key.startsWith("dir:") ? r.app_key.slice(4) : null;
    const parents = path ? keys.filter((k) => k.startsWith("dir:") && k !== r.app_key && under(path, k.slice(4))) : [];
    out.push({ id: r.id, serverId: r.server_id!, serverName: r.server_name, key: r.app_key, lastBackupAt: r.last, s3Bytes: r.s3_bytes != null ? Number(r.s3_bytes) : null,
      coveredBy: parents.sort((a, b) => b.length - a.length)[0] ?? null });
  }
  return out;
}

/** Every file (path → size) in one snapshot, from Restic's listing (metadata only). */
async function filesOf(snapshot: string, url: string, pw: string, c: Creds, region: string): Promise<Map<string, number>> {
  return new Promise((resolve, reject) => {
    const p = resticStream(["ls", "--json", "--no-lock", snapshot], url, pw, c, region);
    const files = new Map<string, number>();
    let buf = "";
    let err = "";
    const take = (line: string) => {
      try {
        const j = JSON.parse(line) as { type?: string; path?: string; size?: number };
        if (j.type === "file" && j.path) files.set(j.path, j.size ?? 0);
      } catch {
        /* not a node line */
      }
    };
    p.stdout.on("data", (d: Buffer) => { buf += d.toString(); const l = buf.split("\n"); buf = l.pop() ?? ""; l.forEach(take); });
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("close", (code) => { if (buf) take(buf); if (code === 0) resolve(files); else reject(new Error(`Restic couldn't list snapshot ${snapshot}: ${err.trim().slice(-200)}`)); });
  });
}

type Pkg = { id: string; created_at: string; index: { files?: Array<{ name: string; sha256: string | null; snapshot?: string; paths?: string[] }> } };
const folderSnapshot = (p: Pkg | null) => (p?.index.files ?? []).find((f) => f.snapshot && !f.sha256);

/** Retires an obsolete repository once its files are proven to be in a newer backup of the item holding them. */
export async function retireRepo(id: string, by: { id: string; username: string }): Promise<{ retired: boolean; detail: string; missing?: string[] }> {
  const o = (await obsoleteRepos()).find((x) => x.id === id);
  if (!o) return { retired: false, detail: "This repository is still in use, already retired, or its server isn't discovered." };
  if (!o.coveredBy) return { retired: false, detail: "No other item holds these files now: if they are no longer needed, delete this item's backups in History." };
  const st = await backupStorage();
  const r = await repoOf(o.id);
  const parentRepo = await one<RepoRow>("SELECT * FROM backup_repos WHERE server_id = $1 AND app_key = $2", [o.serverId, o.coveredBy]);
  if (!st || !r || !parentRepo) return { retired: false, detail: `${o.coveredBy} has no backup yet: back it up, then try again.` };
  if (await busyRepo(r.id)) return { retired: false, detail: "A backup is writing to this repository: try again when it ends." };
  const mine = await one<Pkg>("SELECT id, created_at, index FROM recovery_packages WHERE repo_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", [r.id]);
  const theirs = await one<Pkg>(
    `SELECT id, created_at, index FROM recovery_packages WHERE repo_id = $1 AND deleted_at IS NULL AND state = 'complete' AND integrity_ok IS TRUE AND created_at > $2
     ORDER BY created_at DESC LIMIT 1`, [parentRepo.id, mine?.created_at ?? "epoch"]);
  if (!theirs) return { retired: false, detail: `${o.coveredBy} has no complete, checked backup newer than this repository's last one: back it up, then try again.` };
  const a = folderSnapshot(mine);
  const b = folderSnapshot(theirs);
  if (mine && !a) return { retired: false, detail: "This repository's newest backup is in an older format (a tar stream) that can't be compared file by file; it is kept." };
  if (!b) return { retired: false, detail: `${o.coveredBy}'s newest backup has no folder snapshot to compare with.` };
  let missing: string[] = [];
  let count = 0;
  if (mine && a) {
    const old = await filesOf(a.snapshot!, repoUrl(st, scopeOf(r)), open(r.password_sealed), await upkeepFor(r, st), st.region);
    const now = await filesOf(b.snapshot!, repoUrl(st, scopeOf(parentRepo)), open(parentRepo.password_sealed), await readerOf(parentRepo, st), st.region);
    count = old.size;
    missing = [...old.keys()].filter((p) => !now.has(p));
  }
  if (missing.length)
    return { retired: false, missing: missing.slice(0, 20), detail: `${missing.length} of ${count} file(s) are only in this repository (deleted from the server since?): it is kept. Delete its backups in History if they are not needed.` };
  // Proven: forget every snapshot, mark its backups deleted (history stays), prune in the background.
  const m = await upkeepFor(r, st);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  const list = await restic(["snapshots", "--json", "--no-lock"], url, pw, m, st.region, 5 * 60_000);
  if (list.code !== 0) return { retired: false, detail: `Restic couldn't list the repository: ${list.err.trim().slice(-200)}` };
  const ids = (JSON.parse(list.out || "[]") as Array<{ id: string }>).map((x) => x.id);
  if (ids.length) {
    const f = await restic(["forget", "--retry-lock", "2m", ...ids], url, pw, m, st.region, 5 * 60_000);
    if (f.code !== 0) return { retired: false, detail: `Restic couldn't forget the snapshots: ${f.err.trim().slice(-200)}` };
  }
  await query("UPDATE recovery_packages SET deleted_at = NOW() WHERE repo_id = $1 AND deleted_at IS NULL", [r.id]);
  await query("UPDATE backup_repos SET forgotten_at = NOW(), retired_at = NOW(), retired_by = $2 WHERE id = $1", [r.id, by.id]);
  await audit(by, "backup.repository.retired", { type: "backup_repo", id: r.id },
    { server: o.serverName, item: o.key, heldBy: o.coveredBy, filesCompared: count, snapshots: ids.length, comparedWith: theirs.id });
  void maintainRepo((await repoOf(r.id))!, st).catch(() => undefined); // prune frees the data; the size is measured again
  return { retired: true, detail: `All ${count} file(s) are in ${o.coveredBy}'s backup of ${theirs.created_at}; ${ids.length} snapshot(s) forgotten, the data is being pruned.` };
}
