import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseKeyring } from "@opsx/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRecoveryPoint,
  copyRecoveryPoint,
  fileHeader,
  filePadding,
  newSigningKey,
  objectKey,
  readVerifiedFile,
  sha256,
  tarEnd,
  verifyRecoveryPoint,
  type Manifest,
  type SourceFile,
} from "./index";
import { LocalDiskStore } from "./store";

// Backup engine (test data only, in a temporary directory): round trip, corruption and tampering detected, a copy
// verified at its destination, and a downloaded .tar that the system's own tar extracts to identical files.

const ring = parseKeyring(`k1:${randomBytes(32).toString("base64")}`);
const signing = newSigningKey(ring, "ed-test");
let dir = "";
let store: LocalDiskStore;
const files: Record<string, Buffer> = {
  "etc/system/local/server.conf": Buffer.from("[general]\nserverName = splunk-01\n"),
  "var/lib/splunk/defaultdb/db/db_1_2_3/rawdata/journal.zst": randomBytes(1000),
  [`etc/apps/${"long-app-name-".repeat(9)}/default/app.conf`]: Buffer.from("[ui]\nlabel = long path\n"),
  "empty.txt": Buffer.alloc(0),
};
const source = (): SourceFile[] =>
  Object.entries(files).map(([path, body]) => ({
    path,
    kind: path.startsWith("etc/") ? "config" : "data",
    read: async function* () {
      for (let i = 0; i < body.length; i += 333) yield body.subarray(i, i + 333);
    },
  }));

const build = (id: string, s = store) =>
  buildRecoveryPoint({
    id,
    tenantId: "tenant-a",
    createdBy: "test",
    application: { adapter: "splunk-enterprise", version: "9.4.0", role: "standalone" },
    source: { kind: "fixture", ref: "test", host: null },
    consistency: { method: "test fixture", capturedAt: new Date().toISOString() },
    files: source(),
    store: s,
    ring,
    signingKey: signing,
    chunkBytes: 256,
  });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "opsx-backup-"));
  store = new LocalDiskStore(join(dir, "store"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("recovery points", () => {
  let m: Manifest;
  it("stores every file in encrypted chunks with a signed manifest, and reads them back identical", async () => {
    m = await build("rp-1");
    expect(m.totals).toEqual({
      files: 4,
      bytes: Object.values(files).reduce((s, b) => s + b.length, 0),
      chunks: m.inventory.reduce((s, f) => s + f.chunks.length, 0),
    });
    expect(m.inventory[1]!.chunks.length).toBe(4); // 1000 bytes in 256-byte chunks
    expect(m.signature).toMatchObject({ kid: "ed-test", alg: "Ed25519" });
    // Nothing is stored in plain.
    const stored = (await store.get(m.inventory[0]!.chunks[0]!.object))!;
    expect(stored.includes(Buffer.from("serverName"))).toBe(false);
    for (const [i, f] of m.inventory.entries()) {
      const parts: Buffer[] = [];
      for await (const p of readVerifiedFile(m, i, store, ring)) parts.push(p);
      expect(Buffer.concat(parts).equals(files[f.path]!)).toBe(true);
    }
    expect(await verifyRecoveryPoint(m, store, signing.publicKeyPem, { ring })).toMatchObject({
      ok: true,
      depth: "full",
      problems: [],
    });
  });

  it("detects one corrupted byte in one chunk, and names the file and chunk", async () => {
    const c = m.inventory[1]!.chunks[2]!;
    const good = (await store.get(c.object))!;
    const bad = Buffer.from(good);
    bad[20] = bad[20]! ^ 0xff;
    await store.put(c.object, bad);
    const r = await verifyRecoveryPoint(m, store, signing.publicKeyPem, { ring });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      expect.objectContaining({ path: m.inventory[1]!.path, object: c.object, issue: "changed" }),
    ]);
    await store.put(c.object, good);
  });

  it("detects a missing chunk and a tampered manifest", async () => {
    const c = m.inventory[0]!.chunks[0]!;
    const good = (await store.get(c.object))!;
    await store.delete(c.object);
    expect((await verifyRecoveryPoint(m, store, signing.publicKeyPem, { ring })).problems.map((p) => p.issue)).toEqual([
      "missing",
    ]);
    await store.put(c.object, good);
    const tampered: Manifest = {
      ...m,
      inventory: m.inventory.map((f, i) => (i === 0 ? { ...f, bytes: f.bytes + 1 } : f)),
    };
    expect(
      (await verifyRecoveryPoint(tampered, store, signing.publicKeyPem, { ring })).problems.map((p) => p.issue),
    ).toEqual(["signature"]);
    // A manifest signed with another key isn't OpsX's.
    expect((await verifyRecoveryPoint(m, store, newSigningKey(ring).publicKeyPem)).problems[0]!.issue).toBe(
      "signature",
    );
  });

  it("refuses chunks swapped between positions (their position is bound into the encryption)", async () => {
    const a = m.inventory[1]!.chunks[0]!;
    const b = m.inventory[1]!.chunks[1]!;
    const [ba, bb] = [(await store.get(a.object))!, (await store.get(b.object))!];
    const swapped: Manifest = {
      ...m,
      inventory: m.inventory.map((f, i) =>
        i === 1
          ? { ...f, chunks: [{ ...a, object: b.object, storedSha256: b.storedSha256 }, ...f.chunks.slice(1)] }
          : f,
      ),
    };
    const r = await verifyRecoveryPoint(swapped, store, signing.publicKeyPem, { ring });
    expect(r.problems.map((p) => p.issue)).toEqual(expect.arrayContaining(["signature", "corrupted"]));
    expect([ba, bb].every(Boolean)).toBe(true);
  });

  it("copies to another destination and verifies the copy there", async () => {
    const dest = new LocalDiskStore(join(dir, "dest"));
    const r = await copyRecoveryPoint(m, store, dest, signing.publicKeyPem);
    expect(r).toMatchObject({ ok: true, depth: "stored", checkedChunks: m.totals.chunks });
    expect(JSON.parse((await dest.get(objectKey("tenant-a", "rp-1", "manifest.json")))!.toString()).id).toBe("rp-1");
  });

  it("makes a .tar the system's tar extracts to identical files", async () => {
    const parts: Buffer[] = [];
    for (const [i, f] of m.inventory.entries()) {
      parts.push(fileHeader(f.path, f.bytes, f.mode, 1_700_000_000));
      for await (const p of readVerifiedFile(m, i, store, ring)) parts.push(p);
      parts.push(filePadding(f.bytes));
    }
    parts.push(tarEnd());
    const tarPath = join(dir, "rp-1.tar");
    await writeFile(tarPath, Buffer.concat(parts));
    const out = join(dir, "extracted");
    execFileSync("mkdir", ["-p", out]);
    execFileSync("tar", ["-xf", tarPath, "-C", out]);
    for (const [path, body] of Object.entries(files))
      expect(sha256(await readFile(join(out, path))), path).toBe(sha256(body));
  });

  it("rejects object keys that would escape the store", async () => {
    await expect(store.put("../outside", Buffer.from("x"))).rejects.toThrow(/Invalid object key/);
    await expect(store.put("/abs", Buffer.from("x"))).rejects.toThrow(/Invalid object key/);
  });
});
