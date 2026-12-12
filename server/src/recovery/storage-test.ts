import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketEncryptionCommand,
  GetBucketLocationCommand,
  GetBucketPolicyCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  ListObjectsV2Command,
  PutBucketVersioningCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { assume, backupSummary, isDenied, maintainerPolicy, repoPrefix, repoUrl, restic, RESTIC_SHA256, RESTIC_VERSION, s3Client, sessionPolicy, whoAmI, type Creds, type Scope, type Storage } from "./s3";

// The real test of the backup storage: every check runs against AWS, and a check is "ok" only when AWS answered as
// expected. "Denied" checks pass only on an AccessDenied answer, never on any other error. Test data lives under two
// fixed test ids (never a real customer); the first repository stays for the owner's check without OpsX, until removed.

export interface Check { name: string; state: "ok" | "fail" | "warn"; detail: string }
export interface TestResult { checks: Check[]; recovery?: { repo: string; password: string; file: string; command: string } }

export const TEST_A: Scope = { customer: "00000000-0000-4000-8000-0000000000a1", server: "00000000-0000-4000-8000-0000000000a2", app: "opsx-storage-test" };
export const TEST_B: Scope = { customer: "00000000-0000-4000-8000-0000000000b1", server: "00000000-0000-4000-8000-0000000000b2", app: "opsx-storage-test" };
const FOLDER = "/tmp/opsx-storage-test";
const FILE = `${FOLDER}/hello.txt`;

const s3 = (st: Storage, c: Creds) => s3Client(st.region, c);
const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** Deletes every object under a prefix (maintainer only). Returns how many. */
export async function deletePrefix(st: Storage, c: Creds, prefix: string): Promise<number> {
  const client = s3(st, c);
  let n = 0;
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: st.bucket, Prefix: prefix, ContinuationToken: token }));
    const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (keys.length) {
      const r = await client.send(new DeleteObjectsCommand({ Bucket: st.bucket, Delete: { Objects: keys, Quiet: true } }));
      if (r.Errors?.length) throw new Error(`Could not delete ${r.Errors.length} objects under ${prefix}: ${r.Errors[0].Code}`);
      n += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return n;
}

/** Removes everything the test made: both test customers' folders and the probe/ folder. */
export async function removeTestData(st: Storage): Promise<number> {
  const m = await assume(st, "Maintainer", null, null);
  let n = 0;
  for (const p of [`repos/${TEST_A.customer}/`, `repos/${TEST_B.customer}/`, "probe/"]) n += await deletePrefix(st, m, p);
  return n;
}

/** Runs every check; an unexpected error ends the test but keeps the checks done so far. */
export async function runStorageTest(st: Storage): Promise<TestResult> {
  const checks: Check[] = [];
  try {
    return await testSteps(st, checks);
  } catch (e) {
    checks.push({ name: "Test stopped", state: "fail", detail: errText(e) });
    return { checks };
  } finally {
    rmSync(FOLDER, { recursive: true, force: true });
  }
}

