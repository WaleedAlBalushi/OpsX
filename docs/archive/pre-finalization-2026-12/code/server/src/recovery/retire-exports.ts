// Export to S3 was removed (ADR-0026 amendment 3): Retrieve is the portability path. Once after the update, the worker
// removes what exports left in the bucket: unfinished uploads under exports/ are aborted and every object there deleted,
// with OpsX's upkeep role narrowed to exports/ only (repos/ and escrow/ are out of its reach in that session). If the
// role no longer reaches exports/ (the connection command already updated the bucket), the bucket's own lifecycle rule
// removes exports/ within a day. Done once; recorded in opsx_installation.exports_retired_at.

import { AbortMultipartUploadCommand, DeleteObjectsCommand, ListMultipartUploadsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { audit } from "../audit";
import { one, query } from "../db";
import { backupStorage } from "./backup";
import { assume, isDenied, s3Client, type Storage } from "./s3";

const PREFIX = "exports/";
let finished = false;
let lastTry = 0;

/** A session that can only list and remove what is under exports/. */
export function exportsCleanupPolicy(st: Storage): string {
  const b = `arn:aws:s3:::${st.bucket}`;
  return JSON.stringify({ Version: "2012-10-17", Statement: [
    { Effect: "Allow", Action: "s3:ListBucket", Resource: b, Condition: { StringLike: { "s3:prefix": [`${PREFIX}*`] } } },
    { Effect: "Allow", Action: "s3:ListBucketMultipartUploads", Resource: b },
    { Effect: "Allow", Action: ["s3:DeleteObject", "s3:AbortMultipartUpload"], Resource: `${b}/${PREFIX}*` },
  ] });
}

export async function retireExports(): Promise<void> {
  if (finished || Date.now() - lastTry < 3_600_000) return;
  lastTry = Date.now();
  const r = await one<{ exports_retired_at: string | null }>("SELECT exports_retired_at FROM opsx_installation");
  if (!r || r.exports_retired_at) { finished = !!r; return; }
  const st = await backupStorage();
  if (!st) return;
  const done = async (detail: Record<string, unknown>) => {
    await query("UPDATE opsx_installation SET exports_retired_at = NOW()");
    await audit({ system: "backup" }, "recovery.exports.retired", { type: "backup_storage", id: st.bucket }, detail);
    finished = true;
  };
  try {
    const c = s3Client(st.region, await assume(st, "Maintainer", null, exportsCleanupPolicy(st)));
    let aborted = 0;
    let deleted = 0;
    let key: string | undefined;
    let upload: string | undefined;
    do {
      const u = await c.send(new ListMultipartUploadsCommand({ Bucket: st.bucket, Prefix: PREFIX, KeyMarker: key, UploadIdMarker: upload }));
      for (const x of u.Uploads ?? []) {
        if (!x.Key?.startsWith(PREFIX)) continue;
        await c.send(new AbortMultipartUploadCommand({ Bucket: st.bucket, Key: x.Key, UploadId: x.UploadId }));
        aborted++;
      }
      [key, upload] = u.IsTruncated ? [u.NextKeyMarker, u.NextUploadIdMarker] : [undefined, undefined];
    } while (key);
    let token: string | undefined;
    do {
      const l = await c.send(new ListObjectsV2Command({ Bucket: st.bucket, Prefix: PREFIX, ContinuationToken: token, MaxKeys: 1000 }));
      const objs = (l.Contents ?? []).filter((o) => o.Key?.startsWith(PREFIX)).map((o) => ({ Key: o.Key! }));
      if (objs.length) {
        await c.send(new DeleteObjectsCommand({ Bucket: st.bucket, Delete: { Objects: objs, Quiet: true } }));
        deleted += objs.length;
      }
      token = l.IsTruncated ? l.NextContinuationToken : undefined;
    } while (token);
    await done({ prefix: PREFIX, deleted, aborted });
  } catch (e) {
    const msg = (e as Error).message;
    // The bucket was updated first: OpsX no longer reaches exports/, and the bucket's lifecycle rule removes it.
    if (isDenied(msg)) await done({ prefix: PREFIX, deleted: 0, aborted: 0, note: "left to the bucket's lifecycle rule (exports/ expire after 1 day)" });
    else console.error(`exports clean-up: ${msg}`); // tried again in an hour
  }
}
