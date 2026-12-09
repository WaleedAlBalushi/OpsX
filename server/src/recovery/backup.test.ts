import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { appSlug, resticFor, retrievalText } from "./backup";
import { planExport } from "./planner";

// Backups to S3 (ADR-0016 amendment 4): backup types, the repository folder name, the pinned Restic, and the retrieval
// command an engineer runs on another machine.

const inv = {
  host: { arch: "x86_64", os: { pretty: "Ubuntu 24.04", family: "debian" } },
  apps: [
    { adapter: "splunk", name: "Splunk Enterprise", support: "supported", home: "/opt/splunk", version: "9.4.1", owner: "splunk", paths: [{ path: "/opt/splunk" }], hotBuckets: 3,
      indexes: [{ name: "main", homePath: "/opt/splunk/var/lib/splunk/defaultdb/db" }] },
    { adapter: "postgresql", name: "PostgreSQL 16", support: "supported", dataDir: "/var/lib/postgresql/16/main", running: true, databases: [{ name: "shop", sizeBytes: 1000 }] },
  ],
};

describe("backup types", () => {
  it("configuration: Splunk's etc only, no index checks to fail", () => {
    const p = planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false, backupType: "config" });
    expect(p.backupType).toBe("config");
    expect(p.components).toHaveLength(1);
    expect(p.components[0]).toMatchObject({ adapter: "splunk", paths: ["/opt/splunk/etc"], scope: "config", indexes: [] });
    expect(p.components[0]!.warnings.join(" ")).toContain("Configuration only");
  });
  it("data: Splunk's var (indexes, KV Store, logs), hot buckets named", () => {
    const p = planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false, backupType: "data" });
    expect(p.components[0]).toMatchObject({ paths: ["/opt/splunk/var"], scope: "data" });
    expect(p.components[0]!.warnings.join(" ")).toMatch(/3 hot bucket\(s\) are copied while Splunk writes them.*KV Store/s);
  });
  it("complete: the whole application, as before; unknown types fall back to complete", () => {
    for (const t of ["complete", "nonsense"]) {
      const p = planExport(inv, { apps: ["splunk:/opt/splunk"], linux: false, backupType: t as "complete" });
      expect(p.backupType).toBe("complete");
      expect(p.components[0]!.paths).toEqual(["/opt/splunk"]);
    }
  });
  it("an application without a split says the complete backup is made", () => {
    const p = planExport(inv, { apps: ["postgresql:/var/lib/postgresql/16/main"], linux: false, backupType: "config" });
    expect(p.components[0]!.adapter).toBe("postgresql");
    expect(p.warnings.join(" ")).toContain("no separate configuration backup");
  });
});

describe("repository and Restic", () => {
  it("one stable, safe folder name per application", () => {
    const a = appSlug("splunk:/opt/splunk");
    expect(a).toMatch(/^splunk-opt-splunk-[0-9a-f]{8}$/);
    expect(appSlug("splunk:/opt/splunk")).toBe(a);
    expect(appSlug("splunk:/opt/Splunk")).not.toBe(a);
    expect(appSlug("x".repeat(300))).toMatch(/^[a-z0-9][a-z0-9._-]{0,62}$/);
  });
  it("the pinned release per architecture, with its SHA-256", () => {
    expect(resticFor("x86_64")).toMatchObject({ url: expect.stringMatching(/restic_0\.19\.1_linux_amd64\.bz2$/), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(resticFor("aarch64").url).toMatch(/linux_arm64\.bz2$/);
  });
});

describe("the retrieval command", () => {
  const files = [
    { name: "splunk.pass1.tar", bytes: 10, sha256: "a".repeat(64), snapshot: "1234567890abcdef" },
    { name: "APPLICATION.md", bytes: 5, sha256: "b".repeat(64), snapshot: "fedcba0987654321" },
    { name: "no-snapshot", bytes: 1, sha256: "c".repeat(64) },
  ];
  const env: Array<[string, string]> = [["RESTIC_REPOSITORY", "s3:s3.eu-north-1.amazonaws.com/b/repos/x"], ["RESTIC_PASSWORD", "pa'ss"], ["AWS_SESSION_TOKEN", "t"]];
  it("Linux: valid bash, pinned and checked Restic, read-only, each file checked, quotes safe", () => {
    const t = retrievalText("linux", "opsx-recovery-cedar-splunk-1", files, env, new Date("2026-12-09T10:00:00Z"));
    execFileSync("bash", ["-n"], { input: t });
    expect(t).toContain("sha256sum -c -");
    expect(t).toContain("restore --no-lock --no-cache 1234567890abcdef --target .");
    expect(t).toContain("RESTIC_PASSWORD='pa'\\''ss'");
    expect(t).not.toContain("no-snapshot");
    expect(t).toContain("2026-12-09T10:00:00.000Z");
  });
  it("Windows: PowerShell with the pinned zip's SHA-256 and a check per file", () => {
    const t = retrievalText("windows", "opsx-recovery-cedar-splunk-1", files, env);
    expect(t).toContain("restic_0.19.1_windows_amd64.zip");
    expect(t).toContain("Get-FileHash restic.zip -Algorithm SHA256");
    expect(t).toContain("$env:RESTIC_PASSWORD = 'pa''ss'");
    expect(t.match(/restore --no-lock --no-cache/g)).toHaveLength(2);
  });
});
