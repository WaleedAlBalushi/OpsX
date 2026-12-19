import { memo, useEffect, useState, type ReactNode } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Drawer } from "../console/ds";
import { since, sinceAgo } from "../console/ui";
import { Tag, type DeckTone } from "../console/deck";

// Workflow Studio parts: shared types, the canvas node, the target editor, the run dialog and the run history.
// Everything shown comes from the Workflow Studio API; no result is drawn that a run didn't produce.

export interface Field {
  key: string;
  label: string;
  kind:
    | "text"
    | "textarea"
    | "spl"
    | "number"
    | "boolean"
    | "select"
    | "connection"
    | "expression"
    | "jsonata"
    | "code";
  required?: boolean;
  expressions?: boolean; // accepts {{ references }} and {{= expressions }}
  default?: unknown;
  options?: Array<{ value: string; label: string }>;
  connectionKind?: string;
  help?: string;
  min?: number;
  max?: number;
}
export interface CatalogNode {
  key: string;
  type: string;
  title: string;
  category: string;
  class: "trigger" | "logic" | "internal" | "diagnostic" | "change";
  description: string;
  fields: Field[];
  ports: string[];
  targets: string[];
  retrySafe: boolean;
  // An integration package operation: every one runs as integration.action@1 with this preset.
  preset?: { package: string; operation: string };
}
// One palette entry: a node type, or one operation of an approved integration package.
export const entryId = (n: CatalogNode) =>
  n.preset ? `${n.key}|${n.preset.package}|${n.preset.operation}` : n.key;
export function metaOf(
  catalog: { nodes: CatalogNode[] },
  node: { type: string; config?: Record<string, unknown> },
): CatalogNode | undefined {
  if (node.type.startsWith("integration.action@"))
    return catalog.nodes.find(
      (n) =>
        n.key === node.type &&
        n.preset?.package === node.config?.package &&
        n.preset?.operation === node.config?.operation,
    );
  return catalog.nodes.find((n) => n.key === node.type);
}
export interface Catalog {
  nodes: CatalogNode[];
  targetTypes: Array<{ type: string; label: string }>;
  connections: Array<{
    id: string;
    name: string;
    kind: string;
    customer_id: string | null;
    status: string | null;
  }>;
  enabled: boolean;
  limits: Record<string, number>;
}
export interface WfNode {
  id: string;
  type: string;
  name?: string;
  config?: Record<string, unknown>;
  onError?: "stop" | "continue";
  retries?: number;
  timeoutSec?: number;
}
export type TargetSpec =
  | { mode: "none" }
  | { mode: "one" | "many"; type: string; keys: string[] }
  | { mode: "all"; type: string }
  | { mode: "customer"; type: string; customerId: string }
  | {
      mode: "filter";
      type: string;
      where: {
        customerId?: string;
        region?: string;
        state?: string;
        nameContains?: string;
        tag?: { key: string; value: string };
      };
    }
  | { mode: "input"; type: string };
export interface Param {
  name: string;
  type: "string" | "number" | "boolean";
  default?: string | number | boolean;
}
export interface Definition {
  schema: 1;
  params: Param[];
  targets: TargetSpec;
  nodes: WfNode[];
  edges: Array<{ from: string; port?: string; to: string }>;
  layout?: Record<string, [number, number]>;
}
export interface Step {
  node_id: string;
  target_key: string;
  item_key: string; // "<for each id>:<index>", "" outside a loop
  item_label: string | null;
  node_type: string;
  class: string;
  status: "running" | "ok" | "failed" | "skipped" | "waiting";
  port: string | null;
  attempt: number;
  output: unknown;
  evidence: Record<string, unknown> | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}
export interface RunRow {
  id: string;
  number: number;
  version: number | null;
  mode: "dry_run" | "test" | "run";
  status: string;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
  summary: {
    targets: number;
    items?: number;
    itemsFailed?: number;
    ok: number;
    warn: number;
    failed: number;
    branches: Array<{
      target: string;
      name: string | null;
      failedSteps: number;
      items?: number;
      itemsFailed?: number;
      result: { status: string; message: string } | null;
      error: string | null;
    }>;
  } | null;
  error: string | null;
  target_note: string | null;
  target_count: number;
  started_by: string | null;
}
export interface RunDetail extends RunRow {
  steps: Step[];
  findings: Array<{
    id: string;
    target_name: string | null;
    title: string;
    severity: string;
    detail: string;
    created_at: string;
  }>;
  targets: Array<{ key: string; name: string; type: string }>;
  params: Record<string, unknown>;
  definition: Definition;
  started_by_name: string | null;
}

