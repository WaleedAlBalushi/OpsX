import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Put, Req } from "@nestjs/common";
import { GetBucketLocationCommand } from "@aws-sdk/client-s3";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { backupStorage, maintainRepo, usage, type RepoRow } from "./backup";
import { assume, BUCKET, REGION, s3Client, whoAmI, type Storage } from "./s3";
import { removeTestData, runStorageTest, type TestResult } from "./storage-test";
import { passwordOk } from "./exports.controller";
import { obsoleteRepos, retireRepo } from "./obsolete";
import { uuid } from "../validate";

// Backup storage (ADR-0016 amendment 4): the S3 bucket, found roles, and its real test. Home: Recovery › Advanced.
// An admin sets it once (bucket name only; account and region are found) and tests it; everyone else reads the result.

interface Row { bucket: string; region: string; account_id: string; test_state: string; test_result: TestResult | null; tested_at: Date | null; test_data: boolean; updated_at: Date }

const STALE_RUN = "test_state = 'running' AND updated_at < NOW() - INTERVAL '10 minutes'";

async function storageRow(): Promise<(Row & { st: Storage }) | null> {
  const r = await one<Row>("SELECT bucket, region, account_id, test_state, test_result, tested_at, test_data, updated_at FROM backup_storage");
  return r ? { ...r, st: { bucket: r.bucket, region: r.region, accountId: r.account_id } } : null;
}

/** The bucket's region, asked as OpsX's upkeep role (needs the roles in place). */
async function findRegion(bucket: string, accountId: string): Promise<string> {
  const m = await assume({ bucket, region: "us-east-1", accountId }, "Maintainer", null, null);
  const c = s3Client("us-east-1", m, true);
  return (await c.send(new GetBucketLocationCommand({ Bucket: bucket }))).LocationConstraint || "us-east-1";
}

/** The bucket OpsX uses, for the connection command (it then doesn't ask again). */
export async function storageParam(): Promise<{ bucket: string; region: string } | null> {
  const r = await one<{ bucket: string; region: string }>("SELECT bucket, region FROM backup_storage");
  return r ?? null;
}

/**
 * The connection command set up a backup bucket (ADR-0016 amendment 4): OpsX registers it and tests it. Only a bucket in
 * OpsX's own account (its roles live there). Nothing happens when that bucket is registered already and its test passed
 * or runs; a failed or never-run test runs again.
 */
export async function registerStorage(bucket: string, region: string, by: string): Promise<string> {
  if (!BUCKET.test(bucket) || !REGION.test(region)) return "The script reported no valid bucket.";
  const accountId = (await whoAmI(region)).account;
  const before = await storageRow();
  const stale = before?.test_state === "running" && Date.now() - new Date(before.updated_at).getTime() > 10 * 60_000;
  if (before?.bucket === bucket && before.region === region && (before.test_state === "passed" || (before.test_state === "running" && !stale)))
    return `Backup storage ${bucket} was registered before; its test ${before.test_state === "passed" ? "passed" : "runs"}.`;
  if (before?.test_state === "running" && !stale) return `A storage test of ${before.bucket} runs; ${bucket} isn't registered now. Run the command again later.`;
  await query(
    `INSERT INTO backup_storage (id, bucket, region, account_id) VALUES (true, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET bucket = $1, region = $2, account_id = $3, test_state = 'never', test_result = NULL, tested_at = NULL, updated_at = NOW()`,
    [bucket, region, accountId],
  );
  await audit({ system: "connection" }, "backup.storage.saved", { type: "backup_storage", id: bucket }, { region, accountId, before: before?.bucket ?? null, by });
  await startTest(by);
  return `Backup storage ${bucket} (${region}) registered; OpsX tests it now (Recovery › Backup storage).`;
}

/** Runs the test in the background; one at a time (a run older than 10 minutes counts as failed). */
async function startTest(by: string): Promise<void> {
  const claimed = await one("UPDATE backup_storage SET test_state = 'running', updated_at = NOW() WHERE test_state <> 'running' OR (" + STALE_RUN + ") RETURNING bucket");
  if (!claimed) throw new ConflictException("A test is running already.");
  const s = (await storageRow())!;
  void (async () => {
    let result: TestResult;
    // runStorageTest keeps its own errors as checks; this guards only the database writes below.
    try {
      result = await runStorageTest(s.st);
    } catch (e) {
      result = { checks: [{ name: "Test", state: "fail", detail: e instanceof Error ? e.message : String(e) }] };
    }
    const passed = result.checks.length > 0 && result.checks.every((c) => c.state !== "fail");
    await query("UPDATE backup_storage SET test_state = $1, test_result = $2, tested_at = NOW(), test_data = $3, updated_at = NOW()",
      [passed ? "passed" : "failed", JSON.stringify(result), !!result.recovery]);
    await audit({ system: "backup-storage" }, "backup.storage.tested", { type: "backup_storage", id: s.bucket },
      { passed, failed: result.checks.filter((c) => c.state === "fail").map((c) => c.name), by });
  })().catch((e) => console.error("backup storage test: could not record the result", e instanceof Error ? e.message : e));
}

