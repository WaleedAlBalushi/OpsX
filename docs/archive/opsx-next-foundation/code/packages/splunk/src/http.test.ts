import { createServer, Server } from "http";
import { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isTrusted, requestJson } from "./http";

const FAST = { connectMs: 300, readMs: 300, retries: 0 };
let server: Server;
let port: number;
const seen: Array<{ auth?: string; body: string }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ auth: req.headers.authorization, body });
      if (req.url === "/ok") res.end('{"hello":"world"}');
      else if (req.url === "/401") ((res.statusCode = 401), res.end("{}"));
      else if (req.url === "/403") ((res.statusCode = 403), res.end("{}"));
      else if (req.url === "/html") res.end("<html>Splunk Web</html>");
      else if (req.url === "/503")
        ((res.statusCode = 503),
          res.end('{"messages":[{"type":"ERROR","text":"Search not executed: low disk space."}]}'));
      else if (req.url === "/slow") setTimeout(() => res.end("{}"), 1000);
      else ((res.statusCode = 500), res.end("{}"));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const ep = () => ({ host: "127.0.0.1", port, useTls: false, tlsFingerprint: null });

describe("requestJson", () => {
  it("returns parsed JSON and sends the bearer token and form", async () => {
    const r = await requestJson(ep(), "/ok", { bearer: "tok", form: { a: "b c" }, limits: FAST });
    expect(r).toEqual({ ok: true, value: { hello: "world" } });
    expect(seen.at(-1)).toEqual({ auth: "Bearer tok", body: "a=b+c" });
  });
  it("maps 401 to auth_failed and 403 to permission_denied", async () => {
    expect(await requestJson(ep(), "/401", { limits: FAST })).toMatchObject({ ok: false, kind: "auth_failed" });
    expect(await requestJson(ep(), "/403", { limits: FAST })).toMatchObject({ ok: false, kind: "permission_denied" });
  });
  it("reports non-JSON and server errors as bad_response", async () => {
    expect(await requestJson(ep(), "/html", { limits: FAST })).toMatchObject({ ok: false, kind: "bad_response" });
    expect(await requestJson(ep(), "/500", { limits: FAST })).toMatchObject({
      ok: false,
      kind: "bad_response",
      detail: "HTTP 500.",
    });
  });
  it("maps 503 to unavailable and keeps the server's own message", async () => {
    expect(await requestJson(ep(), "/503", { limits: FAST })).toEqual({
      ok: false,
      kind: "unavailable",
      detail: "HTTP 503 — Search not executed: low disk space.",
    });
  });
  it("times out a slow answer", async () => {
    expect(await requestJson(ep(), "/slow", { limits: FAST })).toMatchObject({ ok: false, kind: "timeout" });
  });
  it("reports a closed port as unreachable, after retrying", async () => {
    const closed = { ...ep(), port: 1 };
    const started = Date.now();
    const r = await requestJson(closed, "/ok", { limits: { ...FAST, retries: 1 } });
    expect(r).toMatchObject({ ok: false, kind: "unreachable" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(450);
  });
});

describe("isTrusted", () => {
  it("accepts a CA-trusted certificate when nothing is pinned", () => {
    expect(isTrusted("AA:BB", null, true)).toBe(true);
    expect(isTrusted("AA:BB", null, false)).toBe(false);
  });
  it("accepts only the pinned certificate once one is pinned", () => {
    expect(isTrusted("AA:BB", "aa:bb", false)).toBe(true);
    expect(isTrusted("AA:CC", "AA:BB", true)).toBe(false);
  });
});
