// Environment manifest (ADR-0026 §9): everything a move to another provider needs, in one document. It references the
// backups that hold each part by repository and snapshot (no data is copied again), describes servers, disks, network
// and cloud resources as reference, lists what isn't included and why, and gives per-part restore steps. Pure: the
// caller passes the facts. OpsX prepares; engineers move and restore.

import type { Resource } from "./resources";

type Obj = Record<string, unknown>;
const arr = <T = Obj>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const gib = (b: number | null) => (b == null ? "?" : `${(b / 1024 ** 3).toFixed(1)} GiB`);

export interface ManifestInput {
  at: string;
  destination: string | null;
  scopeLabel: string;
  servers: Array<{ id: string; name: string; customer: string | null; inventory: Obj | null; discoveredAt: string | null }>;
  resources: Resource[];
  /** Newest usable backup per server target: its repository folder and snapshots. */
  backups: Array<{ serverId: string | null; target: string; packageId: string; name: string; at: string; complete: boolean; verified: boolean | null;
    repository: string; files: Array<{ name: string; snapshot: string; bytes: number; sha256: string }>; restore: Obj[] }>;
  cloud: Array<{ type: string; id: string; name: string | null; region: string; state: string | null; config: Obj }>;
  opsx: { installationId: string; lastBackupAt: string | null; repository: string | null };
  storage: { bucket: string; region: string } | null;
}

const DESTINATIONS: Record<string, string[]> = {
  "aws": ["Same OS family recommended; arm64 vs x86_64 decides which application builds and images work.", "Recreate security groups and IAM roles from the reference below (least privilege)."],
  "azure": ["Map security groups to Network Security Groups and IAM roles to managed identities by hand (reference below).", "Azure VMs: check the architecture of each image (most are x86_64)."],
  "gcp": ["Map security groups to VPC firewall rules and IAM roles to service accounts by hand (reference below)."],
  "on-premises": ["Plan disks from the sizes below; network rules from the firewall facts; no cloud roles exist there (use local accounts)."],
  "other": ["Check each requirement below against the destination."],
};

export function buildManifest(m: ManifestInput): { body: ManifestBody; markdown: string } {
  const body = manifestBody(m);
  return { body, markdown: toMarkdown(body) };
}

export type ManifestBody = ReturnType<typeof manifestBody>;

