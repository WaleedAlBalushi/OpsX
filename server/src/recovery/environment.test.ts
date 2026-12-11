import { describe, expect, it } from "vitest";
import { explainRestic } from "./backup";
import { packageStatus, resultsOf } from "./exports.controller";
import { buildManifest } from "./manifest";
import { planExport, targetsOf } from "./planner";
import { everyHoursOf, expandScope, expandSelection, groupOf, nextRun, parseSchedule, retentionVictims, zonedTime, type Schedule } from "./policies";
import { retrievalDoc, retrievalScript } from "./retrieval";
import { simpleStatus, type ItemStatus } from "./status";
import { maintainerPolicy, sessionPolicy } from "./s3";
import { exportsCleanupPolicy } from "./retire-exports";
import { buildWorkspace, categoryOf } from "./workspace";
import { protectionOf, resourcesOf, summarise, type TargetStatus } from "./resources";
import { BUILTIN_SIGNATURES, customSignature, recognise } from "./signatures";

// ADR-0026: environment-wide recovery. Recorded-shape inventories (agent 0.5.0 fields), no real customer data.

const inv = {
  host: { arch: "x86_64", cpus: 4, memoryBytes: 8 * 1024 ** 3, os: { pretty: "Ubuntu 24.04 LTS", family: "debian" }, provider: { name: "aws" } },
  mounts: [{ target: "/", fstype: "ext4", sizeBytes: 100e9, usedBytes: 40e9, network: false }],
  apps: [
    { adapter: "splunk", name: "Splunk Enterprise", support: "supported", home: "/opt/splunk", version: "10.0.1", bytes: 10e9, paths: [{ path: "/opt/splunk/etc", role: "configuration" }, { path: "/data/idx", role: "indexed data" }],
      indexes: [{ name: "main", homePath: "/opt/splunk/var/lib/splunk/defaultdb/db", coldPath: "/data/idx/main/colddb", disabled: false }, { name: "splunklogger", homePath: "/opt/splunk/var/lib/splunk/splunklogger/db", disabled: true }],
      bundled: [{ name: "PostgreSQL", dataDir: "/opt/splunk/var/packages/data/postgres", running: true, port: "5433", socketDir: "/tmp", binDir: "/opt/splunk/bin" }], hotBuckets: 3, warnings: [] },
    { adapter: "postgresql", name: "PostgreSQL (container shop-db)", support: "supported", container: "shop-db", running: true, paths: [] },
  ],
  docker: {
    reachable: true, version: "27",
    containers: [
      { name: "shop-web", image: "nginx:1.27", imageId: "sha256:a", project: "shop", service: "web", state: "running", mounts: [{ type: "bind", source: "/srv/shop/html", target: "/usr/share/nginx/html" }, { type: "bind", source: "/var/run/docker.sock", target: "/var/run/docker.sock" }] },
      { name: "shop-db", image: "postgres:16", imageId: "sha256:b", project: "shop", service: "db", state: "running", mounts: [{ type: "volume", name: "shop_pg", target: "/var/lib/postgresql/data" }] },
      { name: "aster-splunk", image: "splunk/splunk:9.4", imageId: "sha256:c", project: null, state: "running", mounts: [{ type: "volume", name: "splunk_var", target: "/opt/splunk/var" }, { type: "bind", source: "/opt/aster/etc", target: "/opt/splunk/etc" }] },
    ],
    volumes: [{ name: "shop_pg", mountpoint: "/var/lib/docker/volumes/shop_pg/_data", bytes: 1e9 }, { name: "splunk_var", mountpoint: "/var/lib/docker/volumes/splunk_var/_data", bytes: 5e9 }],
    projects: [{ name: "shop", workingDir: "/srv/shop", services: ["web", "db"] }],
    images: [{ id: "sha256:a", tags: ["nginx:1.27"], digests: ["nginx@sha256:x"] }, { id: "sha256:b", tags: ["postgres:16"], digests: ["postgres@sha256:y"] }, { id: "sha256:c", tags: ["splunk/splunk:9.4"], digests: [] , sizeBytes: 2e9 }],
  },
  processes: [
    { exe: "/usr/bin/redis-server", name: "redis-server", user: "redis", cwd: "/var/lib/redis", ports: ["6379/tcp"] },
    { exe: "/opt/acme/bin/acmed", name: "acmed", user: "acme", cwd: "/opt/acme", ports: ["9000/tcp"] },
    { exe: "/usr/sbin/sshd", name: "sshd", user: "root", cwd: "/" },
    { exe: "/usr/bin/mongod", name: "mongod", user: "mongodb", cwd: "/" },
  ],
  units: [{ unit: "acme.service", file: "/etc/systemd/system/acme.service", program: "/opt/acme/bin/acmed", workingDir: "/opt/acme", environmentFiles: ["/etc/acme.env"] }],
  candidates: [{ path: "/opt/acme", why: "application folder", bytes: 1234, contains: [] }, { path: "/root", why: "root's home", bytes: 10 },
    { path: "/home/opsx-recover", why: "user home", bytes: 4 }],
  secrets: [{ class: "credential", path: "/root/.aws/credentials", why: "AWS credentials" }],
  sizes: [{ path: "/var/lib/redis", bytes: 4096 }, { path: "/srv/shop/html", bytes: 500 }],
  notPortable: [{ path: "/etc/netplan", why: "network settings" }],
};
const srv = { id: "11111111-1111-1111-1111-111111111111", name: "cedar", customer: null, discoveredAt: "2026-12-09T00:00:00Z", agentVersion: "0.5.0" };