async function testSteps(st: Storage, checks: Check[]): Promise<TestResult> {
  const add = (name: string, ok: boolean, detail: string, warn = false) => checks.push({ name, state: ok ? "ok" : warn ? "warn" : "fail", detail });
  /** Passes only when AWS refuses; a success is a failed check (and is reported as a security gap). */
  const refused = async (name: string, what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      add(name, false, `AWS allowed it: ${what}. Check the roles and the bucket policy.`);
    } catch (e) {
      add(name, isDenied(errText(e)), isDenied(errText(e)) ? `Refused by AWS, as it should be (${what}).` : `Unexpected answer: ${errText(e)}`);
    }
  };
  const step = async (name: string, fn: () => Promise<string>) => {
    try {
      add(name, true, await fn());
      return true;
    } catch (e) {
      add(name, false, errText(e));
      return false;
    }
  };

  // 1. Who OpsX is, and the bucket's settings (read by the maintainer).
  if (!(await step("OpsX's AWS identity", async () => {
    const me = await whoAmI(st.region);
    if (me.account !== st.accountId) throw new Error(`OpsX runs in account ${me.account}, the storage was set for ${st.accountId}.`);
    return `${me.arn}`;
  }))) return { checks };
  let m: Creds;
  try {
    m = await assume(st, "Maintainer", null, null);
    add("OpsX upkeep role (OpsXBackupMaintainer)", true, "Assumed for one hour.");
  } catch (e) {
    add("OpsX upkeep role (OpsXBackupMaintainer)", false, `${errText(e)}. Run OpsX's connection command (Add connection) in CloudShell and choose this bucket.`);
    return { checks };
  }
  const mc = s3(st, m);
  await step("Bucket and region", async () => {
    const loc = (await mc.send(new GetBucketLocationCommand({ Bucket: st.bucket }))).LocationConstraint || "us-east-1";
    if (loc !== st.region) throw new Error(`The bucket is in ${loc}, not ${st.region}.`);
    return `${st.bucket} in ${loc}.`;
  });
  await step("Public access blocked", async () => {
    const c = (await mc.send(new GetPublicAccessBlockCommand({ Bucket: st.bucket }))).PublicAccessBlockConfiguration;
    if (!c?.BlockPublicAcls || !c.IgnorePublicAcls || !c.BlockPublicPolicy || !c.RestrictPublicBuckets) throw new Error("Block Public Access is not fully on.");
    return "All four Block Public Access settings are on.";
  });
  await step("Encryption at rest", async () => {
    const r = await mc.send(new GetBucketEncryptionCommand({ Bucket: st.bucket }));
    const alg = r.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm;
    if (!alg) throw new Error("No default encryption.");
    return `S3 default encryption ${alg}; Restic also encrypts every backup before it leaves the server.`;
  });
  await step("Bucket policy: HTTPS only, only OpsX upkeep deletes", async () => {
    const p = (await mc.send(new GetBucketPolicyCommand({ Bucket: st.bucket }))).Policy ?? "";
    const missing = ["OpsXBackupTlsOnly", "OpsXBackupOnlyMaintainerDeletes"].filter((s) => !p.includes(s));
    if (missing.length) throw new Error(`The bucket policy lacks ${missing.join(" and ")}.`);
    return "Both statements are in the bucket policy.";
  });
  let policy = "";
  try {
    policy = (await mc.send(new GetBucketPolicyCommand({ Bucket: st.bucket }))).Policy ?? "";
  } catch {
    /* reported just above */
  }
  const hardened = ["OpsXBackupNoPermanentDelete", "OpsXBackupRolesCantChangeBucket"].every((x) => policy.includes(x));
  add("Bucket policy: no permanent deletes, OpsX can't change the bucket", hardened, hardened ? "Both statements are in the bucket policy."
    : "Not yet: run OpsX's connection command once to add them (versioning protection and a bucket OpsX's roles can't reconfigure).", true);
  let versioned = false;
  try {
    const v = (await mc.send(new GetBucketVersioningCommand({ Bucket: st.bucket }))).Status;
    versioned = v === "Enabled";
    add("Versioning", versioned, versioned ? "On: an overwritten or deleted backup object is kept as an older version for 30 days and can be brought back."
      : "Off: an overwritten backup object would be found by Restic's check, but not undone. Run OpsX's connection command once to turn it on.", true);
  } catch (e) {
    add("Versioning", false, errText(e));
  }

  // 2. Fresh test folders, then the repository OpsX creates.
  await removeTestData(st);
  const password = randomBytes(24).toString("base64url");
  const repoA = repoUrl(st, TEST_A);
  if (!(await step("Restic: OpsX creates a repository", async () => {
    const r = await restic(["init"], repoA, password, m, st.region);
    if (r.code !== 0) throw new Error(r.err.trim().slice(-500) || `restic exited with ${r.code}`);
    return `Repository ${repoPrefix(TEST_A)} (Restic ${RESTIC_VERSION}).`;
  }))) return { checks };

  // 3. Writer: tags required, one application, backups and dedup.
  await refused("A server's session needs customer and server tags", "AssumeRole OpsXBackupWriter without tags", () => assume(st, "Writer", null, null));
  const wA = await assume(st, "Writer", TEST_A, sessionPolicy(st, "Writer", TEST_A));
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(FILE, `OpsX storage test ${new Date().toISOString()}\n${randomBytes(256 * 1024).toString("base64")}\n`);
  let first = 0;
  await step("Restic: a server backs up straight to S3", async () => {
    const r = await restic(["backup", FOLDER, "--json", "--tag", "opsx-storage-test"], repoA, password, wA, st.region);
    const s = backupSummary(r.out);
    if (r.code !== 0 || !s) throw new Error(r.err.trim().slice(-500) || `restic exited with ${r.code}`);
    first = s.dataAdded;
    return `Snapshot ${s.snapshotId.slice(0, 8)}: ${s.processed} bytes read, ${s.dataAdded} bytes new.`;
  });
  await step("Restic: the second backup stores only changes", async () => {
    const r = await restic(["backup", FOLDER, "--json", "--tag", "opsx-storage-test"], repoA, password, wA, st.region);
    const s = backupSummary(r.out);
    if (r.code !== 0 || !s) throw new Error(r.err.trim().slice(-500) || `restic exited with ${r.code}`);
    // Unchanged files are not stored again; a few hundred bytes of folder metadata are (Restic 0.19.1, measured).
    if (!(first > 0) || s.dataAdded > first * 0.05) throw new Error(`The second backup added ${s.dataAdded} bytes (first: ${first}).`);
    return `Unchanged data was not stored again: ${s.dataAdded} bytes of metadata added (first backup: ${first}).`;
  });

  // 4. Isolation and deletion protection, straight against S3.
  const wc = s3(st, wA);
  await refused("Customer isolation: write", "test customer A writing into test customer B's folder", () =>
    wc.send(new PutObjectCommand({ Bucket: st.bucket, Key: `${repoPrefix(TEST_B)}/data/x`, Body: "x" })));
  await refused("Customer isolation: list", "listing another customer's folder", () =>
    wc.send(new ListObjectsV2Command({ Bucket: st.bucket, Prefix: `repos/${TEST_B.customer}/` })));
  await refused("One application per session", "writing into another application on the same server", () =>
    wc.send(new PutObjectCommand({ Bucket: st.bucket, Key: `${repoPrefix({ ...TEST_A, app: "other-app" })}/data/x`, Body: "x" })));
  await refused("A backup job can't delete backups", "deleting the repository's config file", () =>
    wc.send(new DeleteObjectCommand({ Bucket: st.bucket, Key: `${repoPrefix(TEST_A)}/config` })));
  await step("Restic: a backup job can't forget or prune", async () => {
    const r = await restic(["forget", "--keep-last", "1", "--prune"], repoA, password, wA, st.region);
    if (r.code === 0) throw new Error("Restic forgot snapshots with a server's session.");
    if (!isDenied(r.err)) throw new Error(`Failed, but not because AWS refused: ${r.err.trim().slice(-300)}`);
    return "Refused by AWS: deleting snapshots needs OpsX's upkeep role.";
  });

  // Upkeep sessions are narrowed to one repository; nobody deletes an object's versions; OpsX can't turn versioning off.
  await refused("An upkeep session reaches one repository only", "OpsX's upkeep session for test customer A writing into test customer B's repository", async () => {
    const one = await assume(st, "Maintainer", null, maintainerPolicy(st, [`${repoPrefix(TEST_A)}/`]));
    await s3(st, one).send(new PutObjectCommand({ Bucket: st.bucket, Key: `${repoPrefix(TEST_B)}/data/x`, Body: "x" }));
  });
  if (hardened) {
    const put = await mc.send(new PutObjectCommand({ Bucket: st.bucket, Key: "probe/version-check.txt", Body: "OpsX: nobody may delete this object's versions." }));
    await refused("Backups can't be removed for good, by OpsX either", "OpsX's upkeep role deleting an object version", () =>
      mc.send(new DeleteObjectCommand({ Bucket: st.bucket, Key: "probe/version-check.txt", VersionId: put.VersionId ?? "null" })));
    // Asked with the state the bucket already has: even if AWS wrongly allowed it, nothing would change.
    if (versioned)
      await refused("OpsX can't change versioning", "OpsX's upkeep role setting the bucket's versioning", () =>
        mc.send(new PutBucketVersioningCommand({ Bucket: st.bucket, VersioningConfiguration: { Status: "Enabled" } })));
  }

  // 5. Reader: retrieval reads, can't write; another customer's session can't open the repository.
  const rA = await assume(st, "Reader", TEST_A, sessionPolicy(st, "Reader", TEST_A));
  await step("Restic: retrieval lists and restores", async () => {
    // --no-lock: a read-only session can't write Restic's lock file.
    const snaps = await restic(["snapshots", "--json", "--no-lock"], repoA, password, rA, st.region);
    const n = snaps.code === 0 ? (JSON.parse(snaps.out) as unknown[]).length : -1;
    if (n !== 2) throw new Error(snaps.code === 0 ? `Expected 2 snapshots, found ${n}.` : snaps.err.trim().slice(-300));
    const dump = await restic(["dump", "--no-lock", "latest", FILE], repoA, password, rA, st.region);
    if (dump.code !== 0 || !dump.out.startsWith("OpsX storage test")) throw new Error(dump.err.trim().slice(-300) || "The restored file differs.");
    return "Both snapshots are there (none was deleted) and the file comes back unchanged.";
  });
  await step("Restic: retrieval can't write", async () => {
    const r = await restic(["backup", FOLDER], repoA, password, rA, st.region);
    if (r.code === 0) throw new Error("A read-only session wrote a backup.");
    if (!isDenied(r.err)) throw new Error(`Failed, but not because AWS refused: ${r.err.trim().slice(-300)}`);
    return "Refused by AWS.";
  });
  await step("Restic: another customer's session can't open it", async () => {
    const wB = await assume(st, "Writer", TEST_B, sessionPolicy(st, "Writer", TEST_B));
    const r = await restic(["snapshots", "--no-lock"], repoA, password, wB, st.region);
    if (r.code === 0) throw new Error("Another customer's session read this repository.");
    if (!isDenied(r.err)) throw new Error(`Failed, but not because AWS refused: ${r.err.trim().slice(-300)}`);
    return "Refused by AWS, even with the right password.";
  });

  // 6. Upkeep by OpsX: check, then forget + prune keeps one snapshot.
  await step("Restic: OpsX checks and prunes", async () => {
    const c = await restic(["check"], repoA, password, m, st.region);
    if (c.code !== 0) throw new Error(c.err.trim().slice(-300));
    const f = await restic(["forget", "--keep-last", "1", "--prune"], repoA, password, m, st.region);
    if (f.code !== 0) throw new Error(f.err.trim().slice(-300));
    return "Integrity check passed; the older snapshot was forgotten and pruned.";
  });

  const repo = `s3:s3.${st.region}.amazonaws.com/${st.bucket}/${repoPrefix(TEST_A)}`;
  return { checks, recovery: { repo, password, file: FILE, command: recoveryCommand(repo, password) } };
}