@Controller("recovery/storage")
export class BackupStorageController {
  @Get()
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async get(@Req() req: AuthedRequest) {
    const r = await storageRow();
    if (!r) return { configured: false };
    const stale = r.test_state === "running" && Date.now() - new Date(r.updated_at).getTime() > 10 * 60_000;
    const result = r.test_result && req.auth.user.role !== "admin" ? { checks: r.test_result.checks } : r.test_result; // the test password: admins only
    return { configured: true, bucket: r.bucket, region: r.region, accountId: r.account_id, testState: stale ? "failed" : r.test_state, testResult: result, testedAt: r.tested_at, testData: r.test_data, stale,
      usage: r.test_state === "passed" ? await usage() : null, obsolete: r.test_state === "passed" ? await obsoleteRepos() : [] };
  }

  /** Retires a repository no longer used, once OpsX has proved its files are in a newer backup of the item holding them
   *  (nothing is removed otherwise). Admins, with the password. */
  @Post("repositories/:id/retire")
  @Roles("admin")
  async retire(@Param("id") id: string, @Body() b: Record<string, unknown> | undefined, @Req() req: AuthedRequest) {
    await passwordOk(req, b);
    const r = await retireRepo(uuid(id), req.auth.user);
    await audit(req.auth.user, r.retired ? "backup.repository.retire_done" : "backup.repository.retire_refused", { type: "backup_repo", id }, { detail: r.detail.slice(0, 300) }, clientIp(req));
    return r;
  }

  /** Upkeep of every repository now (prune what was forgotten, check, statistics), in the background. Admins. */
  @Post("maintain")
  @Roles("admin")
  async maintain(@Req() req: AuthedRequest) {
    const st = await backupStorage();
    if (!st) throw new ConflictException("The backup storage isn't tested yet.");
    const repos = await query<RepoRow>("SELECT * FROM backup_repos WHERE initialized_at IS NOT NULL AND bucket = $1 AND retired_at IS NULL", [st.bucket]);
    await audit(req.auth.user, "backup.upkeep_requested", { type: "backup_storage", id: st.bucket }, { repositories: repos.length }, clientIp(req));
    void (async () => {
      for (const r of repos) await maintainRepo(r, st).catch((e: unknown) => console.error(`backup upkeep ${r.id}: ${e instanceof Error ? e.message : String(e)}`));
    })();
    return { repositories: repos.length, note: "Prune, check and statistics run now, one repository after the other." };
  }

  /** Save the bucket (account and region are found), then test it. */
  @Put()
  @Roles("admin")
  async save(@Body() b: Record<string, unknown> | undefined, @Req() req: AuthedRequest) {
    const bucket = String(b?.bucket ?? "").trim();
    if (!BUCKET.test(bucket)) throw new BadRequestException("Enter the bucket's name (3–63 lower-case letters, digits, dots or dashes).");
    let accountId: string;
    let region: string;
    try {
      accountId = (await whoAmI("us-east-1")).account;
      region = await findRegion(bucket, accountId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new BadRequestException(`OpsX could not reach the bucket as OpsXBackupMaintainer: ${msg}. Run OpsX's connection command (Add connection) in CloudShell and choose this bucket.`);
    }
    if (!REGION.test(region)) throw new BadRequestException(`Unexpected region ${region}.`);
    const before = await storageRow();
    if (before?.test_state === "running") throw new ConflictException("A test is running; wait for it.");
    await query(
      `INSERT INTO backup_storage (id, bucket, region, account_id, updated_by) VALUES (true, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET bucket = $1, region = $2, account_id = $3, updated_by = $4, test_state = 'never', test_result = NULL, tested_at = NULL, updated_at = NOW()`,
      [bucket, region, accountId, req.auth.user.id],
    );
    await audit(req.auth.user, "backup.storage.saved", { type: "backup_storage", id: bucket }, { region, accountId, before: before?.bucket ?? null }, clientIp(req));
    await startTest(req.auth.user.username);
    return { bucket, region, accountId, testState: "running" };
  }

  @Post("test")
  @Roles("admin")
  async test(@Req() req: AuthedRequest) {
    if (!(await storageRow())) throw new NotFoundException("Save the bucket first.");
    await startTest(req.auth.user.username);
    return { testState: "running" };
  }

  /** Removes the test's repositories and probe objects (OpsX's upkeep role; real customers' folders are never touched). */
  @Delete("test-data")
  @Roles("admin")
  async removeTest(@Req() req: AuthedRequest) {
    const r = await storageRow();
    if (!r) throw new NotFoundException();
    if (r.test_state === "running" && !(Date.now() - new Date(r.updated_at).getTime() > 10 * 60_000)) throw new ConflictException("A test is running; wait for it.");
    const removed = await removeTestData(r.st);
    await query("UPDATE backup_storage SET test_data = false, test_result = test_result - 'recovery', updated_at = NOW()");
    await audit(req.auth.user, "backup.storage.test_data_removed", { type: "backup_storage", id: r.bucket }, { objects: removed }, clientIp(req));
    return { removed };
  }
}
