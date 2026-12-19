import { describe, expect, it } from "vitest";
import { appKey, appsOf, evidenceLevel, outOfScope, planExport } from "./planner";

// A discovered server like the lab's: Splunk with a hot bucket, PostgreSQL, Docker with a database container, OpsX,
// Wazuh, an application folder, and secrets.
const inv = {
  host: { arch: "x86_64", os: { pretty: "Ubuntu 24.04.5 LTS", family: "debian" } },
  system: { "/etc": 4_000_000 },
  apps: [
    { adapter: "splunk", name: "Splunk Enterprise", support: "supported", home: "/opt/splunk", owner: "splunk", version: "10.6.2", bytes: 10e9, hotBuckets: 3,
      paths: [{ path: "/opt/splunk/etc" }, { path: "/opt/splunk/var/lib/splunk/main/db" }, { path: "/opt/splunk" }],
      indexes: [{ name: "main", homePath: "/opt/splunk/var/lib/splunk/main/db", coldPath: null, thawedPath: null, home: { hot: 3, warm: 40, other: 0 } }], warnings: [] },
    { adapter: "postgresql", name: "PostgreSQL", support: "supported", dataDir: "/var/lib/postgresql/16/main", owner: "postgres", port: "5432", running: true,
      databases: [{ name: "postgres", sizeBytes: 7e6 }, { name: "shop", sizeBytes: 50e6 }], paths: [], warnings: [] },
    { adapter: "postgresql", name: "PostgreSQL (container shopdb)", support: "supported", container: "shopdb", running: true, paths: [], warnings: [] },
    { adapter: "opsx", name: "OpsX", support: "supported", project: "deploy", deployDir: "/opt/opsx/deploy", paths: [{ path: "/opt/opsx/deploy" }], bytes: 1e6, warnings: [] },
    { adapter: "wazuh", name: "Wazuh", support: "partial", version: "v4.9.0", paths: [{ path: "/var/ossec/etc" }], bytes: 2e6, warnings: [] },
  ],
  docker: {
    reachable: true,
    containers: [
      { name: "shopdb", project: "shop", service: "db", imageId: "sha256:pg", mounts: [{ type: "volume", name: "shop_pg" }] },
      { name: "web", project: "shop", service: "web", imageId: "sha256:web", mounts: [{ type: "volume", name: "shop_uploads" }] },
      { name: "deploy-db-1", project: "deploy", service: "db", imageId: "sha256:pg", mounts: [{ type: "volume", name: "deploy_db_data" }] },
    ],
    projects: [{ name: "shop", workingDir: "/srv/shop", configFiles: "/srv/shop/compose.yml", services: ["db", "web"] }, { name: "deploy", workingDir: "/opt/opsx/deploy", services: ["db"] }],
    volumes: [
      { name: "shop_pg", mountpoint: "/var/lib/docker/volumes/shop_pg/_data", bytes: 9e6 },
      { name: "shop_uploads", mountpoint: "/var/lib/docker/volumes/shop_uploads/_data", bytes: 3e6 },
      { name: "deploy_db_data", project: "deploy", mountpoint: "/var/lib/docker/volumes/deploy_db_data/_data", bytes: 8e6 },
    ],
    images: [{ id: "sha256:pg", tags: ["postgres:16"], digests: ["postgres@sha256:aa"], sizeBytes: 4e8 }, { id: "sha256:web", tags: ["shop-web:latest"], digests: [], sizeBytes: 2e8 }],
  },
  candidates: [{ path: "/opt/app", bytes: 5e6 }],
  secrets: [
    { class: "application", path: "/opt/splunk/etc/auth/splunk.secret", why: "Splunk" },
    { class: "application", path: "/opt/opsx/deploy/.env", why: "OpsX master key" },
  ],
  notPortable: [{ path: "/etc/fstab", why: "disk identifiers" }],
};

