import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { one, query, tx } from "../db";
import { customerFor, type TagRule } from "../aws/tag-rules";
import { redact } from "../change-recorder";

// Unified Activity Log (ADR-0010). The worker copies every source that already records
// activity into one normalized, append-only, hash-chained table. Nothing is guessed: a missing actor stays NULL, a
// confirmed configuration change is never presented as an API call (and the other way round).

export type Source =
  "opsx" | "aws_cloudtrail" | "aws_change" | "workflow" | "change_verify" | "record" | "splunk_change";
export type Result =
  "succeeded" | "failed" | "partial" | "cancelled" | "pending" | "unknown";
export interface Res {
  type: string | null;
  id: string;
  name?: string | null;
}

export interface ActivityIn {
  occurred_at: Date | string;
  source: Source;
  source_event_id: string;
  platform: "opsx" | "aws" | "splunk";
  category:
    | "access"
    | "view"
    | "opsx"
    | "workflow"
    | "change"
    | "aws_call"
    | "aws_config"
    | "operation";
  actor?: string | null;
  actor_user_id?: string | null;
  actor_type?: string | null;
  aws_account?: string | null;
  aws_account_ref?: string | null;
  region?: string | null;
  customer_id?: string | null;
  customer?: string | null;
  resources: Res[];
  action: string;
  result: Result;
  before?: unknown;
  requested?: unknown;
  after?: unknown;
  approval_ref?: string | null;
  run_id?: string | null;
  evidence: Record<string, unknown>;
}

const FIELDS = [
  "occurred_at",
  "source",
  "source_event_id",
  "platform",
  "category",
  "actor",
  "actor_user_id",
  "actor_type",
  "aws_account",
  "aws_account_ref",
  "region",
  "customer_id",
  "customer",
  "resources",
  "action",
  "result",
  "before",
  "requested",
  "after",
  "approval_ref",
  "run_id",
  "evidence",
] as const;

