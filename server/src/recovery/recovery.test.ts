import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { REC_AGENT, REC_HELPER, REC_INSTALLER } from "../operations/splunkctl-bundle";
import { agentConnectionProblem } from "./channel";
import { recInstallCommand, recInstallProblem } from "./install";
import { assembleInventory, briefOf, decodeAgent, RC_MARK, rcRequestArgv, RecoveryError, type InventoryPage } from "./protocol";

// Recovery agent (ADR-0016): the answer format, the paged inventory and its checksum, the channel rules and the
// install command. The agent itself is checked on a real Linux machine by deploy/recovery/test-recover.sh.

const answer = (o: unknown) => `${RC_MARK}${deflateSync(Buffer.from(JSON.stringify(o))).toString("base64")}\n`;
const deploy = (f: string) => readFileSync(resolve(__dirname, "../../../deploy/recovery", f), "utf8");

function pagesOf(inv: unknown, size = 40): { pages: InventoryPage[]; sha: string } {
  const blob = deflateSync(Buffer.from(JSON.stringify(inv)));
  const sha = createHash("sha256").update(blob).digest("hex");
  const n = Math.ceil(blob.length / size);
  const pages = Array.from({ length: n }, (_, i) => ({ page: i, pages: n, sha256: sha, data: blob.subarray(i * size, (i + 1) * size).toString("base64") }));
  return { pages, sha };
}

