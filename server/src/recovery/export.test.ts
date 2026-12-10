import { describe, expect, it } from "vitest";
import { downloadScript, environmentDoc, exportPolicy, exportPrefix, exportReadme, layout, outputOf, presign, type ItemRecord } from "./export";

// Export to S3 (ADR-0026 amendment 2): the pure parts. Running an export end to end is in deploy/recovery/test-opsx-flow.sh.

describe("export layout", () => {
  it("group / server / category / item, made safe and unique", () => {
    const f = layout([
      { groupName: "Aster Finance", server: "srv 01", category: "databases", name: "PostgreSQL (/var/lib/pg)", key: "postgresql:/var/lib/pg" },
      { groupName: "Aster Finance", server: "srv 01", category: "databases", name: "PostgreSQL (/var/lib/pg)", key: "postgresql:/other" },
      { groupName: "Internal infrastructure", server: "OpsX", category: "applications", name: "OpsX itself", key: "opsx:self" },
      { groupName: "Unassigned", server: "web", category: "files", name: "../../etc", key: "dir:/etc" },
    ]);
    expect(f).toEqual(["Aster-Finance/srv-01/Databases/PostgreSQL-var-lib-pg", "Aster-Finance/srv-01/Databases/PostgreSQL-var-lib-pg-2", "Internal-infrastructure/OpsX/OpsX-itself",
      "Unassigned/web/Files-and-directories/etc"]);
    expect(f.join()).not.toContain("..");
  });
  it("folders become .tar.gz from the whole snapshot; dumps stay as they are; all encrypted", () => {
    expect(outputOf({ name: "files-opt-app.files", bytes: 9, sha256: null, snapshot: "abc" })).toEqual({ name: "files-opt-app.files.tar.gz.age", folder: true, gzip: true,
      args: ["dump", "--no-lock", "--archive", "tar", "abc", "/"] });
    expect(outputOf({ name: "postgresql.db-shop.dump", bytes: 9, sha256: "a".repeat(64), snapshot: "def" })).toMatchObject({ name: "postgresql.db-shop.dump.age", gzip: false,
      args: ["dump", "--no-lock", "def", "/postgresql.db-shop.dump"] });
    expect(outputOf({ name: "files-opt.tar", bytes: 9, sha256: "b".repeat(64), snapshot: "x" }).name).toBe("files-opt.tar.gz.age");
    expect(exportPrefix("0123abcd-0000-0000-0000-000000000000", new Date("2026-12-10T08:00:00Z"))).toBe("exports/2026-12-10-0123abcd/");
  });
});

describe("export sessions and links", () => {
  it("a session narrowed to one export folder: write cannot delete, read cannot write", () => {
    const st = { bucket: "b", region: "eu-north-1", accountId: "1" };
    const w = JSON.parse(exportPolicy(st, "exports/2026-12-10-0123abcd/", "write")) as { Statement: Array<{ Action: string | string[]; Resource: string }> };
    expect(w.Statement[1]).toEqual({ Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"], Resource: "arn:aws:s3:::b/exports/2026-12-10-0123abcd/*" });
    expect(exportPolicy(st, "exports/x/", "read")).not.toMatch(/PutObject|DeleteObject/);
  });
  it("SigV4 query signing matches AWS's published example", () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html (its example key pair, split so no scanner mistakes it for a real one)
    const url = presign({ bucket: "examplebucket", region: "us-east-1", key: "test.txt", now: new Date("2013-05-24T00:00:00Z"), expiresIn: 86400,
      base: "https://examplebucket.s3.amazonaws.com", pathStyle: false,
      creds: { accessKeyId: ["AKIA", "IOSFODNN7EXAMPLE"].join(""), secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", sessionToken: "" } });
    expect(url).toContain("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
  });
  it("the download command checks, decrypts and checks again; holds links only", () => {
    const s = downloadScript("2026-12-10-0123abcd", [{ path: "A/b c'd.age", sha256: "f".repeat(64), url: "https://x/y?X-Amz-Signature=1" }], null);
    expect(s).toContain("OPSX_RECOVERY_KEY");
    expect(s).toContain(`get 'A/b c'\\''d.age' ${"f".repeat(64)} 'https://x/y?X-Amz-Signature=1'`);
    expect(s).toContain("age -d -i");
    expect(s).toContain("-c CHECKSUMS.sha256");
    expect(s).not.toMatch(/AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN/);
    expect(exportReadme("n", "bkt", "exports/n/")).toContain("aws s3 sync s3://bkt/exports/n/ n/");
  });
});

describe("ENVIRONMENT.md", () => {
  const rec = (p: Partial<ItemRecord>): ItemRecord => ({ label: "srv · Splunk", folder: "G/srv/Applications/Splunk", server: "srv", group: "G", key: "splunk:/opt/splunk",
    backup: { id: "p", name: "n", at: "2026-12-10T00:00:00Z", complete: true, verified: true }, missing: [], state: "done", error: null, objects: [], ...p });
  it("says plainly when everything is there", () => {
    expect(environmentDoc("x", "now", null, [rec({})], [], new Map([["G|srv", "G/srv/SERVER.md"]]))).toContain("Every selected item is here, complete and checked.");
  });
  it("never presents an incomplete export as complete: gaps, failures and what isn't included are named", () => {
    const md = environmentDoc("x", "now", "2026-12-01T00:00:00Z", [rec({ backup: { id: "p", name: "n", at: "t", complete: false, verified: true }, missing: ["Splunk's PostgreSQL: not dumped"] }),
      rec({ label: "srv · files", state: "failed", error: "S3 refused" })], [{ server: "web", item: "MongoDB", why: "not saved yet" }], new Map([["G|srv", null]]));
    expect(md).toMatch(/Not everything selected is here complete/);
    expect(md).toMatch(/Splunk's PostgreSQL: not dumped/);
    expect(md).toMatch(/not exported: S3 refused/);
    expect(md).toMatch(/web · MongoDB: not saved yet/);
    expect(md).toMatch(/at or before 2026-12-01/);
    expect(md).toMatch(/No server description/);
  });
});
