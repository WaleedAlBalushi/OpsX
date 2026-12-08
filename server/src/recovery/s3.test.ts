import { constants, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { backupSummary, isDenied, repoPrefix, repoUrl, roleArn, sealFor, sessionPolicy } from "./s3";

describe("secrets sealed for one agent", () => {
  it("only the agent's private key opens them (RSA-OAEP, SHA-256), in chunks the key can hold", () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
    const spki = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const secret = { password: "p".repeat(40), aws: { accessKeyId: "ASIA", secretAccessKey: "s".repeat(40), sessionToken: "t".repeat(900), region: "eu-north-1" } };
    const chunks = sealFor(spki, secret);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.join("")).not.toContain("ssss");
    const opened = Buffer.concat(chunks.map((c) => privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(c, "base64"))));
    expect(JSON.parse(opened.toString("utf8"))).toEqual(secret);
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    expect(() => privateDecrypt({ key: other, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(chunks[0]!, "base64"))).toThrow();
  });
});
import { recoveryCommand, TEST_A, TEST_B } from "./storage-test";

const st = { bucket: "opsx-backups-lab-2026", region: "eu-north-1", accountId: "111122223333" };

describe("backup storage on S3", () => {
  it("builds one application's repository address", () => {
    expect(repoPrefix(TEST_A)).toBe(`repos/${TEST_A.customer}/${TEST_A.server}/opsx-storage-test`);
    expect(repoUrl(st, TEST_A)).toBe(`s3:s3.eu-north-1.amazonaws.com/opsx-backups-lab-2026/${repoPrefix(TEST_A)}`);
    expect(roleArn(st, "Writer")).toBe("arn:aws:iam::111122223333:role/OpsXBackupWriter");
  });

  it("refuses scopes that could widen a path", () => {
    for (const bad of [{ ...TEST_A, customer: "*" }, { ...TEST_A, server: "../x" }, { ...TEST_A, app: "a/b" }, { ...TEST_A, app: "" }])
      expect(() => repoPrefix(bad)).toThrow();
  });

  it("narrows a writer to one repository; only lock files may be deleted", () => {
    const p = JSON.parse(sessionPolicy(st, "Writer", TEST_A)) as { Statement: Array<{ Action: string | string[]; Resource: string | string[]; Condition?: unknown }> };
    const text = JSON.stringify(p);
    expect(text).not.toContain(TEST_B.customer);
    const del = p.Statement.filter((s) => [s.Action].flat().includes("s3:DeleteObject"));
    expect(del).toHaveLength(1);
    expect(del[0].Resource).toBe(`arn:aws:s3:::opsx-backups-lab-2026/${repoPrefix(TEST_A)}/locks/*`);
    expect(JSON.stringify(p.Statement[0].Condition)).toContain(`${repoPrefix(TEST_A)}/*`);
    expect(sessionPolicy(st, "Writer", TEST_A).length).toBeLessThan(2048); // AWS limit for session policies
  });

  it("gives a reader no write or delete", () => {
    const text = sessionPolicy(st, "Reader", TEST_A);
    expect(text).not.toMatch(/PutObject|DeleteObject/);
  });

  it("reads restic's backup summary and AWS refusals", () => {
    const out = '{"message_type":"status","percent_done":0.5}\n{"message_type":"summary","snapshot_id":"abcd1234ef","data_added":1024,"total_bytes_processed":4096}\n';
    expect(backupSummary(out)).toEqual({ snapshotId: "abcd1234ef", dataAdded: 1024, processed: 4096 });
    expect(backupSummary("not json")).toBeNull();
    expect(isDenied("Fatal: unable to open config file: Stat: Access Denied.")).toBe(true);
    expect(isDenied("AccessDenied: User is not authorized to perform: sts:TagSession")).toBe(true);
    expect(isDenied("dial tcp: lookup s3.eu-north-1.amazonaws.com: no such host")).toBe(false);
  });

  it("gives the owner a check that needs no OpsX: pinned restic, their own AWS sign-in", () => {
    const c = recoveryCommand(`s3:s3.eu-north-1.amazonaws.com/b/${repoPrefix(TEST_A)}`, "pw");
    expect(c).toContain("sha256sum -c -");
    expect(c).toContain("aws configure export-credentials --format env");
    expect(c).toContain("--no-lock");
  });
});
