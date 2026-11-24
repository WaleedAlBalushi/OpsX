import { createHash } from "node:crypto";

// Evidence hash chain (ported from OpsX v2 `activity/ingest.ts`: `canonical`, `hashOf`, `verifyChain`).
// Each event's hash covers the previous hash and a canonical form of its fields, so editing, removing or
// reordering any event breaks every later link. One chain per tenant, plus one org-level chain.

/** The fields an event's hash covers. Order is irrelevant (canonical JSON sorts keys); the list is what counts. */
export const CHAIN_FIELDS = [
  "seq",
  "occurred_at",
  "org_id",
  "tenant_id",
  "actor_type",
  "actor_id",
  "actor_label",
  "action",
  "target_type",
  "target_id",
  "outcome",
  "detail",
] as const;

export type ChainField = (typeof CHAIN_FIELDS)[number];
export type ChainEvent = { [K in ChainField]?: unknown };

/** Stable JSON: object keys sorted, so a value read back from JSONB hashes the same as the one written. */
export function canonical(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (typeof v === "bigint") return JSON.stringify(v.toString());
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export function hashEvent(prev: string | null, e: ChainEvent): string {
  const body: Record<string, unknown> = {};
  for (const f of CHAIN_FIELDS) {
    const v = e[f];
    if (f === "occurred_at") body[f] = new Date(v as string | Date).toISOString();
    else if (f === "seq") body[f] = String(v);
    else body[f] = v ?? null; // unset and NULL (as read back) hash the same
  }
  return createHash("sha256")
    .update(`${prev ?? ""}\n${canonical(body)}`)
    .digest("hex");
}

export interface ChainRow extends ChainEvent {
  id: string;
  prev_hash: string | null;
  hash: string;
}

export interface ChainVerdict {
  ok: boolean;
  /** First row that doesn't match, if any. */
  badId: string | null;
  /** Hash of the last row that verified. */
  head: string | null;
  checked: number;
}

/**
 * Walks rows in sequence order. `anchor` is the hash the first row must point at (`null` for a chain that starts
 * at its genesis, `undefined` to accept whatever the first row says, e.g. when continuing from a verified batch).
 */
export function verifyChain(rows: readonly ChainRow[], anchor: string | null | undefined): ChainVerdict {
  let prev = anchor;
  let checked = 0;
  for (const r of rows) {
    if (prev !== undefined && r.prev_hash !== prev) return { ok: false, badId: r.id, head: prev ?? null, checked };
    if (hashEvent(r.prev_hash, r) !== r.hash) return { ok: false, badId: r.id, head: prev ?? null, checked };
    prev = r.hash;
    checked++;
  }
  return { ok: true, badId: null, head: prev ?? null, checked };
}
