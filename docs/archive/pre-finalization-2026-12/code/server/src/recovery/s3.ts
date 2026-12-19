import { spawn } from "node:child_process";
import { constants, createPublicKey, publicEncrypt } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { HTTP } from "../aws/client";

// Backup storage on S3 (ADR-0016 amendment 4). OpsX never holds permanent keys: its own role (the default chain, on
// EC2 the instance role) assumes one of three roles that the connection command makes (stack OpsX-Backup-Storage, deploy/aws/backup-storage.yaml), for at most one hour
// (role chaining). Writer and reader sessions carry customer + server tags (the role allows only that folder) and a
// session policy that narrows them to one application. The maintainer is OpsX's own upkeep: init, prune, check, usage.

export type BackupRole = "Writer" | "Reader" | "Maintainer";
export interface Storage { bucket: string; region: string; accountId: string }
export interface Scope { customer: string; server: string; app: string }
export interface Creds { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiration?: Date }

export const RESTIC_VERSION = "0.19.1";
/** SHA-256 of the official release files (github.com/restic/restic/releases, SHA256SUMS of v0.19.1). */
export const RESTIC_SHA256 = {
  linux_amd64: "f415415624dcc452f2a02b8c33641791a8c6d6d3b65bbb3543fcf9a25151585c",
  linux_arm64: "a5f64aaab53d51e311fa3829124c5b703f2d14cf187d8640b6be3b2b49376465",
  windows_amd64: "da948ad707ed690426473aaba2046cd61f8f90f6f0e7dab6be0d5796531de67d",
} as const;
export const RESTIC = process.env.OPSX_RESTIC || "/usr/local/bin/restic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const APP = /^[a-z0-9][a-z0-9._-]{0,62}$/;
export const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
export const REGION = /^[a-z]{2}(-[a-z]+)+-[0-9]$/;

export const roleArn = (st: Storage, r: BackupRole) => `arn:aws:iam::${st.accountId}:role/OpsXBackup${r}`;

// An S3-compatible endpoint and an STS endpoint instead of AWS's, for the integration test (never set in production).
const S3_ENDPOINT = (process.env.OPSX_S3_ENDPOINT ?? "").replace(/\/+$/, "");
const STS_ENDPOINT = (process.env.OPSX_STS_ENDPOINT ?? "").replace(/\/+$/, "");
export const stsClient = (region: string, credentials?: Creds) =>
  new STSClient({ region, requestHandler: HTTP, maxAttempts: 2, ...(STS_ENDPOINT ? { endpoint: STS_ENDPOINT } : {}), ...(credentials ? { credentials } : {}) });
export const s3Client = (region: string, credentials?: Creds, followRegionRedirects = false) =>
  new S3Client({ region, requestHandler: HTTP, maxAttempts: 2, ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT, forcePathStyle: true } : {}), ...(credentials ? { credentials } : {}), followRegionRedirects });

function checkScope(s: Scope): void {
  if (!UUID.test(s.customer) || !UUID.test(s.server) || !APP.test(s.app)) throw new Error("Backup scope needs a customer id, a server id and an application key.");
}

export function repoPrefix(s: Scope): string {
  checkScope(s);
  return `repos/${s.customer}/${s.server}/${s.app}`;
}

/** Restic's address of one application's repository. */
export const repoUrl = (st: Storage, s: Scope) => `s3:${S3_ENDPOINT || `s3.${st.region}.amazonaws.com`}/${st.bucket}/${repoPrefix(s)}`;

/**
 * A secret for one agent only: JSON encrypted to the server's own RSA key (the agent made it and reported its public half
 * in `info`), RSA-OAEP with SHA-256, in chunks the key can hold. The command channel (SSM history) sees ciphertext only.
 */
export function sealFor(spkiB64: string, value: unknown): string[] {
  const key = `-----BEGIN PUBLIC KEY-----\n${spkiB64.match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----\n`;
  const data = Buffer.from(JSON.stringify(value), "utf8");
  // OAEP with SHA-256 holds (key bytes − 66) bytes per block.
  const room = (createPublicKey(key).asymmetricKeyDetails?.modulusLength ?? 3072) / 8 - 66;
  const out: string[] = [];
  for (let i = 0; i < data.length; i += room)
    out.push(publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, data.subarray(i, i + room)).toString("base64"));
  return out;
}

