import { promises as dns } from "node:dns";
import * as http from "node:http";
import { BlockList, connect as netConnect, isIP, type Socket } from "node:net";
import * as tls from "node:tls";
import { isTrusted } from "../connectors/http";

// HTTP API calls for Workflow Studio (U6). Guards that hold whatever a workflow says:
//  - the host is the connection's own host: a workflow gives a path, never a URL, so it can't choose where to go;
//  - the address is resolved once and checked before connecting, and that same address is used (no DNS rebinding);
//    loopback, link-local (cloud metadata 169.254.169.254), unspecified and multicast are always refused; private
//    ranges only when an admin allowed them on the connection (internal APIs);
//  - the certificate is checked (pinned fingerprint or a trusted CA) before any credential is written;
//  - redirects are never followed; time, response size and request body are limited.

export type Auth = "none" | "bearer" | "basic" | "header";
export interface ApiConnection {
  host: string;
  port: number;
  useTls: boolean;
  tlsFingerprint: string | null;
  auth: Auth;
  authHeader?: string; // for "header", e.g. X-API-Key
  username?: string | null;
  secret?: string | null;
  basePath?: string; // e.g. /api/v2
  allowPrivate?: boolean;
}

export interface ApiRequest {
  method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; // relative to basePath, starts with /
  query?: Record<string, string>;
  body?: unknown; // JSON
  headers?: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  json: unknown;
  truncated: boolean;
  durationMs: number;
  address: string;
}

export class ApiError extends Error {
  constructor(
    readonly kind:
      "refused" | "address" | "network" | "certificate" | "timeout" | "failed",
    message: string,
  ) {
    super(message);
  }
}

const ALWAYS = new BlockList();
ALWAYS.addSubnet("127.0.0.0", 8, "ipv4");
ALWAYS.addSubnet("0.0.0.0", 8, "ipv4");
ALWAYS.addSubnet("169.254.0.0", 16, "ipv4"); // link-local, cloud metadata
ALWAYS.addSubnet("224.0.0.0", 3, "ipv4"); // multicast and reserved
ALWAYS.addAddress("::1", "ipv6");
ALWAYS.addAddress("::", "ipv6");
ALWAYS.addSubnet("fe80::", 10, "ipv6");
ALWAYS.addSubnet("ff00::", 8, "ipv6");
ALWAYS.addAddress("fd00:ec2::254", "ipv6"); // AWS metadata over IPv6
const PRIVATE = new BlockList();
PRIVATE.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE.addSubnet("100.64.0.0", 10, "ipv4");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

// Why an address may not be used, or null.
export function addressProblem(
  ip: string,
  allowPrivate: boolean,
): string | null {
  let a = ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) a = mapped[1]!;
  const fam = isIP(a) === 6 ? "ipv6" : "ipv4";
  if (!isIP(a)) return `${ip} isn't an IP address.`;
  if (ALWAYS.check(a, fam))
    return `${a} is a loopback, link-local (cloud metadata), unspecified or multicast address; OpsX never calls it.`;
  if (PRIVATE.check(a, fam) && !allowPrivate)
    return `${a} is a private address; an admin must allow private addresses on this connection.`;
  return null;
}

// A path a workflow may ask for: relative, no scheme, no "..", no "//", no control characters.
export function pathProblem(path: string): string | null {
  if (!path.startsWith("/")) return "The path must start with /.";
  if (path.length > 2000) return "The path is too long.";
  if (/[\s\0-\x1f\x7f#]/.test(path))
    return "The path contains spaces or control characters.";
  // Only the part before "?" says where the request goes; a URL inside a query value can't change the host.
  const p = path.split("?")[0]!;
  if (/^\/\//.test(p) || /:\/\//.test(p))
    return "Give a path, not a URL: the host is the connection's.";
  if (
    p.split("/").some((x) => x === ".." || decodeURIComponentSafe(x) === "..")
  )
    return 'The path can\'t contain "..".';
  return null;
}
function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const FORBIDDEN_HEADERS = new Set([
  "host",
  "authorization",
  "cookie",
  "proxy-authorization",
  "content-length",
  "transfer-encoding",
  "connection",
]);
export function headerProblem(name: string, value: string): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(name))
    return `Header name "${name}" isn't valid.`;
  if (FORBIDDEN_HEADERS.has(name.toLowerCase()))
    return `Header ${name} is set by OpsX (the connection's credentials), not by a workflow.`;
  if (/[\r\n\0]/.test(value) || value.length > 1000)
    return `Header ${name} has an invalid value.`;
  return null;
}

async function resolveChecked(c: ApiConnection): Promise<string> {
  let address: string;
  if (isIP(c.host)) address = c.host;
  else {
    try {
      address = (await dns.lookup(c.host)).address;
    } catch {
      throw new ApiError("network", `Can't resolve ${c.host}.`);
    }
  }
  const bad = addressProblem(address, !!c.allowPrivate);
  if (bad) throw new ApiError("address", bad);
  return address;
}

function openSocket(
  c: ApiConnection,
  address: string,
  ms: number,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket: Socket = c.useTls
      ? tls.connect({
          host: address,
          port: c.port,
          servername: isIP(c.host) ? undefined : c.host,
          rejectUnauthorized: false,
        })
      : netConnect({ host: address, port: c.port });
    const fail = (e: ApiError) => {
      clearTimeout(t);
      socket.destroy();
      reject(e);
    };
    const t = setTimeout(
      () =>
        fail(new ApiError("timeout", `No connection within ${ms / 1000} s.`)),
      ms,
    );
    socket.once("error", (e) => fail(new ApiError("network", e.message)));
    socket.once(c.useTls ? "secureConnect" : "connect", () => {
      clearTimeout(t);
      if (c.useTls) {
        const s = socket as tls.TLSSocket;
        if (
          !isTrusted(
            s.getPeerCertificate().fingerprint256 ?? "",
            c.tlsFingerprint,
            s.authorized,
          )
        )
          return fail(
            new ApiError(
              "certificate",
              c.tlsFingerprint
                ? "The certificate doesn't match the trusted fingerprint."
                : "The certificate isn't trusted; an admin trusts it in the Connection Doctor.",
            ),
          );
      }
      resolve(socket);
    });
  });
}