describe("targets: everything can be backed up on its own", () => {
  const keys = targetsOf(inv).map((t) => t.key);
  it("lists applications, projects, containers, folders and system settings", () => {
    expect(keys).toEqual(expect.arrayContaining(["splunk:/opt/splunk", "compose:shop", "container:aster-splunk", "dir:/opt/acme", "dir:/var/lib/redis", "system:settings", "docker:docker"]));
  });
  it("a compose project brings its database dump and its mounted folders, not the docker socket", () => {
    const p = planExport(inv, { apps: ["compose:shop"], linux: false });
    expect(p.components.map((c) => c.adapter).sort()).toEqual(["docker", "postgresql"]);
    const d = p.components.find((c) => c.adapter === "docker")!;
    expect(d.binds).toEqual(["/srv/shop/html"]);
    expect(d.volumes).toEqual([]); // the database volume is dumped instead
    expect(p.application?.key).toBe("compose:shop");
  });
  it("Splunk in a container is backed up with its volume and its bind mount (Aster)", () => {
    const p = planExport(inv, { apps: ["container:aster-splunk"], linux: false });
    const d = p.components[0]!;
    expect(d.volumes).toEqual([{ name: "splunk_var", mountpoint: "/var/lib/docker/volumes/splunk_var/_data" }]);
    expect(d.binds).toEqual(["/opt/aster/etc"]);
    expect(d.localImages).toHaveLength(1);
  });
  it("Splunk: hot buckets included by default; data-only covers index folders outside var and the embedded database", () => {
    const full = planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false });
    expect(full.components[0]!.mode).toBe("live");
    const data = planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false, backupType: "data" });
    expect(data.components[0]!.paths).toEqual(["/opt/splunk/var", "/data/idx/main/colddb"]);
    expect((data.components[0]!.bundled as unknown[]).length).toBe(1);
    expect((planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false, backupType: "config" }).components[0]!.bundled as unknown[]).length).toBe(0);
  });
  it("the recovery agent's own home is plumbing, never a target or a resource", () => {
    expect(keys).not.toContain("dir:/home/opsx-recover");
    expect(resourcesOf(srv, inv, BUILTIN_SIGNATURES, () => undefined).some((r) => r.name.includes("opsx-recover"))).toBe(false);
  });
  it("a folder target and system settings", () => {
    expect(planExport(inv, { apps: ["dir:/opt/acme"], linux: false }).components[0]!.paths).toEqual(["/opt/acme"]);
    expect(planExport(inv, { apps: ["system:settings"], linux: false }).components.map((c) => c.adapter)).toEqual(["linux"]);
  });
});

