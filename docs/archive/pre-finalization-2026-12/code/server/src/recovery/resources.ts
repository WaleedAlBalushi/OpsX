// Environment resources (ADR-0026 §1): every server's discovered inventory turned into one flat list of resources, each
// with what it is, where it runs, what it depends on, where its data and settings are, its size, how it can be backed
// up, whether it is protected (from real backups only) and what a move needs. Pure and unit-tested; no AI. Anything not
// recognised is still listed, with its limits. "Protected" needs a complete, verified backup under an active policy.

import { appKey, bindsOf, OPSX_AGENT, targetsOf } from "./planner";
import { recognise, type Signature } from "./signatures";

type Obj = Record<string, unknown>;
const arr = <T = Obj>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const under = (p: string, base: string) => base === "/" || p === base || p.startsWith(base.replace(/\/$/, "") + "/");

export type ResourceKind = "server" | "disk" | "application" | "database" | "index" | "compose" | "container" | "volume" | "image" | "service" | "program"
  | "directory" | "settings" | "secret" | "opsx";
export type Protection = "protected" | "at_risk" | "partial" | "failed" | "unprotected" | "not_backupable" | "excluded" | "reference";

export interface Resource {
  id: string;
  kind: ResourceKind;
  name: string;
  serverId: string | null;
  serverName: string;
  customer: string | null;
  parent: string | null;
  dependsOn: string[];
  recognized: boolean;
  /** What recognised it: an agent adapter ("splunk") or a signature id. */
  recognizedBy: string | null;
  category: string | null;
  version: string | null;
  paths: { config: string[]; data: string[] };
  bytes: number | null;
  /** The backup target that covers it on its server (planExport's key), or null. */
  target: string | null;
  method: { kind: "dump" | "files" | "image" | "settings" | "maintenance" | "none" | "reference"; consistency: string; safe: boolean };
  protection: { state: Protection; why: string; lastBackupAt: string | null; packageId: string | null; policies: string[] };
  migration: { portable: boolean; needs: string[] };
  limitations: string[];
}

/** What OpsX knows about one target's backups (filled from the database by the caller). */
export interface TargetStatus {
  policies: Array<{ id: string; name: string; everyHours: number | null; active: boolean }>;
  /** Newest backup, whatever its result. */
  last: { id: string; at: string; complete: boolean; verified: boolean | null; checks: Array<{ name: string; ok: boolean; detail: string }> } | null;
  /** Newest backup that is complete and verified. */
  lastGood: { id: string; at: string } | null;
  lastFailure: { at: string; error: string | null } | null;
  running: boolean;
}

export interface ServerFacts { id: string; name: string; customer: string | null; discoveredAt: string | null; agentVersion: string | null }

// Base operating-system daemons: rebuilt by installing the OS, their settings are in /etc (system settings target).
const SYSTEM_DAEMON = /\/(systemd[^/]*|journald|rsyslogd|syslog-ng|cron|crond|atd|sshd|chronyd|ntpd|polkitd|udisksd|multipathd|irqbalance|unattended-upgrade[^/]*|snapd|packagekitd|networkd-dispatcher|dhclient|NetworkManager|ModemManager|accounts-daemon|agetty|auditd|lvmetad|dbus-daemon|dbus-broker|amazon-ssm-agent|ssm-agent-worker|ssm-session-worker|ssm-document-worker|fwupd|acpid|udevadm|systemd-udevd|networkd-dispatcher|google_guest_agent|waagent|walinuxagent|cloud-init|containerd|containerd-shim[^/]*|dockerd|docker-proxy|runc|tuned|firewalld|fail2ban-server|qemu-ga|vmtoolsd|upowerd|thermald|rpcbind|gssproxy|sssd[^/]*)$/;
const STALE_FACTOR = 2;
const DEFAULT_STALE_HOURS = 48;

const short = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Protection from real results only. A target with no backup is unprotected; failed or incomplete ones say so; one
 * complete and verified backup without an active policy is "at risk" (nothing keeps it fresh); too old is "at risk".
 */