/** Narrows a writer or reader session to one application's repository. */
export function sessionPolicy(st: Storage, role: "Writer" | "Reader", s: Scope): string {
  const b = `arn:aws:s3:::${st.bucket}`;
  const repo = repoPrefix(s);
  const statements: object[] = [
    { Effect: "Allow", Action: "s3:ListBucket", Resource: b, Condition: { StringLike: { "s3:prefix": [`${repo}/*`] } } },
    { Effect: "Allow", Action: "s3:GetBucketLocation", Resource: b },
    { Effect: "Allow", Action: role === "Writer" ? ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"] : ["s3:GetObject"], Resource: `${b}/${repo}/*` },
  ];
  if (role === "Writer") statements.push({ Effect: "Allow", Action: "s3:DeleteObject", Resource: `${b}/${repo}/locks/*` });
  return JSON.stringify({ Version: "2012-10-17", Statement: statements });
}

/** Narrows an upkeep (maintainer) session to the folders one task needs: a repository and its escrowed password. A leaked
 *  session can't reach any other repository; permanent deletion of object versions is refused by the bucket policy. */
export function maintainerPolicy(st: Storage, prefixes: string[]): string {
  const b = `arn:aws:s3:::${st.bucket}`;
  return JSON.stringify({ Version: "2012-10-17", Statement: [
    { Effect: "Allow", Action: ["s3:ListBucket", "s3:ListBucketVersions"], Resource: b, Condition: { StringLike: { "s3:prefix": prefixes.map((p) => `${p}*`) } } },
    { Effect: "Allow", Action: "s3:GetBucketLocation", Resource: b },
    { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"], Resource: prefixes.map((p) => `${b}/${p}*`) },
  ] });
}

/** OpsX's own AWS identity (default chain). */
export async function whoAmI(region: string): Promise<{ account: string; arn: string }> {
  const me = await stsClient(region).send(new GetCallerIdentityCommand({}));
  if (!me.Account || !me.Arn) throw new Error("AWS returned no identity.");
  return { account: me.Account, arn: me.Arn };
}

/** One short session in a backup role. tags: the customer + server it may reach (writer and reader need them).
 *  policy: a session policy that narrows it further (null = the role's own limits). */
export async function assume(st: Storage, role: BackupRole, tags: { customer: string; server: string } | null, policy: string | null): Promise<Creds> {
  const out = await stsClient(st.region).send(
    new AssumeRoleCommand({
      RoleArn: roleArn(st, role),
      RoleSessionName: `opsx-${role.toLowerCase()}-${Date.now()}`,
      DurationSeconds: 3600,
      ...(tags ? { Tags: [{ Key: "customer", Value: tags.customer }, { Key: "server", Value: tags.server }] } : {}),
      ...(policy ? { Policy: policy } : {}),
    }),
  );
  const c = out.Credentials;
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new Error("AssumeRole returned no credentials.");
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration };
}

export interface ResticRun { code: number; out: string; err: string }

/** Only what restic needs in its environment (never OpsX's own variables). */
const resticEnv = (repo: string, password: string, creds: Creds, region: string) => ({
  PATH: "/usr/local/bin:/usr/bin:/bin",
  HOME: "/tmp",
  RESTIC_REPOSITORY: repo,
  RESTIC_PASSWORD: password,
  AWS_ACCESS_KEY_ID: creds.accessKeyId,
  AWS_SECRET_ACCESS_KEY: creds.secretAccessKey,
  AWS_SESSION_TOKEN: creds.sessionToken,
  AWS_DEFAULT_REGION: region,
});

/** restic with its stdout as a stream (dump to a hash or a download). */
export const resticStream = (args: string[], repo: string, password: string, creds: Creds, region: string) =>
  spawn(RESTIC, [...args, "--no-cache"], { env: resticEnv(repo, password, creds, region), stdio: ["ignore", "pipe", "pipe"] });

/** Runs restic and collects its output (capped). */
export function restic(args: string[], repo: string, password: string, creds: Creds, region: string, timeoutMs = 120_000): Promise<ResticRun> {
  return new Promise((resolve) => {
    const p = resticStream(args, repo, password, creds, region);
    let out = "";
    let err = "";
    const cap = (s: string, d: Buffer) => (s.length < 200_000 ? s + d.toString("utf8") : s);
    p.stdout.on("data", (d: Buffer) => (out = cap(out, d)));
    p.stderr.on("data", (d: Buffer) => (err = cap(err, d)));
    const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: 127, out, err: err + String(e) });
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out, err });
    });
  });
}

/** restic backup --json: the summary line (data_added = new bytes stored before packing). */
export function backupSummary(out: string): { snapshotId: string; dataAdded: number; processed: number } | null {
  for (const line of out.trim().split("\n").reverse()) {
    try {
      const j = JSON.parse(line) as { message_type?: string; snapshot_id?: string; data_added?: number; total_bytes_processed?: number };
      if (j.message_type === "summary") return { snapshotId: j.snapshot_id ?? "", dataAdded: j.data_added ?? 0, processed: j.total_bytes_processed ?? 0 };
    } catch {
      /* progress lines may be cut; only the summary matters */
    }
  }
  return null;
}

/** True when a failure was S3 or STS saying no (and not, say, a network error). */
export const isDenied = (text: string) => /AccessDenied|Access Denied|403 Forbidden|not authorized/i.test(text);
