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
  adapter: "linux" | "files" | "postgresql" | "mysql" | "docker" | "splunk" | "opsx" | "wazuh";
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
/** Host paths mounted into containers that are system plumbing, not data (the Docker socket, the clock, kernel files). */
const SYSTEM_BIND = /^\/(proc|sys|dev|run|var\/run)(\/|$)|^\/etc\/(localtime|timezone|hosts|resolv\.conf|hostname|machine-id)$/;
export const bindsOf = (containers: Obj[]) =>
  [...new Set(containers.flatMap((c) => arr(c.mounts).filter((m) => m.type === "bind").map((m) => String(m.source ?? ""))))].filter((p) => isPath(p) && p !== "/" && !SYSTEM_BIND.test(p)).sort();
/** The recovery agent's own home, state and settings: OpsX's plumbing, never offered as data to back up. */
export const OPSX_AGENT = /^\/(home\/opsx-[^/]+|var\/lib\/opsx-recover|var\/lib\/opsx-restore|etc\/opsx|usr\/local\/lib\/opsx|opt\/containerd|var\/snap)(\/|$)|^\/usr\/local\/bin\/opsx-/;
const sizeOf = (inv: Obj, path: string): number | null => num(arr(inv.sizes).find((s) => s.path === path)?.bytes);

/**
 * Everything on one server that can be backed up on its own (a backup target): recognised applications, Docker as a
 * whole, each compose project, each container outside a project, and folders (discovery's candidates, custom services'
 * folders, unrecognised programs' folders). Same keys planExport takes in `apps`.
 */
export function targetsOf(inv: Obj, custom: string[] = []): AppSummary[] {
  const res = appsOf(inv);
  res.push({ key: "system:settings", name: "System settings (systemd units, cron, sysctl, limits)", adapter: "linux", support: "supported", version: null, bytes: num((inv.system as Obj | undefined)?.["/etc"]) });
  const d = (inv.docker ?? null) as Obj | null;
  if (d?.reachable) {
    const containers = arr(d.containers);
    const opsx = new Set(arr(inv.apps).filter((a) => a.adapter === "opsx").map((a) => String(a.project)));
    const volBytes = (cs: Obj[]) => {
      const names = new Set(cs.flatMap((c) => arr(c.mounts).filter((m) => m.type === "volume").map((m) => String(m.name))));
      return arr(d.volumes).filter((v) => names.has(String(v.name))).reduce((m, v) => m + (num(v.bytes) ?? 0), 0);
    };
    for (const p of arr(d.projects).filter((p) => !opsx.has(String(p.name)))) {
      const cs = containers.filter((c) => c.project === p.name);
      res.push({ key: `compose:${String(p.name)}`, name: `Compose project ${String(p.name)} (${arr(p.services).length} service(s))`, adapter: "docker", support: "supported", version: null, bytes: volBytes(cs) });
    }
    for (const c of containers.filter((c) => !c.project))
      res.push({ key: `container:${String(c.name)}`, name: `Container ${String(c.name)} (${String(c.image ?? "?")})`, adapter: "docker", support: "supported", version: null, bytes: volBytes([c]) });
  }
  const claimed = arr(inv.apps).flatMap((a) => arr<{ path: string }>(a.paths).map((p) => p.path));
  const dirs = new Map<string, string>();
  for (const c of arr(inv.candidates)) if (str(c.path)) dirs.set(String(c.path), String(c.why ?? "folder"));
  for (const u of arr(inv.units)) if (str(u.workingDir) && isPath(String(u.workingDir))) dirs.set(String(u.workingDir), `folder of the service ${String(u.unit)}`);
  for (const p of arr(inv.processes)) {
    const cwd = str(p.cwd);
    if (cwd && isPath(cwd) && !["/", "/root"].includes(cwd) && !/^\/(proc|sys|dev|run|tmp)(\/|$)/.test(cwd) && !claimed.some((c) => under(cwd, c))) dirs.set(cwd, dirs.get(cwd) ?? `working folder of ${String(p.name)}`);
  }
  // A discovered folder inside another discovered folder isn't an item of its own: the outer one holds it already (two
  // items would store the same files twice, in two repositories that can't share data).
  for (const p of [...dirs.keys()]) if ([...dirs.keys()].some((o) => o !== p && under(p, o))) dirs.delete(p);
  // Folders and files an engineer added by hand (what discovery can't know about), kept as chosen.
  for (const p of custom) if (isPath(p) && !OPSX_AGENT.test(p)) dirs.set(p, dirs.has(p) ? `${dirs.get(p)!}, added by you` : "added by you");
  for (const [path, why] of dirs) if (!OPSX_AGENT.test(path)) res.push({ key: `dir:${path}`, name: `Folder ${path} (${why})`, adapter: "files", support: "generic", version: null, bytes: sizeOf(inv, path) ?? num(arr(inv.candidates).find((c) => c.path === path)?.bytes) });
  return res;
}