describe("resources: nothing hidden, protection only from real backups", () => {
  const none = () => undefined;
  const rs = resourcesOf(srv, inv, BUILTIN_SIGNATURES, none, Date.parse("2026-12-09T12:00:00Z"));
  const by = (name: string) => rs.find((r) => r.name.includes(name))!;
  it("lists recognised and unrecognised programs, containers, volumes, services, folders, secrets", () => {
    expect(by("Redis").recognized).toBe(true);
    expect(by("acmed").recognized).toBe(false);
    expect(by("acmed").limitations.join()).toMatch(/Not recognised/);
    expect(by("MongoDB").protection.state).toBe("not_backupable");
    expect(by("Container aster-splunk").recognizedBy).toBe("builtin:splunk-container");
    expect(by("Service acme.service").target).toBe("dir:/opt/acme");
    expect(by("Secret").protection.state).toBe("excluded");
    expect(rs.some((r) => r.name.includes("sshd"))).toBe(false); // base OS daemon
  });
  it("nothing is protected without a backup", () => {
    expect(rs.filter((r) => r.protection.state === "protected")).toEqual([]);
    expect(by("Splunk Enterprise").protection.state).toBe("unprotected");
    expect(rs.find((r) => r.name === "index splunklogger")!.protection.state).toBe("reference");
  });
  it("an index missing from the last backup makes that index partial", () => {
    const st: TargetStatus = { policies: [{ id: "p", name: "Nightly", everyHours: 24, active: true }], running: false, lastFailure: null,
      last: { id: "b", at: "2026-12-09T02:00:00Z", complete: false, verified: true, checks: [{ name: "index main (cold)", ok: false, detail: "its folder isn't in this backup's paths" }] }, lastGood: null };
    const r2 = resourcesOf(srv, inv, BUILTIN_SIGNATURES, (k) => (k === "splunk:/opt/splunk" ? st : undefined), Date.parse("2026-12-09T12:00:00Z"));
    expect(r2.find((r) => r.name === "index main")!.protection.state).toBe("partial");
    expect(summarise(r2).partial).toBeGreaterThan(0);
  });
});

describe("protectionOf", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const good = { id: "g", at: "2026-12-09T02:00:00Z" };
  const last = { id: "g", at: "2026-12-09T02:00:00Z", complete: true, verified: true, checks: [] };
  const pol = [{ id: "p", name: "Nightly", everyHours: 24, active: true }];
  it.each([
    ["no backup", undefined, "unprotected"],
    ["fresh, verified, under a policy", { policies: pol, last, lastGood: good, lastFailure: null, running: false }, "protected"],
    ["no policy", { policies: [], last, lastGood: good, lastFailure: null, running: false }, "at_risk"],
    ["too old", { policies: pol, last, lastGood: { id: "g", at: "2026-12-06T00:00:00Z" }, lastFailure: null, running: false }, "at_risk"],
    ["newer failure", { policies: pol, last, lastGood: good, lastFailure: { at: "2026-12-09T03:00:00Z", error: "disk full" }, running: false }, "failed"],
    ["unverified only", { policies: pol, last: { ...last, verified: null }, lastGood: null, lastFailure: null, running: false }, "partial"],
  ] as Array<[string, TargetStatus | undefined, string]>)("%s", (_n, st, want) => expect(protectionOf(st, now).state).toBe(want));
});

describe("schedules", () => {
  it("parses and rejects", () => {
    expect(parseSchedule({ kind: "weekly", times: ["02:30"], weekdays: [1, 5], tz: "Asia/Muscat" })).toMatchObject({ kind: "weekly", weekdays: [1, 5] });
    expect(parseSchedule({ kind: "daily", times: ["25:00"] })).toMatch(/HH:MM/);
    expect(parseSchedule({ kind: "daily", times: ["01:00"], tz: "Mars/Base" })).toMatch(/time zone/);
  });
  it("daily at 02:00 Muscat (UTC+4) is 22:00 UTC the day before", () => {
    const s = parseSchedule({ kind: "daily", times: ["02:00"], tz: "Asia/Muscat" }) as Schedule;
    expect(nextRun(s, new Date("2026-12-09T12:00:00Z")).toISOString()).toBe("2026-12-09T22:00:00.000Z");
  });
  it("weekly on Monday, monthly on the 31st falls on the month's last day", () => {
    const w = parseSchedule({ kind: "weekly", times: ["03:00"], weekdays: [1], tz: "UTC" }) as Schedule;
    expect(nextRun(w, new Date("2026-12-09T12:00:00Z")).toISOString()).toBe("2026-12-14T03:00:00.000Z");
    const m = parseSchedule({ kind: "monthly", times: ["01:00"], monthDays: [31], tz: "UTC" }) as Schedule;
    expect(nextRun(m, new Date("2027-02-01T00:00:00Z")).toISOString()).toBe("2027-02-28T01:00:00.000Z");
  });
  it("DST: Berlin 02:30 on the spring-forward day still runs once", () => {
    const t = zonedTime(2027, 3, 28, 2, 30, "Europe/Berlin");
    expect(new Date(t).toISOString()).toMatch(/^2027-03-28T0[01]:30/);
  });
  it("interval counts from the last run; hours between runs", () => {
    const s = parseSchedule({ kind: "interval", everyHours: 6 }) as Schedule;
    expect(nextRun(s, new Date("2026-12-09T12:00:00Z"), new Date("2026-12-09T10:00:00Z")).toISOString()).toBe("2026-12-09T16:00:00.000Z");
    expect(everyHoursOf(parseSchedule({ kind: "daily", times: ["01:00", "13:00"] }) as Schedule)).toBe(12);
  });
});

