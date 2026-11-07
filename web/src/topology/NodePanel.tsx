import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { KeyValues } from "../kit";
import { ErrorNote } from "../ui";
import { Pill, since } from "../console/ui";
import {
  EVIDENCE_LABEL,
  KIND_LABEL,
  relationLabel,
  type Graph,
  type TopoNode,
  type Vocabulary,
} from "./model";

export const useCanEdit = () => {
  const role = useAuth().me?.user.role;
  return role === "admin" || role === "soc_lead" || role === "engineer";
};

const CHECK_LABEL: Record<string, string> = {
  telemetry_index: "Data keeps arriving",
  telemetry_host: "Host keeps reporting",
  telemetry_logtype: "Log type keeps arriving",
  telemetry_sourcetype: "Log type in this index",
  telemetry_forwarder: "Forwarder connected",
  ingestion_allowance: "Daily allowance",
  scheduled_search: "Scheduled search runs",
};

// A recorded component's form, for adding and editing. The same fields in both places.
export function NodeForm({
  node,
  customerId,
  vocabulary,
  onDone,
  onCancel,
}: {
  node?: TopoNode;
  customerId: string | null;
  vocabulary: Vocabulary;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    kind: node?.kind ?? "collector",
    name: node?.name ?? "",
    site: node?.site ?? "",
    address: node?.address ?? "",
    note: node?.note ?? "",
  });
  const [err, setErr] = useState<unknown>(null);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [key]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      if (node) await api.patch(`/topology/nodes/${node.recordId}`, f);
      else await api.post("/topology/nodes", { ...f, customerId });
      onDone();
    } catch (error) {
      setErr(error);
    }
  };
  return (
    <form className="stack" onSubmit={save}>
      <ErrorNote error={err} />
      <label className="field">
        Component type
        <select value={f.kind} onChange={set("kind")}>
          {vocabulary.kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k] ?? k}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Name
        <input value={f.name} onChange={set("name")} maxLength={120} required />
      </label>
      <label className="field">
        Site
        <input value={f.site} onChange={set("site")} maxLength={120} />
      </label>
      <label className="field">
        Address or identifier
        <input value={f.address} onChange={set("address")} maxLength={200} />
      </label>
      <label className="field">
        Technical note
        <textarea value={f.note} onChange={set("note")} maxLength={500} rows={3} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-sm" disabled={!f.name.trim()}>
          {node ? "Save" : "Add component"}
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="muted small">
        Recorded components show as Configured. OpsX has no evidence of their
        health until an integration watches them.
      </p>
    </form>
  );
}

// Everything OpsX knows about one resource. The only evidence panel, whichever view selected it.
export function NodePanel({
  node,
  graph,
  vocabulary,
  customerId,
  onSelect,
  onChanged,
  connecting,
  onConnect,
}: {
  node: TopoNode;
  graph: Graph;
  vocabulary: Vocabulary | null;
  customerId: string | null;
  onSelect: (key: string) => void;
  onChanged?: () => void;
  connecting?: boolean;
  onConnect?: () => void;
}) {
  const canEdit = useCanEdit() && !!onChanged;
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const names = new Map(graph.nodes.map((n) => [n.key, n]));
  const links = graph.links.filter(
    (l) => l.from === node.key || l.to === node.key,
  );
  const shown = links.slice(0, 40);
  const remove = async (path: string, ask: string) => {
    if (!window.confirm(ask)) return;
    setErr(null);
    try {
      await api.del(path);
      onChanged?.();
    } catch (error) {
      setErr(error);
    }
  };
  if (editing && vocabulary)
    return (
      <NodeForm
        node={node}
        customerId={customerId}
        vocabulary={vocabulary}
        onCancel={() => setEditing(false)}
        onDone={() => {
          setEditing(false);
          onChanged?.();
        }}
      />
    );
  const synthetic = node.key.startsWith("group:");
  return (
    <div className="stack tp-panel">
      <ErrorNote error={err} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {node.evidence === "configured" ? (
          <span className="chip">Health unknown</span>
        ) : (
          <Pill state={node.state ?? "none"} label={node.state ? undefined : "Not checked"} />
        )}
        <span className="chip">{EVIDENCE_LABEL[node.evidence].word}</span>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {EVIDENCE_LABEL[node.evidence].means}
      </p>
      <KeyValues
        rows={[
          ["Type", KIND_LABEL[node.kind] ?? node.kind],
          ...(node.lastEvidence
            ? ([["Last evidence", since(node.lastEvidence)]] as Array<[string, string]>)
            : []),
          ...node.facts,
          ...(node.note ? ([["Note", node.note]] as Array<[string, string]>) : []),
        ]}
      />
      {node.checks.length > 0 && (
        <div>
          <h3 className="tp-h">Checks</h3>
          {node.checks.slice(0, 12).map((c) => (
            <div key={c.itemId} className="tp-row small">
              <Pill state={c.condition} />
              <span>
                {CHECK_LABEL[c.kind] ?? c.kind}
                {c.actual ? <span className="muted"> · {c.actual}</span> : null}
              </span>
            </div>
          ))}
          {node.checks.length > 12 && (
            <p className="muted small">{node.checks.length - 12} more on this resource.</p>
          )}
        </div>
      )}
      <div>
        <h3 className="tp-h">Open issues</h3>
        {node.issues.length ? (
          node.issues.map((i) => (
            <Link key={i.id} className="small tp-row" to={`/issues/${i.id}`}>
              <Pill state={i.condition} /> <span>{i.title}</span>
            </Link>
          ))
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            None on this resource.
          </p>
        )}
      </div>
      {!synthetic && (
        <div>
          <h3 className="tp-h">Relationships ({links.length})</h3>
          {shown.map((l) => {
            const out = l.from === node.key;
            const other = names.get(out ? l.to : l.from);
            return (
              <div key={l.key} className="tp-row small">
                <span className="muted">
                  {out ? relationLabel(vocabulary, l.relation) : `← ${relationLabel(vocabulary, l.relation)}`}
                </span>
                <button type="button" className="tp-linkbtn" onClick={() => other && onSelect(other.key)}>
                  {other?.name ?? "unknown"}
                </button>
                <span className="muted">{l.evidence === "configured" ? "recorded" : "discovered"}</span>
                {canEdit && l.recordId && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Remove link to ${other?.name}`}
                    onClick={() => remove(`/topology/links/${l.recordId}`, "Remove this recorded link?")}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          {links.length > shown.length && (
            <p className="muted small">{links.length - shown.length} more in Resource Relationships.</p>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {node.to && (
          <Link className="btn btn-sm" to={node.to}>
            Open resource details →
          </Link>
        )}
        {customerId && !synthetic && (
          <>
            <Link
              className="btn btn-sm"
              to={`/topology/relationships?customer=${customerId}&node=${encodeURIComponent(node.key)}`}
            >
              Relationships
            </Link>
            <Link
              className="btn btn-sm"
              to={`/topology/impact?customer=${customerId}&node=${encodeURIComponent(node.key)}`}
            >
              Impact
            </Link>
          </>
        )}
        {canEdit && onConnect && !synthetic && (
          <button type="button" className={`btn btn-sm${connecting ? " btn-primary" : ""}`} onClick={onConnect}>
            {connecting ? "Pick the other end…" : "Connect"}
          </button>
        )}
        {canEdit && node.recordId && (
          <>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                remove(`/topology/nodes/${node.recordId}`, `Remove ${node.name} and its recorded links?`)
              }
            >
              Remove
            </button>
          </>
        )}
      </div>
    </div>
  );
}