export function planExport(inv: Obj, o: ExportOptions): Preview {
  const apps = arr(inv.apps);
  const docker = (inv.docker ?? null) as Obj | null;
  const secretsFound = arr<{ class: string; path: string; why: string }>(inv.secrets);
  const approved = new Set((o.secrets ?? []).filter(isPath));
  const exclude = new Set((o.exclude ?? []).filter(isPath));
  const warnings: string[] = [];
  const comps: ComponentPlan[] = [];
  const want = o.apps ? new Set(o.apps) : null;
  const folders = [...(o.folders ?? []), ...[...(want ?? [])].filter((k) => k.startsWith("dir:")).map((k) => k.slice(4))];
  const wantCompose = new Set([...(want ?? [])].filter((k) => k.startsWith("compose:")).map((k) => k.slice(8)));
  const wantContainer = new Set([...(want ?? [])].filter((k) => k.startsWith("container:")).map((k) => k.slice(10)));
  // A compose project or a container brings its own databases (dumped, not copied) with it.
  const dbIn = (c: Obj) => wantCompose.has(String(c.project)) || wantContainer.has(String(c.name));
  const chosen = apps.filter((a) => (want ? want.has(appKey(a)) || (!!str(a.container) && ["postgresql", "mysql"].includes(String(a.adapter)) &&
    arr(docker?.containers).some((c) => c.name === a.container && dbIn(c))) : a.support !== "generic"));
  const used = new Set<string>();
  const name = (base: string) => {
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
    used.add(n);
    return n;
  };
  let downtime: string | null = null;
  const type: BackupType = o.backupType && BACKUP_TYPES.includes(o.backupType) ? o.backupType : "complete";

  if (want ? want.has("system:settings") || o.linux === true : o.linux !== false)
    comps.push({
      // Services' settings files outside these folders (an EnvironmentFile such as /etc/environment) go with them.
      name: name("linux"), adapter: "linux", support: "supported",
      paths: [...LINUX_PATHS, ...new Set(arr(inv.units).flatMap((u) => arr<string>(u.environmentFiles)).map((p) => p.replace(/^-/, ""))
        .filter((p) => isPath(p) && !LINUX_PATHS.some((l) => under(p, l))))],
      bytes: num((inv.system as Obj | undefined)?.["/etc"]) ?? null,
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
      // Routine backups include hot buckets (copied live; Splunk repairs a hot bucket at start). Leaving them out makes the
      // backup incomplete; a stopped second pass (two-pass) is a separately approved maintenance option.
      const mode: SplunkMode = o.splunkMode ?? "live";
      const idx = arr(a.indexes).map((i) => ({ name: i.name, disabled: i.disabled === true, homePath: i.homePath, coldPath: i.coldPath, thawedPath: i.thawedPath, home: i.home, cold: i.cold }));
      const hot = num(a.hotBuckets) ?? 0;
      const hotNote = mode === "live-no-hot" && hot ? [`${hot} hot bucket(s) are left out: events since their last roll are missing, so this backup is incomplete.`]
        : mode === "live" && hot ? [`${hot} hot bucket(s) are copied while Splunk writes them (crash-consistent: Splunk repairs them at start; the last seconds may be missing).`] : [];
      // Configuration: $SPLUNK_HOME/etc (apps, searches, dashboards, rules, settings). Data: $SPLUNK_HOME/var plus every
      // index folder outside it (indexes, KV Store files, Splunk's own logs). Complete: all of it, program files included.
      const home = str(a.home);
      if (type !== "complete" && home) {
        const outside = [...new Set(idx.flatMap((i) => [i.homePath, i.coldPath, i.thawedPath]).filter((p): p is string => typeof p === "string" && isPath(p) && !under(p, `${home}/var`)))];
        const scoped = type === "config" ? [`${home}/etc`] : [`${home}/var`, ...outside];
        comps.push({
          name: name("splunk"), adapter: "splunk", support: "supported", paths: scoped, bytes: null, mode, home: a.home, owner: a.owner, scope: type,
          indexes: type === "data" ? idx : [], bundled: type === "data" ? arr(a.bundled) : [],
          restore: { version: a.version }, consistency: mode,
          warnings: [...w, type === "config" ? "Configuration only: indexes and KV Store aren't in this backup." : "Data only: $SPLUNK_HOME/etc (configuration) and Splunk's program files aren't in this backup.",
            ...(type === "data" ? [...hotNote, "KV Store files are copied while Splunk runs (crash-consistent at best)."] : [])],
        });
        continue;
      }
      if (a.clusterMode) warnings.push(`${a.name} is a clustered indexer (${a.clusterMode}): out of scope; it is captured as files only.`);
      if (mode === "two-pass") downtime = `${a.name} stops for the second pass (hot buckets and changes since the first pass): a few minutes. You stop and start it through Splunk › Control, each with its own approval.`;
      comps.push({
        name: name("splunk"), adapter: "splunk", support: "supported", paths, bytes: num(a.bytes), mode, home: a.home, owner: a.owner,
        indexes: idx, bundled: arr(a.bundled), restore: { version: a.version }, consistency: mode, warnings: [...w, ...hotNote],
      });
    } else if (ad === "mysql") {
      comps.push({ name: name(str(a.container) ? `mysql-${slug(String(a.container))}` : "mysql"), adapter: "mysql", support: "supported", paths: [], bytes: num(a.bytes),
        container: a.container ?? null, socket: a.socket ?? null, version: a.version ?? null, dataDir: a.dataDir ?? null, consistency: "application (mysqldump)", warnings: w });
      if (str(a.container)) pgContainers.add(String(a.container));
      else if (!a.running) warnings.push(`${a.name} isn't running, so it can't be dumped: start it or leave it out.`);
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
  const allDocker = !want || want.has("docker:docker");
  if (docker?.reachable && (allDocker || wantCompose.size || wantContainer.size)) {
    const containers = arr(docker.containers).filter((c) => allDocker || wantCompose.has(String(c.project)) || wantContainer.has(String(c.name)));
    const projects = arr(docker.projects).filter((p) => !opsxProjects.has(String(p.name)) && (allDocker || wantCompose.has(String(p.name))));
    const skipVol = new Set(containers.filter((c) => pgContainers.has(String(c.name)) || opsxProjects.has(String(c.project))).flatMap((c) => arr(c.mounts).filter((m) => m.type === "volume").map((m) => String(m.name))));
    const used = new Set(containers.flatMap((c) => arr(c.mounts).filter((m) => m.type === "volume").map((m) => String(m.name))));
    const vols = arr(docker.volumes).filter((v) => str(v.mountpoint) && !skipVol.has(String(v.name)) && !opsxProjects.has(String(v.project)) && (allDocker || used.has(String(v.name))));
    const images = arr(docker.images).filter((im) => containers.some((c) => c.imageId === im.id && !opsxProjects.has(String(c.project))));
    const binds = type === "config" ? [] : bindsOf(containers.filter((c) => !opsxProjects.has(String(c.project)) && !pgContainers.has(String(c.name))));
    if (projects.length || vols.length || images.length || binds.length) {
      comps.push({
        name: name(allDocker ? "docker" : `docker-${slug([...wantCompose, ...wantContainer].join("-"))}`), adapter: "docker", support: "supported",
        paths: projects.map((p) => str(p.workingDir)).filter((p): p is string => !!p && isPath(p)),
        bytes: vols.reduce((m, v) => m + (num(v.bytes) ?? 0), 0) + images.filter((i) => !arr(i.digests).length).reduce((m, i) => m + (num(i.sizeBytes) ?? 0), 0) +
          binds.reduce((m, b) => m + (sizeOf(inv, b) ?? 0), 0),
        projects: projects.map((p) => ({ name: p.name, workingDir: p.workingDir, configFiles: p.configFiles, services: p.services })),
        containers: containers.map((c) => ({ name: c.name, image: c.image, project: c.project ?? null, service: c.service ?? null, restart: c.restart ?? null,
          mounts: arr(c.mounts).map((m) => ({ type: m.type, name: m.name ?? null, source: m.type === "bind" ? m.source : null, target: m.target })) })),
        volumes: type === "config" ? [] : vols.map((v) => ({ name: v.name, mountpoint: v.mountpoint })),
        binds,
        localImages: type === "config" ? [] : images.filter((i) => !arr(i.digests).length).map((i) => ({ id: i.id, tags: i.tags })),
        registryImages: images.filter((i) => arr(i.digests).length).map((i) => ({ id: i.id, tags: i.tags, digests: i.digests })),
        consistency: "live (volumes and mounted folders copied while containers run: crash-consistent at best)",
        warnings: [...(skipVol.size ? [`${skipVol.size} volume(s) of databases are captured with the database's own dump instead.`] : []),
          ...(binds.length ? [`${binds.length} host folder(s) mounted into the containers are copied too.`] : [])],
      });
    }
  }

  const candidates = arr(inv.candidates);
  // Applications and compose projects inside a folder are saved as their own items (databases dumped, not copied):
  // left out of the folder's backup, and said so.
  const ownLeft = new Set<string>();
  const ownItems = [...apps.flatMap((a) => arr<{ path: string }>(a.paths).map((p) => p.path)), ...arr(docker?.projects).map((p) => str(p.workingDir))]
    .filter((p): p is string => !!p && isPath(p) && !chosen.some((a) => arr<{ path: string }>(a.paths).some((x) => x.path === p)));
  for (const f of folders.filter(isPath)) {
    const c = candidates.find((x) => x.path === f);
    const inner = [...new Set(ownItems.filter((p) => p !== f && under(p, f) && !folders.includes(p)))];
    for (const p of inner) { exclude.add(p); ownLeft.add(p); }
    comps.push({ name: name(`files-${slug(f)}`), adapter: "files", support: "generic", paths: [f], bytes: num(c?.bytes) ?? sizeOf(inv, f), consistency: "live (crash-consistent at best)",
      warnings: ["Files only: restore not verified for the application inside.", ...(inner.length ? [`Left out here, saved as their own items: ${inner.slice(0, 5).join(", ")}${inner.length > 5 ? "…" : ""}.`] : [])] });
  }

  // Secrets: excluded unless approved one by one.
  const secrets = secretsFound.map((s) => ({ ...s, included: approved.has(s.path) }));
  for (const s of secrets) if (!s.included) exclude.add(s.path);
  const exclusions = [
    ...[...exclude].map((p) => ({ path: p, why: secrets.find((s) => s.path === p && !s.included) ? "secret, not approved for the package"
      : ownLeft.has(p) ? "saved as its own item (an application or compose project)" : "left out by choice" })),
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
  if (comps.some((c) => c.adapter === "mysql")) notes.push("MySQL/MariaDB: install the same or a newer version of the same product first, then load the dump.");
  if (comps.some((c) => c.adapter === "docker")) notes.push("Docker: install Docker and Compose; registry images are pulled again by digest, local images loaded from the backup.");
  if (comps.some((c) => c.adapter === "wazuh")) notes.push("Wazuh: install the same Wazuh version first; the indexer's data needs its own snapshot.");
  if (!comps.length) warnings.push("Nothing is selected.");
  return {
    components: comps, exclusions, secrets, notPortable: arr(inv.notPortable), estimateBytes, sizePartial, downtime, risk, riskWhy, warnings,
    compatibility: { arch: str(host.arch), os: str(os.pretty), family: str(os.family), needFreeBytes: Math.ceil(estimateBytes * 1.1), notes },
    partBytes: Math.min(4096, Math.max(16, Math.round(o.partMiB ?? 1024))) * 1024 * 1024,
    rateBytes: Math.max(0, Math.round(o.rateMiB ?? 50)) * 1024 * 1024,
    backupType: type,
    application: o.apps?.length === 1 && !o.folders?.length ? (targetsOf(inv, customOf(o.apps[0]!)).find((a) => a.key === o.apps![0]) ?? null) : null,
  };
}

/** A folder or file an engineer added by hand is its own target (checked against the agent's scope like any other path). */
const customOf = (key: string): string[] => (key.startsWith("dir:") && isPath(key.slice(4)) ? [key.slice(4)] : []);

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
