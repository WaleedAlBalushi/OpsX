import { connect, type Server } from "node:net";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as https from "node:https";
import { Server as SshServer, utils } from "ssh2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestJson } from "../connectors/http";
import { newSshKey } from "../onboarding/splunk-link";
import { peerCertificate } from "../setup/doctor";
import { fingerprint } from "./adapters";
import { forward, tunnelOf } from "./tunnel";

// Splunk read through an SSH forward: a real SSH server and a real TLS server on this machine.
// Not utils.generateKeyPairSync directly: 1 in 256 of its keys can't be read back (newSshKey).
const hostKey = { private: newSshKey() };
const user = { private: newSshKey() };
let splunk: https.Server, ssh: SshServer, sshPort = 0, port = 0, fp = "";
let sessions = 0;
const listen = (s: { listen: Server["listen"]; address(): unknown }) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as { port: number }).port)));
const parsed = utils.parseKey(hostKey.private);
const pin = fingerprint((parsed as { getPublicSSH(): Buffer }).getPublicSSH());

beforeAll(async () => {
  const d = mkdtempSync(join(tmpdir(), "opsx-tls-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(d, "k"), "-out", join(d, "c"), "-days", "90", "-subj", "/CN=SplunkServerDefaultCert"], { stdio: "ignore" });
  splunk = https.createServer({ key: readFileSync(join(d, "k")), cert: readFileSync(join(d, "c")) }, (_q, r) => r.end('{"ok":1}'));
  port = await listen(splunk as never);
  ssh = new SshServer({ hostKeys: [hostKey.private] }, (c) => {
    sessions++;
    c.on("error", () => undefined);
    c.on("authentication", (a) => (a.method === "publickey" ? a.accept() : a.reject(["publickey"])));
    c.on("ready", () =>
      c.on("tcpip", (accept, reject, i) => {
        if (i.destIP !== "127.0.0.1" || i.destPort !== port) return void reject();
        const ch = accept();
        const t = connect(port, "127.0.0.1");
        t.on("error", () => ch.end());
        ch.on("error", () => t.destroy());
        ch.pipe(t).pipe(ch);
      }));
  });
  sshPort = await listen(ssh as never);
});
afterAll(() => {
  splunk.close();
  ssh.close();
});
const target = (over = {}) => async () => ({ host: "127.0.0.1", port: sshPort, username: "opsx-splunkconf", privateKey: user.private, pin, ...over });

describe("Splunk through SSH", () => {
  it("reads over one shared SSH connection and still checks Splunk's own certificate", async () => {
    const via = () => forward("a", target(), port);
    fp = (await peerCertificate("10.9.9.9", port, via)).fingerprint;
    const ep = { host: "10.9.9.9", port, useTls: true, tlsFingerprint: fp, via };
    const all = await Promise.all(Array.from({ length: 8 }, () => requestJson(ep, "/services/server/info")));
    expect(all.every((r) => r.ok)).toBe(true);
    expect(sessions).toBe(1);
    expect(await requestJson({ ...ep, tlsFingerprint: fp.replace(/^../, fp.startsWith("00") ? "11" : "00") }, "/")).toMatchObject({ ok: false, kind: "untrusted_certificate" });
  });
  it("says why when the server refuses the forward, the host key is another, or TLS is off", async () => {
    const limits = { connectMs: 2000, readMs: 2000, retries: 0 };
    const ep = { host: "x", port: 1, useTls: true, tlsFingerprint: fp, via: () => forward("a", target(), 1) };
    expect(await requestJson(ep, "/", { limits })).toMatchObject({ ok: false, kind: "unreachable", detail: expect.stringContaining("doesn't let OpsX reach its own port 1") });
    expect(await requestJson({ ...ep, via: () => forward("b", target({ pin: "SHA256:other" }), port) }, "/", { limits })).toMatchObject({ ok: false, kind: "unreachable" });
    expect(await requestJson({ ...ep, useTls: false }, "/", { limits })).toMatchObject({ ok: false, detail: expect.stringContaining("only reads Splunk over TLS") });
  });
  it("takes a tunnel only from well-formed settings", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(tunnelOf({ tunnel: { serverId: id, connectionId: id } })).toEqual({ serverId: id, connectionId: id });
    for (const bad of [null, {}, { tunnel: true }, { tunnel: { serverId: id } }, { tunnel: { serverId: id, connectionId: "x" } }]) expect(tunnelOf(bad as never)).toBeNull();
  });
});