describe("export planner", () => {
  it("takes every supported application by default and leaves secrets out", () => {
    const p = planExport(inv, {});
    expect(p.components.map((c) => c.adapter)).toEqual(["linux", "splunk", "postgresql", "postgresql", "opsx", "wazuh", "docker"]);
    expect(p.components.find((c) => c.adapter === "wazuh")!.support).toBe("partial");
    expect(p.secrets.every((s) => !s.included)).toBe(true);
    expect(p.exclusions.map((e) => e.path)).toEqual(expect.arrayContaining(["/opt/splunk/etc/auth/splunk.secret", "/opt/opsx/deploy/.env", "/etc/fstab"]));
    expect(p.risk).toBe("medium");
    expect(p.downtime).toBeNull();
  });

  it("never copies a database's volume when the database is dumped, nor OpsX's own containers", () => {
    const d = planExport(inv, {}).components.find((c) => c.adapter === "docker")!;
    expect((d.volumes as Array<{ name: string }>).map((v) => v.name)).toEqual(["shop_uploads"]);
    expect(d.paths).toEqual(["/srv/shop"]);
    expect((d.localImages as unknown[]).length).toBe(1);
    expect((d.registryImages as unknown[]).length).toBe(1);
  });

  it("dumps PostgreSQL databases without the system ones, and OpsX with its database container", () => {
    const p = planExport(inv, {});
    expect(p.components.find((c) => c.name === "postgresql")!.databases).toEqual(["shop"]);
    const o = p.components.find((c) => c.adapter === "opsx")!;
    expect(o.dbContainer).toBe("deploy-db-1");
    expect(o.envIncluded).toBe(false);
  });

  it("raises the risk to high for an approved secret or a Splunk stop, and says so", () => {
    const s = planExport(inv, { secrets: ["/opt/splunk/etc/auth/splunk.secret"] });
    expect(s.risk).toBe("high");
    expect(s.riskWhy).toContain("secrets are included");
    const t = planExport(inv, { splunkMode: "two-pass" });
    expect(t.risk).toBe("high");
    expect(t.downtime).toMatch(/stops/);
  });

  it("includes hot buckets by default (copied live) and says so; leaving them out is incomplete (ADR-0026 §7)", () => {
    const sp = planExport(inv, {}).components.find((c) => c.adapter === "splunk")!;
    expect(sp.mode).toBe("live");
    expect(sp.warnings.join(" ")).toMatch(/3 hot bucket\(s\) are copied while Splunk writes them/);
    const no = planExport(inv, { splunkMode: "live-no-hot" }).components.find((c) => c.adapter === "splunk")!;
    expect(no.warnings.join(" ")).toMatch(/3 hot bucket\(s\) are left out.*incomplete/);
  });

  it("includes only what was chosen, plus extra folders as files only", () => {
    const p = planExport(inv, { apps: [appKey(inv.apps[1])], folders: ["/opt/app"], linux: false });
    expect(p.components.map((c) => [c.adapter, c.support])).toEqual([["postgresql", "supported"], ["files", "generic"]]);
    expect(p.estimateBytes).toBe(57e6 + 5e6);
  });

  it("lists each application once, with a key that plans exactly that application", () => {
    const apps = appsOf(inv);
    expect(apps.map((a) => a.key)).toEqual(["splunk:/opt/splunk", "postgresql:/var/lib/postgresql/16/main", "postgresql:shopdb", "opsx:deploy", "wazuh:Wazuh", "docker:docker"]);
    for (const a of apps) {
      const p = planExport(inv, { apps: [a.key], linux: false });
      expect(p.components.map((c) => c.adapter)).toEqual([a.adapter]);
      expect(p.application?.key).toBe(a.key);
    }
    expect(planExport(inv, {}).application).toBeNull();
  });

  it("lists the paths the agent's own scope wouldn't allow", () => {
    const p = planExport(inv, { apps: [appKey(inv.apps[0])], linux: false });
    expect(outOfScope(p, { roots: ["/opt"], deny: ["/opt/splunk/var"] })).toEqual(["/opt/splunk/var/lib/splunk/main/db"]);
  });

  it("grades restore evidence: L4 only when everything restored and every check passed", () => {
    const ok = { summary: "recovered", components: [{ result: "restored", checks: [{ ok: true }] }] };
    expect(evidenceLevel(ok)).toEqual({ level: 4, summary: "recovered" });
    const part = { summary: "partially_recovered", components: [{ result: "restored_with_warnings", checks: [{ ok: false }] }] };
    expect(evidenceLevel(part).level).toBe(3);
    expect(evidenceLevel({ summary: "failed", components: [{ result: "failed", checks: [] }] }).level).toBe(2);
  });
});