function manifestBody(m: ManifestInput) {
  const byServer = (id: string) => m.resources.filter((r) => r.serverId === id);
  const backupOf = (serverId: string | null, target: string | null) => (target ? m.backups.find((b) => b.serverId === serverId && b.target === target) ?? null : null);
  const servers = m.servers.map((s) => {
    const inv = s.inventory ?? {};
    const host = (inv.host ?? {}) as Obj;
    const os = (host.os ?? {}) as Obj;
    const rs = byServer(s.id);
    const parts = rs.filter((r) => !["server", "disk", "secret", "image", "index"].includes(r.kind));
    return {
      id: s.id, name: s.name, customer: s.customer, discoveredAt: s.discoveredAt,
      host: { os: str(os.pretty), family: str(os.family), kernel: str(host.kernel), arch: str(host.arch), cpus: num(host.cpus), memoryBytes: num(host.memoryBytes),
        timezone: str(host.timezone), provider: ((host.provider ?? {}) as Obj).name ?? null, virtualization: str(host.virtualization) },
      disks: arr(inv.mounts).map((d) => ({ mount: d.target, fstype: d.fstype, sizeBytes: d.sizeBytes, usedBytes: d.usedBytes, network: d.network })),
      network: { listening: arr(inv.listening).map((l) => ({ proto: l.proto, address: l.address, port: l.port, process: l.process })), firewall: arr(inv.firewall) },
      packages: inv.packages ? { manager: (inv.packages as Obj).manager, count: (inv.packages as Obj).count } : null,
      users: arr(inv.users).map((u) => ({ name: u.name, uid: u.uid, groups: u.groups })),
      parts: parts.map((r) => {
        const b = backupOf(s.id, r.target);
        return {
          resource: r.id, kind: r.kind, name: r.name, version: r.version, recognized: r.recognized, bytes: r.bytes, paths: r.paths, dependsOn: r.dependsOn,
          protection: r.protection.state, why: r.protection.why, method: r.method, needs: r.migration.needs, limitations: r.limitations,
          backup: b ? { package: b.name, at: b.at, complete: b.complete, verified: b.verified, repository: b.repository, snapshots: b.files.map((f) => ({ file: f.name, snapshot: f.snapshot, bytes: f.bytes, sha256: f.sha256 })) } : null,
        };
      }),
      excluded: [...rs.filter((r) => r.kind === "secret").map((r) => ({ what: r.paths.config[0], why: r.protection.why })),
        ...arr<{ path: string; why: string }>(inv.notPortable).map((n) => ({ what: n.path, why: `not portable: ${n.why}` }))],
    };
  });
  const unsupported = m.resources.filter((r) => ["not_backupable", "unprotected", "failed", "partial"].includes(r.protection.state) && r.kind !== "secret")
    .map((r) => ({ server: r.serverName, resource: r.name, state: r.protection.state, why: r.protection.why }));
  const archs = [...new Set(servers.map((s) => s.host.arch).filter(Boolean))];
  const families = [...new Set(servers.map((s) => s.host.family).filter(Boolean))];
  const dest = (m.destination ?? "other").toLowerCase();
  const requirements = [
    ...(DESTINATIONS[dest] ?? DESTINATIONS.other),
    `Architectures in use: ${archs.join(", ") || "unknown"}. OS families: ${families.join(", ") || "unknown"}.`,
    `Disk space: at least ${gib(servers.reduce((t, s) => t + s.disks.reduce((u, d) => u + (num(d.usedBytes) ?? 0), 0), 0))} used today across ${servers.length} server(s).`,
    "Restic 0.19 (or newer) and the recovery key on the machine doing the restore; read access to the backup bucket (retrieval command or your own role).",
    ...[...new Set(m.resources.flatMap((r) => r.migration.needs))].slice(0, 40),
  ];
  const body = {
    format: "opsx-environment-manifest/1", generatedAt: m.at, scope: m.scopeLabel, destination: m.destination,
    storage: m.storage ? { ...m.storage, layout: "repos/<customer>/<server>/<target>/ (Restic), escrow/<customer>/<server>/<target>.age (repository passwords for the recovery keys)" } : null,
    opsx: m.opsx,
    totals: { servers: servers.length, resources: m.resources.length, protected: m.resources.filter((r) => r.protection.state === "protected").length,
      notReady: unsupported.length, cloudResources: m.cloud.length },
    servers, cloud: m.cloud.map((c) => ({ ...c, config: trimConfig(c.config) })),
    requirements, notIncluded: unsupported,
    instructions: instructions(m.backups),
  };
  return body;
}

/** Cloud settings as reference only (no secrets are collected; long values shortened). */
function trimConfig(c: Obj): Obj {
  const s = JSON.stringify(c ?? {});
  return s.length <= 6000 ? c : { note: "shortened", keys: Object.keys(c ?? {}).slice(0, 60) };
}

