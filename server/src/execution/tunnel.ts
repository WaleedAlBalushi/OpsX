import type { Duplex } from "node:stream";
import { Client } from "ssh2";
import type { Via } from "../connectors/http";
import { one } from "../db";
import { fingerprint, type SshTarget } from "./adapters";
import { execConnection, pinOf } from "./run";

// Reading a Splunk through the SSH route of its own server (ADR-0021), so port 8089 needn't be open on the network. The
// server's authorized_keys allows this key one forward: 127.0.0.1:<that port>. Splunk's pinned certificate is still
// checked inside the tunnel. One SSH connection per server is shared and closed after a minute without use.

export interface Tunnel {
  serverId: string;
  connectionId: string;
}
const ID = /^[0-9a-f-]{36}$/;
export function tunnelOf(settings: Record<string, unknown> | null | undefined): Tunnel | null {
  const t = settings?.tunnel as Partial<Tunnel> | undefined;
  return t && ID.test(String(t.serverId)) && ID.test(String(t.connectionId)) ? { serverId: String(t.serverId), connectionId: String(t.connectionId) } : null;
}

const IDLE_MS = 60_000;
interface Shared {
  client: Promise<Client>;
  open: number;
  idle: NodeJS.Timeout | null;
}
const shared = new Map<string, Shared>();

function connect(t: SshTarget): Promise<Client> {
  return new Promise((resolve, reject) => {
    const c = new Client();
    c.once("ready", () => resolve(c));
    c.on("error", (e) => reject(new Error(`SSH to ${t.host}:${t.port}: ${e.message}`)));
    c.connect({
      host: t.host, port: t.port, username: t.username, privateKey: t.privateKey, readyTimeout: 8000, keepaliveInterval: 15_000, keepaliveCountMax: 2,
      hostVerifier: (key: Buffer) => t.pin !== null && fingerprint(key) === t.pin,
    });
  });
}

/** A stream to 127.0.0.1:port on that server. `key` names the SSH connection that may be shared. */
export async function forward(key: string, target: () => Promise<SshTarget>, port: number): Promise<Duplex> {
  let s = shared.get(key);
  if (!s) {
    const fresh: Shared = { client: target().then(connect), open: 0, idle: null };
    const drop = () => {
      if (shared.get(key) === fresh) shared.delete(key);
      if (fresh.idle) clearTimeout(fresh.idle);
    };
    fresh.client.then((c) => c.on("close", drop), drop);
    shared.set(key, (s = fresh));
  }
  const use = s;
  if (use.idle) clearTimeout(use.idle);
  use.idle = null;
  use.open++;
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    if (--use.open === 0) use.idle = setTimeout(() => void use.client.then((c) => c.end(), () => undefined), IDLE_MS).unref();
  };
  try {
    const c = await use.client;
    return await new Promise<Duplex>((resolve, reject) =>
      c.forwardOut("127.0.0.1", 0, "127.0.0.1", port, (e, ch) => {
        if (e) return reject(new Error(`The server doesn't let OpsX reach its own port ${port} over SSH: ${e.message}`));
        ch.once("close", leave);
        resolve(ch);
      }));
  } catch (e) {
    leave();
    throw e;
  }
}

/** How to reach a Splunk whose connection says it's read through SSH. Undefined: directly. */
export function viaOf(settings: Record<string, unknown> | null | undefined, port: number): Via | undefined {
  const t = tunnelOf(settings);
  if (!t) return undefined;
  return () =>
    forward(`${t.connectionId}:${t.serverId}`, async () => {
      const [k, s, pin] = await Promise.all([execConnection(t.connectionId), one<{ address: string | null }>("SELECT address FROM servers WHERE id = $1 AND deleted_at IS NULL", [t.serverId]), pinOf(t.serverId, t.connectionId)]);
      if (k?.kind !== "ssh" || !k.secret || !s?.address) throw new Error("The SSH route to this Splunk is gone. Run the connection command on that server again.");
      if (!pin) throw new Error("No trusted host key for the SSH route to this Splunk.");
      return { host: s.address, port: k.port, username: k.username ?? "", privateKey: k.secret, pin };
    }, port);
}
