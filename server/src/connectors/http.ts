import * as http from "http";
import { connect as netConnect, isIP, Socket } from "net";
import * as tls from "tls";

// Shared HTTP client for connectors: timeouts, retries, size limit, typed failures, certificate pinning.

export type FailureKind =
  | "auth_failed"
  | "permission_denied"
  | "timeout"
  | "unreachable"
  | "untrusted_certificate"
  | "bad_response";
export type Result<T> =
  { ok: true; value: T } | { ok: false; kind: FailureKind; detail: string };

export interface Endpoint {
  host: string;
  port: number;
  useTls: boolean;
  tlsFingerprint: string | null;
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
function openSocket(ep: Endpoint, connectMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket: Socket = ep.useTls
      ? tls.connect({
          host: ep.host,
          port: ep.port,
          servername: isIP(ep.host) ? undefined : ep.host,
          rejectUnauthorized: false,
        })
      : netConnect({ host: ep.host, port: ep.port });
    const fail = (kind: FailureKind, detail: string) => {
      clearTimeout(timer);
      socket.destroy();
      reject(new ConnectorError(kind, detail));
    };
    const timer = setTimeout(
      () => fail("timeout", `No connection within ${connectMs / 1000} s.`),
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
      if (res.status === 401)
        return {
          ok: false,
          kind: "auth_failed",
          detail: "HTTP 401 — credentials rejected.",
        };
      if (res.status === 403)
        return {
          ok: false,
          kind: "permission_denied",
          detail: "HTTP 403 — not allowed.",
        };
      if (res.status < 200 || res.status > 299)
        return {
          ok: false,
          kind: "bad_response",
          detail: `HTTP ${res.status}.`,
        };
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
