// Recovery planner (ADR-0016, pure): a server's discovered inventory + the engineer's choices → what an export will do.
// Deterministic and unit-tested; the agent runs exactly the components listed here. No AI anywhere in the decision.

export type SplunkMode = "live-no-hot" | "two-pass" | "live";
export type BackupType = "config" | "data" | "complete";
export const BACKUP_TYPES: BackupType[] = ["config", "data", "complete"];
export interface ExportOptions {
  /** Applications to include, by key (see appKey). Absent = every supported one found. */
  apps?: string[];
  /** Extra folders (discovery's candidates or any path inside the agent's scope). */
  folders?: string[];
  /** System settings and users (merged on restore). Default on. */
  linux?: boolean;
  /** Paths left out on purpose. */
  exclude?: string[];
  /** Secret paths approved for inclusion (each raises the risk to high). */
  secrets?: string[];
  splunkMode?: SplunkMode;
  /** Configuration (settings, apps, rules), data (indexes, volumes) or the complete application. Default complete. */
  backupType?: BackupType;
  partMiB?: number;
  rateMiB?: number;
}

export interface ComponentPlan {
  name: string;
  adapter: "linux" | "files" | "postgresql" | "docker" | "splunk" | "opsx" | "wazuh";
  support: "supported" | "partial" | "generic";
  paths: string[];
  bytes: number | null;
  consistency: string;
  warnings: string[];
  [k: string]: unknown;
}
export interface Preview {
  components: ComponentPlan[];
  exclusions: Array<{ path: string; why: string }>;
  secrets: Array<{ class: string; path: string; why: string; included: boolean }>;
  notPortable: Array<{ path: string; why: string }>;
  estimateBytes: number;
  sizePartial: boolean;
  downtime: string | null;
  risk: "low" | "medium" | "high";
  riskWhy: string[];
  warnings: string[];
  compatibility: { arch: string | null; os: string | null; family: string | null; needFreeBytes: number; notes: string[] };
  partBytes: number;
  rateBytes: number;
  backupType: BackupType;
  /** Set when the plan is one application's backup (apps = [its key]); names the package and the dashboard row. */
  application: AppSummary | null;
}

type Obj = Record<string, unknown>;
const arr = <T = Obj>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "x";
export const LINUX_PATHS = ["/etc/systemd/system", "/etc/cron.d", "/etc/crontab", "/var/spool/cron", "/etc/sysctl.d", "/etc/security/limits.d", "/etc/logrotate.d", "/etc/profile.d", "/etc/default"];

/** One stable key per application in an inventory: "splunk:/opt/splunk", "postgresql:/var/lib/postgresql/16/main", "opsx:deploy". */
export function appKey(a: Obj): string {
  const ad = String(a.adapter ?? "files");
  return `${ad}:${str(a.home) ?? str(a.dataDir) ?? str(a.container) ?? str(a.project) ?? str(a.name) ?? "?"}`;
}

export interface AppSummary { key: string; name: string; adapter: string; support: string; version: string | null; bytes: number | null }

/** The applications a server can back up one by one: each discovered application (one in a container is part of the
 *  Docker application) plus Docker itself when it is reachable. Same keys as appKey, so planExport({apps:[key]}) fits. */
export function appsOf(inv: Obj): AppSummary[] {
  const res: AppSummary[] = arr(inv.apps).filter((a) => a.adapter !== "docker").map((a) => ({
    key: appKey(a), name: String(a.name ?? a.adapter), adapter: String(a.adapter), support: String(a.support ?? "generic"), version: str(a.version), bytes: num(a.bytes),
  }));
  const d = (inv.docker ?? null) as Obj | null;
  if (d?.reachable) res.push({ key: "docker:docker", name: "Docker (compose projects, volumes, images)", adapter: "docker", support: "supported", version: str(d.version), bytes: null });
  return res;
}

const isPath = (p: string) => /^\/[^\0]*$/.test(p) && !p.split("/").includes("..");
const under = (p: string, base: string) => base === "/" || p === base || p.startsWith(base.replace(/\/$/, "") + "/");

