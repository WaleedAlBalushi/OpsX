import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { KeyValues } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable, Disclosure, Drawer } from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import "./aws.css";
import { Explain } from "../app/explain";
import { SendToManagerButton } from "../app/send-to-manager";

// AWS Control Center (Cloud Operations Phase 2, docs/CLOUD_OPERATIONS_PLAN.md, ADR-0010). Owner API: /api/aws/operations.
// One path for every change: preview (live state, changes, risk, cost, policy) → request → approval if needed →
// the operator executes with the change role → read-back decides the result → Activity Log.

type Decision = {
  decision: "deny" | "allow" | "approve";
  approvals: number;
  reason: string;
};
interface CatalogAction {
  id: string;
  label: string;
  tier: string;
  fields: Field[];
  risk: string;
  connection: "ready" | "disabled" | "missing";
  policy: Decision;
}
interface Catalog {
  paused: boolean;
  busy: { number: number; status: string } | null;
  actions: CatalogAction[];
}
interface Preview {
  action: string;
  label: string;
  risk: string;
  live: Record<string, unknown>;
  state_hash: string;
  precondition: string | null;
  changes: Array<{ field: string; from: unknown; to: unknown }>;
  warnings: string[];
  cost: string;
  policy: Decision;
  impact: null | {
    dependents: Array<{ name: string; type: string; relation: string; row: string | null }>;
    uses: Array<{ name: string; type: string; relation: string; row: string | null }>;
    monitored: Array<{ name: string; kind: string; host: string }>;
    customer: string | null;
    self: boolean;
    unknown: string[];
  };
}
interface Op {
  id: string;
  account_ref: string;
  target_kind?: "aws" | "splunk";
  number: number;
  action: string;
  risk: string;
  aws_account: string | null;
  region: string;
  resource_row: string | null;
  resource_type: string;
  resource_id: string;
  resource_name: string | null;
  customer: string | null;
  status: string;
  decision: string;
  approvals_needed: number;
  approvals: number;
  /** Authorized by its requester, an admin, with an Admin Override (ADR-0013), not by an approval. */
  overridden?: boolean;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  note: string | null;
  requested_by: string;
  requester: string;
}
interface OpDetail extends Op {
  input: Record<string, unknown>;
  preview: {
    live: Record<string, unknown>;
    changes: Preview["changes"];
    warnings: string[];
    cost: string;
    policy: Decision;
    /** Splunk configuration changes (ADR-0014): the file diff approvers review. */
    fileDiff?: { added: number | null; removed: number | null; lines: Array<{ t: "same" | "add" | "del"; a: number | null; b: number | null; s: string }>; cut?: boolean; tooLarge?: boolean } | null;
  };
  result: Record<string, unknown> & {
    before?: unknown;
    after?: unknown;
    note?: string;
  };
  steps: Array<{ at: string; name: string; detail: string | null }>;
  expires_at: string | null;
  decisions: Array<{
    decision: string;
    note: string | null;
    at: string;
    name: string;
    environment?: string | null;
  }>;
  /** Set for the signed-in admin on their own waiting request: may they use Admin Override, and if not, why. */
  override?: { allowed: boolean; reason: string | null; environment: string | null } | null;
}

const ACTION_WORD: Record<string, string> = {
  // Splunk Control Center (ADR-0011): same queue and approvals as AWS operations.
  "splunk.start": "Start Splunk",
  "splunk.restart": "Restart Splunk",
  "splunk.stop": "Stop Splunk",
  // Search Studio macro changes (ADR-0012).
  "splunk.macro.create": "Create Splunk macro",
  "splunk.macro.update": "Change Splunk macro",
  "splunk.macro.disable": "Disable Splunk macro",
  "splunk.macro.enable": "Enable Splunk macro",
  // Configuration Explorer changes (ADR-0014).
  "splunk.config.apply": "Change Splunk configuration file",
  "splunk.config.rollback": "Roll back Splunk configuration file",
  "ec2.start": "Start instance",
  "ec2.stop": "Stop instance",
  "ec2.reboot": "Reboot instance",
  "ec2.tags": "Add or change tags",
  "ebs.snapshot": "Create snapshot",
  "ec2.resize": "Change instance type",
  "ebs.modify": "Change volume size or type",
  "ebs.attach": "Attach volume",
  "ebs.detach": "Detach volume",
  "sg.ingress_add": "Allow inbound traffic",
  "sg.ingress_remove": "Remove an inbound rule",
  "ec2.create_image": "Create machine image",
  "snapshot.restore_test": "Restore test",
  "snapshot.copy_region": "Copy snapshot to another Region",
  "ami.copy_region": "Copy image to another Region",
  "ami.share": "Share image with another account",
  "cfn.change_set": "Prepare deployment",
  "cfn.execute": "Execute deployment",
};
const STATUS: Record<string, [string, DeckTone]> = {
  pending_approval: ["Waiting for approval", "info"],
  queued: ["Queued", "info"],
  prechecking: ["Checking", "info"],
  executing: ["Sending to AWS", "info"],
  verifying: ["Reading the result", "info"],
  succeeded: ["Verified", "ok"],
  failed: ["Failed", "bad"],
  partial: ["Partly done", "warn"],
  unknown: ["Result unknown", "warn"],
  rejected: ["Rejected", "unk"],
  cancelled: ["Cancelled", "unk"],
  expired: ["Expired", "unk"],
};
const RISK_TONE: Record<string, DeckTone> = {
  low: "ok",
  medium: "warn",
  high: "bad",
  critical: "bad",
};
const TERMINAL = new Set([
  "succeeded",
  "failed",
  "partial",
  "unknown",
  "rejected",
  "cancelled",
  "expired",
]);
// Plain text for live values: rules as "tcp 22 from 0.0.0.0/0", tags as "Name = x", booleans as yes/no.
const fmt = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v))
    return v.length && typeof v[0] === "object" && v[0] && "protocol" in (v[0] as object)
      ? (v as Array<{ protocol: string; from: number | null; to: number | null; cidr: string }>)
          .map((r) => `${r.protocol === "-1" ? "all traffic" : `${r.protocol} ${r.from === r.to ? r.from : `${r.from}-${r.to}`}`} from ${r.cidr}`)
          .join("; ")
      : JSON.stringify(v);
  if (typeof v === "object")
    return Object.values(v as object).every((x) => typeof x === "string")
      ? Object.entries(v as Record<string, string>).map(([k, x]) => `${k} = ${x}`).join(", ") || "none"
      : JSON.stringify(v);
  return String(v);
};
const StatusTag = ({ s }: { s: string }) => (
  <Tag tone={STATUS[s]?.[1] ?? "unk"}>{STATUS[s]?.[0] ?? s}</Tag>
);
const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ ((Math.random() * 16) >> (Number(c) / 4))).toString(16),
      );