describe("scope expansion", () => {
  const servers = [
    { id: srv.id, name: "cedar", customerId: null, inventory: inv, ready: true },
    { id: "22222222-2222-2222-2222-222222222222", name: "aster", customerId: "c1", inventory: null, ready: true },
  ];
  it("environment: applications, projects, containers, settings and folders; no docker-wide, no container db twice", () => {
    const x = expandScope({ level: "environment" }, servers);
    const keys = x.targets.map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(["splunk:/opt/splunk", "compose:shop", "container:aster-splunk", "system:settings", "dir:/opt/acme"]));
    expect(keys).not.toContain("docker:docker");
    expect(keys).not.toContain("postgresql:shop-db");
    expect(keys).not.toContain("dir:/home/opsx-recover");
    expect(x.skipped).toEqual([expect.objectContaining({ serverName: "aster", why: "not discovered yet" })]);
    expect(expandScope({ level: "environment", includeFolders: false }, servers).targets.some((t) => t.key.startsWith("dir:"))).toBe(false);
  });
  it("unassigned, customer, exclusions", () => {
    expect(expandScope({ level: "unassigned" }, servers).targets.every((t) => t.serverId === srv.id)).toBe(true);
    expect(expandScope({ level: "customer", customerId: "c1" }, servers).targets).toEqual([]);
    expect(expandScope({ level: "server", serverIds: [srv.id], exclude: ["compose:shop"] }, servers).targets.map((t) => t.key)).not.toContain("compose:shop");
  });
});

describe("retention never removes the last usable backup", () => {
  it("newer failed or unverified backups don't push out the last good one", () => {
    const pk = [
      { id: "n1", complete: false, verified: true, held: false },
      { id: "n2", complete: true, verified: false, held: false },
      { id: "good", complete: true, verified: true, held: false },
      { id: "old", complete: true, verified: true, held: false },
    ];
    expect(retentionVictims(pk, 1)).toEqual(["old"]);
    expect(retentionVictims(pk, 2)).toEqual([]);
    expect(retentionVictims([{ id: "x", complete: true, verified: null, held: false }, ...pk], 1)).toEqual(["old"]);
  });
});

describe("signatures", () => {
  it("custom signatures come first; bad patterns are dropped", () => {
    const mine = customSignature({ id: "s1", name: "Acme", match: { exe: "acmed$" }, category: "application", method: "files", data_paths: ["/var/acme"], config_paths: [], notes: null })!;
    expect(recognise([...BUILTIN_SIGNATURES, mine], { exe: "/opt/acme/bin/acmed" })?.name).toBe("Acme");
    expect(customSignature({ id: "s2", name: "Bad", match: { exe: "(" }, category: "other", method: "files", data_paths: [], config_paths: [], notes: null })).toBeNull();
  });
});

describe("a system-settings backup is judged by its own part", () => {
  it("is verified, not 'not recorded'", () => {
    expect(packageStatus({ state: "complete", integrity_ok: true, components: [{ adapter: "linux", complete: true }] })).toBe("verified");
    expect(packageStatus({ state: "complete", integrity_ok: true, components: [{ adapter: "linux", complete: true }, { adapter: "splunk", complete: false }] })).toBe("incomplete");
  });
});