export const CLASS_WORD: Record<string, string> = {
  trigger: "Trigger",
  logic: "Logic",
  internal: "Internal",
  diagnostic: "Diagnostic",
  change: "Change",
};
export const MODE_WORD: Record<string, string> = {
  dry_run: "Dry run",
  test: "Test run",
  run: "Run",
};
export const runTone = (s: string): DeckTone =>
  s === "completed"
    ? "ok"
    : s === "partial"
      ? "warn"
      : s === "failed" || s === "timed_out"
        ? "bad"
        : s === "waiting"
          ? "warn"
          : s === "running" || s === "queued"
            ? "info"
            : "unk";
export const RUN_WORD: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting for approval",
  completed: "Completed",
  partial: "Partly failed",
  failed: "Failed",
  cancelled: "Cancelled",
  timed_out: "Timed out",
};
export const stepTone = (s: string): DeckTone =>
  s === "ok"
    ? "ok"
    : s === "failed"
      ? "bad"
      : s === "waiting"
        ? "warn"
        : s === "running"
          ? "info"
          : "unk";

// One-line summary of a node's settings, shown on the canvas.
export function summaryOf(n: WfNode): string {
  const c = n.config ?? {};
  if (n.type.startsWith("splunk.search"))
    return String(c.spl ?? "no search yet").slice(0, 70);
  if (n.type.startsWith("logic.if"))
    return `${String(c.left ?? "?")} ${String(c.op ?? "")} ${String(c.right ?? "")}`.slice(
      0,
      70,
    );
  if (n.type.startsWith("output.result"))
    return `${String(c.status ?? "ok").toUpperCase()} · ${String(c.message ?? "")}`.slice(
      0,
      70,
    );
  if (n.type.startsWith("aws.cloudwatch"))
    return `${String(c.metric ?? "cpu")}, last ${String(c.minutes ?? 60)} min`;
  if (n.type.startsWith("opsx.finding"))
    return String(c.title ?? "").slice(0, 70);
  if (n.type.startsWith("data.filter"))
    return `${String(c.field ?? "?")} ${String(c.op ?? "")} ${String(c.value ?? "")}`;
  if (n.type.startsWith("data.transform"))
    return String(c.expression ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 70);
  if (n.type.startsWith("data.parse"))
    return `${String(c.mode ?? "lines")}${c.pattern ? ` · ${String(c.pattern)}` : ""}`.slice(
      0,
      70,
    );
  if (n.type.startsWith("data.code"))
    return String(c.code ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 70);
  if (n.type.startsWith("http.request"))
    return `${String(c.method ?? "GET")} ${String(c.path ?? "")}`.slice(0, 70);
  if (n.type.startsWith("integration.action"))
    return `${String(c.package ?? "")} › ${String(c.operation ?? "")}`.slice(
      0,
      70,
    );
  if (n.type.startsWith("exec.command"))
    return String(c.command ?? "no command yet").slice(0, 70);
  if (n.type.startsWith("logic.foreach"))
    return `each of ${String(c.list ?? "?")}`.slice(0, 70);
  if (n.type.startsWith("targets.select"))
    return [
      c.type,
      c.customer,
      c.nameContains,
      c.state,
      c.capability && `can ${String(c.capability)}`,
    ]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 70);
  if (n.type.startsWith("notify.slack"))
    return String(c.text ?? "").slice(0, 70);
  return "";
}

export type RFData = {
  node: WfNode;
  meta?: CatalogNode;
  run?: {
    status: string;
    port: string | null;
    error: string | null;
    note?: string; // a step inside a For each: how many items it ran for
  } | null;
  problem?: string | null;
};
export type RFNode = Node<RFData, "wf">;