describe("recovery agent protocol", () => {
  it("sends one verb and one base64url JSON argument", () => {
    expect(rcRequestArgv("inventory", { page: 0 })).toEqual(["inventory", "eyJwYWdlIjowfQ"]);
    expect(() => rcRequestArgv("discover", { x: "a".repeat(5000) })).toThrow(RecoveryError);
  });

  it("decodes answers and says plainly what went wrong", () => {
    expect(decodeAgent({ exitCode: 0, stdout: answer({ opsx_recover: 1, version: "0.1.0" }), stderr: "" })).toMatchObject({ version: "0.1.0" });
    expect(() => decodeAgent({ exitCode: 3, stdout: "", stderr: "not set up: helper missing" })).toThrow(/isn't set up/);
    expect(() => decodeAgent({ exitCode: 2, stdout: "", stderr: "refused: unknown request" })).toThrow(/refused/);
    expect(() => decodeAgent({ exitCode: 0, stdout: `${RC_MARK}not-zlib`, stderr: "" })).toThrow(/couldn't be decoded/);
    // A stopped job's status is an answer (its state and why), not a failed call.
    expect(decodeAgent({ exitCode: 0, stdout: answer({ state: "interrupted", error: "the job stopped" }), stderr: "" })).toMatchObject({ state: "interrupted" });
    expect(() => decodeAgent({ exitCode: 4, stdout: answer({ error: "disk full", code: "failed" }), stderr: "" })).toThrow(/The agent failed: disk full/);
    expect(() => decodeAgent({ exitCode: 0, stdout: "hello", stderr: "" })).toThrow(/not as the OpsX recovery agent/);
    const e = (() => {
      try {
        decodeAgent({ exitCode: 2, stdout: answer({ error: "a discovery is already running", code: "refused" }), stderr: "" });
      } catch (x) {
        return x as RecoveryError;
      }
    })();
    expect(e?.code).toBe("refused");
  });

  it("puts the paged inventory back together only when every page belongs and the checksum matches", () => {
    const inv = { opsx_recover: 1, packages: { items: Array.from({ length: 50 }, (_, i) => [`pkg${i}`, "1.0"]) } };
    const { pages, sha } = pagesOf(inv);
    expect(pages.length).toBeGreaterThan(2);
    expect(assembleInventory([...pages].reverse(), sha)).toEqual(inv);
    expect(() => assembleInventory(pages.slice(1), sha)).toThrow(/don't belong together/);
    const damaged = pages.map((p, i) => (i === 1 ? { ...p, data: Buffer.from("x".repeat(30)).toString("base64") } : p));
    expect(() => assembleInventory(damaged, sha)).toThrow(/checksum doesn't match/);
    const other = pagesOf({ opsx_recover: 1, other: true });
    expect(() => assembleInventory([pages[0]!, ...other.pages.slice(1)], sha)).toThrow(/don't belong together/);
    const notOurs = pagesOf({ hello: 1 });
    expect(() => assembleInventory(notOurs.pages, notOurs.sha)).toThrow(/isn't from the OpsX recovery agent/);
  });

  it("gives a short view of a discovery without inventing sizes", () => {
    const b = briefOf({
      host: { hostname: "splunk-01", os: { pretty: "Ubuntu 22.04.4 LTS", family: "debian" }, arch: "x86_64", provider: { name: "aws" } },
      apps: [
        { name: "Splunk Enterprise", adapter: "splunk", support: "supported", version: "9.3.1", bytes: 5_000_000, sizePartial: false, warnings: ["x"] },
        { name: "PostgreSQL (container db)", adapter: "postgresql", support: "supported", bytes: null, sizePartial: true },
      ],
      unreadable: [{ what: "a", why: "b" }], secrets: [], notPortable: [{}, {}], candidates: [{}], agentVersion: "0.1.0", at: "2026-12-01T10:00:00Z",
    })!;
    expect(b).toMatchObject({ os: "Ubuntu 22.04.4 LTS", provider: "aws", appBytes: 5_000_000, sizePartial: true, unreadable: 1, notPortable: 2, warnings: 1 });
    expect(b.apps[1]).toMatchObject({ bytes: null, partial: true });
    expect(briefOf(null)).toBeNull();
  });
});

describe("recovery agent channel and install", () => {
  it("uses only its own SSM document or SSH user", () => {
    expect(agentConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-RecoveryExport" }, username: null })).toBeNull();
    expect(agentConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-FileRead" }, username: null })).toMatch(/OpsX-RecoveryExport/);
    expect(agentConnectionProblem({ kind: "ssh", settings: null, username: "opsx-fsread" })).toMatch(/opsx-recover/);
    expect(agentConnectionProblem({ kind: "ssh", settings: null, username: "opsx-recover" })).toBeNull();
    expect(agentConnectionProblem({ kind: "splunk", settings: null, username: null })).toMatch(/SSH or AWS SSM/);
  });

  it("the bundled agent equals deploy/recovery (else run deploy/splunk-control/bundle.sh)", () => {
    expect(REC_AGENT).toBe(deploy("opsx-recover"));
    expect(REC_HELPER).toBe(deploy("recover.py"));
    expect(REC_INSTALLER).toBe(deploy("install.sh"));
  });

  it("passes OpsX's signing key and the backup bucket to the installer, nothing else as a store", () => {
    const c = recInstallCommand({ signingKey: "MCowBQYDK2VwAyEAabcdefghijklmnopqrstuvwxyz0123456789ABCDEFG=", stores: ["s3:opsx-backups-lab-2026"] });
    expect(c.trim().split("\n").pop()).toMatch(/'--signing-key' 'MCow[A-Za-z0-9+\/=]+' '--store' 's3:opsx-backups-lab-2026'$/);
    for (const bad of ["http://10.0.1.5:15180", "folder:/mnt/backup", "s3:x; rm -rf /"]) expect(() => recInstallCommand({ stores: [bad] })).toThrow(/isn't an S3 bucket/);
  });

  it("writes three files, checks two hashes, passes options single-quoted", () => {
    const c = recInstallCommand({ roots: ["/opt", "/etc"], deny: ["/srv/private"], sshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample opsx" });
    expect(c).toContain("<<'OPSX_RECAGENT_EOF'\n#!/usr/bin/env bash\n# OpsX recovery agent");
    const last = c.trim().split("\n").pop()!;
    expect(last.match(/[0-9a-f]{64} {2}\/root\/opsx-recover-setup\//g)).toHaveLength(2);
    expect(last).toMatch(/install\.sh '--root' '\/opt' '--root' '\/etc' '--deny' '\/srv\/private' '--ssh-key' 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample opsx'$/);
  });

  it("refuses anything that could break out of the quotes", () => {
    expect(recInstallProblem({ roots: ["/opt/$(id)"] })).toMatch(/absolute path/);
    expect(recInstallProblem({ deny: ["../etc"] })).toMatch(/absolute path/);
    expect(recInstallProblem({ sshKey: "ssh-ed25519 AAAA'x" })).toMatch(/public key/);
    expect(() => recInstallCommand({ roots: ["/a b"] })).toThrow();
  });
});