// Stable JSON: object keys sorted, so a value read back from JSONB hashes the same as the one written.
export function canonical(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object")
    return `{${Object.keys(v as object)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(v);
}

export function hashOf(prev: string | null, e: ActivityIn): string {
  const body: Record<string, unknown> = {};
  for (const f of FIELDS)
    body[f] =
      f === "occurred_at"
        ? new Date(e.occurred_at).toISOString()
        : (e[f] ?? null); // unset and NULL (as read back) hash the same
  return createHash("sha256")
    .update(`${prev ?? ""}\n${canonical(body)}`)
    .digest("hex");
}

// Walks rows in id order. The first remaining row's prev_hash is the anchor (older rows may have been removed by
// retention); after that every row must point at the previous one and hash to its stored value.
export function verifyChain(
  rows: Array<
    ActivityIn & { id: string; prev_hash: string | null; hash: string }
  >,
  head: string | null | undefined,
): { ok: boolean; badId: string | null; head: string | null } {
  let prev = head;
  for (const r of rows) {
    if (prev !== undefined && r.prev_hash !== prev)
      return { ok: false, badId: r.id, head: prev ?? null };
    if (hashOf(r.prev_hash, r) !== r.hash)
      return { ok: false, badId: r.id, head: prev ?? null };
    prev = r.hash;
  }
  return { ok: true, badId: null, head: prev ?? null };
}

// ---- Mappers (pure) ----

const ACCESS = new Set(["auth", "user", "setup", "account"]);
export function categoryOfAudit(action: string): ActivityIn["category"] {
  const head = action.split(".")[0] ?? "";
  if (action === "aws.resource_viewed" || action === "report.generated") return "view";
  if (ACCESS.has(head) || action === "request.denied") return "access";
  if (head.startsWith("workflow")) return "workflow";
  if (head === "change") return "change";
  if (head === "operation") return "operation";
  return "opsx";
}

export interface AuditRow {
  id: string;
  at: Date;
  actor_user_id: string | null;
  actor_label: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  customer: string | null;
  actor_role?: string | null;
  origin?: string | null;
  request_id?: string | null;
  correlation_id?: string | null;
  /** Configuration rows the same request changed, as the database recorded them. */
  changes?: RecordRow[] | null;
}

/** One changed configuration row (record_changes). */
export interface RecordRow {
  id: string;
  at: Date | string;
  table_name: string;
  row_key: string;
  label: string | null;
  customer_id: string | null;
  customer?: string | null;
  op: "created" | "updated" | "deleted";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  request_id: string | null;
  actor_user_id: string | null;
  actor: string | null;
  actor_role: string | null;
  origin: string | null;
}
const NOUN = (t: string) => t.replace(/ies$/, "y").replace(/(ss)es$/, "$1").replace(/([^s])s$/, "$1");
/** Before and after of one request: the row itself when there is one, else one entry per row. Secrets are gone already; texts are shortened. */
export function valuesOf(rows: RecordRow[]): { before: unknown; after: unknown } {
  if (rows.length === 1) return { before: redact(rows[0]!.before), after: redact(rows[0]!.after) };
  const side = (k: "before" | "after") => {
    const o = Object.fromEntries(rows.slice(0, 30).filter((r) => r[k]).map((r) => [`${NOUN(r.table_name).replace(/_/g, " ")} ${r.label ?? r.row_key.slice(0, 8)}`, redact(r[k])]));
    return Object.keys(o).length ? o : null;
  };
  return { before: side("before"), after: side("after") };
}

export function fromAudit(a: AuditRow): ActivityIn {
  const d = a.detail ?? {};
  const seen = d.before === undefined && d.after === undefined && a.changes?.length ? valuesOf(a.changes) : null;
  // A resource view and an operation name the AWS resource they act on, with its account and Region.
  const op = a.action.startsWith("operation.") && typeof d.resource_id === "string";
  const viewed = a.action === "aws.resource_viewed" || op;
  const res: Res[] = viewed
    ? [
        {
          type: (d.type as string) ?? null,
          id: String(d.resource_id ?? a.target_id ?? ""),
          name: (d.name as string) ?? null,
        },
      ]
    : a.target_type
      ? [
          {
            type: a.target_type,
            id: a.target_id ?? "",
            name: typeof d.name === "string" ? d.name : null,
          },
        ]
      : [];
  const failed =
    /fail/.test(a.action) || d.ok === false || typeof d.error === "string";
  const result: Result =
    a.action === "operation.requested"
      ? "pending"
      : a.action === "operation.unknown"
        ? "unknown"
        : failed
          ? "failed"
          : "succeeded";
  return {
    occurred_at: a.at,
    source: "opsx",
    source_event_id: String(a.id),
    platform: "opsx",
    category: categoryOfAudit(a.action),
    actor: a.actor_label,
    actor_user_id: a.actor_user_id,
    actor_type: a.actor_label.startsWith("system:")
      ? "system"
      : a.actor_user_id
        ? "user"
        : "unknown",
    aws_account: viewed ? ((d.account as string) ?? null) : null,
    aws_account_ref: viewed ? ((d.account_ref as string) ?? null) : null,
    region: viewed ? ((d.region as string) ?? null) : null,
    // An operation names the customer whose system it acts on (null = shared), so it shows in that customer's history.
    // Any entry that names the customer it acted on (an operation, the change recorder) shows in that customer's history.
    customer_id: a.target_type === "customer" ? a.target_id : typeof d.customer_id === "string" ? d.customer_id : (a.changes?.find((c) => c.customer_id)?.customer_id ?? null),
    customer: a.target_type === "customer" ? a.customer : typeof d.customer === "string" ? d.customer : (a.changes?.find((c) => c.customer_id)?.customer ?? null),
    resources: res,
    action: a.action,
    result,
    // Previous and new values, where the action recorded them (operations, settings changes); the request as sent by
    // the change recorder, secrets removed.
    before: d.before ?? seen?.before ?? null,
    requested: d.requested ?? (d.via === "recorder" ? (d.request ?? null) : null),
    after: d.after ?? seen?.after ?? null,
    approval_ref:
      a.action.startsWith("workflow_approval.") || a.target_type === "operation"
        ? a.target_id
        : null,
    run_id: a.target_type === "workflow_run" ? a.target_id : null,
    evidence: { audit_id: String(a.id), ip: a.ip, role: a.actor_role ?? null, origin: a.origin ?? null, correlation_id: a.correlation_id ?? null, detail: d },
  };
}

/**
 * Changes of configuration rows that no audit entry covers, one entry per request, table and kind of change: what a
 * background job did, and what was changed in the database without OpsX. The actor is named only if OpsX knows it.
 */
export function fromRecords(rows: RecordRow[]): ActivityIn {
  const f = rows[0]!;
  const customers = new Set(rows.map((r) => r.customer_id).filter(Boolean));
  const outside = !f.origin;
  const v = valuesOf(rows);
  const owner = customers.size === 1 ? rows.find((r) => r.customer_id)! : null;
  return {
    occurred_at: f.at,
    source: "record",
    source_event_id: f.id,
    platform: "opsx",
    category: /^user/.test(f.table_name) ? "access" : "opsx",
    actor: f.actor ?? (outside ? null : `system:${f.origin}`),
    actor_user_id: f.actor_user_id,
    actor_type: f.actor_user_id ? "user" : outside ? "unknown" : "system",
    customer_id: owner?.customer_id ?? null,
    customer: owner?.customer ?? null,
    resources: rows.slice(0, 20).map((r) => ({ type: NOUN(r.table_name), id: r.row_key, name: r.label })),
    action: `${NOUN(f.table_name)}.${f.op}`,
    result: "succeeded",
    before: v.before,
    after: v.after,
    evidence: {
      record_id: f.id, rows: rows.length, role: f.actor_role, origin: f.origin ?? "outside OpsX", correlation_id: f.request_id,
      ...(outside ? { note: "Changed directly in the database. OpsX can't say who did it." } : {}),
    },
  };
}

export interface SplunkChangeRow {
  id: string;
  connection_id: string;
  splunk: string | null;
  customer_id: string | null;
  customer: string | null;
  at: Date;
  path: string;
  action: string;
  stanza: string | null;
  before: unknown;
  after: unknown;
  /** An OpsX operation on this Splunk was running at that moment. */
  operation: number | null;
}
export function fromSplunkChange(c: SplunkChangeRow): ActivityIn {
  return {
    occurred_at: c.at,
    source: "splunk_change",
    source_event_id: c.id,
    platform: "splunk",
    category: "opsx",
    actor: null,
    actor_type: "unknown",
    customer_id: c.customer_id,
    customer: c.customer,
    resources: [{ type: "splunk", id: c.connection_id, name: c.splunk }, { type: "splunk_file", id: c.path }],
    action: "splunk.config_changed",
    result: "succeeded",
    before: c.before ?? null,
    after: c.after ?? null,
    evidence: {
      path: c.path, stanza: c.stanza, change: c.action, origin: "Splunk", operation: c.operation,
      note: c.operation ? "During an OpsX operation on this Splunk." : "Reported by Splunk's own change tracker, which doesn't record who made the change.",
    },
  };
}

export interface Owner {
  customer_id: string | null;
  customer: string | null;
}

export interface TrailRow {
  account_id: string;
  account: string | null;
  event_id: string;
  region: string;
  event_time: Date;
  event_name: string;
  event_source: string;
  actor: string | null;
  actor_type: string | null;
  source_ip: string | null;
  outcome: "success" | "failed";
  error_code: string | null;
  resources: Array<{ type: string | null; name: string }>;
  refreshed: string[];
}

export function fromTrail(e: TrailRow, owner: Owner): ActivityIn {
  return {
    occurred_at: e.event_time,
    source: "aws_cloudtrail",
    source_event_id: `${e.account_id}:${e.event_id}`,
    platform: "aws",
    category: "aws_call",
    actor: e.actor,
    actor_type: e.actor_type,
    aws_account: e.account,
    aws_account_ref: e.account_id,
    region: e.region,
    ...owner,
    resources: (e.resources ?? []).map((r) => ({ type: r.type, id: r.name })),
    action: `${e.event_source.replace(/\.amazonaws\.com$/, "")}:${e.event_name}`,
    result: e.outcome === "success" ? "succeeded" : "failed",
    evidence: {
      cloudtrail_event_id: e.event_id,
      event_source: e.event_source,
      error_code: e.error_code,
      ip: e.source_ip,
      refreshed: e.refreshed,
      // Made by an OpsX operation: the operator assumes the change role with session opsx-op-<number>.
      operation: Number(e.actor?.match(/assumed-role\/[^/]+\/opsx-op-(\d+)$/)?.[1]) || null,
    },
  };
}

export interface ChangeRow {
  id: string;
  account_id: string;
  account: string | null;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  kind: "created" | "changed" | "deleted";
  at: Date;
  source: string;
  fields: string[];
  before: unknown;
  after: unknown;
}

// A confirmed change says what differs, not who did it: the actor stays unknown here (the matching API call, when
// CloudTrail recorded one, appears as its own activity and is shown as related).
export function fromResourceChange(c: ChangeRow, owner: Owner): ActivityIn {
  return {
    occurred_at: c.at,
    source: "aws_change",
    source_event_id: String(c.id),
    platform: "aws",
    category: "aws_config",
    actor: null,
    actor_type: "unknown",
    aws_account: c.account,
    aws_account_ref: c.account_id,
    region: c.region,
    ...owner,
    resources: [{ type: c.type, id: c.resource_id, name: c.name }],
    action: `resource.${c.kind}`,
    result: "succeeded",
    before: c.before ?? null,
    after: c.after ?? null,
    evidence: {
      change_id: String(c.id),
      seen_by: c.source,
      fields: c.fields,
      time: "when OpsX observed the change",
    },
  };
}

export interface RunRow {
  id: string;
  number: number;
  workflow_id: string;
  workflow: string | null;
  mode: string;
  trigger: string;
  status: string;
  started_by: string | null;
  starter: string | null;
  finished_at: Date;
  targets: number;
  error: string | null;
}

const RUN_RESULT: Record<string, Result> = {
  completed: "succeeded",
  partial: "partial",
  failed: "failed",
  timed_out: "failed",
  cancelled: "cancelled",
};

export function fromRun(r: RunRow): ActivityIn {
  return {
    occurred_at: r.finished_at,
    source: "workflow",
    source_event_id: r.id,
    platform: "opsx",
    category: "workflow",
    actor:
      r.starter ?? (r.trigger === "manual" ? null : `trigger:${r.trigger}`),
    actor_user_id: r.started_by,
    actor_type: r.started_by ? "user" : "system",
    resources: [{ type: "workflow", id: r.workflow_id, name: r.workflow }],
    action: `workflow.run_${r.status}`,
    result: RUN_RESULT[r.status] ?? "unknown",
    requested: { mode: r.mode, trigger: r.trigger, targets: r.targets },
    run_id: r.id,
    evidence: { run: r.number, error: r.error },
  };
}

export interface VerifyRow {
  id: string;
  change_id: string;
  title: string;
  at: Date;
  to_status: string;
  note: string | null;
}

export function fromChangeVerify(v: VerifyRow): ActivityIn {
  return {
    occurred_at: v.at,
    source: "change_verify",
    source_event_id: String(v.id),
    platform: "opsx",
    category: "change",
    actor: "OpsX",
    actor_type: "system",
    resources: [{ type: "change_request", id: v.change_id, name: v.title }],
    action: `change.${v.to_status}`,
    result: /fail/.test(v.to_status) ? "failed" : "succeeded",
    approval_ref: v.change_id,
    evidence: { note: v.note },
  };
}

// ---- Copying ----

const BATCH = 1000;

async function insertBatch(
  c: PoolClient,
  source: string,
  rows: ActivityIn[],
  next: string,
): Promise<number> {
  await c.query("SELECT pg_advisory_xact_lock(hashtext('opsx.activity'))");
  const h = await c.query<{ hash: string }>(
    "SELECT hash FROM activity_events ORDER BY id DESC LIMIT 1",
  );
  let head: string | null = h.rows[0]?.hash ?? null;
  let n = 0;
  for (const e of rows) {
    const hash = hashOf(head, e);
    const r = await c.query(
      `INSERT INTO activity_events (${FIELDS.join(", ")}, prev_hash, hash)
       VALUES (${FIELDS.map((_, i) => `$${i + 1}`).join(", ")}, $${FIELDS.length + 1}, $${FIELDS.length + 2})
       ON CONFLICT (source, source_event_id) DO NOTHING RETURNING id`,
      [
        ...FIELDS.map((f) => {
          const v = e[f];
          if (f === "occurred_at") return new Date(v as string).toISOString();
          if (
            ["resources", "before", "requested", "after", "evidence"].includes(
              f,
            )
          )
            return v === undefined || v === null
              ? f === "resources"
                ? "[]"
                : f === "evidence"
                  ? "{}"
                  : null
              : JSON.stringify(v);
          return v ?? null;
        }),
        head,
        hash,
      ],
    );
    if (r.rowCount) {
      head = hash;
      n++;
    }
  }
  await c.query(
    `INSERT INTO activity_cursor (source, position) VALUES ($1, $2)
     ON CONFLICT (source) DO UPDATE SET position = EXCLUDED.position, updated_at = NOW()`,
    [source, next],
  );
  return n;
}

async function cursor(source: string): Promise<string | null> {
  return (
    (
      await one<{ position: string }>(
        "SELECT position FROM activity_cursor WHERE source = $1",
        [source],
      )
    )?.position ?? null
  );
}

interface Owners {
  rules: TagRule[];
  byAccount: Map<string, string[]>;
  names: Map<string, string>;
  /** EC2 instance → the customer its registered server belongs to. */
  byServer: Map<string, string>;
}

async function owners(): Promise<Owners> {
  const rules = await query<TagRule>(
    "SELECT id, account_id, tag_key, tag_value, customer_id FROM aws_customer_tag_rules",
  );
  const ac = await query<{ account_id: string; customer_id: string }>(
    "SELECT account_id, customer_id FROM aws_account_owners", // only a dedicated account's one owner
  );
  const byAccount = new Map<string, string[]>();
  for (const x of ac)
    byAccount.set(x.account_id, [
      ...(byAccount.get(x.account_id) ?? []),
      x.customer_id,
    ]);
  const names = new Map(
    (
      await query<{ id: string; name: string }>(
        "SELECT id, name FROM customers",
      )
    ).map((c) => [c.id, c.name] as const),
  );
  const servers = await query<{ id: string; customer_id: string }>("SELECT aws_instance_id AS id, customer_id FROM servers WHERE deleted_at IS NULL AND aws_instance_id IS NOT NULL AND customer_id IS NOT NULL");
  return { rules, byAccount, names, byServer: new Map(servers.map((x) => [x.id, x.customer_id])) };
}

function ownerOf(
  o: Owners,
  accountId: string,
  tags: Record<string, string> | null,
  ids: string[],
): Owner {
  // As on the resource's own page: a tag rule decides first, then its registered server, then a dedicated account.
  const r = customerFor({ account_id: accountId, tags }, o.rules, o.byAccount.get(accountId) ?? []);
  const server = ids.map((x) => o.byServer.get(x)).find(Boolean);
  const id = r.how === "tag_rule" || r.how === "conflict" || !server ? r.customerId : server;
  return { customer_id: id, customer: id ? (o.names.get(id) ?? null) : null };
}

type Reader = (
  pos: string | null,
  o: Owners,
) => Promise<{ rows: ActivityIn[]; next: string | null }>;

const READERS: Record<Source, Reader> = {
  opsx: async (pos) => {
    const r = await query<AuditRow>(
      // A few seconds' patience: an entry is copied once, with everything its request changed.
      `SELECT a.id::text AS id, a.at, a.actor_user_id, a.actor_label, a.action, a.target_type, a.target_id, a.detail, a.ip, a.actor_role, a.origin, a.request_id, a.correlation_id,
         CASE WHEN a.target_type = 'customer' THEN (SELECT name FROM customers c WHERE c.id::text = a.target_id) END AS customer,
         CASE WHEN a.request_id IS NOT NULL AND a.action NOT LIKE '%.failed' THEN (SELECT jsonb_agg(to_jsonb(r) || jsonb_build_object('customer', (SELECT name FROM customers c WHERE c.id = r.customer_id)) ORDER BY r.id)
           FROM (SELECT * FROM record_changes r WHERE r.request_id = a.request_id ORDER BY r.id LIMIT 30) r) END AS changes
       FROM audit_log a WHERE a.id > $1 AND a.at < NOW() - interval '5 seconds' ORDER BY a.id LIMIT ${BATCH}`,
      [pos ?? "0"],
    );
    return { rows: r.map(fromAudit), next: r.at(-1)?.id ?? null };
  },
  aws_cloudtrail: async (pos, o) => {
    const [at, acc, ev] = pos ? pos.split("|") : ["-infinity", "", ""];
    const r = await query<
      TrailRow & { k: string; tags: Record<string, string> | null }
    >(
      `SELECT e.account_id, a.account_id AS account, e.event_id, e.region, e.event_time, e.event_name, e.event_source,
         e.actor, e.actor_type, e.source_ip, e.outcome, e.error_code, e.resources, e.refreshed,
         e.read_at::text || '|' || e.account_id::text || '|' || e.event_id AS k,
         (SELECT r.tags FROM aws_resources r WHERE r.account_id = e.account_id
            AND r.resource_id = e.resources->0->>'name' LIMIT 1) AS tags
       FROM aws_cloudtrail_events e JOIN aws_accounts a ON a.id = e.account_id
       WHERE (e.read_at, e.account_id::text, e.event_id) > ($1::timestamptz, $2, $3)
       ORDER BY e.read_at, e.account_id::text, e.event_id LIMIT ${BATCH}`,
      [at, acc, ev],
    );
    return {
      rows: r.map((e) => fromTrail(e, ownerOf(o, e.account_id, e.tags, e.resources.map((x) => x.name)))),
      next: r.at(-1)?.k ?? null,
    };
  },
  aws_change: async (pos, o) => {
    const r = await query<ChangeRow & { tags: Record<string, string> | null }>(
      `SELECT c.id::text AS id, c.account_id, a.account_id AS account, c.region, c.type, c.resource_id, c.name, c.kind,
         c.at, c.source, c.fields, c.before, c.after,
         (SELECT r.tags FROM aws_resources r WHERE r.account_id = c.account_id AND r.resource_id = c.resource_id LIMIT 1) AS tags
       FROM aws_resource_changes c JOIN aws_accounts a ON a.id = c.account_id
       WHERE c.id > $1 ORDER BY c.id LIMIT ${BATCH}`,
      [pos ?? "0"],
    );
    return {
      rows: r.map((c) =>
        fromResourceChange(c, ownerOf(o, c.account_id, c.tags, [c.resource_id])),
      ),
      next: r.at(-1)?.id ?? null,
    };
  },
  workflow: async (pos) => {
    const [at, id] = pos
      ? pos.split("|")
      : ["-infinity", "00000000-0000-0000-0000-000000000000"];
    const r = await query<RunRow & { k: string }>(
      `SELECT r.id, r.number, r.workflow_id, w.name AS workflow, r.mode, r.trigger, r.status, r.started_by,
         u.username AS starter, r.finished_at, jsonb_array_length(r.targets) AS targets, r.error,
         r.finished_at::text || '|' || r.id::text AS k
       FROM workflow_runs r LEFT JOIN workflows w ON w.id = r.workflow_id LEFT JOIN users u ON u.id = r.started_by
       WHERE r.finished_at IS NOT NULL AND (r.finished_at, r.id) > ($1::timestamptz, $2::uuid)
       ORDER BY r.finished_at, r.id LIMIT ${BATCH}`,
      [at, id],
    );
    return { rows: r.map(fromRun), next: r.at(-1)?.k ?? null };
  },
  change_verify: async (pos) => {
    const r = await query<VerifyRow>(
      `SELECT e.id::text AS id, e.change_id, c.title, e.at, e.to_status, e.note
       FROM change_events e JOIN change_requests c ON c.id = e.change_id
       WHERE e.kind = 'status' AND e.actor_id IS NULL AND e.to_status IS NOT NULL AND e.id > $1
       ORDER BY e.id LIMIT ${BATCH}`,
      [pos ?? "0"],
    );
    return { rows: r.map(fromChangeVerify), next: r.at(-1)?.id ?? null };
  },
  record: async (pos) => {
    const r = await query<RecordRow & { covered: boolean }>(
      `SELECT r.*, r.id::text AS id, c.name AS customer, r.request_id IS NOT NULL AND EXISTS (SELECT 1 FROM audit_log a WHERE a.request_id = r.request_id) AS covered
       FROM record_changes r LEFT JOIN customers c ON c.id = r.customer_id
       WHERE r.id > $1 AND r.at < NOW() - interval '1 minute' AND r.origin IS DISTINCT FROM 'migration' ORDER BY r.id LIMIT ${BATCH}`,
      [pos ?? "0"],
    );
    const groups = new Map<string, RecordRow[]>();
    for (const x of r) {
      if (x.covered) continue;
      const k = `${x.request_id ?? `${x.origin} ${new Date(x.at).toISOString().slice(0, 16)}`} ${x.table_name} ${x.op}`;
      groups.set(k, [...(groups.get(k) ?? []), x]);
    }
    return { rows: [...groups.values()].map(fromRecords), next: r.at(-1)?.id ?? null };
  },
  splunk_change: async (pos) => {
    const r = await query<SplunkChangeRow>(
      `SELECT s.id::text AS id, s.connection_id, k.name AS splunk, k.customer_id, c.name AS customer, s.at, s.path, s.action, s.stanza, s.before, s.after,
         (SELECT o.number FROM operations o WHERE o.target_kind = 'splunk' AND o.resource_id LIKE s.connection_id::text || '%' AND s.at BETWEEN o.started_at - interval '1 minute' AND COALESCE(o.finished_at, NOW()) + interval '1 minute' LIMIT 1) AS operation
       FROM splunk_changes s LEFT JOIN connections k ON k.id = s.connection_id LEFT JOIN customers c ON c.id = k.customer_id WHERE s.id > $1 ORDER BY s.id LIMIT ${BATCH}`,
      [pos ?? "0"],
    );
    return { rows: r.map(fromSplunkChange), next: r.at(-1)?.id ?? null };
  },
};

// One worker cycle: copy what's new from every source (at most 10 batches each, the rest next cycle).
export async function ingestActivity(): Promise<number> {
  const o = await owners();
  let total = 0;
  for (const [source, read] of Object.entries(READERS)) {
    for (let i = 0; i < 10; i++) {
      const { rows, next } = await read(await cursor(source), o);
      if (!next) break; // nothing new; rows may be empty when every change is covered by an audit entry already
      total += await tx((c) => insertBatch(c, source, rows, next));
      if (rows.length < BATCH) break;
    }
  }
  return total;
}

export async function applyActivityRetention(): Promise<number> {
  return tx(async (c) => {
    await c.query("SET LOCAL opsx.activity_retention = 'on'");
    const r = await c.query(
      "DELETE FROM activity_events WHERE occurred_at < NOW() - interval '365 days'",
    );
    await c.query("DELETE FROM record_changes WHERE at < NOW() - interval '365 days'");
    return r.rowCount ?? 0;
  });
}

// Checks the whole chain, oldest first (Activity page and `opsxctl activity-verify`).
export async function verifyAll(): Promise<{
  ok: boolean;
  checked: number;
  bad_id: string | null;
  head: string | null;
}> {
  let after = "0";
  let head: string | null | undefined;
  let checked = 0;
  for (;;) {
    const rows = await query<
      ActivityIn & { id: string; prev_hash: string | null; hash: string }
    >(
      `SELECT id::text AS id, ${FIELDS.join(", ")}, prev_hash, hash
       FROM activity_events e WHERE e.id > $1 ORDER BY e.id LIMIT 5000`, // e.id: the bigint, not the text alias
      [after],
    );
    if (!rows.length) break;
    const v = verifyChain(rows, head);
    if (!v.ok)
      return {
        ok: false,
        checked: checked + rows.findIndex((r) => r.id === v.badId),
        bad_id: v.badId,
        head: null,
      };
    head = v.head;
    checked += rows.length;
    after = rows.at(-1)!.id;
  }
  return { ok: true, checked, bad_id: null, head: head ?? null };
}