export const NodeView = memo(function NodeView({
  data,
  selected,
}: NodeProps<RFNode>) {
  const m = data.meta;
  const cls = m?.class ?? "logic";
  const ports = m?.ports ?? ["out"];
  const r = data.run;
  return (
    <div
      className={`wf-node c-${cls}${selected ? " sel" : ""}${r ? ` r-${r.status}` : ""}${data.problem ? " has-problem" : ""}`}
    >
      {cls !== "trigger" && (
        <Handle type="target" position={Position.Left} className="wf-h" />
      )}
      <div className="wf-node-top">
        <span className="wf-node-cat">{m?.category ?? "Unknown"}</span>
        <span className={`wf-class c-${cls}`}>{CLASS_WORD[cls] ?? cls}</span>
      </div>
      <strong className="wf-node-title">
        {data.node.name || m?.title || data.node.type}
      </strong>
      <span className="wf-node-id mono">{data.node.id}</span>
      {summaryOf(data.node) && (
        <span className="wf-node-sum mono">{summaryOf(data.node)}</span>
      )}
      {r && (
        <span
          className={`wf-node-run s-${r.status}`}
          title={r.error ?? undefined}
        >
          {r.status === "ok"
            ? `✓ ok${r.port && r.port !== "out" && r.port !== "*" ? ` · ${r.port}` : ""}${r.note ? ` · ${r.note}` : ""}`
            : r.status === "failed"
              ? `✕ ${r.note ? (r.error ?? "failed") : "failed"}`
              : r.status === "skipped"
                ? "– skipped"
                : "… running"}
        </span>
      )}
      {data.problem && !r && (
        <span className="wf-node-run s-failed" title={data.problem}>
          ! {data.problem.slice(0, 40)}
        </span>
      )}
      {ports.map((p, i) => (
        <Handle
          key={p}
          id={p}
          type="source"
          position={Position.Right}
          className={`wf-h out p-${p}`}
          style={{
            top:
              ports.length === 1
                ? "50%"
                : `${30 + (i * 40) / Math.max(1, ports.length - 1)}%`,
          }}
        >
          {ports.length > 1 && <span className="wf-port">{p}</span>}
        </Handle>
      ))}
    </div>
  );
});

interface TargetRow {
  key: string;
  name: string;
  customerName: string | null;
  customerId: string | null;
  attrs: Record<string, unknown>;
  capabilities: Array<{ key: string; available: boolean; why: string }>;
}