export function protectionOf(st: TargetStatus | undefined, now: number, check?: (c: { name: string }) => boolean): Resource["protection"] {
  const policies = (st?.policies ?? []).filter((p) => p.active).map((p) => p.name);
  const base = { lastBackupAt: st?.lastGood?.at ?? null, packageId: st?.lastGood?.id ?? st?.last?.id ?? null, policies };
  if (!st || (!st.last && !st.lastFailure))
    return { ...base, state: "unprotected", why: policies.length ? `Covered by ${policies.join(", ")}; no backup has run yet.` : "No backup and no policy." };
  const lastAt = st.last ? Date.parse(st.last.at) : 0;
  if (st.lastFailure && Date.parse(st.lastFailure.at) > lastAt)
    return { ...base, state: "failed", why: `The last backup failed: ${short(st.lastFailure.error ?? "no reason recorded")}` };
  // A part (an index, a database inside an application) is judged by its own checks: another part's gap doesn't make
  // it unsaved.
  let good = st.lastGood;
  if (st.last && check) {
    const mine = st.last.checks.filter(check);
    const bad = mine.find((c) => !c.ok);
    if (bad) return { ...base, state: "partial", why: `Not in the last backup: ${short(`${bad.name}: ${bad.detail}`, 200)}` };
    if (mine.length && st.last.verified === true && (!good || Date.parse(st.last.at) > Date.parse(good.at))) good = { id: st.last.id, at: st.last.at };
  }
  if (good && good !== st.lastGood) base.lastBackupAt = good.at;
  if (!good) {
    if (st.last && !st.last.complete) {
      const bad = st.last.checks.find((c) => !c.ok);
      return { ...base, state: "partial", why: `The last backup is incomplete${bad ? `: ${short(`${bad.name}: ${bad.detail}`, 200)}` : "."}` };
    }
    if (st.last && st.last.verified === false) return { ...base, state: "partial", why: "The last backup couldn't be read back intact from S3 (verification failed)." };
    return { ...base, state: "partial", why: "The last backup isn't verified yet." };
  }
  const ageH = (now - Date.parse(good.at)) / 3_600_000;
  const every = Math.min(...(st.policies.filter((p) => p.active).map((p) => p.everyHours ?? 24)), Infinity);
  const allowed = Number.isFinite(every) ? every * STALE_FACTOR : DEFAULT_STALE_HOURS;
  if (!policies.length) return { ...base, state: "at_risk", why: `One backup (${Math.round(ageH)} h old), but no active policy keeps it current.` };
  if (ageH > allowed) return { ...base, state: "at_risk", why: `The newest usable backup is ${Math.round(ageH)} h old; the policy expects one every ${every} h.` };
  return { ...base, state: "protected", why: `Complete and verified backup ${Math.round(ageH)} h ago, under ${policies.join(", ")}.` };
}

const ref = (why: string): Resource["protection"] => ({ state: "reference", why, lastBackupAt: null, packageId: null, policies: [] });