/** Unpacks restic's .bz2 with bunzip2, or with Python's own bz2 where bunzip2 isn't installed. */
export const BUNZIP = (from: string, to: string) =>
  `{ if command -v bunzip2 >/dev/null; then bunzip2 -c ${from} > ${to}; else python3 -c 'import bz2,shutil,sys;shutil.copyfileobj(bz2.open(sys.argv[1]),open(sys.argv[2],"wb"))' ${from} ${to}; fi; } && rm -f ${from}`;

/** The owner's check without OpsX: in CloudShell, with their own AWS sign-in, read the test repository. */
export function recoveryCommand(repo: string, password: string): string {
  const url = `https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}/restic_${RESTIC_VERSION}_linux_`;
  return [
    `A=amd64; H=${RESTIC_SHA256.linux_amd64}; [ "$(uname -m)" = aarch64 ] && A=arm64 && H=${RESTIC_SHA256.linux_arm64}`,
    `curl -fsSLo /tmp/restic.bz2 ${url}$A.bz2 && echo "$H  /tmp/restic.bz2" | sha256sum -c - && ${BUNZIP("/tmp/restic.bz2", "/tmp/restic")} && chmod +x /tmp/restic`,
    `eval "$(aws configure export-credentials --format env)"`,
    `export RESTIC_REPOSITORY='${repo}' RESTIC_PASSWORD='${password}'`,
    `/tmp/restic snapshots --no-cache --no-lock && /tmp/restic dump --no-cache --no-lock latest ${FILE} | head -c 60; echo`,
  ].join("\n");
}
