import { one, query } from "../db";
import { open } from "../security/secretbox";
import type { Check } from "../setup/doctor";
import { ApiError, apiCall, type ApiConnection, type Auth } from "./http-api";
import type { Manifest, Operation } from "./integrations";

// HTTP API connections and approved integration packages (Workflow Studio U6).

export interface ApiConn extends ApiConnection {
  id: string;
  name: string;
  status: string | null;
  integration: string | null;
  healthPath: string | null;
}

export async function apiConnection(id: string): Promise<ApiConn | null> {
  const k = await one<{
    id: string;
    name: string;
    host: string;
    port: number;
    use_tls: boolean;
    tls_fingerprint: string | null;
    username: string | null;
    status: string | null;
    settings: Record<string, unknown>;
    ciphertext: string | null;
  }>(
    `SELECT k.id, k.name, k.host, k.port, k.use_tls, k.tls_fingerprint, k.username, k.status::text AS status, k.settings, s.ciphertext
     FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1 AND k.kind = 'http'`,
    [id],
  );
  if (!k) return null;
  const s = k.settings ?? {};
  return {
    id: k.id,
    name: k.name,
    status: k.status,
    host: k.host,
    port: k.port,
    useTls: k.use_tls,
    tlsFingerprint: k.tls_fingerprint,
    username: k.username,
    secret: k.ciphertext ? open(k.ciphertext) : null,
    auth: (s.auth as Auth) ?? "none",
    authHeader: s.authHeader as string | undefined,
    basePath: s.basePath as string | undefined,
    allowPrivate: s.allowPrivate === true,
    integration: (s.integration as string) ?? null,
    healthPath: (s.healthPath as string) ?? null,
  };
}

// Connection check for an HTTP API: address allowed, certificate trusted, then one GET of the health path with the
// credentials. 401 / 403 mean the credentials are wrong or too weak; anything 2xx–3xx counts as reachable.
export async function apiDoctor(id: string): Promise<Check[]> {
  const k = await apiConnection(id);
  if (!k)
    return [
      { name: "Connection", state: "fail", detail: "Not an HTTP connection." },
    ];
  const path = k.healthPath || "/";
  try {
    const r = await apiCall(k, {
      method: "GET",
      path,
      timeoutMs: 10_000,
      maxBytes: 16_384,
    });
    const base = [
      {
        name: "Address",
        state: "ok" as const,
        detail: `${k.host} → ${r.address}${k.allowPrivate ? " (private addresses allowed by an admin)" : ""}.`,
      },
      {
        name: "TLS",
        state: k.useTls ? ("ok" as const) : ("warn" as const),
        detail: k.useTls
          ? k.tlsFingerprint
            ? "Pinned certificate."
            : "Trusted certificate."
          : "TLS is off: traffic isn't encrypted.",
      },
    ];
    if (r.status === 401 || r.status === 403)
      return [
        ...base,
        {
          name: "Sign-in",
          state: "fail",
          detail: `GET ${path} → HTTP ${r.status}.`,
          fix: "Check the credentials and that their role can read this API.",
        },
      ];
    if (r.status >= 400)
      return [
        ...base,
        {
          name: "Test request",
          state: "fail",
          detail: `GET ${path} → HTTP ${r.status}.`,
          fix: "Set a health path that answers a plain GET (connection settings).",
        },
      ];
    return [
      ...base,
      {
        name: "Test request",
        state: "ok",
        detail: `GET ${path} → HTTP ${r.status} in ${r.durationMs} ms.`,
      },
    ];
  } catch (e) {
    const err = e as ApiError;
    return [
      {
        name:
          err.kind === "address"
            ? "Address"
            : err.kind === "certificate"
              ? "TLS"
              : "Test request",
        state: "fail",
        detail: err.message,
        fix:
          err.kind === "address"
            ? "OpsX refuses this address. For an internal API, an admin allows private addresses on the connection."
            : err.kind === "certificate"
              ? "Compare the certificate with the server's, then trust it (Splunk-style pinning)."
              : "Check the host, port, firewall and that the API is running.",
      },
    ];
  }
}

export interface PackageRow {
  id: string;
  key: string;
  version: string;
  name: string;
  manifest: Manifest;
  min_role: "engineer" | "soc_lead" | "admin";
  needs_approval: boolean;
}

export async function approvedPackages(): Promise<PackageRow[]> {
  return query<PackageRow>(
    "SELECT id, key, version, name, manifest, min_role, needs_approval FROM integration_packages WHERE status = 'approved' ORDER BY lower(name)",
  );
}

export async function approvedOperation(
  pkg: string,
  op: string,
): Promise<{ pkg: PackageRow; op: Operation } | null> {
  const p = await one<PackageRow>(
    "SELECT id, key, version, name, manifest, min_role, needs_approval FROM integration_packages WHERE status = 'approved' AND key = $1",
    [pkg],
  );
  const o = p?.manifest.operations.find((x) => x.key === op);
  return p && o ? { pkg: p, op: o } : null;
}
