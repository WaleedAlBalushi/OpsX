import { one, query } from "../../db";
import { mailConnection, sendMail } from "../../assurance/change-mail";
import type { NodeContext, NodeType } from "../types";

// OpsX nodes: read OpsX's own records (internal) and act inside OpsX (findings, notifications on configured
// channels). Class 2 (internal) per ADR-0009. Effects are skipped in Test runs and Dry runs.

function scopeOf(c: NodeContext): {
  customerId: string | null;
  host: string | null;
  index: string | null;
} {
  const t = c.target;
  if (!t)
    return {
      customerId: (c.config.customerId as string) || null,
      host: null,
      index: null,
    };
  if (t.type === "host")
    return { customerId: t.customerId, host: t.name, index: null };
  if (t.type === "index")
    return { customerId: t.customerId, host: null, index: t.name };
  return { customerId: t.customerId, host: null, index: null };
}

export const sourcesNode: NodeType = {
  type: "opsx.sources",
  version: 1,
  title: "Source condition",
  category: "OpsX",
  class: "internal",
  description:
    "What OpsX's checks say about the target's sources right now (host, index or whole customer).",
  fields: [
    {
      key: "customerId",
      label: "Customer (when no target)",
      kind: "text",
      help: "Leave empty when the workflow has targets.",
    },
  ],
  targets: ["customer", "host", "index"],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      note: `Reads OpsX's latest check results for ${c.target?.name ?? "the customer"}.`,
    },
  }),
  execute: async (c) => {
    const s = scopeOf(c);
    if (!s.customerId)
      throw new Error(
        "No customer: give the workflow a target or set a customer.",
      );
    const rows = await query<{
      kind: string;
      subject: string;
      condition: string | null;
      actual: string | null;
      evaluated_at: string | null;
      stale: boolean | null;
    }>(
      `SELECT b.kind, b.subject, r.condition::text AS condition, r.actual, r.evaluated_at, r.evaluated_at < NOW() - interval '20 minutes' AS stale
       FROM baseline_items b LEFT JOIN LATERAL (SELECT condition, actual, evaluated_at FROM assurance_results WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.customer_id = $1 AND b.status = 'approved' AND b.kind IN ('telemetry_host', 'telemetry_logtype', 'telemetry_index', 'telemetry_sourcetype')
         AND ($2::text IS NULL OR split_part(substring(b.subject from position('/' in b.subject) + 1), '|', 1) = $2)
         AND ($3::text IS NULL OR split_part(b.subject, '/', 1) = $3)
       ORDER BY b.kind, b.subject LIMIT 1000`,
      [s.customerId, s.host, s.index],
    );
    const state = (r: (typeof rows)[number]) =>
      !r.condition || r.stale ? "unknown" : r.condition;
    const n = (k: string) => rows.filter((r) => state(r) === k).length;
    return {
      output: {
        total: rows.length,
        reporting: n("healthy"),
        failing: n("broken") + n("degraded"),
        unknown: n("unknown"),
        items: rows.map((r) => ({
          kind: r.kind.replace("telemetry_", ""),
          subject: r.subject,
          condition: state(r),
          actual: r.actual,
          checkedAt: r.evaluated_at,
        })),
      },
      evidence: {
        source: "OpsX assurance results (latest per expectation)",
        rows: rows.length,
      },
    };
  },
};

export const issuesNode: NodeType = {
  type: "opsx.issues",
  version: 1,
  title: "Open issues",
  category: "OpsX",
  class: "internal",
  description:
    "The problems OpsX has open for the target's customer (or host).",
  fields: [],
  targets: ["customer", "host", "index", "splunk_environment"],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      note: `Reads OpsX's open issues for ${c.target?.name ?? "the customer"}.`,
    },
  }),
  execute: async (c) => {
    const s = scopeOf(c);
    const rows = await query<{
      id: string;
      title: string;
      condition: string;
      opened_at: string;
      subject: string | null;
    }>(
      `SELECT i.id, i.title, i.condition::text AS condition, i.opened_at, b.subject
       FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE i.closed_at IS NULL AND ($1::uuid IS NULL OR i.customer_id = $1)
         AND ($2::text IS NULL OR b.subject LIKE '%/' || $2 || '%')
       ORDER BY i.opened_at DESC LIMIT 200`,
      [s.customerId, s.host],
    );
    return {
      output: {
        open: rows.length,
        broken: rows.filter((r) => r.condition === "broken").length,
        items: rows,
      },
    };
  },
};

