import { describe, expect, it } from "vitest";
import { group, type Rows } from "./environments";

// Connections › Manage: every connection in exactly the right place, and orphans visible.
const k = (id: string, kind: string, over = {}) => ({ id, name: id, kind, customer_id: null, customer: null, host: null, status: "not_tested", last_test_at: null, settings: null, enrollment_id: null, account: null, ...over });
const s = (id: string, over = {}) => ({ id, name: id, address: "10.0.0.5", os: "linux", environment: "lab", aws_instance_id: null, customer_id: "aster", customer: "Aster", ...over });
const rows = (over: Partial<Rows> = {}): Rows => ({
  servers: [s("s1"), s("s2", { customer_id: "cedar", customer: "Cedar" })],
  connections: [
    k("sp1", "splunk", { host: "10.0.0.5", customer_id: "aster", status: "ok", settings: { tunnel: { connectionId: "conf1" } } }), k("sp2", "splunk", { host: "10.0.0.5", customer_id: "cedar", status: "failed" }),
    k("cloud", "splunk", { host: "x.example.com", status: "ok" }), k("conf1", "ssh"), k("files", "ssh"), k("orphan", "ssh"), k("diag", "ssh"), k("slack", "slack"),
    k("acc", "aws", { account: "123456789012", status: "ok" }), k("ssm", "aws_ssm", { account: "123456789012" }), k("lost", "aws_ssm", { account: "999999999999" }),
  ],
  capabilities: [
    { server_id: "s1", capability: "files", connection_id: "files", splunk_connection_id: null, enabled: true, checked_at: "2026-12-03T10:00:00Z", detail: null },
    { server_id: "s2", capability: "files", connection_id: "files", splunk_connection_id: null, enabled: false, checked_at: "2026-12-03T10:00:00Z", detail: null },
    { server_id: "removed", capability: "discover", connection_id: "orphan", splunk_connection_id: null, enabled: true, checked_at: null, detail: null },
  ],
  enrollments: [], bindings: [{ connection_id: "diag", server_id: null }], ...over,
});
const env = (g: ReturnType<typeof group>, key: string) => g.environments.find((e) => e.key === key)!;

describe("environments", () => {
  it("puts each connection where it is used, and an unused agent connection in plain sight", () => {
    const g = group(rows());
    expect(env(g, "server:s1").connections).toEqual([{ id: "conf1", shared: false }, { id: "files", shared: true }, { id: "sp1", shared: false }]);
    expect(env(g, "server:s2").connections.map((c) => c.id)).toEqual(["files", "sp2"]); // the same address at another customer is another machine
    expect(env(g, "siem:cloud").connections).toEqual([{ id: "cloud", shared: false }]);
    expect(env(g, "aws:acc").connections.map((c) => c.id)).toEqual(["acc", "ssm"]);
    expect(g.unused).toEqual(["orphan", "lost"]);
    expect(g.platform).toEqual(["diag", "slack"]); // an access rule uses "diag"
    const placed = [...g.environments.flatMap((e) => e.connections.map((c) => c.id)), ...g.unused, ...g.platform];
    expect(new Set(placed).size).toBe(rows().connections.length);
  });
  it("never calls anything healthy without an answer", () => {
    const g = group(rows());
    expect(env(g, "server:s1").status).toBe("ok");
    expect(env(g, "server:s2")).toMatchObject({ status: "warn", capabilities: [{ id: "siem", state: "failed" }, { id: "files", state: "off" }] });
    expect(group(rows({ servers: [s("s3", { address: null })], capabilities: [] })).environments.find((e) => e.key === "server:s3")).toMatchObject({ status: "unknown", why: "No capability is set up" });
    expect(env(group(rows({ enrollments: [{ id: "e", provider: "linux_ssh", target: "t", server_id: "s1", state: "failed", splunk: null, os: null }] })), "server:s1")).toMatchObject({ status: "warn", why: "Its set-up stopped" });
  });
});