export function planExport(inv: Obj, o: ExportOptions): Preview {
  const apps = arr(inv.apps);
  const docker = (inv.docker ?? null) as Obj | null;
  const secretsFound = arr<{ class: string; path: string; why: string }>(inv.secrets);
  const approved = new Set((o.secrets ?? []).filter(isPath));
  const exclude = new Set((o.exclude ?? []).filter(isPath));
  const warnings: string[] = [];
  const comps: ComponentPlan[] = [];
  const want = o.apps ? new Set(o.apps) : null;
  const chosen = apps.filter((a) => (want ? want.has(appKey(a)) : a.support !== "generic"));
  const used = new Set<string>();
  const name = (base: string) => {
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
    used.add(n);
    return n;
  };
  let downtime: string | null = null;
  const type: BackupType = o.backupType && BACKUP_TYPES.includes(o.backupType) ? o.backupType : "complete";

  if (o.linux !== false)
    comps.push({
      name: name("linux"), adapter: "linux", support: "supported", paths: LINUX_PATHS, bytes: num((inv.system as Obj | undefined)?.["/etc"]) ?? null,
      consistency: "live (small, rarely written)", warnings: ["Merged on restore: only files missing on the new server are written; differences are listed."],
      users: [...new Set(chosen.map((a) => str(a.owner)).filter((x): x is string => !!x))],
    });

  const pgContainers = new Set<string>();
  const opsxProjects = new Set<string>();
  for (const a of chosen) {
    const ad = String(a.adapter);
    const paths = arr<{ path: string }>(a.paths).map((p) => p.path).filter(isPath);
    const w = arr<string>(a.warnings).slice(0, 6);
    if (ad === "splunk") {
      const mode: SplunkMode = o.splunkMode ?? "live-no-hot";
      // Configuration: $SPLUNK_HOME/etc (apps, searches, dashboards, rules, settings). Data: $SPLUNK_HOME/var (indexes,
      // KV Store files, Splunk's own logs). Complete: all of it, Splunk's program files included.
      const home = str(a.home);
      if (type !== "complete" && home) {
        const scoped = type === "config" ? [`${home}/etc`] : [`${home}/var`];
        comps.push({
          name: name("splunk"), adapter: "splunk", support: "supported", paths: scoped, bytes: null, mode, home: a.home, owner: a.owner, scope: type,
          indexes: type === "data" ? arr(a.indexes).map((i) => ({ name: i.name, homePath: i.homePath, coldPath: i.coldPath, thawedPath: i.thawedPath, home: i.home, cold: i.cold })) : [],
          restore: { version: a.version }, consistency: mode,
          warnings: [...w, type === "config" ? "Configuration only: indexes and KV Store aren't in this backup." : "Data only: $SPLUNK_HOME/etc (configuration) and Splunk's program files aren't in this backup.",
            ...(type === "data" && mode === "live-no-hot" && num(a.hotBuckets) ? [`${num(a.hotBuckets)} hot bucket(s) are left out: events since their last roll are missing.`] : []),
            ...(type === "data" ? ["KV Store files are copied while Splunk runs (crash-consistent at best)."] : [])],
        });
        continue;
      }
      if (a.clusterMode) warnings.push(`${a.name} is a clustered indexer (${a.clusterMode}): out of scope; it is captured as files only.`);
      const hot = num(a.hotBuckets) ?? 0;
      if (mode === "two-pass") downtime = `${a.name} stops for the second pass (hot buckets and changes since the first pass): a few minutes. You stop and start it through Splunk › Control, each with its own approval.`;
      if (mode === "live-no-hot" && hot) w.push(`${hot} hot bucket(s) are left out: events since their last roll are missing from this package (choose the two-pass method to include them).`);
      if (mode === "live") w.push("Hot buckets are copied while Splunk writes them: crash-consistent at best.");
      comps.push({
        name: name("splunk"), adapter: "splunk", support: "supported", paths, bytes: num(a.bytes), mode, home: a.home, owner: a.owner,
        indexes: arr(a.indexes).map((i) => ({ name: i.name, homePath: i.homePath, coldPath: i.coldPath, thawedPath: i.thawedPath, home: i.home, cold: i.cold })),
        restore: { version: a.version }, consistency: mode, warnings: w,
      });
    } else if (ad === "postgresql") {
      if (str(a.container)) {
        pgContainers.add(String(a.container));
        comps.push({ name: name(`pg-${slug(String(a.container))}`), adapter: "postgresql", support: "supported", paths: [], bytes: null, container: a.container,
          dbUser: "postgres", consistency: "application (pg_dumpall)", warnings: [...w, "Dumped as the database user postgres (the image's default superuser)."] });
      } else {
        const dbs = arr(a.databases).map((d) => String(d.name)).filter((d) => !["postgres", "template0", "template1"].includes(d));
        comps.push({ name: name("postgresql"), adapter: "postgresql", support: "supported", paths: [], bytes: arr(a.databases).reduce((m, d) => m + (num(d.sizeBytes) ?? 0), 0) || null,
          owner: a.owner ?? "postgres", port: a.port ?? null, version: a.version ?? null, databases: dbs, consistency: "application (pg_dump)", warnings: w });
        if (!a.running) warnings.push(`${a.name} isn't running, so it can't be dumped: start it or leave it out.`);
      }
    } else if (ad === "opsx") {
      const deploy = str(a.deployDir);
      if (!deploy) continue;
      opsxProjects.add(String(a.project));
      const env = `${deploy}/.env`;
      const envIncluded = approved.has(env);
      if (!envIncluded) exclude.add(env);
      const db = arr(docker?.containers).find((c) => c.project === a.project && c.service === "db");
      comps.push({ name: name("opsx"), adapter: "opsx", support: "supported", paths: [deploy], bytes: num(a.bytes), dbContainer: db ? db.name : null, envIncluded,
        consistency: "application (pg_dump of OpsX's database)", warnings: [...w, ...(db ? [] : ["OpsX's database container wasn't found: only its files are captured."])] });
    } else if (ad === "wazuh") {
      comps.push({ name: name("wazuh"), adapter: "wazuh", support: "partial", paths, bytes: num(a.bytes), consistency: "live (configuration and logs)", warnings: w,
        restore: { version: a.version } });
    } else if (ad === "docker") {
      w.push("Captured through the Docker component below (its volumes).");
    }
    if (type !== "complete" && ad !== "splunk") warnings.push(`${String(a.name)}: no separate ${type === "config" ? "configuration" : "data"} backup for this kind of application; the complete one is made.`);
  }

  // Docker: compose folders, named volumes (not those of databases dumped above, nor OpsX's), local images by save,
  // registry images by digest (pulled again on restore).
  if (docker?.reachable && (!want || want.has("docker:docker"))) {
    const containers = arr(docker.containers);
    const projects = arr(docker.projects).filter((p) => !opsxProjects.has(String(p.name)));
    const skipVol = new Set(containers.filter((c) => pgContainers.has(String(c.name)) || opsxProjects.has(String(c.project))).flatMap((c) => arr(c.mounts).filter((m) => m.type === "volume").map((m) => String(m.name))));
    const vols = arr(docker.volumes).filter((v) => str(v.mountpoint) && !skipVol.has(String(v.name)) && !opsxProjects.has(String(v.project)));
    const images = arr(docker.images).filter((im) => containers.some((c) => c.imageId === im.id && !opsxProjects.has(String(c.project))));
    if (projects.length || vols.length || images.length) {
      comps.push({
        name: name("docker"), adapter: "docker", support: "supported",
        paths: projects.map((p) => str(p.workingDir)).filter((p): p is string => !!p && isPath(p)),
        bytes: vols.reduce((m, v) => m + (num(v.bytes) ?? 0), 0) + images.filter((i) => !arr(i.digests).length).reduce((m, i) => m + (num(i.sizeBytes) ?? 0), 0),
        projects: projects.map((p) => ({ name: p.name, workingDir: p.workingDir, configFiles: p.configFiles, services: p.services })),
        volumes: type === "config" ? [] : vols.map((v) => ({ name: v.name, mountpoint: v.mountpoint })),
        localImages: type === "config" ? [] : images.filter((i) => !arr(i.digests).length).map((i) => ({ id: i.id, tags: i.tags })),
        registryImages: images.filter((i) => arr(i.digests).length).map((i) => ({ id: i.id, tags: i.tags, digests: i.digests })),
        consistency: "live (volumes copied while containers run: crash-consistent at best)",
        warnings: skipVol.size ? [`${skipVol.size} volume(s) of databases are captured with the database's own dump instead.`] : [],
      });
    }
  }

  const candidates = arr(inv.candidates);
  for (const f of (o.folders ?? []).filter(isPath)) {
    const c = candidates.find((x) => x.path === f);
    comps.push({ name: name(`files-${slug(f)}`), adapter: "files", support: "generic", paths: [f], bytes: num(c?.bytes), consistency: "live (crash-consistent at best)",
      warnings: ["Files only: restore not verified for the application inside."] });
  }

  // Secrets: excluded unless approved one by one.
  const secrets = secretsFound.map((s) => ({ ...s, included: approved.has(s.path) }));
  for (const s of secrets) if (!s.included) exclude.add(s.path);
  const exclusions = [
    ...[...exclude].map((p) => ({ path: p, why: secrets.find((s) => s.path === p && !s.included) ? "secret, not approved for the package" : "left out by choice" })),
    ...arr<{ path: string; why: string }>(inv.notPortable).map((n) => ({ path: n.path, why: `not portable: ${n.why}` })),
  ];
  const estimateBytes = comps.reduce((m, c) => m + (c.bytes ?? 0), 0);
  const sizePartial = comps.some((c) => c.bytes == null) || apps.some((a) => a.sizePartial);
  const riskWhy: string[] = [];
  if (secrets.some((s) => s.included)) riskWhy.push("secrets are included");
  if (downtime) riskWhy.push("a service stops during the export");
  const live = comps.filter((c) => /live/.test(c.consistency) && c.adapter !== "linux");
  if (!riskWhy.length && live.length) riskWhy.push(`${live.map((c) => c.name).join(", ")} copied while running (crash-consistent)`);
  const risk = secrets.some((s) => s.included) || downtime ? "high" : live.length ? "medium" : "low";
  const host = (inv.host ?? {}) as Obj;
  const os = (host.os ?? {}) as Obj;
  const notes = [`The new server needs ${String(host.arch ?? "the same architecture")} for application binaries (Splunk, Docker images).`];
  if (comps.some((c) => c.adapter === "splunk")) notes.push("Splunk: the same Splunk version is restored; check your licence terms for the new server.");
  if (comps.some((c) => c.adapter === "postgresql" && !c.container)) notes.push("PostgreSQL: the same or a newer major version must be installed first.");
  if (comps.some((c) => c.adapter === "wazuh")) notes.push("Wazuh: install the same Wazuh version first; the indexer's data needs its own snapshot.");
  if (!comps.length) warnings.push("Nothing is selected.");
  return {
    components: comps, exclusions, secrets, notPortable: arr(inv.notPortable), estimateBytes, sizePartial, downtime, risk, riskWhy, warnings,
    compatibility: { arch: str(host.arch), os: str(os.pretty), family: str(os.family), needFreeBytes: Math.ceil(estimateBytes * 1.1), notes },
    partBytes: Math.min(4096, Math.max(16, Math.round(o.partMiB ?? 1024))) * 1024 * 1024,
    rateBytes: Math.max(0, Math.round(o.rateMiB ?? 50)) * 1024 * 1024,
    backupType: type,
    application: o.apps?.length === 1 && !o.folders?.length ? (appsOf(inv).find((a) => a.key === o.apps![0]) ?? null) : null,
  };
}