describe("explainRestic and the six results", () => {
  it("names the reason and an action", () => {
    expect(explainRestic("Fatal: unable to create lock in backend: repository is already locked by PID 1").reason).toMatch(/Another task/);
    expect(explainRestic("Fatal: AccessDenied: 403").reason).toMatch(/refused/);
    expect(explainRestic("error: pack 1234 contains errors").reason).toMatch(/damaged/);
  });
  it("results are independent", () => {
    const r = resultsOf({ state: "incomplete", files: 3, integrity_ok: true, components: [{ adapter: "splunk", name: "splunk", complete: false, completeness: { checks: [{ name: "hot buckets", ok: false, detail: "left out" }] } }], level: null, job_state: "done" });
    expect(r.executed.state).toBe("passed");
    expect(r.stored.state).toBe("passed");
    expect(r.complete.state).toBe("failed");
    expect(r.complete.detail).toMatch(/hot buckets/);
    expect(r.verified.state).toBe("passed");
    expect(r.restoreTested.state).toBe("not_done");
  });
});

describe("manifest", () => {
  it("references backups by snapshot and lists what isn't ready", () => {
    const rs = resourcesOf(srv, inv, BUILTIN_SIGNATURES, () => undefined);
    const { body, markdown } = buildManifest({
      at: "2026-12-09T00:00:00Z", destination: "azure", scopeLabel: "whole environment", servers: [{ id: srv.id, name: "cedar", customer: null, inventory: inv, discoveredAt: null }],
      resources: rs, backups: [{ serverId: srv.id, target: "splunk:/opt/splunk", packageId: "p", name: "opsx-recovery-x", at: "2026-12-09T00:00:00Z", complete: true, verified: true,
        repository: "repos/a/b/c", files: [{ name: "splunk.pass1.tar", snapshot: "abcd1234", bytes: 10, sha256: "e" }], restore: [{ adapter: "splunk" }] }],
      cloud: [{ type: "ec2_instance", id: "i-1", name: "cedar", region: "eu-north-1", state: "running", config: {} }],
      opsx: { installationId: "x", lastBackupAt: null, repository: null }, storage: { bucket: "b", region: "eu-north-1" },
    });
    const splunk = body.servers[0]!.parts.find((p) => p.name === "Splunk Enterprise")!;
    expect(splunk.backup?.snapshots[0]?.snapshot).toBe("abcd1234");
    expect(body.notIncluded.length).toBeGreaterThan(0);
    expect(body.requirements.join()).toMatch(/Network Security Groups/);
    expect(markdown).toMatch(/## cedar/);
    expect(body.servers[0]!.excluded.some((e) => String(e.what).includes("netplan"))).toBe(true);
  });
});

describe("selection (amendment 1): parents stay live, exclusions win, OpsX is an item", () => {
  const other = "22222222-2222-2222-2222-222222222222";
  const servers = [
    { id: srv.id, name: "cedar", customerId: null, inventory: inv, ready: true, tags: { ownership: "internal" }, customPaths: ["/var/custom/app.ini"] },
    { id: other, name: "aster", customerId: "c1", inventory: null, ready: true },
  ];
  it("groups: customer first, then tags, else unassigned", () => {
    expect(groupOf({ customerId: "c1", tags: { ownership: "internal" } })).toBe("customer:c1");
    expect(groupOf({ customerId: null, tags: { scope: "Shared" } })).toBe("shared");
    expect(groupOf({ customerId: null, tags: null })).toBe("unassigned");
  });
  it("a ticked group covers its servers, their folders and custom paths; not OpsX's own folders", () => {
    const x = expandSelection({ groups: ["internal"] }, servers);
    const keys = x.targets.map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(["system:settings", "dir:/opt/acme", "dir:/var/custom/app.ini"]));
    expect(keys.some((k) => /opsx-/.test(k))).toBe(false);
    expect(x.opsx).toBe(true);
    expect(x.targets.every((t) => t.serverId === srv.id)).toBe(true);
  });
  it("everything: all servers, the undiscovered one named as skipped; exclusions remove items and OpsX", () => {
    const x = expandSelection({ all: true, exclude: [{ serverId: srv.id, key: "compose:shop" }, { serverId: "opsx", key: "opsx:self" }] }, servers);
    expect(x.targets.map((t) => t.key)).not.toContain("compose:shop");
    expect(x.opsx).toBe(false);
    expect(x.skipped).toEqual([expect.objectContaining({ serverName: "aster", why: "not discovered yet" })]);
  });
  it("single items, no duplicates, unknown ones explained", () => {
    const x = expandSelection({ servers: [srv.id], targets: [{ serverId: srv.id, key: "system:settings" }, { serverId: srv.id, key: "dir:/gone" }] }, servers);
    expect(x.targets.filter((t) => t.key === "system:settings")).toHaveLength(1);
    expect(x.skipped).toEqual([expect.objectContaining({ key: "dir:/gone", why: "not found in the newest discovery" })]);
    expect(expandSelection({ targets: [{ serverId: "opsx", key: "opsx:self" }] }, servers)).toEqual({ targets: [], opsx: true, skipped: [] });
  });
});