/** All resources of one server. `status(key)` gives a target's backup record; `sigs` is the signature catalog. */
export function resourcesOf(srv: ServerFacts, inv: Obj, sigs: Signature[], status: (key: string) => TargetStatus | undefined, now = Date.now()): Resource[] {
  const res: Resource[] = [];
  const id = (kind: string, loc: string) => `${srv.id}|${kind}|${loc}`;
  const host = (inv.host ?? {}) as Obj;
  const os = (host.os ?? {}) as Obj;
  const arch = str(host.arch);
  const targets = new Set(targetsOf(inv).map((t) => t.key));
  const base = (r: Partial<Resource> & Pick<Resource, "id" | "kind" | "name">): Resource => ({
    serverId: srv.id, serverName: srv.name, customer: srv.customer, parent: null, dependsOn: [], recognized: true, recognizedBy: null, category: null, version: null,
    paths: { config: [], data: [] }, bytes: null, target: null, method: { kind: "reference", consistency: "", safe: true },
    protection: ref(""), migration: { portable: true, needs: [] }, limitations: [], ...r,
  });
  const prot = (key: string | null, check?: (c: { name: string }) => boolean) => (key ? protectionOf(status(key), now, check) : ref(""));

  // The server itself and its disks: rebuilt on the destination, described in the manifest.
  const serverId = id("server", srv.id);
  const provider = ((host.provider ?? {}) as Obj).name;
  res.push(base({
    id: serverId, kind: "server", name: srv.name, version: str(os.pretty), category: str(provider),
    protection: ref("A server is rebuilt on the destination; its applications and data are protected one by one (below). The manifest describes it."),
    migration: { portable: true, needs: [`${str(os.pretty) ?? "an equivalent Linux"} or a compatible distribution`, `${arch ?? "the same"} architecture for application binaries and images`,
      `${num(host.cpus) ?? "?"} CPU(s), ${num(host.memoryBytes) ? `${Math.round(num(host.memoryBytes)! / 1024 ** 3)} GiB` : "?"} memory`] },
    limitations: arr<{ path: string; why: string }>(inv.notPortable).map((n) => `Not moved: ${n.path} (${n.why})`),
  }));
  for (const m of arr(inv.mounts)) {
    res.push(base({
      id: id("disk", String(m.target)), kind: "disk", name: `${String(m.target)} (${String(m.fstype)})`, parent: serverId, bytes: num(m.usedBytes),
      protection: ref("A disk is recreated on the destination: its used size and type are in the manifest; its data is protected through the resources on it."),
      migration: { portable: true, needs: [`at least ${num(m.usedBytes) ? `${Math.ceil(num(m.usedBytes)! / 1024 ** 3)} GiB` : "the same"} free`] },
      limitations: m.network ? ["A network filesystem: its data lives on another system (back it up there)."] : [],
    }));
  }

  // Applications the agent recognised (Splunk, PostgreSQL, MySQL, Wazuh, OpsX installs) and their parts.
  const appRes = new Map<string, string>();
  for (const a of arr(inv.apps)) {
    if (a.adapter === "docker") continue;
    const key = appKey(a);
    const kind: ResourceKind = ["postgresql", "mysql"].includes(String(a.adapter)) ? "database" : String(a.adapter) === "opsx" ? "opsx" : "application";
    const rid = id(kind, key);
    appRes.set(key, rid);
    const container = str(a.container);
    const covering = container ? coveringContainerTarget(inv, container) : key;
    const paths = arr<{ path: string; role: string }>(a.paths);
    const dump = ["postgresql", "mysql"].includes(String(a.adapter)) || a.adapter === "opsx";
    res.push(base({
      id: rid, kind, name: String(a.name ?? a.adapter), recognizedBy: String(a.adapter), category: kind === "database" ? "database" : "application", version: str(a.version),
      parent: container ? id("container", container) : serverId, bytes: num(a.bytes), target: covering,
      paths: { config: paths.filter((p) => /config/i.test(p.role)).map((p) => p.path), data: paths.filter((p) => !/config/i.test(p.role)).map((p) => p.path) },
      method: { kind: dump ? "dump" : "files", consistency: dump ? "application-consistent (the database's own dump)" : a.adapter === "splunk" ? "warm/cold immutable; hot buckets crash-consistent; configuration live" : "live copy", safe: true },
      protection: prot(covering),
      migration: { portable: true, needs: migrationNeeds(a, arch) },
      limitations: [...arr<string>(a.warnings).slice(0, 5), ...(a.sizePartial ? ["Size partly measured (time limit)."] : [])],
    }));
    for (const i of arr(a.indexes)) {
      const name = String(i.name);
      res.push(base({
        id: id("index", `${key}#${name}`), kind: "index", name: `index ${name}`, parent: rid, recognizedBy: "splunk", category: "data",
        paths: { config: [], data: [i.homePath, i.coldPath].filter((p): p is string => typeof p === "string") }, bytes: num(i.bytes), target: key,
        method: { kind: "files", consistency: "warm/cold buckets immutable; hot buckets copied live", safe: true },
        protection: i.disabled ? ref("Disabled in Splunk: no data on disk.") : prot(key, (c) => c.name.startsWith(`index ${name} (`)),
        limitations: i.disabled ? [`Index ${name} is disabled in Splunk: it has no data on disk, so nothing is missing.`] : [],
      }));
    }
    for (const b of arr(a.bundled)) {
      res.push(base({
        id: id("database", `${key}#bundled-${String(b.name)}`), kind: "database", name: `${String(b.name)} inside ${String(a.name)}`, parent: rid, recognizedBy: "splunk",
        category: "database", version: str(b.version), paths: { config: [], data: [String(b.dataDir)] }, target: key,
        method: { kind: "dump", consistency: "application-consistent (its own pg_dumpall)", safe: true },
        protection: prot(key, (c) => c.name.startsWith(`Splunk's ${String(b.name)}`)),
        limitations: b.binDir ? [] : ["Its pg_dumpall wasn't found at discovery: the dump will fail until discovery finds it."],
      }));
    }
    for (const d of arr(a.databases)) {
      res.push(base({
        id: id("database", `${key}#${String(d.name)}`), kind: "database", name: `database ${String(d.name)}`, parent: rid, recognizedBy: "postgresql", category: "database",
        bytes: num(d.sizeBytes), target: key, method: { kind: "dump", consistency: "application-consistent (pg_dump)", safe: true },
        protection: prot(key, (c) => c.name === `database ${String(d.name)} dumped`),
      }));
    }
  }

  // Docker: compose projects, containers, volumes, images. Containers are recognised from known applications or signatures.
  const d = (inv.docker ?? null) as Obj | null;
  if (d && d.reachable === false)
    res.push(base({ id: id("program", "docker"), kind: "program", name: "Docker (not reachable)", parent: serverId, recognized: true, recognizedBy: "docker",
      method: { kind: "none", consistency: "", safe: false }, protection: { ...ref(""), state: "not_backupable", why: "Docker is installed but the agent couldn't talk to it: containers and volumes can't be listed or backed up." } }));
  if (d?.reachable) {
    const containers = arr(d.containers);
    for (const p of arr(d.projects)) {
      const key = `compose:${String(p.name)}`;
      const isOpsx = arr(inv.apps).some((a) => a.adapter === "opsx" && a.project === p.name);
      res.push(base({
        id: id("compose", String(p.name)), kind: "compose", name: `Compose project ${String(p.name)}`, parent: serverId, recognizedBy: "docker", category: "application",
        paths: { config: [str(p.workingDir)].filter((x): x is string => !!x), data: [] }, target: isOpsx ? null : key,
        dependsOn: containers.filter((c) => c.project === p.name).map((c) => id("container", String(c.name))),
        method: { kind: "files", consistency: "compose files live; volumes and mounted folders crash-consistent; databases inside dumped", safe: true },
        protection: isOpsx ? ref("An OpsX installation: protected by OpsX's own backup (OpsX itself).") : prot(key),
        migration: { portable: true, needs: ["Docker Engine and Docker Compose", `${arch ?? "the same"} architecture for its images`] },
      }));
    }
    for (const c of containers) {
      const name = String(c.name);
      const key = c.project ? `compose:${String(c.project)}` : `container:${name}`;
      const isOpsx = arr(inv.apps).some((a) => a.adapter === "opsx" && a.project === c.project);
      const known = arr(inv.apps).find((a) => a.container === name);
      const sig = known ? null : recognise(sigs, { image: str(c.image) });
      const vols = arr(c.mounts).filter((m) => m.type === "volume").map((m) => String(m.name));
      const binds = bindsOf([c]);
      res.push(base({
        id: id("container", name), kind: "container", name: `Container ${name}${sig ? ` (${sig.name})` : known ? ` (${String(known.name)})` : ""}`,
        parent: c.project ? id("compose", String(c.project)) : serverId, recognized: !!(known || sig), recognizedBy: known ? String(known.adapter) : sig?.id ?? null,
        category: sig?.category ?? (known ? "database" : null), version: str(c.image), target: isOpsx ? null : key,
        paths: { config: [], data: binds }, dependsOn: [...vols.map((v) => id("volume", v)), id("image", String(c.image ?? c.imageId))],
        method: known ? { kind: "dump", consistency: "application-consistent (its database's own dump)", safe: true }
          : sig?.method === "maintenance" ? { kind: "maintenance", consistency: `only with the container stopped: ${sig.notes}`, safe: false }
            : { kind: "files", consistency: sig ? sig.notes : "volumes and mounted folders copied live: crash-consistent at best", safe: !!sig && sig.method !== "none" },
        protection: isOpsx ? ref("Part of OpsX: protected by OpsX's own backup.") : prot(key),
        migration: { portable: true, needs: [`image ${String(c.image ?? "?")} for ${arch ?? "the same"} architecture`] },
        limitations: [
          ...(!known && !sig ? ["Not recognised: OpsX copies its volumes and mounted folders, but can't tell whether a live copy is consistent."] : []),
          ...(sig?.method === "maintenance" ? ["Its data needs the container stopped for a consistent copy (maintenance backup, approved separately)."] : []),
          ...(String(c.state) !== "running" ? [`Container is ${String(c.state)}.`] : []),
        ],
      }));
    }
    const byVol = new Map<string, Obj[]>();
    for (const c of containers) for (const m of arr(c.mounts)) if (m.type === "volume") byVol.set(String(m.name), [...(byVol.get(String(m.name)) ?? []), c]);
    for (const v of arr(d.volumes)) {
      const users = byVol.get(String(v.name)) ?? [];
      const c = users[0];
      const key = c ? (c.project ? `compose:${String(c.project)}` : `container:${String(c.name)}`) : "docker:docker";
      const dbDump = users.some((u) => arr(inv.apps).some((a) => a.container === u.name && ["postgresql", "mysql"].includes(String(a.adapter))));
      const isOpsx = users.some((u) => arr(inv.apps).some((a) => a.adapter === "opsx" && a.project === u.project));
      res.push(base({
        id: id("volume", String(v.name)), kind: "volume", name: `Volume ${String(v.name)}`, parent: c ? id("container", String(c.name)) : serverId, recognizedBy: "docker",
        paths: { config: [], data: [str(v.mountpoint)].filter((x): x is string => !!x) }, bytes: num(v.bytes), target: isOpsx ? null : key,
        method: dbDump ? { kind: "dump", consistency: "its database is dumped instead of copying the volume", safe: true } : { kind: "files", consistency: "copied live (crash-consistent at best)", safe: true },
        protection: isOpsx ? ref("Part of OpsX: protected by OpsX's own backup.") : prot(key, dbDump ? undefined : (x) => x.name === `volume ${String(v.name)}`),
        limitations: users.length ? [] : ["Not used by any container."],
      }));
    }
    for (const im of arr(d.images)) {
      const local = !arr(im.digests).length;
      res.push(base({
        id: id("image", String(im.id)), kind: "image", name: `Image ${arr<string>(im.tags)[0] ?? String(im.id).slice(7, 19)}`, parent: serverId, recognizedBy: "docker",
        bytes: num(im.sizeBytes), method: local ? { kind: "image", consistency: "saved with docker image save", safe: true } : { kind: "reference", consistency: "pulled again from its registry by digest", safe: true },
        protection: local ? { ...ref(""), state: "reference", why: "A local image: saved inside the backup of the containers that use it." } : ref("From a registry: the manifest records its digest; it is pulled again."),
      }));
    }
  }

  // Programs running directly on the host: recognised by signature, or listed as unrecognised. Never hidden.
  const appHomes = arr(inv.apps).flatMap((a) => [str(a.home), str(a.dataDir), ...arr<{ path: string }>(a.paths).map((p) => p.path)]).filter((x): x is string => !!x);
  for (const p of arr(inv.processes)) {
    const exe = String(p.exe ?? "").replace(/ \(deleted\)$/, "");
    if (!exe || SYSTEM_DAEMON.test(exe) || /\/(timeout|nice|env)$/.test(exe) || /\/usr\/local\/lib\/opsx\/|opsx-recover/.test(`${exe} ${arr<string>(p.argv).join(" ")}`) || appHomes.some((h) => under(exe, h)) || /\/(postgres|postmaster|mysqld|mariadbd|splunkd|wazuh-[a-z]+|ossec-[a-z]+)$/.test(exe)) continue;
    const sig = recognise(sigs, { exe, unit: str(p.unit) });
    const cwd = str(p.cwd);
    const dirKey = cwd && targets.has(`dir:${cwd}`) ? `dir:${cwd}` : null;
    const stateless = sig?.method === "none";
    res.push(base({
      id: id("program", exe), kind: "program", name: `${sig ? sig.name : String(p.name ?? exe)}${p.unit ? ` (${String(p.unit)})` : ""}`, parent: serverId,
      recognized: !!sig, recognizedBy: sig?.id ?? null, category: sig?.category ?? null,
      paths: { config: sig?.configPaths ?? [], data: [...(sig?.dataPaths ?? []), ...(dirKey && cwd ? [cwd] : [])] }, target: stateless ? null : dirKey,
      dependsOn: arr<string>(p.ports).map((x) => `port ${x}`),
      method: stateless ? { kind: "none", consistency: "keeps nothing", safe: true }
        : sig?.method === "maintenance" ? { kind: "maintenance", consistency: sig.notes, safe: false }
          : { kind: "files", consistency: sig ? sig.notes : "its working folder copied live; OpsX doesn't know what it writes", safe: !!sig },
      protection: stateless ? ref("Keeps no data: nothing to back up.") : dirKey ? prot(dirKey)
        : { ...ref(""), state: sig?.method === "maintenance" ? "not_backupable" : "unprotected", why: sig?.method === "maintenance"
          ? `${sig.name}: a live copy isn't consistent. ${sig.notes}` : sig ? `Recognised as ${sig.name}; choose its folders (${[...sig.dataPaths, ...sig.configPaths].join(", ") || "none known"}) as a folder backup.`
            : "Not recognised and no working folder found: add a signature or back up its folders." },
      limitations: sig ? [] : ["Not recognised: add a signature (Recovery › Signatures) so OpsX knows its data and a safe method."],
    }));
  }

  // Custom services and system settings (systemd units, cron, sysctl…): one "system settings" target per server.
  const settingsKey = "system:settings";
  res.push(base({
    id: id("settings", "system"), kind: "settings", name: "System settings (systemd units, cron, sysctl, limits, logrotate)", parent: serverId, recognizedBy: "linux",
    paths: { config: ["/etc/systemd/system", "/etc/cron.d", "/etc/crontab", "/var/spool/cron", "/etc/sysctl.d", "/etc/security/limits.d", "/etc/logrotate.d", "/etc/profile.d", "/etc/default"], data: [] },
    target: settingsKey, method: { kind: "settings", consistency: "live (small, rarely written)", safe: true }, protection: prot(settingsKey),
    migration: { portable: true, needs: ["merged by hand on the destination: only missing files are added"] },
  }));
  for (const u of arr(inv.units)) {
    const wd = str(u.workingDir);
    const key = wd && targets.has(`dir:${wd}`) ? `dir:${wd}` : null;
    const envFiles = arr<string>(u.environmentFiles);
    res.push(base({
      id: id("service", String(u.unit)), kind: "service", name: `Service ${String(u.unit)}${u.description ? ` — ${String(u.description)}` : ""}`, parent: serverId,
      recognized: true, recognizedBy: "systemd", paths: { config: [String(u.file), ...envFiles], data: wd ? [wd] : [] }, target: key ?? settingsKey,
      dependsOn: [id("settings", "system")], method: { kind: "files", consistency: "its unit file with the system settings; its folder copied live", safe: true },
      protection: key ? prot(key) : prot(settingsKey),
      limitations: [...(envFiles.length ? [`Its settings files (${envFiles.join(", ")}) are saved with the system settings; any OpsX recognises as secrets are left out and named.`] : []),
        ...(!wd ? [`Program ${String(u.program ?? "?")}: its own folder isn't known (no WorkingDirectory).`] : [])],
    }));
  }

  // Folders worth keeping (discovery's candidates): generic file backups.
  for (const c of arr(inv.candidates)) {
    const path = String(c.path);
    if (OPSX_AGENT.test(path)) continue; // the recovery agent's own home: plumbing, not data
    const secretish = /^\/(root|home)(\/|$)/.test(path);
    res.push(base({
      id: id("directory", path), kind: "directory", name: `Folder ${path}`, parent: serverId, recognized: false, recognizedBy: null, category: String(c.why ?? ""),
      paths: { config: [], data: [path] }, bytes: num(c.bytes), target: `dir:${path}`,
      method: { kind: "files", consistency: "copied live (crash-consistent at best)", safe: !secretish },
      protection: prot(`dir:${path}`),
      limitations: [...(secretish ? ["May hold keys and personal files: secrets found there are left out unless approved."] : []),
        ...(arr(c.contains).length ? [`Holds ${arr(c.contains).length} application folder(s) already covered on their own.`] : [])],
    }));
  }

  for (const s of arr(inv.secrets)) {
    res.push(base({
      id: id("secret", String(s.path)), kind: "secret", name: `Secret: ${String(s.path)}`, parent: serverId, category: String(s.class ?? "secret"),
      paths: { config: [String(s.path)], data: [] }, method: { kind: "none", consistency: "", safe: false },
      protection: { ...ref(""), state: "excluded", why: `${String(s.why ?? "sensitive")}: left out of every backup unless approved for that backup.` },
      migration: { portable: false, needs: ["recreated or moved by hand, or approved for one backup (high risk)"] },
    }));
  }
  return res;
}