/** Paths in a plan that fall outside the agent's own scope (recovery.conf ROOTS/DENY as last reported by `info`). */
export function outOfScope(p: Preview, scope: { roots?: string[]; deny?: string[] }): string[] {
  const roots = scope.roots?.length ? scope.roots : ["/"];
  const deny = scope.deny ?? [];
  const paths = p.components.flatMap((c) => [...c.paths, ...arr<{ mountpoint: string }>(c.volumes).map((v) => v.mountpoint)]);
  return paths.filter((x) => !roots.some((r) => under(x, r)) || deny.some((d) => under(x, d)));
}

/** Evidence level of an imported or OpsX-run restore report (L2 decrypted, L3 restored, L4 application checks passed). */
export function evidenceLevel(report: Obj): { level: 2 | 3 | 4; summary: "recovered" | "partially_recovered" | "failed" } {
  const summary = report.summary === "recovered" ? "recovered" : report.summary === "partially_recovered" ? "partially_recovered" : "failed";
  const comps = arr(report.components);
  const restored = comps.filter((c) => c.result === "restored" || c.result === "restored_with_warnings");
  const checked = comps.filter((c) => arr(c.checks).length && arr(c.checks).every((x) => x.ok === true));
  if (summary === "recovered" && checked.length === comps.length && comps.length) return { level: 4, summary };
  if (restored.length) return { level: 3, summary };
  return { level: 2, summary };
}