describe("one plain status per item", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const base = (p: Partial<ItemStatus>): ItemStatus => ({ policies: [], last: null, lastGood: null, lastFailure: null, running: false, nextRunAt: null, job: null, missing: [], ...p });
  const good = { id: "p1", at: "2026-12-09T02:00:00Z", complete: true, verified: true, checks: [] };
  it.each([
    ["nothing", undefined, "not_saved"],
    ["scheduled, not run yet", base({ policies: [{ id: "s", name: "n", everyHours: 24, active: true }] }), "scheduled"],
    ["running", base({ running: true, job: { id: "j", state: "running", progress: { stage: "files" }, error: null, at: "" } }), "saving"],
    ["failed after the last copy", base({ last: good, lastGood: good, lastFailure: { at: "2026-12-09T03:00:00Z", error: "disk full" } }), "failed"],
    ["incomplete", base({ last: { ...good, complete: false }, missing: [{ name: "kvstore", detail: "no dump" }] }), "gaps"],
    ["check failed", base({ last: { ...good, verified: false } }), "failed"],
    ["being checked", base({ last: { ...good, verified: null } }), "checking"],
    ["saved", base({ last: good, lastGood: good }), "saved"],
    ["too old for its schedule", base({ last: { ...good, at: "2026-12-05T00:00:00Z" }, lastGood: { id: "p", at: "2026-12-05T00:00:00Z" }, policies: [{ id: "s", name: "n", everyHours: 24, active: true }] }), "stale"],
  ] as Array<[string, ItemStatus | undefined, string]>)("%s", (_n, st, want) => {
    expect(simpleStatus(st, now).state).toBe(want);
  });
  it("an older failure doesn't hide a newer good copy", () => {
    expect(simpleStatus(base({ last: good, lastGood: good, lastFailure: { at: "2026-12-08T00:00:00Z", error: "x" } }), now).state).toBe("saved");
  });
});

describe("workspace tree", () => {
  const ws = buildWorkspace({
    servers: [{ id: srv.id, name: "cedar", customerId: null, inventory: inv, ready: true, customPaths: ["/var/custom/app.ini"], customer: null, environment: null, agentVersion: "0.5.0",
      discoveredAt: "2026-12-09T00:00:00Z", discovery: "done", discoveryError: null }],
    statuses: new Map(), sigs: BUILTIN_SIGNATURES, stored: new Map(), customers: new Map(), latestAgent: "0.7.0", now: Date.parse("2026-12-09T12:00:00Z"),
  });
  it("items sorted into categories; custom paths marked; an old agent named as a problem", () => {
    const by = (k: string) => ws.items.find((i) => i.key === k);
    expect(by("system:settings")?.category).toBe("config");
    expect(by("dir:/opt/acme")?.category).toBe("files");
    expect(by("dir:/var/custom/app.ini")).toMatchObject({ category: "files", custom: true });
    expect(by("compose:shop")?.category).toBe("containers");
    expect(ws.items.every((i) => i.status.state === "not_saved")).toBe(true);
    expect(ws.servers[0]!.problems.join()).toMatch(/0\.5\.0.*0\.7\.0/);
    expect(categoryOf("postgresql:main", "postgresql")).toBe("databases");
  });
});