/** The target that backs up a database running in a container (its compose project, or the container itself). */
function coveringContainerTarget(inv: Obj, container: string): string {
  const c = arr(((inv.docker ?? {}) as Obj).containers).find((x) => x.name === container);
  return c?.project ? `compose:${String(c.project)}` : `container:${container}`;
}

function migrationNeeds(a: Obj, arch: string | null): string[] {
  const v = str(a.version);
  switch (String(a.adapter)) {
    case "splunk": return [`Splunk ${v ?? "(same version)"} for ${arch ?? "the same architecture"}`, "a licence valid on the new server", "the same index paths, or remapped"];
    case "postgresql": return [`PostgreSQL ${v ?? ""} or newer (same major or higher)`.trim()];
    case "mysql": return [`${String(a.name).split(" ")[0]} ${v ?? ""} or newer`.trim()];
    case "wazuh": return [`Wazuh ${v ?? "(same version)"}`, "the indexer's own snapshot for alert history"];
    default: return [];
  }
}

/** Counts for a quick answer: how much exists, how much is protected, what needs attention. */
export function summarise(rs: Resource[]) {
  const count = (s: Protection) => rs.filter((r) => r.protection.state === s).length;
  const backupable = rs.filter((r) => !["reference", "excluded"].includes(r.protection.state));
  return {
    resources: rs.length, backupable: backupable.length, protected: count("protected"), atRisk: count("at_risk"), partial: count("partial"), failed: count("failed"),
    unprotected: count("unprotected"), notBackupable: count("not_backupable"), excluded: count("excluded"), unrecognised: rs.filter((r) => !r.recognized).length,
    // Top-level data only (an index or a database inside an application is already in the application's size).
    bytes: rs.filter((r) => ["application", "database", "volume", "directory"].includes(r.kind) && !!r.parent?.includes("|server|")).reduce((m, r) => m + (r.bytes ?? 0), 0),
  };
}