export const findingNode: NodeType = {
  type: "opsx.finding",
  version: 1,
  title: "Create finding",
  category: "Output",
  class: "internal",
  description:
    "Records a workflow finding in OpsX with its severity and detail. Skipped in Test runs.",
  fields: [
    {
      key: "title",
      label: "Title",
      kind: "text",
      required: true,
      expressions: true,
    },
    {
      key: "severity",
      label: "Severity",
      kind: "select",
      required: true,
      default: "warning",
      options: [
        { value: "info", label: "Information" },
        { value: "warning", label: "Warning" },
        { value: "critical", label: "Critical" },
      ],
    },
    { key: "detail", label: "Detail", kind: "textarea", expressions: true },
  ],
  retrySafe: false,
  dryRun: (c) => ({ output: { wouldCreate: true, title: c.config.title } }),
  execute: async (c) => {
    if (c.mode !== "run")
      return {
        output: {
          created: false,
          title: c.config.title,
          note: "Test run: no finding created.",
        },
      };
    const row = await one<{ id: string }>(
      `INSERT INTO workflow_findings (run_id, workflow_id, target_key, target_name, customer_id, title, severity, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        c.runId,
        c.workflowId,
        c.target?.key ?? null,
        c.target?.name ?? null,
        c.target?.customerId ?? null,
        String(c.config.title).slice(0, 300),
        c.config.severity,
        String(c.config.detail ?? "").slice(0, 4000),
      ],
    );
    return { output: { created: true, id: row?.id, title: c.config.title } };
  },
};

// Email replaced Slack (owner, 11 Dec). Recipients must be active OpsX users, so a workflow can't mail data outside
// the organization; the organization's email sender (Settings › Connections) sends it.
export const emailNode: NodeType = {
  type: "notify.email",
  version: 1,
  title: "Email message",
  category: "Output",
  class: "internal",
  description:
    "Emails OpsX users through the organization's email sender. Skipped in Test runs.",
  fields: [
    { key: "to", label: "To (OpsX users' addresses, comma separated)", kind: "text", required: true },
    { key: "subject", label: "Subject", kind: "text", required: true, expressions: true },
    { key: "text", label: "Message", kind: "textarea", required: true, expressions: true },
  ],
  retrySafe: false,
  dryRun: (c) => ({ output: { wouldSend: true, to: c.config.to, subject: c.config.subject } }),
  execute: async (c) => {
    if (c.mode !== "run")
      return { output: { sent: false, note: "Test run: no message sent." } };
    const want = String(c.config.to ?? "").split(/[,;\s]+/).map((a) => a.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    const known = await query<{ email: string }>(
      "SELECT lower(email) AS email FROM users WHERE NOT disabled AND lower(email) = ANY($1::text[])",
      [want],
    );
    const ok = new Set(known.map((r) => r.email));
    const outside = want.filter((a) => !ok.has(a));
    if (!want.length || outside.length)
      throw new Error(outside.length ? `Not an OpsX user: ${outside.join(", ")}.` : "No recipient.");
    const mail = await mailConnection();
    if (!mail) throw new Error("No email sender is set up (Settings › Connections).");
    const text = String(c.config.text).slice(0, 5000);
    await sendMail(mail, {
      to: want,
      subject: `[OpsX] ${String(c.config.subject).slice(0, 180)}`,
      text,
      html: `<pre style="font:14px/1.5 system-ui,sans-serif;white-space:pre-wrap">${text.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`)}</pre>`,
    });
    return { output: { sent: true, to: want.length } };
  },
};

export const OPSX_NODES = [sourcesNode, issuesNode, findingNode, emailNode];