// ---------------------------------------------------------------- Resource 360° › Manage

export function ManagePanel({ rowId }: { rowId: string }) {
  const cat = useLoad(
    () => api.get<Catalog>(`/aws/operations/catalog?resourceRow=${rowId}`),
    [rowId],
  );
  const ops = useLoad(
    () => api.get<Op[]>(`/aws/operations?resourceRow=${rowId}`),
    [rowId],
  );
  const [action, setAction] = useState<CatalogAction | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const reload = () => {
    cat.reload();
    ops.reload();
  };
  return (
    <div className="dk-page">
      <Card
        title="What you can do here"
        tag={
          <span className="dk-note">
            every change is previewed, verified and logged
          </span>
        }
        wide
      >
        <ErrorNote error={cat.error} />
        {!cat.data && !cat.error && <Loading />}
        {cat.data?.paused && (
          <p className="aws-topo-fresh">
            <Tag tone="warn">Paused</Tag>
            <span>
              An admin paused all operations. Nothing new can be requested or
              run.
            </span>
          </p>
        )}
        {cat.data?.busy && (
          <p className="dk-note">
            Operation #{cat.data.busy.number} on this resource is{" "}
            {STATUS[cat.data.busy.status]?.[0].toLowerCase()}; a new one waits
            until it ends.
          </p>
        )}
        {cat.data && !cat.data.actions.length && (
          <p className="dk-note"><Explain>{"OpsX can't change this kind of resource yet. Supported: EC2 instances and EBS volumes."}</Explain></p>
        )}
        {cat.data && cat.data.actions.length > 0 && (
          <ul className="dk-lines aws-timeline">
            {cat.data.actions.map((a) => {
              const blocked = cat.data!.paused
                ? "Paused by an admin."
                : a.connection === "missing"
                  ? `No ${a.tier}-tier change connection for this account (an admin adds one in Accounts & Regions › Control Center).`
                  : a.connection === "disabled"
                    ? "The change connection for this account is switched off."
                    : a.policy.decision === "deny"
                      ? a.policy.reason
                      : null;
              return (
                <li key={a.id}>
                  <Tag tone={RISK_TONE[a.risk] ?? "unk"}>{a.risk} risk</Tag>
                  <span style={{ flex: 1, minWidth: 0, whiteSpace: "normal" }}>
                    <b>{a.label}</b>
                    <br />
                    <span className="dk-note">
                      {blocked ??
                        (a.policy.decision === "approve"
                          ? `Needs ${a.policy.approvals === 2 ? "two approvals" : "approval"}. ${a.policy.reason}`
                          : a.policy.reason)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!!blocked}
                    onClick={() => setAction(a)}
                  >
                    Preview
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card
        title="Operations on this resource"
        tag={
          <Link to={`/activity?resource=${rowId}`} className="dk-note">
            Activity Log
          </Link>
        }
        wide
      >
        <OpsList
          rows={ops.data}
          error={ops.error}
          onOpen={setOpen}
          empty="No operation on this resource yet."
        />
      </Card>
      {action && (
        <RequestDrawer
          target={{ resourceRow: rowId }}
          action={action}
          onClose={() => setAction(null)}
          onCreated={(id) => {
            setAction(null);
            setOpen(id);
            reload();
          }}
        />
      )}
      {open && (
        <OperationDrawer id={open} onClose={() => (setOpen(null), reload())} />
      )}
    </div>
  );
}

function OpsList({
  rows,
  error,
  onOpen,
  empty,
  showResource,
}: {
  rows: Op[] | null | undefined;
  error: unknown;
  onOpen: (id: string) => void;
  empty: string;
  showResource?: boolean;
}) {
  if (error) return <ErrorNote error={error} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <p className="dk-note">{empty}</p>;
  return (
    <ul className="dk-lines aws-timeline">
      {rows.map((o) => (
        <li key={o.id}>
          <span className="mono dk-note">#{o.number}</span>
          <StatusTag s={o.status} />
          <span>
            <button
              type="button"
              className="aws-link"
              onClick={() => onOpen(o.id)}
            >
              <b>{ACTION_WORD[o.action] ?? o.action}</b>
            </button>
            {showResource && (
              <span className="mono"> {o.resource_name || o.resource_id}</span>
            )}
            <br />
            <span className="dk-note">
              {o.requester} · {sinceAgo(o.requested_at)}
              {o.status === "pending_approval" &&
                ` · ${o.approvals} of ${o.approvals_needed} approvals`}
              {showResource && (o.target_kind === "splunk" ? (o.resource_type === "splunk_macro" ? " · Splunk macro" : " · Splunk service") : ` · ${o.aws_account ?? ""} ${o.region}`)}
              {o.customer && ` · ${o.customer}`}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

interface Field {
  key: string;
  label: string;
  type: "text" | "number" | "select" | "bool" | "tags";
  options?: string[];
  required?: boolean;
  placeholder?: string;
}
export type OpTarget = { resourceRow: string } | { stack: { accountRef: string; region: string; name: string } };

const NO_FIELDS: Field[] = [];
const PREVIEW_TIMEOUT_MS = 45_000;
// The server bounds every AWS call; this is the browser's own limit so the drawer never waits forever.
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

// One drawer for every action: inputs come from the catalog's fields, or are given (deployments from a plan).
export function RequestDrawer({
  target,
  action,
  preset,
  autoPreview,
  onClose,
  onCreated,
}: {
  target: OpTarget;
  action: { id: string; label: string; fields?: Field[] };
  preset?: Record<string, unknown>;
  // A recommended step arrives with complete inputs: read AWS straight away.
  autoPreview?: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [key] = useState(newKey);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [tags, setTags] = useState([{ key: "", value: "" }]);
  const [note, setNote] = useState("");
  const [p, setP] = useState<Preview | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const fields = action.fields ?? NO_FIELDS;
  const input = useMemo(() => {
    const out: Record<string, unknown> = { ...(preset ?? {}) };
    for (const f of fields) {
      if (f.type === "tags") {
        const t = tags.filter((x) => x.key.trim()).map((x) => ({ key: x.key.trim(), value: x.value }));
        if (t.length) out[f.key] = t;
        continue;
      }
      const v = values[f.key];
      if (v === undefined || v === "") continue;
      out[f.key] = f.type === "number" ? Number(v) : v;
    }
    return out;
  }, [fields, values, tags, preset]);
  // Editing the input after a preview invalidates it. Compared by content: callers may pass a new but equal object
  // (preset, fields) on every render, and that must not hide the preview.
  const inputKey = JSON.stringify(input);
  useEffect(() => setP(null), [inputKey]);
  const preview = async () => {
    setBusy(true);
    setErr(null);
    try {
      setP(
        await withTimeout(
          api.post<Preview>("/aws/operations/preview", { action: action.id, ...target, input }),
          PREVIEW_TIMEOUT_MS,
          "AWS didn't answer within 45 seconds. Nothing was changed. Try again; if it repeats, run the account's Connection Doctor.",
        ),
      );
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (autoPreview) void preview();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!p) return;
    setBusy(true);
    setErr(null);
    try {
      const o = await api.post<{ id: string }>("/aws/operations", {
        action: action.id,
        ...target,
        input,
        stateHash: p.state_hash,
        idempotencyKey: key,
        note: note.trim() || undefined,
      });
      onCreated(o.id);
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: string, v: unknown) => setValues({ ...values, [k]: v });
  return (
    <Drawer title={action.label} sub="Preview before anything changes" onClose={onClose}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        {fields.map((f) =>
          f.type === "tags" ? (
            <fieldset key={f.key} className="stack">
              <legend className="dk-note">{f.label}</legend>
              {tags.map((t, i) => (
                <div key={i} className="aws-filters">
                  <input aria-label="Tag key" placeholder="Key" value={t.key} onChange={(e) => setTags(tags.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                  <input aria-label="Tag value" placeholder="Value" value={t.value} onChange={(e) => setTags(tags.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                </div>
              ))}
              {tags.length < 10 && (
                <button type="button" className="aws-link" onClick={() => setTags([...tags, { key: "", value: "" }])}>
                  Add another tag
                </button>
              )}
            </fieldset>
          ) : f.type === "bool" ? (
            <label key={f.key}>
              <input type="checkbox" checked={values[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} /> {f.label}
            </label>
          ) : f.type === "select" ? (
            <label key={f.key} className="stack">
              <span className="dk-note">{f.label}</span>
              <select value={String(values[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)}>
                <option value="">{f.required ? "Choose…" : "Unchanged"}</option>
                {f.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label key={f.key} className="stack">
              <span className="dk-note">{f.label}</span>
              <input
                type={f.type === "number" ? "number" : "text"}
                placeholder={f.placeholder}
                value={String(values[f.key] ?? "")}
                onChange={(e) => set(f.key, e.target.value)}
              />
            </label>
          ),
        )}
        {!p && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void preview()}>
            {busy ? "Reading from AWS…" : "Preview"}
          </button>
        )}
        {busy && !p && (
          <p className="dk-note" role="status" aria-live="polite">
            Reading the resource's current state from AWS. This usually takes a few seconds.
          </p>
        )}
        <ErrorNote error={err} />
        {p && (
          <>
            <Card title="Now (read from AWS just now)">
              <KeyValues rows={Object.entries(p.live).filter(([k]) => k !== "changes").map(([k, v]) => [k.replace(/_/g, " "), <span key={k} className="mono">{fmt(v)}</span>])} />
            </Card>
            {!p.precondition && (
              <Card title="What will change">
                {p.changes.length ? (
                  <KeyValues rows={p.changes.map((c, i) => [c.field, <span key={i} className="mono">{fmt(c.from)} → {fmt(c.to)}</span>])} />
                ) : (
                  <p className="dk-note">Nothing.</p>
                )}
              </Card>
            )}
            {!p.precondition && p.impact && <ImpactCard impact={p.impact} action={p.action} />}
            <KeyValues
              rows={[
                ["Risk", <Tag key="r" tone={RISK_TONE[p.risk] ?? "unk"}>{p.risk}</Tag>],
                ["Cost", p.cost],
                [
                  "Approval",
                  p.policy.decision === "deny" ? (
                    <span key="a">Not allowed: {p.policy.reason}</span>
                  ) : p.policy.decision === "approve" ? (
                    `Needs ${p.policy.approvals === 2 ? "two SOC lead or admin approvals, each confirmed with their password" : "a SOC lead or admin to approve"}. ${p.policy.reason}`
                  ) : (
                    `Runs without approval. ${p.policy.reason}`
                  ),
                ],
              ]}
            />
            {p.warnings.length > 0 && (
              <ul className="aws-steps">
                {p.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {p.precondition ? (
              <p className="aws-topo-fresh">
                <Tag tone="bad">Can't run</Tag>
                <span>{p.precondition}</span>
              </p>
            ) : (
              p.policy.decision !== "deny" && (
                <>
                  <label className="stack">
                    <span className="dk-note">Why (shown to approvers and kept in the Activity Log)</span>
                    <textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
                  </label>
                  <button className="btn btn-primary" disabled={busy}>
                    {busy ? "Sending…" : p.policy.decision === "approve" ? "Request approval" : `${p.label} now`}
                  </button>
                  {/* Or ask a manager first, with what this preview read from AWS (final improvements part 1). */}
                  <SendToManagerButton
                    target={() => ({
                      kind: "proposed",
                      title: p.label,
                      context: {
                        action: `aws.${action.id}`,
                        resource: "resourceRow" in target ? { type: "aws_resource", id: target.resourceRow } : { type: "cloudformation_stack", id: target.stack.name, name: `${target.stack.name} · ${target.stack.region}` },
                        current: p.live,
                        proposed: Object.fromEntries(p.changes.map((c) => [c.field, `${fmt(c.from)} → ${fmt(c.to)}`])),
                        details: { risk: p.risk, cost: p.cost, policy: p.policy.reason, warnings: p.warnings, note: note.trim() || null },
                      },
                    })}
                  />
                  <p className="dk-note"><Explain>{"OpsX checks again that nothing changed since this preview before it acts, and reports success only when AWS shows the new state."}</Explain></p>
                </>
              )
            )}
          </>
        )}
      </form>
    </Drawer>
  );
}

/** An admin authorizing their own waiting request (ADR-0013): explicit confirmation and a reason, recorded as an override. */
function AdminOverride({ id, o, onDone }: { id: string; o: OpDetail; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const ov = o.override!;
  if (!ov.allowed)
    return (
      <Card title="Admin Override not available">
        <p className="dk-note">{ov.reason} Another SOC lead or admin approves it.</p>
      </Card>
    );
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/aws/operations/${id}/override`, { confirm: true, reason: reason.trim() });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Admin Override">
      <p className="dk-note">
        This is your own request, so you can't approve it. As an admin you may authorize it yourself in a permitted environment ({ov.environment}).
        It's recorded as an Admin Override, not an independent approval. The checks before and after it runs stay the same.
      </p>
      <textarea rows={2} aria-label="Reason for the Admin Override" maxLength={1000} placeholder="Reason (at least 10 characters)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <label className="aws-filters">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I authorize my own {ACTION_WORD[o.action] ?? o.action} on {o.resource_name || o.resource_id}
      </label>
      <ErrorNote error={err} />
      <div className="aws-filters">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !confirm || reason.trim().length < 10} onClick={() => void go()}>
          {busy ? "Authorizing…" : "Authorize with Admin Override"}
        </button>
      </div>
    </Card>
  );
}

export function OperationDrawer({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const d = useLoad(() => api.get<OpDetail>(`/aws/operations/${id}`), [id]);
  const [note, setNote] = useState("");
  const [password, setPassword] = useState("");
  const [exec, setExec] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const o = d.data;
  // Follow it live until it ends: a steady interval keyed on the status, so a failed or overlapping refresh can't
  // stop the updates.
  const status = o?.status;
  useEffect(() => {
    if (status && TERMINAL.has(status)) return;
    const t = setInterval(() => d.reload(), 3_000);
    return () => clearInterval(t);
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (verb: "approve" | "reject" | "cancel") => {
    setErr(null);
    try {
      await api.post(
        `/aws/operations/${id}/${verb}`,
        verb === "cancel" ? {} : { note: note.trim() || undefined, password: password || undefined },
      );
      d.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setPassword("");
    }
  };
  return (
    <Drawer
      title={
        o ? `${ACTION_WORD[o.action] ?? o.action} · #${o.number}` : "Operation"
      }
      sub={
        o
          ? `${o.resource_name || o.resource_id} · ${o.target_kind === "splunk" ? (o.resource_type === "splunk_macro" ? "Splunk macro" : "Splunk service") : `${o.aws_account ?? ""} ${o.region}`}`
          : undefined
      }
      onClose={onClose}
    >
      <ErrorNote error={d.error ?? err} />
      {!o && !d.error && <Loading />}
      {o && (
        <div className="stack">
          <OpSteps o={o} />
          <KeyValues
            rows={[
              ["Status", <StatusTag key="s" s={o.status} />],
              ["Requested", `${o.requester} · ${when(o.requested_at)}`],
              ...(o.note ? ([["Why", o.note]] as Array<[string, string]>) : []),
              ["Risk", o.risk],
              ...(o.overridden
                ? ([["Authorized", `Admin Override by ${o.requester} (not an independent approval)`]] as Array<[string, string]>)
                : o.approvals_needed
                  ? ([
                      ["Approvals", `${o.approvals} of ${o.approvals_needed}`],
                    ] as Array<[string, string]>)
                  : []),
              ...(o.error
                ? ([["Result", o.error]] as Array<[string, string]>)
                : []),
            ]}
          />
          {o.status === "pending_approval" &&
            lead &&
            me?.id !== o.requested_by && (
              <Card title="Your decision">
                <p className="dk-note">{o.preview.policy.reason}</p>
                <textarea
                  rows={2}
                  aria-label="Decision note"
                  maxLength={1000}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                {o.risk === "critical" && (
                  <input type="password" aria-label="Your password" autoComplete="current-password" placeholder="Your password (critical: required to approve)" value={password} onChange={(e) => setPassword(e.target.value)} />
                )}
                <div className="aws-filters">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void act("approve")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void act("reject")}
                  >
                    Reject
                  </button>
                </div>
              </Card>
            )}
          {o.status === "pending_approval" && o.override && (
            <AdminOverride id={id} o={o} onDone={d.reload} />
          )}
          {(o.status === "pending_approval" || o.status === "queued") &&
            (me?.id === o.requested_by || lead) && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void act("cancel")}
              >
                Cancel this operation
              </button>
            )}
          <Card title="Planned change (at the preview)">
            <KeyValues
              rows={(o.preview.changes ?? []).map((c) => [
                c.field,
                <span key={c.field} className="mono">
                  {fmt(c.from)} → {fmt(c.to)}
                </span>,
              ])}
            />
            {(o.preview.warnings ?? []).length > 0 && (
              <ul className="aws-steps">
                {o.preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {o.preview.fileDiff && (
              <div>
                <p className="dk-note">
                  File changes: +{o.preview.fileDiff.added ?? "?"} −{o.preview.fileDiff.removed ?? "?"} lines
                  {o.preview.fileDiff.tooLarge ? " (too many to list)" : o.preview.fileDiff.cut ? " (first 400 shown)" : ""}
                </p>
                <pre className="mono small" style={{ maxHeight: 320, overflow: "auto" }}>
                  {o.preview.fileDiff.lines.map((l) => `${l.t === "add" ? "+" : l.t === "del" ? "-" : " "} ${l.s}`).join("\n")}
                </pre>
              </div>
            )}
          </Card>
          {(o.result.before !== undefined || o.result.after !== undefined) && (
            <Card title={o.target_kind === "splunk" ? (o.resource_type === "splunk_macro" ? "Before and after (macro read back from Splunk)" : "Before and after (read back from the server and Splunk)") : "Before and after (read from AWS)"}>
              <KeyValues
                rows={[...new Set([...Object.keys((o.result.before as object) ?? {}), ...Object.keys((o.result.after as object) ?? {})])]
                  .filter((k) => o.result.after && k in (o.result.after as object))
                  .map((k) => {
                    const b = (o.result.before as Record<string, unknown> | null)?.[k];
                    const a = (o.result.after as Record<string, unknown>)[k];
                    return [k.replace(/_/g, " "), <span key={k} className="mono">{fmt(b)} → {fmt(a)}</span>];
                  })}
              />
              {o.result.note && <p className="dk-note">{o.result.note}</p>}
              <Disclosure title="Raw values">
                <div className="aws-diff">
                  <pre className="mono small">{JSON.stringify(o.result.before ?? null, null, 2)}</pre>
                  <pre className="mono small">{JSON.stringify(o.result.after ?? null, null, 2)}</pre>
                </div>
              </Disclosure>
            </Card>
          )}
          <Card title="Steps">
            {o.steps.length || o.decisions.length ? (
              <ul className="dk-lines aws-timeline">
                {[
                  ...o.decisions.map((x) => ({
                    at: x.at,
                    name: x.decision === "approve" ? "approved" : x.decision === "override" ? "admin override" : "rejected",
                    detail: `${x.name}${x.decision === "override" && x.environment ? ` (${x.environment})` : ""}${x.note ? `: ${x.note}` : ""}`,
                  })),
                  ...o.steps,
                ]
                  .sort((a, b) => a.at.localeCompare(b.at))
                  .map((s, i) => (
                    <li key={i}>
                      <span className="mono dk-note">
                        {new Date(s.at).toLocaleTimeString()}
                      </span>
                      <span>
                        <b>{s.name}</b>
                        {s.detail && (
                          <span className="dk-note"> {s.detail}</span>
                        )}
                      </span>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="dk-note">Nothing has run yet.</p>
            )}
          </Card>
          {o.action === "cfn.change_set" && o.status === "succeeded" && typeof o.result.change_set === "string" && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setExec(true)}>
              Request Execute (approved separately)
            </button>
          )}
          <Link
            to={`/activity?resource=${encodeURIComponent(o.resource_id)}&days=7`}
          >
            All activity on this resource
          </Link>
        </div>
      )}
      {exec && o && (
        <RequestDrawer
          target={{ stack: { accountRef: o.account_ref, region: o.region, name: o.resource_id } }}
          action={{ id: "cfn.execute", label: "Execute deployment" }}
          preset={{ change_set: o.result.change_set, purpose: (o.input.purpose as string) ?? "deploy" }}
          onClose={() => setExec(false)}
          onCreated={(x) => (setExec(false), setNext(x))}
        />
      )}
      {next && <OperationDrawer id={next} onClose={() => setNext(null)} />}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Resources › Operations

export function OperationsView() {
  const [scope, setScope] = useState<"open" | "all">("open");
  const d = useLoad(
    () =>
      api.get<Op[]>(`/aws/operations${scope === "open" ? "?status=open" : ""}`),
    [scope],
  );
  // Keep the queue current while anything waits or runs.
  const active = (d.data ?? []).some((o) => !TERMINAL.has(o.status));
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => d.reload(), 10_000);
    return () => clearInterval(t);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<string | null>(null);
  const waiting = (d.data ?? []).filter(
    (o) => o.status === "pending_approval",
  ).length;
  return (
    <>
      <div className="aws-filters">
        <select
          aria-label="Which operations"
          value={scope}
          onChange={(e) => setScope(e.target.value as "open" | "all")}
        >
          <option value="open">Waiting or running</option>
          <option value="all">All (newest 200)</option>
        </select>
        {waiting > 0 && <Tag tone="info">{waiting} waiting for approval</Tag>}
      </div>
      <Card
        title="Operations"
        tag={
          <span className="dk-note">
            start an operation from a resource's Manage tab
          </span>
        }
        wide
      >
        <OpsList
          rows={d.data}
          error={d.error}
          onOpen={setOpen}
          showResource
          empty={
            scope === "open"
              ? "Nothing is waiting or running."
              : "No operation yet."
          }
        />
      </Card>
      {open && (
        <OperationDrawer
          id={open}
          onClose={() => (setOpen(null), d.reload())}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Accounts & Regions › Control Center (admin)

interface Conn {
  id: string;
  name: string;
  account_ref: string;
  tier: string;
  enabled: boolean;
  doctor: {
    status: string;
    checks: Array<{ name: string; state: string; detail: string }>;
  } | null;
  doctor_at: string | null;
}
interface Policy {
  id: string;
  effect: string;
  roles: string[];
  actions: string[];
  aws_account: string | null;
  region: string | null;
  customer: string | null;
  resource_type: string | null;
  environment: string | null;
  note: string;
  created_by_name: string | null;
  created_at: string;
}
interface Iam {
  deploy_role: { name: string; trust: unknown; permissions: unknown } | null;
  role_name: string;
  external_id: string;
  permissions: unknown;
  trust: unknown;
  note: string;
}

export function ControlCenterSetup({
  accounts,
}: {
  accounts: Array<{ id: string; name: string }>;
}) {
  const admin = useAuth().me?.user.role === "admin";
  const settings = useLoad(
    () =>
      api.get<{
        paused: boolean;
        paused_by: string | null;
        paused_at: string | null;
        override_environments: string[];
      }>("/aws/operations/settings"),
    [],
  );
  const conns = useLoad(
    () => api.get<Conn[]>("/aws/operations/connections"),
    [],
  );
  const pols = useLoad(() => api.get<Policy[]>("/aws/operations/policies"), []);
  const [err, setErr] = useState<unknown>(null);
  const call = async (fn: () => Promise<unknown>, after: () => void) => {
    setErr(null);
    try {
      await fn();
      after();
    } catch (e) {
      setErr(e);
    }
  };
  const accName = (id: string) =>
    accounts.find((a) => a.id === id)?.name ?? id.slice(0, 8);
  const s = settings.data;
  return (
    <Card
      title="Control Center: changes from OpsX"
      tag={
        s ? (
          <Tag
            tone={
              s.paused
                ? "warn"
                : conns.data?.some((c) => c.enabled)
                  ? "ok"
                  : "unk"
            }
          >
            {s.paused
              ? "Paused"
              : conns.data?.some((c) => c.enabled)
                ? "On"
                : "Off (no change connection)"}
          </Tag>
        ) : undefined
      }
      wide
    >
      <p className="dk-note"><Explain>{"OpsX reads AWS with its read-only role. To change anything it uses a second, separate role per account, assumed only by the operator process. Each action is checked against the policies below, approved when they say so, verified by reading AWS back, and recorded in the Activity Log."}</Explain></p>
      <ErrorNote error={err ?? settings.error ?? conns.error ?? pols.error} />
      {s && admin && (
        <p className="aws-filters">
          <button
            type="button"
            className={`btn btn-sm${s.paused ? " btn-primary" : ""}`}
            onClick={() =>
              void call(
                () =>
                  api.post("/aws/operations/settings", { paused: !s.paused }),
                settings.reload,
              )
            }
          >
            {s.paused ? "Resume operations" : "Pause all operations"}
          </button>
          {s.paused && s.paused_by && (
            <span className="dk-note">
              Paused by {s.paused_by} {sinceAgo(s.paused_at)}.
            </span>
          )}
        </p>
      )}
      {s && (
        <div className="stack">
          <p className="aws-filters">
            <b>Admin Override allowed in:</b>
            {(["lab", "test", "staging"] as const).map((env) => (
              <label key={env}>
                <input
                  type="checkbox"
                  disabled={!admin}
                  checked={(s.override_environments ?? []).includes(env)}
                  onChange={(e) =>
                    void call(
                      () =>
                        api.post("/aws/operations/settings/override", {
                          environments: e.target.checked ? [...(s.override_environments ?? []), env] : (s.override_environments ?? []).filter((x) => x !== env),
                        }),
                      settings.reload,
                    )
                  }
                />{" "}
                {env}
              </label>
            ))}
          </p>
          <p className="dk-note"><Explain>{"In these environments an admin may authorize their own request (recorded as an Admin Override, ADR-0013). Production and critical-risk operations always need an independent approver; production can't be ticked."}</Explain></p>
        </div>
      )}
      <Disclosure
        title="Change connections"
        note={`${conns.data?.length ?? 0}`}
        open={!conns.data?.length}
      >
        {conns.data && !conns.data.length && (
          <p className="dk-note">None: OpsX can't change anything in AWS.</p>
        )}
        {conns.data?.map((c) => (
          <div key={c.id} className="stack" style={{ marginBottom: 12 }}>
            <p className="aws-filters">
              <b>{accName(c.account_ref)}</b>{" "}
              <span className="dk-note">{c.tier} tier</span>
              <Tag
                tone={
                  !c.enabled
                    ? "unk"
                    : c.doctor?.status === "ok"
                      ? "ok"
                      : c.doctor?.status === "fail"
                        ? "bad"
                        : "warn"
                }
              >
                {!c.enabled
                  ? "Off"
                  : c.doctor
                    ? c.doctor.status === "ok"
                      ? "Tested"
                      : c.doctor.status === "fail"
                        ? "Test failed"
                        : "Partly tested"
                    : "Not tested"}
              </Tag>
              {admin && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void call(
                        () =>
                          api.post(`/aws/operations/connections/${c.id}/test`),
                        conns.reload,
                      )
                    }
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void call(
                        () =>
                          api.post(
                            `/aws/operations/connections/${c.id}/enabled`,
                            { enabled: !c.enabled },
                          ),
                        conns.reload,
                      )
                    }
                  >
                    {c.enabled ? "Switch off" : "Switch on"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void call(
                        () => api.del(`/aws/operations/connections/${c.id}`),
                        conns.reload,
                      )
                    }
                  >
                    Remove
                  </button>
                </>
              )}
            </p>
            {c.doctor && (
              <ul className="aws-steps">
                {c.doctor.checks.map((k) => (
                  <li key={k.name}>
                    <Tag
                      tone={
                        k.state === "ok"
                          ? "ok"
                          : k.state === "fail"
                            ? "bad"
                            : "warn"
                      }
                    >
                      {k.state}
                    </Tag>{" "}
                    {k.name}: {k.detail}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {admin && (
          <AddConnection
            accounts={accounts}
            existing={conns.data ?? []}
            onDone={conns.reload}
          />
        )}
      </Disclosure>
      <Disclosure
        title="Operation policies"
        note={`${pols.data?.length ?? 0}`}
        open={!pols.data?.length}
      >
        <p className="dk-note"><Explain>{"Nothing is allowed until a policy allows it. Deny beats approval beats allow. Production resources (tag Environment = prod / production) are one risk level higher; high risk always needs an approver, critical two. Nobody approves their own request (an admin may use a recorded Admin Override in the environments above)."}</Explain></p>
        {pols.data && (
          <DataTable
            rows={pols.data}
            rowKey={(r) => r.id}
            pageSize={20}
            empty={
              <p className="dk-note">No policy: every operation is denied.</p>
            }
            columns={[
              {
                key: "e",
                head: "Effect",
                cell: (r) => (
                  <Tag
                    tone={
                      r.effect === "deny"
                        ? "bad"
                        : r.effect === "approve"
                          ? "warn"
                          : "ok"
                    }
                  >
                    {r.effect === "approve" ? "needs approval" : r.effect}
                  </Tag>
                ),
              },
              { key: "w", head: "Who", cell: (r) => r.roles.join(", ") },
              {
                key: "a",
                head: "Actions",
                cell: (r) =>
                  r.actions.length
                    ? r.actions.map((x) => ACTION_WORD[x] ?? x).join(", ")
                    : "all",
              },
              {
                key: "s",
                head: "Where",
                cell: (r) =>
                  [
                    r.aws_account && `account ${r.aws_account}`,
                    r.region,
                    r.customer,
                    r.resource_type,
                    r.environment && `env ${r.environment}`,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "everywhere",
              },
              { key: "n", head: "Why", cell: (r) => r.note },
              ...(admin
                ? [
                    {
                      key: "x",
                      head: "",
                      cell: (r: Policy) => (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void call(
                              () => api.del(`/aws/operations/policies/${r.id}`),
                              pols.reload,
                            )
                          }
                        >
                          Remove
                        </button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
        {admin && <AddPolicy accounts={accounts} onDone={pols.reload} />}
      </Disclosure>
    </Card>
  );
}

function AddConnection({
  accounts,
  existing,
  onDone,
}: {
  accounts: Array<{ id: string; name: string }>;
  existing: Conn[];
  onDone: () => void;
}) {
  const free = accounts;
  const [account, setAccount] = useState(free[0]?.id ?? "");
  const [tier, setTier] = useState("routine");
  const [iam, setIam] = useState<Iam | null>(null);
  const [roleArn, setRoleArn] = useState("");
  const [err, setErr] = useState<unknown>(null);
  if (!free.length) return null;
  const show = async () => {
    setErr(null);
    try {
      setIam(await api.get<Iam>(`/aws/operations/iam?accountRef=${account}&tier=${tier}`));
    } catch (e) {
      setErr(e);
    }
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.post("/aws/operations/connections", {
        accountRef: account,
        tier,
        roleArn: roleArn.trim(),
        externalId: iam!.external_id,
      });
      setIam(null);
      setRoleArn("");
      onDone();
    } catch (x) {
      setErr(x);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <div className="aws-filters">
        <select
          aria-label="AWS account"
          value={account}
          onChange={(e) => (setAccount(e.target.value), setIam(null))}
        >
          {free.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select aria-label="Tier" value={tier} onChange={(e) => (setTier(e.target.value), setIam(null))}>
          <option value="routine">Routine: start, stop, reboot, tags, snapshots, images</option>
          <option value="modify">Modify: resize, volumes, security-group rules</option>
          <option value="build">Build: restore tests, copies, sharing, deployments</option>
        </select>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void show()}
        >
          Add a change connection
        </button>
      </div>
      <ErrorNote error={err} />
      {iam && (
        <>
          <ol className="aws-steps">
            <li>
              In this AWS account: IAM › Roles › Create role › Custom trust
              policy. Paste the trust policy below (it names OpsX's role and
              this external ID).
            </li>
            <li>
              Add an inline permissions policy with the JSON below and name the
              role <span className="mono">{iam.role_name}</span>.
            </li>
            <li>Paste the new role's ARN here and save, then press Test.</li>
          </ol>
          <Disclosure title="Trust policy">
            <pre className="mono small">
              {JSON.stringify(iam.trust, null, 2)}
            </pre>
          </Disclosure>
          <Disclosure title="Permissions policy (routine tier)">
            <pre className="mono small">
              {JSON.stringify(iam.permissions, null, 2)}
            </pre>
          </Disclosure>
          {iam.deploy_role && (
            <Disclosure title={`Deploy role ${iam.deploy_role.name} (used by CloudFormation, not by OpsX)`}>
              <p className="dk-note">Create it too: trust policy, then the permissions policy. OpsX can only pass it to CloudFormation.</p>
              <pre className="mono small">{JSON.stringify(iam.deploy_role.trust, null, 2)}</pre>
              <pre className="mono small">{JSON.stringify(iam.deploy_role.permissions, null, 2)}</pre>
            </Disclosure>
          )}
          <p className="dk-note">
            {iam.note} The external ID is stored encrypted and never shown
            again.
          </p>
          <div className="aws-filters">
            <input
              aria-label="Role ARN"
              placeholder={`arn:aws:iam::123456789012:role/${iam.role_name}`}
              value={roleArn}
              onChange={(e) => setRoleArn(e.target.value)}
              required
            />
            <button className="btn btn-primary btn-sm">Save</button>
          </div>
        </>
      )}
    </form>
  );
}

function AddPolicy({
  accounts,
  onDone,
}: {
  accounts: Array<{ id: string; name: string }>;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    effect: "allow",
    roles: ["engineer", "soc_lead", "admin"],
    actions: [] as string[],
    accountRef: "",
    environment: "",
    note: "",
  });
  const [err, setErr] = useState<unknown>(null);
  const toggle = (k: "roles" | "actions", v: string) =>
    setF({
      ...f,
      [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v],
    });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.post("/aws/operations/policies", {
        effect: f.effect,
        roles: f.roles,
        actions: f.actions,
        accountRef: f.accountRef || undefined,
        environment: f.environment.trim() || undefined,
        note: f.note.trim(),
      });
      setF({ ...f, note: "" });
      onDone();
    } catch (x) {
      setErr(x);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <b>Add a policy</b>
      <div className="aws-filters">
        <select
          aria-label="Effect"
          value={f.effect}
          onChange={(e) => setF({ ...f, effect: e.target.value })}
        >
          <option value="allow">Allow</option>
          <option value="approve">Allow after approval</option>
          <option value="deny">Deny</option>
        </select>
        <select
          aria-label="Account"
          value={f.accountRef}
          onChange={(e) => setF({ ...f, accountRef: e.target.value })}
        >
          <option value="">Any account</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Environment tag"
          placeholder="Environment (any)"
          value={f.environment}
          onChange={(e) => setF({ ...f, environment: e.target.value })}
        />
      </div>
      <div className="aws-filters">
        <span className="dk-note">Roles:</span>
        {["engineer", "soc_lead", "admin"].map((r) => (
          <label key={r}>
            <input
              type="checkbox"
              checked={f.roles.includes(r)}
              onChange={() => toggle("roles", r)}
            />{" "}
            {r.replace("_", " ")}
          </label>
        ))}
      </div>
      <div className="aws-filters">
        <span className="dk-note">Actions (none ticked = all):</span>
        {Object.entries(ACTION_WORD).map(([k, v]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={f.actions.includes(k)}
              onChange={() => toggle("actions", k)}
            />{" "}
            {v}
          </label>
        ))}
      </div>
      <div className="aws-filters">
        <input
          aria-label="Why"
          placeholder="Why (required)"
          value={f.note}
          onChange={(e) => setF({ ...f, note: e.target.value })}
          required
          maxLength={500}
        />
        <button className="btn btn-primary btn-sm" disabled={!f.roles.length}>
          Add policy
        </button>
      </div>
      <ErrorNote error={err} />
    </form>
  );
}

// Impact preview: what is known to depend on the resource, which OpsX monitoring uses it, and what isn't known.
const REL_WORD: Record<string, string> = { attached_to: "attached to it", uses: "uses it", in_subnet: "runs in it", in_vpc: "inside it", routes_to: "routes to it" };
function ImpactCard({ impact, action }: { impact: NonNullable<Preview["impact"]>; action: string }) {
  const stopping = action === "ec2.stop" || action === "ec2.reboot";
  return (
    <Card title="Impact">
      <ul className="aws-steps">
        {impact.self && <li><b>This is the server OpsX runs on.</b></li>}
        {impact.monitored.map((m) => (
          <li key={m.name}>
            OpsX monitors it through <b>{m.name}</b> ({m.kind} at {m.host})
            {stopping ? ": that connection stops answering and its checks show Unknown until it is back. Customers it serves aren't marked down." : "."}
          </li>
        ))}
        {impact.dependents.map((d, i) => (
          <li key={`${d.name}${i}`}>
            {d.row ? <Link to={`/aws/resource/${d.row}`}>{d.name}</Link> : d.name} ({d.type.replace(/_/g, " ")}) {REL_WORD[d.relation] ?? d.relation.replace(/_/g, " ")}
            {stopping && d.type === "ebs_volume" ? ": stays attached; its data is kept." : "."}
          </li>
        ))}
        {!impact.monitored.length && !impact.dependents.length && <li>No AWS resource or OpsX connection is recorded as depending on it.</li>}
        <li>{impact.customer ? `Customer: ${impact.customer}.` : "No customer is attributed to it."}</li>
        {impact.unknown.map((u) => (
          <li key={u} className="dk-note">
            {u}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// Where the operation is: requested → approved → checked → sent to AWS → verified (or failed / unknown).
function OpSteps({ o }: { o: OpDetail }) {
  const has = (n: string) => o.steps.some((x) => x.name === n);
  const end = ["succeeded", "failed", "unknown", "partial", "rejected", "cancelled", "expired"].includes(o.status);
  const approved = o.approvals_needed === 0 || o.approvals >= o.approvals_needed || ["queued", "prechecking", "executing", "verifying", "succeeded", "failed", "unknown"].includes(o.status);
  const phases: Array<{ k: string; label: string; state: "done" | "now" | "todo" | "bad" | "skip" }> = [
    { k: "req", label: "Requested", state: "done" },
    {
      k: "appr",
      label: o.approvals_needed ? `Approved (${o.approvals}/${o.approvals_needed})` : "No approval needed",
      state: o.status === "rejected" || o.status === "expired" ? "bad" : o.approvals_needed === 0 ? "skip" : approved ? "done" : "now",
    },
    { k: "chk", label: "Checked unchanged", state: has("prechecked") ? "done" : o.status === "prechecking" ? "now" : end && !has("prechecked") && approved ? "bad" : "todo" },
    { k: "sent", label: "Sent to AWS", state: has("sent") ? "done" : o.status === "executing" ? "now" : "todo" },
    {
      k: "ver",
      label: o.status === "succeeded" ? "Verified in AWS" : o.status === "unknown" ? "Result unknown" : o.status === "failed" ? "Failed" : "Verified in AWS",
      state: o.status === "succeeded" ? "done" : o.status === "verifying" ? "now" : o.status === "failed" || o.status === "unknown" ? "bad" : "todo",
    },
  ];
  return (
    <ol className="op-steps" aria-label="Progress">
      {phases.map((p) => (
        <li key={p.k} className={`s-${p.state}`}>
          <i aria-hidden="true" />
          <span>{p.label}</span>
        </li>
      ))}
    </ol>
  );
}

// Recommended next steps (Command Center, investigations, Resource 360° inspector). Each step checks the catalog for
// this resource first: allowed → the preview opens with its inputs filled; blocked → the exact reason is shown.
export interface NextStep {
  label: string;
  detail: string;
  action: string;
  row: string;
  input?: Record<string, unknown>;
}
export function NextSteps({ steps, compact }: { steps: NextStep[]; compact?: boolean }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [why, setWhy] = useState<Record<number, string>>({});
  const [req, setReq] = useState<{ step: NextStep; action: CatalogAction } | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const open = async (s: NextStep, i: number) => {
    setBusy(i);
    try {
      const c = await api.get<Catalog>(`/aws/operations/catalog?resourceRow=${s.row}`);
      const a = c.actions.find((x) => x.id === s.action);
      const blocked = !a
        ? "OpsX can't do this from here yet."
        : c.paused
          ? "All operations are paused by an admin."
          : a.connection === "missing"
            ? `Needs a ${a.tier}-tier change connection for this account (Accounts & Access › Control Center).`
            : a.connection === "disabled"
              ? "The change connection is switched off."
              : a.policy.decision === "deny"
                ? a.policy.reason
                : null;
      if (blocked || !a) setWhy({ ...why, [i]: blocked ?? "" });
      else setReq({ step: s, action: a });
    } catch (e) {
      setWhy({ ...why, [i]: e instanceof Error ? e.message : "Couldn't check." });
    } finally {
      setBusy(null);
    }
  };
  if (!steps.length) return null;
  return (
    <>
      <ol className={`ox-next${compact ? " is-compact" : ""}`}>
        {steps.map((s, i) => (
          <li key={i}>
            <span className="ox-next-n" aria-hidden="true">
              {i + 1}
            </span>
            <div className="ox-next-body">
              <b>{s.label}</b>
              <span className="ox-muted ox-small">{s.detail}</span>
              {why[i] && <span className="ox-small ws-blocked">{why[i]}</span>}
            </div>
            <button type="button" className={`btn btn-sm${i === 0 ? " btn-primary" : ""}`} disabled={busy === i} onClick={() => void open(s, i)}>
              {busy === i ? "Checking…" : "Preview"}
            </button>
          </li>
        ))}
      </ol>
      {req && (
        <RequestDrawer
          target={{ resourceRow: req.step.row }}
          action={{ id: req.action.id, label: req.step.label, fields: req.step.input ? [] : req.action.fields }}
          preset={req.step.input}
          autoPreview={!!req.step.input || !req.action.fields.length}
          onClose={() => setReq(null)}
          onCreated={(id) => (setReq(null), setOp(id))}
        />
      )}
      {op && <OperationDrawer id={op} onClose={() => setOp(null)} />}
    </>
  );
}
