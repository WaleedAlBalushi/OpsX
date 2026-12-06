import { createServer, Server } from "http";
import { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import context from "../../test/fixtures/splunk/current-context.json";
import contextAdmin from "../../test/fixtures/splunk/current-context-admin.json";
import byIndex from "../../test/fixtures/splunk/search-by-index.json";
import empty from "../../test/fixtures/splunk/search-empty.json";
import internalCount from "../../test/fixtures/splunk/search-internal-count.json";
import { summarize } from "../setup/doctor";
import { ago, licenceDeniedCheck, parseContext, parseIndexActivity, parseResults, splunkChecks } from "./splunk";

describe("licence permission seen by the health check", () => {
  it("turns a passed Doctor result into Partly, never healthy", () => {
    const passed = [{ name: "Login", state: "ok" as const, detail: "" }];
    expect(summarize(passed)).toBe("ok");
    const check = licenceDeniedCheck("HTTP 403");
    expect(summarize([...passed, check])).toBe("partial");
    expect(check.detail).toContain("HTTP 403");
  });
});

// A fake splunkd answering from fixtures. Each test sets what it answers.
let server: Server;
let port: number;
let answers: { context: [number, unknown]; internal: unknown; byIndex: unknown };

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.headers.authorization !== "Bearer good-token") {
        res.statusCode = 401;
        return res.end("{}");
      }
      if (req.url?.startsWith("/services/authentication/current-context")) {
        res.statusCode = answers.context[0];
        return res.end(JSON.stringify(answers.context[1]));
      }
      if (req.url === "/services/search/jobs" && req.method === "POST") {
        const search = new URLSearchParams(body).get("search") ?? "";
        return res.end(JSON.stringify(search.includes("_internal") ? answers.internal : answers.byIndex));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  answers = { context: [200, context], internal: internalCount, byIndex };
});

const NOW = new Date(1793091600 * 1000);
const target = (token: string | null = "good-token", username: string | null = "opsx_reader") => ({
  host: "127.0.0.1",
  port,
  useTls: false,
  tlsFingerprint: null,
  username,
  token,
});
const states = (checks: Array<{ state: string }>) => checks.map((c) => c.state);

describe("splunk parsers", () => {
  it("reads user, roles and capabilities", () => {
    expect(parseContext(context)).toEqual({
      username: "opsx_reader",
      roles: ["opsx_license_reader", "user"],
      capabilities: ["get_metadata", "list_health", "rest_properties_get", "search"],
    });
    expect(parseContext({ entry: [] })).toBeNull();
  });
  it("orders index activity by volume and keeps the last event time", () => {
    const rows = parseIndexActivity(parseResults(byIndex)!);
    expect(rows.map((r) => r.index)).toEqual(["big_idx", "small_idx"]);
    expect(rows[0]).toEqual({ index: "big_idx", events: 45210, lastEvent: new Date(1793091540 * 1000) });
  });
  it("formats ages", () => {
    expect(ago(new Date(NOW.getTime() - 60_000), NOW)).toBe("60 s ago");
    expect(ago(new Date(NOW.getTime() - 3 * 3600_000), NOW)).toBe("3 h ago");
  });
});

describe("splunk Connection Doctor", () => {
  // The recorded account predates license_read (ADR-0025); this is it with the capability added.
  const withLicence = (roles: string[], capabilities: string[]) => [200, { entry: [{ content: { username: "opsx_reader", roles, capabilities } }] }] as [number, unknown];
  it("passes login, permission and test query for a read-only account", async () => {
    answers.context = withLicence(["opsx_license_reader", "user"], ["get_metadata", "license_read", "list_health", "rest_properties_get", "search"]);
    const checks = await splunkChecks(target(), NOW);
    expect(states(checks)).toEqual(["ok", "ok", "ok"]);
    expect(checks[0].detail).toContain("opsx_reader");
    expect(checks[1].detail).toContain("_internal readable");
    expect(checks[2].detail).toContain("big_idx 45,210 (last 60 s ago)");
  });
  it("fails login on a bad token and does not continue", async () => {
    const checks = await splunkChecks(target("wrong"), NOW);
    expect(states(checks)).toEqual(["fail", "skip", "skip"]);
    expect(checks[0].fix).toContain("Settings → Tokens");
  });
  it("fails login when no token is stored", async () => {
    expect(states(await splunkChecks(target(null), NOW))).toEqual(["fail", "skip", "skip"]);
  });
  it("warns when the token belongs to another user", async () => {
    expect((await splunkChecks(target("good-token", "someone_else"), NOW))[0].state).toBe("warn");
  });
  it("warns when the account has more access than needed", async () => {
    answers.context = [200, contextAdmin];
    const checks = await splunkChecks(target("good-token", "admin"), NOW);
    expect(checks[1].state).toBe("warn");
    expect(checks[1].detail).toContain("more access than needed: admin, admin_all_objects, edit_user");
  });
  it("warns when _internal is not readable", async () => {
    answers.internal = { results: [{ count: "0" }] };
    const checks = await splunkChecks(target(), NOW);
    expect(checks[1].state).toBe("warn");
    expect(checks[1].fix).toContain("_internal");
  });
  it("warns without license_read; for OpsX's own role it gives the command, and the connection stays", async () => {
    answers.context = withLicence(["opsx_reader"], ["list_health", "search"]);
    const own = (await splunkChecks(target(), NOW))[1];
    expect(own.state).toBe("warn");
    expect(own.fix).toContain("license_read");
    expect(own.command).toContain("capabilities=license_read");
    // Another role (the recorded account's) is the admin's to change: say what is missing, no command.
    answers.context = [200, context];
    const other = (await splunkChecks(target(), NOW))[1];
    expect([other.state, other.command]).toEqual(["warn", undefined]);
  });
  it("fails permission without the search capability", async () => {
    answers.context = [200, { entry: [{ content: { username: "opsx_reader", roles: [], capabilities: ["list_health"] } }] }];
    expect(states(await splunkChecks(target(), NOW))).toEqual(["ok", "fail", "skip"]);
  });
  it("warns, not passes, when the search returns nothing", async () => {
    answers.byIndex = empty;
    expect((await splunkChecks(target(), NOW))[2].state).toBe("warn");
  });
  it("reports an unexpected answer as bad_response", async () => {
    answers.context = [200, { not: "splunk" }];
    const checks = await splunkChecks(target(), NOW);
    expect(checks[0]).toMatchObject({ state: "fail" });
    expect(checks[0].fix).toContain("8089");
  });
});
