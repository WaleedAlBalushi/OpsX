import * as http from "http";
import { connect as netConnect, isIP, Socket } from "net";
import type { Duplex } from "stream";
import * as tls from "tls";

// Shared HTTP client for connectors: timeouts, retries, size limit, typed failures, certificate pinning.

export type FailureKind =
  | "auth_failed"
  | "permission_denied"
  | "timeout"
  | "unreachable"
  | "untrusted_certificate"
  | "unavailable"
  | "bad_response";
export type Result<T> =
  { ok: true; value: T } | { ok: false; kind: FailureKind; detail: string };

/** Opens the way to the endpoint when it isn't reached directly (an SSH forward, execution/tunnel.ts). */
export type Via = () => Promise<Duplex>;

export interface Endpoint {
  host: string;
  port: number;
  useTls: boolean;
  tlsFingerprint: string | null;
  via?: Via;
}

export interface Limits {
  connectMs: number;
  readMs: number;
  retries: number;
}
export const DEFAULT_LIMITS: Limits = {
  connectMs: 5000,
  readMs: 30000,
  retries: 2,
};
const MAX_BODY_BYTES = 5 * 1024 * 1024;

class ConnectorError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
  ) {
    super(message);
  }
}

// A pinned fingerprint wins over CA trust: once an admin pins a certificate, only that certificate is accepted.
export function isTrusted(
  presented: string,
  pinned: string | null,
  caAuthorized: boolean,
): boolean {
  return pinned
    ? presented.toUpperCase() === pinned.toUpperCase()
    : caAuthorized;
}

// Opens the socket and proves who is on the other end before any credential is written to it.
async function openSocket(ep: Endpoint, connectMs: number): Promise<Socket> {
  let through: Duplex | undefined;
  if (ep.via) {
    if (!ep.useTls) throw new ConnectorError("unreachable", "Through SSH, OpsX only reads Splunk over TLS.");
    through = await ep.via().catch((e: Error) => {
      throw new ConnectorError("unreachable", e.message);
    });
  }
  return new Promise((resolve, reject) => {
    const socket: Socket = ep.useTls
      ? tls.connect({
          host: ep.host,
          port: ep.port,
          servername: isIP(ep.host) ? undefined : ep.host,
          rejectUnauthorized: false,
          ...(through && { socket: through }),
        })
      : netConnect({ host: ep.host, port: ep.port });
    const fail = (kind: FailureKind, detail: string) => {
      clearTimeout(timer);
      socket.destroy();
      reject(new ConnectorError(kind, detail));
    };
    // No TCP/TLS connection at all is a connection failure (network, port, security group, firewall or tunnel), not
    // a slow answer: "timeout" is kept for a server that connected and didn't answer in time (part 2: the 5-second
    // "timeout" on a Splunk's diagnostics was this connect limit, and read as a slow search).
    const timer = setTimeout(
      () => fail("unreachable", `Couldn't open a connection to ${ep.host}:${ep.port} within ${connectMs / 1000} s (network, port, security group, firewall or tunnel).`),
      connectMs,
    );
    socket.once("error", (e) => fail("unreachable", e.message));
    socket.once(ep.useTls ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      if (ep.useTls) {
        const s = socket as tls.TLSSocket;
        const presented = s.getPeerCertificate().fingerprint256 ?? "";
        if (!isTrusted(presented, ep.tlsFingerprint, s.authorized))
          return fail(
            "untrusted_certificate",
            ep.tlsFingerprint
              ? "The server certificate does not match the trusted fingerprint."
              : "The server certificate is not trusted.",
          );
      }
      resolve(socket);
    });
  });
}

async function once(
  ep: Endpoint,
  method: "GET" | "POST",
  path: string,
  headers: Record<string, string>,
  form: Record<string, string> | undefined,
  limits: Limits,
): Promise<{ status: number; body: string }> {
  const socket = await openSocket(ep, limits.connectMs);
  const payload = form ? new URLSearchParams(form).toString() : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: ep.host,
        port: ep.port,
        method,
        path,
        createConnection: () => socket,
        headers: {
          ...headers,
          Connection: "close",
          Accept: "application/json",
          ...(payload && {
            "Content-Type": "application/x-www-form-urlencoded",
            "Content-Length": String(Buffer.byteLength(payload)),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES)
            req.destroy(
              new ConnectorError(
                "bad_response",
                "Response is larger than 5 MB.",
              ),
            );
          else chunks.push(chunk);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(limits.readMs, () =>
      req.destroy(
        new ConnectorError(
          "timeout",
          `No answer within ${limits.readMs / 1000} s.`,
        ),
      ),
    );
    req.on("error", (e) =>
      reject(
        e instanceof ConnectorError
          ? e
          : new ConnectorError("unreachable", e.message),
      ),
    );
    req.end(payload);
  });
}

// The server's own error text (e.g. Splunk's {"messages":[{"text":…}]}), shortened. Empty when there is none.
export function serverMessage(body: string): string {
  try {
    const messages = (JSON.parse(body) as { messages?: unknown })?.messages;
    if (!Array.isArray(messages)) return "";
    const text = messages
      .map((m) => (m as { text?: unknown })?.text)
      .filter((t): t is string => typeof t === "string" && t.length > 0)
      .join(" ");
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  } catch {
    return "";
  }
}

// Calls a JSON API. Retries only when the server could not be reached in time; never on auth or data errors.
export async function requestJson(
  ep: Endpoint,
  path: string,
  opts: {
    bearer?: string;
    form?: Record<string, string>;
    limits?: Limits;
  } = {},
): Promise<Result<unknown>> {
  const limits = opts.limits ?? DEFAULT_LIMITS;
  const headers: Record<string, string> = opts.bearer
    ? { Authorization: `Bearer ${opts.bearer}` }
    : {};
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await once(
        ep,
        opts.form ? "POST" : "GET",
        path,
        headers,
        opts.form,
        limits,
      );
      if (res.status < 200 || res.status > 299) {
        const said = serverMessage(res.body);
        const detail = `HTTP ${res.status}${said ? ` — ${said}` : "."}`;
        const kind: FailureKind =
          res.status === 401
            ? "auth_failed"
            : res.status === 403
              ? "permission_denied"
              : res.status === 503
                ? "unavailable"
                : "bad_response";
        return { ok: false, kind, detail };
      }
      try {
        return { ok: true, value: JSON.parse(res.body) };
      } catch {
        return {
          ok: false,
          kind: "bad_response",
          detail: "The answer is not JSON.",
        };
      }
    } catch (e) {
      const err =
        e instanceof ConnectorError
          ? e
          : new ConnectorError("unreachable", String(e));
      const retryable = err.kind === "timeout" || err.kind === "unreachable";
      if (!retryable || attempt >= limits.retries)
        return { ok: false, kind: err.kind, detail: err.message };
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}
