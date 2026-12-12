import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { usageProblem } from "../setup/connections.controller";
import { inspectDocument, KNOWN_DOCUMENTS, repeatProblem } from "./ssm-documents";

const repo = (f: string) => readFileSync(resolve(__dirname, "../../..", f), "utf8");
const FILES = KNOWN_DOCUMENTS.filter((d) => d.source.endsWith(".json"));

describe("OpsX SSM documents in the repository", () => {
  it.each(FILES.map((d) => [d.name, d.source]))("%s (%s) is valid for AWS and recognised in its role", (name, source) => {
    const content = repo(source);
    const j = JSON.parse(content) as { parameters: { commandLine: { allowedPattern: string } } };
    const pattern = j.parameters.commandLine.allowedPattern;
    // Regression: AWS rejected OpsX-SplunkConfig because its pattern repeated {1,2000} (Go's regexp allows ≤ 1,000).
    expect(repeatProblem(pattern)).toBeNull();
    expect(() => new RegExp(pattern)).not.toThrow();
    const r = inspectDocument(name, content);
    expect(r.ok, r.detail).toBe(true);
    expect(r.kind).toBe(KNOWN_DOCUMENTS.find((d) => d.name === name)!.kind);
  });
  it("the reader's pattern takes a full-length argument but never a write verb", () => {
    const re = new RegExp((JSON.parse(repo("deploy/splunk-config/OpsX-SplunkConfig.ssm.json")) as { parameters: { commandLine: { allowedPattern: string } } }).parameters.commandLine.allowedPattern);
    expect(re.test(`'read' '${"A".repeat(2000)}'`)).toBe(true);
    expect(re.test("'stage' 'e30'")).toBe(false);
    expect(re.test("'read' 'e30'\n'id'")).toBe(false);
  });
});

describe("Connection Doctor: which document is this?", () => {
  const reader = repo("deploy/splunk-config/OpsX-SplunkConfig.ssm.json");
  it("flags the old reader document AWS rejected", () => {
    const old = reader.replace("'[A-Za-z0-9_-]+'", "'[A-Za-z0-9_-]{1,2000}'");
    const r = inspectDocument("OpsX-SplunkConfig", old);
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/at most 1,000/);
  });
  it("tells the reader and the apply step apart (one path starts with the other)", () => {
    expect(inspectDocument("OpsX-SplunkConfig", reader).kind).toBe("reader");
    expect(inspectDocument("OpsX-SplunkConfigApply", repo("deploy/splunk-config/OpsX-SplunkConfigApply.ssm.json")).kind).toBe("applier");
  });
  it("refuses a document whose name and content disagree", () => {
    const r = inspectDocument("OpsX-SplunkControl", reader);
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/named like the Splunk control wrapper .*, but it runs the read-only Splunk configuration reader/);
  });
  it("refuses a reader document that would accept write verbs", () => {
    const loose = reader.replace("(info|list|read|find|stat|btool|check)", "(info|list|read|find|stat|btool|check|stage|apply)");
    expect(inspectDocument("OpsX-SplunkConfig", loose).detail).toMatch(/accepts requests it must refuse \('stage'/);
  });
  it("refuses a general shell document and knows the diagnostic one", () => {
    const shell = JSON.stringify({ schemaVersion: "2.2", parameters: { commands: { type: "StringList" } }, mainSteps: [{ action: "aws:runShellScript", inputs: { runCommand: "{{ commands }}" } }] });
    expect(inspectDocument("AWS-RunShellScript", shell).ok).toBe(false);
    const diag = JSON.stringify({ parameters: { commandLine: { allowedPattern: "^[A-Za-z0-9_./:=,@+' -]{1,1000}$" } }, mainSteps: [{ inputs: { runCommand: ["runuser -u opsx-diag -- /bin/sh -c {{ commandLine }}"] } }] });
    expect(inspectDocument("OpsX-Diagnostic", diag)).toMatchObject({ ok: true, kind: "diagnostic" });
  });
  it("flags a reader document missing a verb OpsX sends (an older copy)", () => {
    const older = reader.replace("|check)", ")").replace("(info|list|read|find|stat|btool)", "(list|read|find|stat|btool)");
    expect(inspectDocument("OpsX-SplunkConfig", older).detail).toMatch(/refuses requests OpsX sends \('info'/);
  });
});

describe("Editing a connection keeps the places that rely on it working", () => {
  const none = { control: [], reader: [], applier: [] };
  it("allows any change when nothing relies on it", () => {
    expect(usageProblem(none, { kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toBeNull();
  });
  it("refuses moving the configuration reader off its document", () => {
    expect(usageProblem({ ...none, reader: ["Splunk 01"] }, { kind: "aws_ssm", settings: { document: "OpsX-Diagnostic" }, username: null })).toMatch(/configuration reader for Splunk 01/);
    expect(usageProblem({ ...none, reader: ["Splunk 01"] }, { kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toBeNull();
  });
  it("refuses moving Splunk control or the apply step off theirs", () => {
    expect(usageProblem({ ...none, control: ["Splunk 01"] }, { kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toMatch(/control channel/);
    expect(usageProblem({ ...none, control: ["Splunk 01"] }, { kind: "ssh", settings: {}, username: "opsx-splunkctl" })).toBeNull();
    expect(usageProblem({ ...none, applier: ["Splunk 01"] }, { kind: "ssh", settings: {}, username: "opsx-splunkconf" })).toMatch(/apply channel/);
  });
});