function instructions(backups: ManifestInput["backups"]): Array<{ part: string; steps: string[] }> {
  const out: Array<{ part: string; steps: string[] }> = [
    { part: "Before anything", steps: ["Get the recovery key; decrypt each repository's password: age -d -i recovery.key escrow/<…>.age", "export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/<repository> RESTIC_PASSWORD=<password>", "restic snapshots --tag opsx-job=<backup id> lists a backup's files; restic dump <snapshot> /<file> > <file> fetches one."] },
  ];
  const seen = new Set<string>();
  for (const b of backups) for (const r of b.restore) {
    const ad = String(r.adapter ?? "");
    if (seen.has(ad)) continue;
    seen.add(ad);
    const steps: Record<string, string[]> = {
      splunk: ["Install the same Splunk version and stop it.", "Extract the tar files into / (they hold absolute paths under SPLUNK_HOME and the index folders); keep ownership (tar --same-owner).", "If an embedded PostgreSQL dump exists, start Splunk once, then load it with Splunk's own psql.", "Start Splunk; it repairs hot buckets at start (splunk fsck repair if it reports problems)."],
      postgresql: ["Install the same or a newer PostgreSQL major version.", "Load the globals (psql -f globals.sql), then each database: pg_restore --create -d postgres <db>.dump"],
      mysql: ["Install the same or a newer MySQL/MariaDB.", "mysql < dump.sql (as root)."],
      docker: ["Install Docker and Compose.", "Restore the compose folders, then each volume tar into a new volume (docker volume create; tar -x into its mountpoint) and the mounted folders to their paths.", "docker load < image.tar for local images; registry images are pulled by digest.", "docker compose up -d in each project folder."],
      files: ["Extract the tar into / (absolute paths); check owners and permissions."],
      linux: ["Compare with the destination's /etc and merge only what is missing (users, units, cron); never overwrite network or disk settings."],
      opsx: ["Follow docs/operations/recovery.md › Rebuild OpsX."],
      wazuh: ["Install the same Wazuh version; extract configuration and keys; restore the indexer from its own snapshot."],
    };
    if (steps[ad]) out.push({ part: ad, steps: steps[ad] });
  }
  return out;
}

function toMarkdown(b: ManifestBody): string {
  const L: string[] = [`# Environment manifest — ${b.scope}`, "", `Generated ${b.generatedAt} by OpsX. Destination: ${b.destination ?? "not set"}.`,
    "OpsX prepared this; nothing was moved or restored. Backups are referenced by snapshot, not copied.", "",
    `**${b.totals.servers} server(s), ${b.totals.resources} resource(s); ${b.totals.protected} protected; ${b.totals.notReady} not ready (listed at the end).**`, "", "## Requirements", ...b.requirements.map((r) => `- ${r}`), ""];
  for (const s of b.servers) {
    L.push(`## ${s.name}${s.customer ? ` (${s.customer})` : " (no customer)"}`, "", `${s.host.os ?? "?"} · ${s.host.arch ?? "?"} · ${s.host.cpus ?? "?"} CPU · ${gib(s.host.memoryBytes)} memory · provider ${String(s.host.provider ?? "?")}`, "");
    L.push("| Part | Kind | Protection | Backup | Needs |", "|---|---|---|---|---|");
    for (const p of s.parts) L.push(`| ${p.name} | ${p.kind} | ${p.protection} | ${p.backup ? `${p.backup.package} (${p.backup.snapshots.length} snapshot(s))` : "—"} | ${p.needs.join("; ") || "—"} |`);
    L.push("", "Disks: " + (s.disks.map((d) => `${String(d.mount)} ${String(d.fstype)} ${gib(num(d.usedBytes))} used of ${gib(num(d.sizeBytes))}`).join(" · ") || "—"));
    L.push("Listening: " + (s.network.listening.map((l) => `${String(l.port)}/${String(l.proto)} ${String(l.process ?? "")}`).join(", ") || "—"));
    if (s.excluded.length) L.push("", "Not included:", ...s.excluded.map((e) => `- ${String(e.what)}: ${e.why}`));
    L.push("");
  }
  if (b.cloud.length) {
    L.push("## Cloud resources (reference)", "");
    for (const c of b.cloud) L.push(`- ${c.type} ${c.id}${c.name ? ` (${c.name})` : ""} · ${c.region} · ${c.state ?? ""}`);
    L.push("");
  }
  L.push("## Not ready", ...(b.notIncluded.length ? b.notIncluded.map((u) => `- ${u.server} · ${u.resource}: ${u.state} — ${u.why}`) : ["- nothing"]), "");
  L.push("## Restore steps", ...b.instructions.flatMap((i) => [`### ${i.part}`, ...i.steps.map((x) => `1. ${x}`), ""]));
  return L.join("\n");
}