// Choosing targets: one, many, all, a customer's, a filter, or "ask at run time". Shows what really matches.
export function TargetEditor({
  spec,
  onChange,
  catalog,
  allowInput = true,
}: {
  spec: TargetSpec;
  onChange: (s: TargetSpec) => void;
  catalog: Catalog;
  allowInput?: boolean;
}) {
  const type = spec.mode === "none" ? "" : spec.type;
  const list = useLoad(
    () =>
      type
        ? api.get<TargetRow[]>(`/workflows/targets?type=${type}`)
        : Promise.resolve([] as TargetRow[]),
    [type],
  );
  const customers = useLoad(() =>
    api.get<TargetRow[]>("/workflows/targets?type=customer"),
  );
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<{
    targets: TargetRow[];
    note: string | null;
  } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => setPreview(null), [JSON.stringify(spec)]);
  const set = (mode: string, t = type || "host") =>
    onChange(
      mode === "none"
        ? { mode: "none" }
        : mode === "one" || mode === "many"
          ? { mode, type: t, keys: [] }
          : mode === "customer"
            ? { mode, type: t, customerId: customers.data?.[0]?.key ?? "" }
            : mode === "filter"
              ? { mode, type: t, where: {} }
              : ({ mode, type: t } as TargetSpec),
    );
  const keys = spec.mode === "one" || spec.mode === "many" ? spec.keys : [];
  const toggle = (k: string) => {
    if (spec.mode === "one") onChange({ ...spec, keys: [k] });
    if (spec.mode === "many")
      onChange({
        ...spec,
        keys: keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k],
      });
  };
  const doPreview = async () => {
    setErr(null);
    try {
      setPreview(await api.post("/workflows/targets/preview", { spec }));
    } catch (e) {
      setErr(e);
    }
  };
  const shown = (list.data ?? [])
    .filter(
      (t) =>
        !text ||
        `${t.name} ${t.customerName ?? ""}`
          .toLowerCase()
          .includes(text.toLowerCase()),
    )
    .slice(0, 200);
  return (
    <div className="wf-targets">
      <div className="wf-row2">
        <label>
          Run against
          <select value={spec.mode} onChange={(e) => set(e.target.value)}>
            <option value="none">No target (once)</option>
            <option value="one">One target</option>
            <option value="many">Selected targets</option>
            <option value="all">All of a type</option>
            <option value="customer">All of a customer</option>
            <option value="filter">Matching a filter</option>
            {allowInput && <option value="input">Choose at run time</option>}
          </select>
        </label>
        {spec.mode !== "none" && (
          <label>
            Type
            <select
              value={type}
              onChange={(e) => set(spec.mode, e.target.value)}
            >
              {catalog.targetTypes.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {spec.mode === "customer" && (
        <label>
          Customer
          <select
            value={spec.customerId}
            onChange={(e) => onChange({ ...spec, customerId: e.target.value })}
          >
            {(customers.data ?? []).map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {spec.mode === "filter" && (
        <div className="wf-row2">
          <label>
            Customer
            <select
              value={spec.where.customerId ?? ""}
              onChange={(e) =>
                onChange({
                  ...spec,
                  where: {
                    ...spec.where,
                    customerId: e.target.value || undefined,
                  },
                })
              }
            >
              <option value="">Any</option>
              {(customers.data ?? []).map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Name contains
            <input
              value={spec.where.nameContains ?? ""}
              onChange={(e) =>
                onChange({
                  ...spec,
                  where: {
                    ...spec.where,
                    nameContains: e.target.value || undefined,
                  },
                })
              }
            />
          </label>
          {type === "aws_instance" && (
            <>
              <label>
                Region
                <input
                  value={spec.where.region ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...spec,
                      where: {
                        ...spec.where,
                        region: e.target.value || undefined,
                      },
                    })
                  }
                  placeholder="eu-north-1"
                />
              </label>
              <label>
                State
                <input
                  value={spec.where.state ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...spec,
                      where: {
                        ...spec.where,
                        state: e.target.value || undefined,
                      },
                    })
                  }
                  placeholder="running"
                />
              </label>
              <label>
                Tag key
                <input
                  value={spec.where.tag?.key ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...spec,
                      where: {
                        ...spec.where,
                        tag: e.target.value
                          ? {
                              key: e.target.value,
                              value: spec.where.tag?.value ?? "",
                            }
                          : undefined,
                      },
                    })
                  }
                />
              </label>
              <label>
                Tag value
                <input
                  value={spec.where.tag?.value ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...spec,
                      where: {
                        ...spec.where,
                        tag: {
                          key: spec.where.tag?.key ?? "",
                          value: e.target.value,
                        },
                      },
                    })
                  }
                />
              </label>
            </>
          )}
        </div>
      )}
      {(spec.mode === "one" || spec.mode === "many") && (
        <div className="wf-pick">
          <input
            placeholder={`Find among ${list.data?.length ?? 0}…`}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <ul>
            {shown.map((t) => {
              const cap = t.capabilities.filter((c) => !c.available);
              return (
                <li key={t.key}>
                  <label>
                    <input
                      type={spec.mode === "one" ? "radio" : "checkbox"}
                      checked={keys.includes(t.key)}
                      onChange={() => toggle(t.key)}
                    />
                    <span className="mono">{t.name}</span>
                    <span className="dk-note">
                      {t.customerName ?? ""}
                      {t.attrs.region ? ` · ${String(t.attrs.region)}` : ""}
                      {t.attrs.state ? ` · ${String(t.attrs.state)}` : ""}
                    </span>
                    {cap.length > 0 && (
                      <span
                        className="wf-capwarn"
                        title={cap.map((c) => `${c.key}: ${c.why}`).join("\n")}
                      >
                        limited
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
            {list.data && shown.length === 0 && (
              <li className="dk-note">Nothing of this type in OpsX yet.</li>
            )}
          </ul>
        </div>
      )}
      {spec.mode !== "none" && spec.mode !== "input" && (
        <div className="wf-preview">
          <button type="button" className="btn btn-sm" onClick={doPreview}>
            Show matching targets
          </button>
          <ErrorNote error={err} />
          {preview && (
            <p className="dk-note" style={{ margin: 0 }}>
              <strong style={{ color: "var(--fg)" }}>
                {preview.targets.length} now:
              </strong>{" "}
              {preview.targets
                .slice(0, 8)
                .map((t) => t.name)
                .join(", ")}
              {preview.targets.length > 8
                ? ` and ${preview.targets.length - 8} more`
                : ""}
              . {preview.note ?? ""} Resolved again at each run.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Run now / Test run / Dry run, with this-run-only target and parameter overrides.
export function RunDialog({
  mode,
  def,
  catalog,
  onClose,
  onStarted,
  workflowId,
}: {
  mode: "dry_run" | "test" | "run";
  def: Definition;
  catalog: Catalog;
  onClose: () => void;
  onStarted: (id: string) => void;
  workflowId: string;
}) {
  const [override, setOverride] = useState(def.targets.mode === "input");
  const [spec, setSpec] = useState<TargetSpec>(
    def.targets.mode === "input"
      ? { mode: "one", type: def.targets.type, keys: [] }
      : def.targets,
  );
  const [params, setParams] = useState<Record<string, string>>(
    Object.fromEntries(
      def.params.map((p) => [
        p.name,
        p.default === undefined ? "" : String(p.default),
      ]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ id: string }>(
        `/workflows/${workflowId}/runs`,
        { mode, params, ...(override ? { targets: spec } : {}) },
      );
      onStarted(r.id);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const what =
    mode === "dry_run"
      ? "Checks the workflow, resolves its targets and asks each node what it would do. Reads nothing, changes nothing."
      : mode === "test"
        ? "Runs the current draft against real data. Findings and messages are not created; everything else runs."
        : "Runs the published version: reads real data and creates findings and messages.";
  return (
    <Drawer title={MODE_WORD[mode]} sub="Workflow Studio" onClose={onClose}>
      <p className="dk-sentence">{what}</p>
      <label className="wf-check">
        <input
          type="checkbox"
          checked={override}
          disabled={def.targets.mode === "input"}
          onChange={(e) => setOverride(e.target.checked)}
        />{" "}
        Choose targets for this run only (the saved targets don't change)
      </label>
      {override ? (
        <TargetEditor
          spec={spec}
          onChange={setSpec}
          catalog={catalog}
          allowInput={false}
        />
      ) : (
        <p className="dk-note">
          Saved targets:{" "}
          {def.targets.mode === "none"
            ? "none, runs once"
            : `${def.targets.mode} · ${"type" in def.targets ? def.targets.type : ""}`}
        </p>
      )}
      {def.params.length > 0 && (
        <div className="wf-params">
          <span className="dk-label">Parameters for this run</span>
          {def.params.map((p) => (
            <label key={p.name}>
              {p.name}
              {p.type === "boolean" ? (
                <select
                  value={params[p.name]}
                  onChange={(e) =>
                    setParams({ ...params, [p.name]: e.target.value })
                  }
                >
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              ) : (
                <input
                  type={p.type === "number" ? "number" : "text"}
                  value={params[p.name] ?? ""}
                  onChange={(e) =>
                    setParams({ ...params, [p.name]: e.target.value })
                  }
                />
              )}
            </label>
          ))}
        </div>
      )}
      <ErrorNote error={err} />
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || !catalog.enabled}
        onClick={go}
      >
        {busy ? "Starting…" : `Start ${MODE_WORD[mode].toLowerCase()}`}
      </button>
      {!catalog.enabled && (
        <p className="dk-note">
          Custom workflows are switched off by an admin.
        </p>
      )}
    </Drawer>
  );
}

const pretty = (v: unknown) => {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
};

// The run history: every run, then one run's targets, then one target's steps with output, evidence and errors.
export function RunsPanel({
  workflowId,
  runId,
  onRun,
  target,
  onTarget,
  reloadKey,
}: {
  workflowId: string;
  runId: string | null;
  onRun: (id: string | null) => void;
  target: string | null;
  onTarget: (k: string | null) => void;
  reloadKey: number;
}) {
  const runs = useLoad(
    () => api.get<RunRow[]>(`/workflows/${workflowId}/runs`),
    [workflowId, reloadKey],
  );
  const detail = useLoad(
    () =>
      runId
        ? api.get<RunDetail>(`/workflow-runs/${runId}`)
        : Promise.resolve(null),
    [runId, reloadKey],
  );
  const live =
    detail.data &&
    (detail.data.status === "queued" ||
      detail.data.status === "running" ||
      detail.data.status === "waiting");
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => {
      detail.reload();
      runs.reload();
    }, 2000);
    return () => clearInterval(t);
  }, [live]);
  const d = detail.data;
  const branches = d?.summary?.branches ?? [];
  const keys = d ? [...new Set(d.steps.map((s) => s.target_key))] : [];
  const tgt = target ?? keys[0] ?? null;
  const branchSteps = (d?.steps ?? []).filter((s) => s.target_key === tgt);
  const steps = branchSteps.filter((s) => !s.item_key);
  const order = d?.definition.nodes.map((n) => n.id) ?? [];
  steps.sort((a, b) => order.indexOf(a.node_id) - order.indexOf(b.node_id));
  const nameOf = (k: string) =>
    d?.targets.find((t) => t.key === k)?.name ?? (k || "No target");
  return (
    <div className="wf-runs">
      <div className="wf-runs-list">
        <span className="dk-label">Runs</span>
        {runs.data?.length === 0 && (
          <p className="dk-note">
            No run yet. Use Dry run first, then Test run.
          </p>
        )}
        <ul>
          {(runs.data ?? []).map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className={runId === r.id ? "on" : undefined}
                onClick={() => {
                  onRun(r.id);
                  onTarget(null);
                }}
              >
                <span>
                  #{r.number} {MODE_WORD[r.mode]}
                  {r.version ? ` · v${r.version}` : " · draft"}
                </span>
                <Tag tone={runTone(r.status)}>
                  {RUN_WORD[r.status] ?? r.status}
                </Tag>
                <span className="dk-note">
                  {r.summary?.items
                    ? `${r.summary.items - (r.summary.itemsFailed ?? 0)} of ${r.summary.items} items without a failure`
                    : r.summary
                      ? `${r.summary.ok} ok · ${r.summary.warn} warn · ${r.summary.failed} failed`
                      : `${r.target_count} target(s)`}{" "}
                  · {sinceAgo(r.queued_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="wf-runs-detail">
        {!d && (
          <p className="dk-note">
            Select a run to see its targets, every step, the outputs and any
            error.
          </p>
        )}
        {d && (
          <>
            <div className="wf-runs-head">
              <strong>
                #{d.number} · {MODE_WORD[d.mode]} ·{" "}
                {d.version ? `version ${d.version}` : "draft"}
              </strong>
              <Tag tone={runTone(d.status)}>
                {RUN_WORD[d.status] ?? d.status}
              </Tag>
              <span className="dk-note">
                by {d.started_by_name ?? "—"} ·{" "}
                {d.started_at
                  ? `${since(d.started_at)} ago`
                  : "waiting for the runner"}
                {d.finished_at && d.started_at
                  ? ` · took ${Math.max(0, Math.round((new Date(d.finished_at).getTime() - new Date(d.started_at).getTime()) / 1000))} s`
                  : ""}
              </span>
              {live && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await api.post(`/workflow-runs/${d.id}/cancel`);
                    detail.reload();
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
            {d.error && (
              <p className="dk-note" style={{ color: "var(--bad)" }}>
                {d.error}
              </p>
            )}
            {d.target_note && <p className="dk-note">{d.target_note}</p>}
            <div className="wf-branches">
              {(branches.length ? branches.map((b) => b.target) : keys).map(
                (k) => {
                  const b = branches.find((x) => x.target === k);
                  const tone: DeckTone = b
                    ? b.failedSteps || b.result?.status === "fail"
                      ? "bad"
                      : b.result?.status === "warn"
                        ? "warn"
                        : "ok"
                    : "info";
                  return (
                    <button
                      key={k || "none"}
                      type="button"
                      className={`wf-branch${tgt === k ? " on" : ""}`}
                      onClick={() => onTarget(k)}
                    >
                      <Tag tone={tone}>
                        {b
                          ? b.failedSteps
                            ? `${b.failedSteps} failed`
                            : b.result?.status === "warn"
                              ? "Warning"
                              : b.result?.status === "fail"
                                ? "Problem"
                                : "OK"
                          : "…"}
                      </Tag>
                      <span className="mono">{nameOf(k)}</span>
                      {b?.result?.message && (
                        <span className="dk-note">{b.result.message}</span>
                      )}
                      {b?.error && (
                        <span
                          className="dk-note"
                          style={{ color: "var(--bad)" }}
                        >
                          {b.error}
                        </span>
                      )}
                    </button>
                  );
                },
              )}
            </div>
            <ol className="wf-steps">
              {steps.map((s) => (
                <StepLine key={s.node_id} s={s} def={d.definition}>
                  {s.node_type.startsWith("logic.foreach") && (
                    <LoopItems
                      steps={branchSteps.filter((x) =>
                        x.item_key.startsWith(`${s.node_id}:`),
                      )}
                      def={d.definition}
                      order={order}
                    />
                  )}
                </StepLine>
              ))}
            </ol>
            {d.findings.length > 0 && (
              <div>
                <span className="dk-label">Findings created</span>
                <ul className="dk-lines">
                  {d.findings.map((f) => (
                    <li key={f.id}>
                      <Tag
                        tone={
                          f.severity === "critical"
                            ? "bad"
                            : f.severity === "warning"
                              ? "warn"
                              : "info"
                        }
                      >
                        {f.severity}
                      </Tag>
                      <span>{f.title}</span>
                      <span>{f.target_name ?? ""}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Link
              className="dk-note"
              to={`/workflows/${workflowId}?run=${d.id}`}
            >
              Link to this run
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function StepLine({
  s,
  def,
  children,
}: {
  s: Step;
  def: Definition;
  children?: ReactNode;
}) {
  const n = def.nodes.find((x) => x.id === s.node_id);
  return (
    <li className={`s-${s.status}`}>
      <details open={s.status === "failed"}>
        <summary>
          <Tag tone={stepTone(s.status)}>
            {s.status === "ok"
              ? "OK"
              : s.status === "failed"
                ? "Failed"
                : s.status === "skipped"
                  ? "Skipped"
                  : s.status === "waiting"
                    ? "Waiting for approval"
                    : "Running"}
          </Tag>
          <strong>{n?.name || s.node_id}</strong>
          <span className="dk-note mono">
            {s.node_type} · {CLASS_WORD[s.class] ?? s.class}
            {s.port && s.port !== "out" ? ` · ${s.port}` : ""}
            {s.attempt > 1 ? ` · attempt ${s.attempt}` : ""}
          </span>
          {s.error && <span className="wf-err">{s.error}</span>}
        </summary>
        {s.evidence && <pre className="wf-pre">{pretty(s.evidence)}</pre>}
        {s.output !== null && s.output !== undefined && (
          <pre className="wf-pre">{pretty(s.output)}</pre>
        )}
      </details>
      {children}
    </li>
  );
}

// The items a For each ran, each with its own steps. An item's result: failed if a step failed, otherwise what its
// Set result said, otherwise OK (the same rule the engine uses for Collect).
function itemTone(steps: Step[]): { tone: DeckTone; word: string } {
  if (steps.some((x) => x.status === "waiting"))
    return { tone: "warn", word: "Waiting for approval" };
  if (steps.some((x) => x.status === "running"))
    return { tone: "info", word: "Running" };
  if (steps.some((x) => x.status === "failed"))
    return { tone: "bad", word: "Failed" };
  const r = steps.find(
    (x) => x.node_type.startsWith("output.result") && x.status === "ok",
  )?.output as { status?: string } | null | undefined;
  if (r?.status === "fail") return { tone: "bad", word: "Problem" };
  if (r?.status === "warn") return { tone: "warn", word: "Warning" };
  return { tone: "ok", word: "OK" };
}

function LoopItems({
  steps,
  def,
  order,
}: {
  steps: Step[];
  def: Definition;
  order: string[];
}) {
  const groups = new Map<string, Step[]>();
  for (const x of steps)
    groups.set(x.item_key, [...(groups.get(x.item_key) ?? []), x]);
  const keys = [...groups.keys()].sort(
    (a, b) => Number(a.split(":").pop()) - Number(b.split(":").pop()),
  );
  if (!keys.length) return null;
  const tones = keys.map((k) => itemTone(groups.get(k)!));
  const bad = tones.filter((t) => t.tone === "bad").length;
  return (
    <div className="wf-items">
      <span className="dk-note">
        {keys.length} item{keys.length === 1 ? "" : "s"} · {keys.length - bad}{" "}
        without a failure · {bad} failed or with a problem
      </span>
      <ul>
        {keys.map((k, i) => {
          const g = [...groups.get(k)!].sort(
            (a, b) => order.indexOf(a.node_id) - order.indexOf(b.node_id),
          );
          const t = tones[i]!;
          return (
            <li key={k}>
              <details open={t.tone === "bad" && bad <= 3}>
                <summary>
                  <Tag tone={t.tone}>{t.word}</Tag>
                  <span className="mono">
                    {g[0]?.item_label ?? `#${Number(k.split(":").pop()) + 1}`}
                  </span>
                  {g.find((x) => x.status === "failed" && x.error)?.error && (
                    <span className="wf-err">
                      {g.find((x) => x.status === "failed" && x.error)!.error}
                    </span>
                  )}
                </summary>
                <ol className="wf-steps">
                  {g.map((x) => (
                    <StepLine key={x.node_id} s={x} def={def} />
                  ))}
                </ol>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