describe("retrieval command and RETRIEVAL.md", () => {
  const item = { server: "cedar", item: "PostgreSQL main", packageName: "p", at: "2026-12-09T02:00:00Z", complete: false, verified: true, missing: ["globals: not dumped"],
    env: [["RESTIC_PASSWORD", "it's-secret"]] as Array<[string, string]>,
    files: [{ name: "postgresql.db-shop.dump", bytes: 10, sha256: "a".repeat(64), snapshot: "abc123" }, { name: "files-etc.files", bytes: 5, sha256: null, snapshot: "def456", kind: "files" }] };
  it("dumps checked by SHA-256, folders by restic --verify, values quoted, OS-specific", () => {
    const sh = retrievalScript("linux", [item], "doc", null);
    expect(sh).toContain("sha256sum -c");
    expect(sh).toContain("restore --no-lock --no-cache def456 --target 'cedar/PostgreSQL-main' --overwrite if-changed --verify");
    expect(sh).toContain(`RESTIC_PASSWORD='it'\\''s-secret'`);
    expect(retrievalScript("windows", [item], "doc", null)).toContain("Get-FileHash");
  });
  it("names gaps and what wasn't retrieved, with the reason", () => {
    const md = retrievalDoc([item], [{ server: "aster", item: "Splunk", why: "not saved yet" }], "2026-12-09", "bucket-x");
    expect(md).toMatch(/with gaps/);
    expect(md).toMatch(/globals: not dumped/);
    expect(md).toMatch(/aster · Splunk: not saved yet/);
  });
});

describe("no content stored twice (amendment 2)", () => {
  const inv2 = { apps: [{ adapter: "postgresql", name: "PostgreSQL", support: "supported", dataDir: "/home/ubuntu/pg", paths: [{ path: "/home/ubuntu/pg", role: "database files" }] }],
    candidates: [{ path: "/home/ubuntu", why: "home folder" }, { path: "/home/ubuntu/lab", why: "working folder" }], processes: [] };
  it("a discovered folder inside another isn't an item of its own; one added by hand stays", () => {
    const keys = targetsOf(inv2).map((t) => t.key);
    expect(keys).toContain("dir:/home/ubuntu");
    expect(keys).not.toContain("dir:/home/ubuntu/lab");
    expect(targetsOf(inv2, ["/home/ubuntu/lab"]).map((t) => t.key)).toContain("dir:/home/ubuntu/lab");
  });
  it("a folder's backup leaves out an application inside it (saved on its own, dumped), and says so", () => {
    const p = planExport(inv2, { apps: ["dir:/home/ubuntu"], linux: false });
    expect(p.exclusions).toContainEqual({ path: "/home/ubuntu/pg", why: "saved as its own item (an application or compose project)" });
    expect(p.components[0]!.warnings.join()).toMatch(/saved as their own items: \/home\/ubuntu\/pg/);
  });
});

describe("sessions narrowed to what a task needs (amendment 3)", () => {
  const st = { bucket: "b", region: "eu-north-1", accountId: "1" };
  const sc = { customer: "00000000-0000-4000-8000-0000000000a1", server: "00000000-0000-4000-8000-0000000000a2", app: "splunk-opt-splunk-1a2b3c4d" };
  it("a server's writer and reader reach its one repository, nothing under exports/", () => {
    for (const role of ["Writer", "Reader"] as const) {
      const p = sessionPolicy(st, role, sc);
      expect(p).not.toContain("exports/");
      expect(p).toContain(`arn:aws:s3:::b/repos/${sc.customer}/${sc.server}/${sc.app}/*`);
    }
  });
  it("an upkeep session reaches one repository and its escrowed password, never the bucket as a whole", () => {
    const p = JSON.parse(maintainerPolicy(st, ["repos/c/s/app/", "escrow/c/s/app.age"])) as { Statement: Array<{ Action: string | string[]; Resource: string | string[] }> };
    expect(p.Statement[2]!.Resource).toEqual(["arn:aws:s3:::b/repos/c/s/app/*", "arn:aws:s3:::b/escrow/c/s/app.age*"]);
    expect(JSON.stringify(p)).not.toMatch(/DeleteObjectVersion|PutBucket|"arn:aws:s3:::b\/\*"/);
  });
  it("the exports clean-up session can only list and delete under exports/", () => {
    const p = exportsCleanupPolicy(st);
    expect(p).toContain("arn:aws:s3:::b/exports/*");
    expect(p).not.toMatch(/repos|escrow|PutObject|DeleteObjectVersion/);
  });
});
