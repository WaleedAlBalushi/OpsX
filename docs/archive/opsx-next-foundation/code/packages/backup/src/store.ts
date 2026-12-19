import { mkdir, readFile, rm, stat, writeFile, rename } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";

// Where backup objects live (docs/03-workload-mobility.md D6 §5). One interface, several drivers: the OpsX host's
// disk (first), an S3 bucket the owner chooses. Keys are relative paths like `t/<tenant>/rp/<id>/0-0.bin`.

export interface ArtifactStore {
  /** A short description for evidence and the UI, never a secret. */
  readonly label: string;
  put(key: string, body: Buffer): Promise<void>;
  /** null when the object doesn't exist. */
  get(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

const KEY = /^[A-Za-z0-9._\-/]+$/;
export function checkKey(key: string): string {
  if (!KEY.test(key) || key.startsWith("/") || key.split("/").some((p) => p === ".." || p === ""))
    throw new Error(`Invalid object key: ${key}`);
  return key;
}

/** The OpsX host's disk. Writes are atomic (temp file + rename), so a crash never leaves half an object. */
export class LocalDiskStore implements ArtifactStore {
  readonly label: string;
  constructor(private readonly root: string) {
    this.label = `OpsX host disk (${root})`;
  }
  private path(key: string): string {
    const p = normalize(join(this.root, checkKey(key)));
    if (!p.startsWith(normalize(this.root) + sep)) throw new Error("Object key escapes the store.");
    return p;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, body);
    await rename(tmp, p);
  }
  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.path(key));
      return true;
    } catch {
      return false;
    }
  }
  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

/** An S3 bucket (OpsX-owned, or one the owner chooses). The client carries its credentials and Region. */
export class S3Store implements ArtifactStore {
  readonly label: string;
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
    private readonly prefix = "",
  ) {
    this.label = `s3://${bucket}/${prefix}`;
  }
  private key(k: string): string {
    return `${this.prefix ? `${this.prefix.replace(/\/+$/, "")}/` : ""}${checkKey(k)}`;
  }
  async put(key: string, body: Buffer): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: this.key(key), Body: body, ServerSideEncryption: "AES256" }),
    );
  }
  async get(key: string): Promise<Buffer | null> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }
  async exists(key: string): Promise<boolean> {
    try {
      await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
      return true;
    } catch (e) {
      if ((e as { name?: string; $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
        return false;
      throw e;
    }
  }
  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
  }
  /** For checks: how many objects exist under a prefix (first 1000). */
  async count(prefix: string): Promise<number> {
    const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.key(prefix) }));
    return r.KeyCount ?? 0;
  }
}
