import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

// Recovery agent (ADR-0016), the pure part: how OpsX talks to /usr/local/bin/opsx-recover on a server (one verb + one
// base64url JSON argument; one compressed JSON answer), how the paged full inventory is put back together and checked,
// and the short view of a discovery that lists show.

export const RC_VERBS = ["info", "discover", "inventory", "prepare", "start", "status", "cancel", "cleanup", "renew"] as const;
export type RcVerb = (typeof RC_VERBS)[number];
export const RC_MARK = "OPSXRC1 ";
export const MAX_INVENTORY_PAGES = 200; // 200 × 11,000 compressed bytes ≈ 2.2 MB, far above any server seen so far

export type RcErrorCode = "refused" | "failed" | "not_set_up" | "bad_answer";
export class RecoveryError extends Error {
  constructor(
    readonly code: RcErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function rcRequestArgv(verb: RcVerb, args: Record<string, unknown> = {}): string[] {
  const s = Buffer.from(JSON.stringify(args), "utf8").toString("base64url");
  if (s.length > 6000) throw new RecoveryError("refused", "The request is too long.");
  return [verb, s];
}

/** The agent's answer, or a RecoveryError that says plainly what went wrong. */
export function decodeAgent(r: { exitCode: number | null; stdout: string; stderr: string; truncated?: boolean }): Record<string, unknown> {
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith(RC_MARK));
  if (!line) {
    const why = (r.stderr || r.stdout).trim().slice(0, 300);
    if (r.exitCode === 3) throw new RecoveryError("not_set_up", `The recovery agent isn't set up on the server: ${why || "no detail"}.`);
    if (r.exitCode === 2) throw new RecoveryError("refused", `The recovery agent refused the request: ${why || "no detail"}.`);
    if (r.truncated) throw new RecoveryError("bad_answer", "The agent's answer was cut off (too large for the channel).");
    throw new RecoveryError("bad_answer", `The channel answered, but not as the OpsX recovery agent (exit ${r.exitCode}): ${why || "no output"}.`);
  }
  let v: unknown;
  try {
    v = JSON.parse(inflateSync(Buffer.from(line.slice(RC_MARK.length).trim(), "base64")).toString("utf8"));
  } catch {
    throw new RecoveryError("bad_answer", "The agent's answer couldn't be decoded (cut off or damaged).");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new RecoveryError("bad_answer", "The agent's answer wasn't an object.");
  const o = v as Record<string, unknown>;
  // A job's status carries its own error next to its state: that's an answer, not a failed call.
  if (typeof o.error === "string" && o.state === undefined) {
    const code: RcErrorCode = o.code === "refused" ? "refused" : o.code === "not_set_up" ? "not_set_up" : "failed";
    throw new RecoveryError(code, code === "refused" ? `Refused on the server: ${o.error}.` : code === "not_set_up" ? `Not set up on the server: ${o.error}.` : `The agent failed: ${o.error}.`);
  }
  return o;
}

export interface InventoryPage {
  page: number;
  pages: number;
  sha256: string;
  data: string;
}

/** Joins the inventory pages in order, checks the SHA-256 the discovery reported and returns the full inventory. */
export function assembleInventory(pages: InventoryPage[], sha256: string): Record<string, unknown> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new RecoveryError("bad_answer", "The discovery reported no valid inventory checksum.");
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  const n = sorted[0]?.pages ?? 0;
  if (!n || sorted.length !== n || sorted.some((p, i) => p.page !== i || p.pages !== n || p.sha256 !== sha256))
    throw new RecoveryError("bad_answer", "The inventory pages don't belong together (missing, repeated or from another discovery).");
  const blob = Buffer.concat(sorted.map((p) => Buffer.from(p.data, "base64")));
  if (createHash("sha256").update(blob).digest("hex") !== sha256)
    throw new RecoveryError("bad_answer", "The inventory's checksum doesn't match: it was damaged on the way. Run the discovery again.");
  let v: unknown;
  try {
    v = JSON.parse(inflateSync(blob).toString("utf8"));
  } catch {
    throw new RecoveryError("bad_answer", "The inventory couldn't be decoded.");
  }
  if (!v || typeof v !== "object" || (v as Record<string, unknown>).opsx_recover !== 1) throw new RecoveryError("bad_answer", "The inventory isn't from the OpsX recovery agent.");
  return v as Record<string, unknown>;
}

interface AppLike {
  adapter?: string;
  name?: string;
  support?: string;
  version?: string | null;
  bytes?: number | null;
  sizePartial?: boolean;
  running?: boolean;
  warnings?: string[];
}

/** The short view a list shows: what the server is, what runs on it, how big, and what discovery couldn't see. */
export function briefOf(summary: Record<string, unknown> | null) {
  if (!summary) return null;
  const host = (summary.host ?? {}) as { os?: { pretty?: string; family?: string }; arch?: string; provider?: { name?: string }; hostname?: string };
  const apps = (Array.isArray(summary.apps) ? summary.apps : []) as AppLike[];
  const list = (k: string) => (Array.isArray(summary[k]) ? (summary[k] as unknown[]).length : 0);
  const appBytes = apps.reduce((m, a) => m + (typeof a.bytes === "number" ? a.bytes : 0), 0);
  return {
    hostname: host.hostname ?? null,
    os: host.os?.pretty ?? null,
    family: host.os?.family ?? null,
    arch: host.arch ?? null,
    provider: host.provider?.name ?? null,
    apps: apps.map((a) => ({ name: a.name ?? "?", adapter: a.adapter ?? "files", support: a.support ?? "generic", version: a.version ?? null, bytes: a.bytes ?? null, partial: !!a.sizePartial || a.bytes == null })),
    appBytes,
    sizePartial: apps.some((a) => a.sizePartial || a.bytes == null),
    unreadable: list("unreadable"),
    secrets: list("secrets"),
    notPortable: list("notPortable"),
    candidates: list("candidates"),
    warnings: apps.reduce((m, a) => m + (a.warnings?.length ?? 0), 0),
    agentVersion: typeof summary.agentVersion === "string" ? summary.agentVersion : null,
    at: typeof summary.at === "string" ? summary.at : null,
  };
}