function authHeaders(c: ApiConnection): Record<string, string> {
  if (c.auth === "bearer" && c.secret)
    return { Authorization: `Bearer ${c.secret}` };
  if (c.auth === "basic" && c.secret)
    return {
      Authorization: `Basic ${Buffer.from(`${c.username ?? ""}:${c.secret}`).toString("base64")}`,
    };
  if (c.auth === "header" && c.secret && c.authHeader)
    return { [c.authHeader]: c.secret };
  return {};
}

export function fullPath(
  c: ApiConnection,
  path: string,
  query?: Record<string, string>,
) {
  const base = (c.basePath ?? "").replace(/\/+$/, "");
  const q =
    query && Object.keys(query).length
      ? `?${new URLSearchParams(query).toString()}`
      : "";
  return `${base}${path}${q}`;
}

export async function apiCall(
  c: ApiConnection,
  r: ApiRequest,
): Promise<ApiResponse> {
  const bad = pathProblem(r.path);
  if (bad) throw new ApiError("refused", bad);
  for (const [k, v] of Object.entries(r.headers ?? {})) {
    const h = headerProblem(k, v);
    if (h) throw new ApiError("refused", h);
  }
  const started = Date.now();
  const address = await resolveChecked(c);
  const socket = await openSocket(c, address, Math.min(5000, r.timeoutMs));
  const payload = r.body === undefined ? undefined : JSON.stringify(r.body);
  if (payload && payload.length > 64 * 1024)
    throw new ApiError("refused", "The request body is larger than 64 KB.");
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: c.host,
        port: c.port,
        method: r.method,
        path: fullPath(c, r.path, r.query),
        createConnection: () => socket,
        headers: {
          Accept: "application/json, text/plain;q=0.9, */*;q=0.5",
          "User-Agent": "OpsX-Workflow-Studio",
          ...(r.headers ?? {}),
          ...authHeaders(c),
          Connection: "close",
          ...(payload && {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(payload)),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (d: Buffer) => {
          if (size <= r.maxBytes) chunks.push(d);
          size += d.length;
          if (size > r.maxBytes * 4) req.destroy(); // far too large: stop reading
        });
        const done = () => {
          clearTimeout(timer);
          const all = Buffer.concat(chunks);
          const body = all.subarray(0, r.maxBytes).toString("utf8");
          let json: unknown = null;
          if (
            /json/i.test(String(res.headers["content-type"] ?? "")) &&
            size <= r.maxBytes
          )
            try {
              json = JSON.parse(body);
            } catch {
              json = null;
            }
          const keep = [
            "content-type",
            "content-length",
            "date",
            "location",
            "retry-after",
            "x-request-id",
          ];
          resolve({
            status: res.statusCode ?? 0,
            headers: Object.fromEntries(
              keep
                .filter((k) => res.headers[k] !== undefined)
                .map((k) => [k, String(res.headers[k])]),
            ),
            body,
            json,
            truncated: size > r.maxBytes,
            durationMs: Date.now() - started,
            address,
          });
        };
        res.on("end", done);
        res.on("close", done);
        res.on("error", (e) => reject(new ApiError("failed", e.message)));
      },
    );
    const timer = setTimeout(
      () =>
        req.destroy(
          new ApiError(
            "timeout",
            `No answer within ${Math.round(r.timeoutMs / 1000)} s.`,
          ),
        ),
      r.timeoutMs,
    );
    r.signal?.addEventListener(
      "abort",
      () => req.destroy(new ApiError("failed", "Cancelled.")),
      { once: true },
    );
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e instanceof ApiError ? e : new ApiError("network", e.message));
    });
    req.end(payload);
  });
}
