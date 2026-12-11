import { describe, expect, it } from "vitest";
import { actionOf, isChangeRequest, redact } from "./change-recorder";

describe("change recorder: what counts as a change", () => {
  it("records writes, not reads, sign-in, previews or checks", () => {
    expect(isChangeRequest("POST", "/api/recovery/schedules")).toBe(true);
    expect(isChangeRequest("PUT", "/api/recovery/schedules/0b9f/")).toBe(true);
    expect(isChangeRequest("DELETE", "/api/connections/abc")).toBe(true);
    expect(isChangeRequest("POST", "/api/splunk/control/abc/operations")).toBe(true);
    expect(isChangeRequest("GET", "/api/recovery/workspace")).toBe(false);
    expect(isChangeRequest("POST", "/api/auth/login")).toBe(false);
    expect(isChangeRequest("POST", "/api/splunk/search/runs")).toBe(false);
    for (const p of ["/api/aws/operations/preview", "/api/servers/x/check", "/api/connections/x/test", "/api/aws/accounts/x/doctor", "/api/command-rules/try", "/api/recovery/install-command", "/api/topology/layout/fleet", "/api/change-history/evidence/preview"])
      expect(isChangeRequest("POST", p)).toBe(false);
  });

  it("names a generic record after its route", () => {
    expect(actionOf("POST", "/api/recovery/schedules/:id/state")).toBe("recovery.schedules.state");
    expect(actionOf("PUT", "/api/recovery/schedules/:id")).toBe("recovery.schedules.updated");
    expect(actionOf("DELETE", "/api/connections/:id")).toBe("connections.removed");
  });
});

describe("change recorder: nothing secret reaches the record", () => {
  it("hides secret fields and values, keeps the rest", () => {
    const r = redact({
      name: "Nightly",
      password: "hunter2",
      sshKey: "ssh-ed25519 AAAA",
      nested: { apiToken: "x", region: "eu-north-1" },
      pasted: "-----BEGIN OPENSSH PRIVATE KEY-----\nabc",
      aws: "AKIAABCDEFGHIJKLMNOP",
      webhook: "https://hooks.slack.com/services/T0/B0/xyz",
    }) as Record<string, unknown>;
    expect(r.name).toBe("Nightly");
    expect(r.password).toBe("[hidden]");
    expect(r.sshKey).toBe("[hidden]");
    expect((r.nested as Record<string, unknown>).apiToken).toBe("[hidden]");
    expect((r.nested as Record<string, unknown>).region).toBe("eu-north-1");
    expect(r.pasted).toBe("[hidden]");
    expect(r.aws).toBe("[hidden]");
    expect(r.webhook).toBe("[hidden]");
  });

  it("keeps a file's size and fingerprint, not its text", () => {
    const text = "[default]\npass4SymmKey = something-long-enough-to-be-file-content-and-not-a-label\n".repeat(3);
    const r = redact({ content: text }) as Record<string, unknown>;
    expect(String(r.content)).toMatch(/^\[\d+ characters, sha256 [0-9a-f]{12}\]$/);
  });

  it("bounds what it keeps", () => {
    const r = redact({ list: Array.from({ length: 50 }, (_, i) => i), long: "x".repeat(1000) }) as Record<string, unknown>;
    expect((r.list as unknown[]).length).toBe(21);
    expect(String(r.long).length).toBeLessThanOrEqual(301);
  });
});
