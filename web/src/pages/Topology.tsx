import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Topbar, TopbarOff } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { customerParam } from "../scope-url";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Hint } from "../console/ds";
import { Heading, Metric, Panel } from "../console/ui";
import { X } from "lucide-react";
import { Canvas, CanvasLegend, type CanvasLink, type CanvasNode } from "../topology/Canvas";
import { elkLayout } from "../topology/elk";
import { NodeForm, NodePanel, useCanEdit } from "../topology/NodePanel";

import {
  architectureView,
  flowView,
  hopState,
  LOGICAL,
  EXPAND_MAX,
  autoLayout,
  KIND_LABEL,
  loadVocabulary,
  matches,
  placed,
  relationLabel,
  type Graph,
  type ImpactEntry,
  type Point,
  type TopoLink,
  type TopoNode,
  type Vocabulary,
} from "../topology/model";
import { Explain } from "../app/explain";

function Inspector({
  title,
  onClose,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside className="tp-inspector" aria-label="Selected resource">
      <header>
        <h2>{title}</h2>
        <button type="button" className="btn btn-sm" aria-label="Close" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {children}
    </aside>
  );
}


// Topology & Dependencies: how monitored environments are built and connected. All views use the one graph from
// /api/topology, so the workspace, customer views and investigations can never disagree.

export const TOPOLOGY_TABS = [
  { label: "Fleet", to: "/topology" },
  { label: "Architecture", to: "/topology/architecture" },
  { label: "Telemetry Flow", to: "/topology/flow" },
  { label: "Impact", to: "/topology/impact" },
  { label: "Dependencies", to: "/topology/relationships" },
];

export const toCanvas = (n: TopoNode, mark?: CanvasNode["mark"]): CanvasNode => ({
  key: n.key,
  name: n.name,
  sub: n.sub,
  kind: n.kind,
  state: n.state,
  evidence: n.evidence,
  issues: n.issues.length,
  mark,
  to: n.to,
  facts: n.facts,
  lastEvidence: n.lastEvidence,
  checks: n.checks.length,
});

// The customer a view is about: the link, then the global scope, then the only customer there is.
export function useCustomer(): [string | null, (id: string) => void] {
  const [params, setParams] = useSearchParams();
  const { scope } = useScope();
  const { rows } = usePortfolio();
  const id =
    customerParam(params) ?? scope ?? (rows?.length === 1 ? rows[0]!.id : null);
  const set = (next: string) => {
    params.set("customer", next);
    params.delete("node");
    params.delete("issue");
    setParams(params, { replace: true });
  };
  return [id, set];
}

export function CustomerSelect({
  id,
  onChange,
}: {
  id: string | null;
  onChange: (id: string) => void;
}) {
  const { rows } = usePortfolio();
  return (
    <select
      aria-label="Customer"
      value={id ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" disabled>
        Choose a customer
      </option>
      {rows?.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function NeedCustomer({ onPick }: { onPick: (id: string) => void }) {
  const { rows } = usePortfolio();
  return rows?.length === 0 ? (
    <Panel>
      <p className="muted small">
        No customers yet. <Link to="/connections">Register a customer</Link> and
        connect its Splunk.
      </p>
    </Panel>
  ) : (
    <Panel title="Choose a customer" sub="This view shows one customer at a time.">
      <CustomerSelect id={null} onChange={onPick} />
    </Panel>
  );
}

// `nodes` (optional) lets a source → Splunk hop carry its delivery state, taken from the source's own checks.
export function linkLabels(links: TopoLink[], v: Vocabulary | null, nodes?: TopoNode[]): CanvasLink[] {
  const byKey = new Map((nodes ?? []).map((n) => [n.key, n]));
  return links.map((l) => ({
    key: l.key,
    from: l.from,
    to: l.to,
    label: l.relation === "received_by" ? "logs arrive in" : l.relation === "stored_on" ? "stored on" : relationLabel(v, l.relation),
    evidence: l.evidence,
    logical: LOGICAL.has(l.relation),
    state: hopState(l.relation, byKey.get(l.from)) ?? undefined,
    note: l.note,
  }));
}

// Search and filter dim what doesn't match, so the shape of the environment stays visible.
function useFinder(nodes: TopoNode[]) {
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const [problems, setProblems] = useState(false);
  const fits = (n: TopoNode) =>
    matches(n, term) &&
    (!kind || n.kind === kind) &&
    (!problems || n.issues.length > 0 || n.state === "broken" || n.state === "degraded");
  const active = !!term.trim() || !!kind || problems;
  const kinds = [...new Set(nodes.map((n) => n.kind))].sort();
  const first = active ? (nodes.find(fits)?.key ?? null) : null;
  const bar: ReactNode = (
    <>
      <input
        type="search"
        placeholder="Search this diagram"
        aria-label="Search this diagram"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      <select aria-label="Resource type" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="">All types</option>
        {kinds.map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k] ?? k}
          </option>
        ))}
      </select>
      <label className="small row" style={{ gap: 6 }}>
        <input type="checkbox" checked={problems} onChange={(e) => setProblems(e.target.checked)} />
        Problems only
      </label>
    </>
  );
  return { fits, active, first, bar };
}

// Link two resources by clicking one, then the other. Groups have no identity of their own, so they can't be linked.
function useConnect(customerId: string | null, reload: () => void) {
  const [from, setFrom] = useState<string | null>(null);
  const [relation, setRelation] = useState("sends_to");
  const [err, setErr] = useState<unknown>(null);
  const tryLink = (key: string | null) => {
    if (!from || !key || key === from) return false;
    if (key.startsWith("group:")) {
      setErr(new Error("Show all hosts first, then link a specific host."));
      return true;
    }
    setErr(null);
    api
      .post("/topology/links", { customerId, from, to: key, relation })
      .then(() => {
        setFrom(null);
        reload();
      })
      .catch(setErr);
    return true;
  };
  const controls = (v: Vocabulary) =>
    from && (
      <>
        <select aria-label="Relationship" value={relation} onChange={(e) => setRelation(e.target.value)}>
          {v.relations.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-sm" onClick={() => setFrom(null)}>
          Cancel link
        </button>
      </>
    );
  const toggle = (key: string) => setFrom(from === key ? null : key);
  return { from, err, tryLink, controls, toggle };
}

export function useDraft(
  view: string,
  nodes: Array<Pick<TopoNode, "key" | "kind">>,
  graph: Graph | null,
  fleet: boolean,
  reload: () => void,
  // With links, boxes nobody placed get ELK's automatic layout (topology/elk.ts); without, the simple columns.
  links?: Array<{ from: string; to: string; relation?: string }>,
) {
  const [moved, setMoved] = useState<Map<string, Point>>(new Map());
  const [err, setErr] = useState<unknown>(null);
  const [auto, setAuto] = useState<Map<string, Point> | null>(null);
  useEffect(() => setMoved(new Map()), [view]);
  const shapeKey = `${nodes.map((n) => n.key).join("|")}#${(links ?? []).map((l) => `${l.from}>${l.to}:${l.relation ?? ""}`).join("|")}`;
  useEffect(() => {
    if (!links) return;
    let alive = true;
    elkLayout(nodes, links)
      .then((p) => alive && setAuto(p))
      .catch(() => alive && setAuto(null)); // the simple columns stay
    return () => {
      alive = false;
    };
  }, [shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const positions = useMemo(() => {
    const pos = placed(nodes, graph?.layout ?? [], fleet);
    const saved = new Set((graph?.layout ?? []).map((l) => l.node_key));
    if (auto) for (const [k, p] of auto) if (pos.has(k) && !saved.has(k)) pos.set(k, p);
    for (const [k, p] of moved) if (pos.has(k)) pos.set(k, p);
    return pos;
  }, [nodes, graph, moved, fleet, auto]);
  const move = (key: string, p: Point) =>
    setMoved((m) => new Map(m).set(key, p));
  const save = async () => {
    setErr(null);
    try {
      await api.put(`/topology/layout/${view}`, {
        positions: [...moved].map(([key, p]) => ({ key, ...p })),
      });
      setMoved(new Map());
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const reset = async () => {
    if (!window.confirm("Forget the saved positions in this diagram?")) return;
    setErr(null);
    try {
      await api.del(`/topology/layout/${view}`);
      setMoved(new Map());
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  return { positions, move, save, reset, dirty: moved.size > 0, err, laidOut: !!auto };
}

function LayoutButtons({
  dirty,
  save,
  reset,
  saved,
}: {
  dirty: boolean;
  save: () => void;
  reset: () => void;
  saved: boolean;
}) {
  const canEdit = useCanEdit();
  if (!canEdit) return null;
  return (
    <>
      <button type="button" className="btn btn-sm btn-primary" disabled={!dirty} onClick={save}>
        Save layout
      </button>
      {saved && (
        <button type="button" className="btn btn-sm" onClick={reset}>
          Reset layout
        </button>
      )}
    </>
  );
}

export function FleetTopology() {
  const { data, error, reload } = useLoad(() => api.get<Graph>("/topology/fleet"));
  const vocabulary = useLoad(loadVocabulary).data;
  const nodes = useMemo(() => data?.nodes ?? [], [data]);
  const finder = useFinder(nodes);
  const draft = useDraft("fleet", nodes, data, true, reload);
  const canEdit = useCanEdit();
  const connect = useConnect(null, reload);
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const pick = (key: string | null) => {
    if (!connect.tryLink(key)) setSel(key);
  };
  const node = nodes.find((n) => n.key === sel);
  const customers = nodes.filter((n) => n.kind === "customer");
  const splunks = nodes.filter((n) => n.kind === "splunk");
  return (
    <>
      <Topbar crumbs={["Topology & Dependencies", "Fleet"]} tabs={TOPOLOGY_TABS} />
      <h1 className="tp-title">Every monitored environment</h1>
      <ErrorNote error={error ?? draft.err ?? connect.err} />
      {!data && !error && <Loading />}
      {data && (
        <>
          {customers.length === 0 ? (
            <Panel>
              <p className="muted small">
                No environments yet. <Link to="/connections">Register a customer</Link>{" "}
                and connect its Splunk. Nothing is drawn until OpsX has seen it.
              </p>
            </Panel>
          ) : (
            <div className="tp-layout">
              <div className="tp-stage">
                <div className="tp-toolbar">
                    {finder.bar}
                    {vocabulary && connect.controls(vocabulary)}
                    {canEdit && (
                      <button type="button" className="btn btn-sm" onClick={() => { setAdding(true); setSel(null); }}>
                        Add shared component
                      </button>
                    )}
                    <LayoutButtons
                      dirty={draft.dirty}
                      save={draft.save}
                      reset={draft.reset}
                      saved={!!data.layout.length}
                    />
                </div>
                <Canvas
                  label="Fleet topology of customers, Splunk environments, indexes and OpsX"
                  nodes={nodes.map((n) =>
                    toCanvas(n, finder.active && !finder.fits(n) ? "dim" : undefined),
                  )}
                  links={linkLabels(data.links, vocabulary)}
                  positions={draft.positions}
                  selected={sel}
                  onSelect={pick}
                  onMove={canEdit ? draft.move : undefined}
                  center={finder.first}
                  fill
                />
                <CanvasLegend />
              </div>
              {(adding || node) && (
              <Inspector
                title={adding ? "Add a shared component" : (node?.name ?? "")}
                onClose={() => { setAdding(false); setSel(null); }}
              >
                {adding && vocabulary ? (
                  <NodeForm
                    customerId={null}
                    vocabulary={vocabulary}
                    onCancel={() => setAdding(false)}
                    onDone={() => {
                      setAdding(false);
                      reload();
                    }}
                  />
                ) : node ? (
                  <>
                    <NodePanel
                      node={node}
                      graph={data}
                      vocabulary={vocabulary}
                      customerId={node.customerId}
                      onSelect={setSel}
                      onChanged={reload}
                      connecting={connect.from === node.key}
                      onConnect={() => connect.toggle(node.key)}
                    />
                    {node.customerId && (
                      <Link className="btn btn-sm" to={`/topology/architecture?customer=${node.customerId}`}>
                        Open customer architecture
                      </Link>
                    )}
                  </>
                ) : null}
              </Inspector>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}

// The main editable diagram. Also embedded in the customer workspace, so there is one architecture per customer.
export function ArchitectureView({
  customerId,
  embedded,
}: {
  customerId: string;
  embedded?: boolean;
}) {
  const { data, error, reload } = useLoad(
    () => api.get<Graph>(`/topology/customers/${customerId}`),
    [customerId],
  );
  const vocabulary = useLoad(loadVocabulary).data;
  const canEdit = useCanEdit();
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [params] = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get("node"));
  const connect = useConnect(customerId, reload);
  const view = useMemo(
    () => (data ? architectureView(data, expanded) : { nodes: [], links: [] }),
    [data, expanded],
  );
  const finder = useFinder(view.nodes);
  const draft = useDraft(customerId, view.nodes, data, false, reload);
  const hosts = data?.nodes.filter((n) => n.kind === "host").length ?? 0;
  const node = view.nodes.find((n) => n.key === sel) ?? data?.nodes.find((n) => n.key === sel);

  const pick = (key: string | null) => {
    if (!connect.tryLink(key)) setSel(key);
  };
  const [mode, setMode] = useState<"architecture" | "impact">("architecture");
  // Same diagram, same positions: impact only changes how boxes are marked.
  const target = mode === "impact" && sel && !sel.startsWith("group:") ? sel : null;
  const impact = useLoad(
    () =>
      target
        ? api.get<{ entries: ImpactEntry[] }>(`/topology/customers/${customerId}/impact?node=${encodeURIComponent(target)}`)
        : Promise.resolve(null),
    [customerId, target],
  );
  const marks = useMemo(() => {
    if (mode !== "impact" || !impact.data) return null;
    const m = new Map<string, CanvasNode["mark"]>();
    for (const e of impact.data.entries) m.set(e.key, e.class);
    return m;
  }, [mode, impact.data]);
  const countOf = (c: ImpactEntry["class"]) => impact.data?.entries.filter((e) => e.class === c).length ?? 0;
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const hasSplunk = data.nodes.some((n) => n.kind === "splunk");
  return (
    <div className="tp-layout">
      <div className="tp-stage">
        <div className="tp-toolbar">
            {finder.bar}
            <span className="ds-quick" role="group" aria-label="Diagram mode">
              {(["architecture", "impact"] as const).map((m) => (
                <button key={m} type="button" className={mode === m ? "on" : undefined} aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {m === "architecture" ? "Architecture" : "Impact"}
                </button>
              ))}
            </span>
            {hosts > 0 && hosts <= EXPAND_MAX && (
              <label className="small row" style={{ gap: 6 }}>
                <input type="checkbox" checked={expanded} onChange={(e) => setExpanded(e.target.checked)} />
                Show all hosts
              </label>
            )}
            {vocabulary && connect.controls(vocabulary)}
            {canEdit && (
              <button type="button" className="btn btn-sm" onClick={() => { setAdding(true); setSel(null); }}>
                Add component
              </button>
            )}
            <LayoutButtons
              dirty={draft.dirty}
              save={draft.save}
              reset={draft.reset}
              saved={!!data.layout.length}
            />
        </div>
        {connect.from && (
          <p className="tp-status">Linking from {data.nodes.find((n) => n.key === connect.from)?.name}. Click the other end.</p>
        )}
        {mode === "impact" && (
          <p className="tp-status">
            {!sel
              ? "Select a resource to see what a failure there could reach."
              : !impact.data
                ? "Reading…"
                : `Confirmed ${countOf("confirmed")} · may be affected ${countOf("possible")} · evidence says fine ${countOf("clear")}. Known links only, never proof of cause.`}
          </p>
        )}
        <ErrorNote error={draft.err ?? connect.err} />
        {!hasSplunk && (
          <p className="muted small" style={{ padding: "8px 14px", margin: 0 }}>
            No Splunk connection for this customer yet. You can still record the
            planned path.
          </p>
        )}
        <Canvas
          label="Customer architecture diagram"
          nodes={view.nodes.map((n) =>
            toCanvas(
              n,
              marks ? (n.key === sel ? "start" : (marks.get(n.key) ?? "dim")) : finder.active && !finder.fits(n) ? "dim" : undefined,
            ),
          )}
          links={linkLabels(view.links, vocabulary)}
          positions={draft.positions}
          selected={sel}
          onSelect={pick}
          onMove={canEdit ? draft.move : undefined}
          center={finder.first}
          fill={!embedded}
          height={embedded ? 520 : undefined}
        />
        <CanvasLegend />
      </div>
      {(adding || node) && (
      <Inspector
        title={adding ? "Add a component" : (node?.name ?? "")}
        onClose={() => { setAdding(false); setSel(null); }}
      >
        {adding && vocabulary ? (
          <NodeForm
            customerId={customerId}
            vocabulary={vocabulary}
            onCancel={() => setAdding(false)}
            onDone={() => {
              setAdding(false);
              reload();
            }}
          />
        ) : node ? (
          <NodePanel
            node={node}
            graph={data}
            vocabulary={vocabulary}
            customerId={customerId}
            onSelect={setSel}
            onChanged={reload}
            connecting={connect.from === node.key}
            onConnect={() => connect.toggle(node.key)}
          />
        ) : null}
      </Inspector>
      )}
    </div>
  );
}

export function CustomerArchitecture() {
  const [id, set] = useCustomer();
  return (
    <>
      <Topbar crumbs={["Topology & Dependencies", "Architecture"]} tabs={TOPOLOGY_TABS} />
      <div className="tp-titlebar">
        <h1 className="tp-title">How is this environment connected?</h1>
        {id && <CustomerSelect id={id} onChange={set} />}
      </div>
      <Hint id="topology">
        Add what Splunk can't see, then select a box and choose Connect to draw the real path. Discovered resources stay separate from what people record.
      </Hint>
      {id ? <ArchitectureView key={id} customerId={id} /> : <NeedCustomer onPick={set} />}
    </>
  );
}

const RESOURCE_CAP = 150;
const NEIGHBOUR_CAP = 24;

export function ResourceRelationships() {
  const [id, set] = useCustomer();
  const [params, setParams] = useSearchParams();
  const { data, error } = useLoad(
    () => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)),
    [id],
  );
  const vocabulary = useLoad(loadVocabulary).data;
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const key = params.get("node");
  const select = (next: string | null) => {
    if (!next) return;
    params.set("node", next);
    setParams(params, { replace: true });
  };
  const nodes = useMemo(
    () => (data?.nodes ?? []).filter((n) => n.kind !== "customer" && n.kind !== "opsx"),
    [data],
  );
  const filtered = nodes.filter((n) => matches(n, term) && (!kind || n.kind === kind));
  const node = nodes.find((n) => n.key === key) ?? null;
  const links = useMemo(
    () => (data && key ? data.links.filter((l) => l.from === key || l.to === key) : []),
    [data, key],
  );
  const ego = useMemo(() => {
    if (!data || !node) return null;
    const incoming = links.filter((l) => l.to === key).slice(0, NEIGHBOUR_CAP);
    const outgoing = links.filter((l) => l.from === key).slice(0, NEIGHBOUR_CAP);
    const byKey = new Map(data.nodes.map((n) => [n.key, n]));
    const pos = new Map<string, Point>([[node.key, { x: 280, y: 0 }]]);
    const lay = (list: TopoLink[], x: number, end: "from" | "to") =>
      list.forEach((l, i) => {
        if (!pos.has(l[end]))
          pos.set(l[end], { x, y: (i - (list.length - 1) / 2) * 76 });
      });
    lay(incoming, 0, "from");
    lay(outgoing, 560, "to");
    const shown = [...incoming, ...outgoing];
    return {
      pos,
      links: shown,
      nodes: [...pos.keys()].map((k) => byKey.get(k)).filter((n): n is TopoNode => !!n),
    };
  }, [data, node, links, key]);
  const byRelation = useMemo(() => {
    const groups = new Map<string, TopoLink[]>();
    for (const l of links) groups.set(l.relation, [...(groups.get(l.relation) ?? []), l]);
    return [...groups];
  }, [links]);
  const name = (k: string) => data?.nodes.find((n) => n.key === k)?.name ?? k;
  return (
    <>
      <Topbar crumbs={["Topology & Dependencies", "Dependencies"]} tabs={TOPOLOGY_TABS} />
      <Heading
        title="Dependencies"
        sub="What relies on a resource, and what it relies on. Choose one on the left."
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Loading />}
      {data && (
        <div className="tp-layout tp-layout-list">
          <Panel title="Resources" sub={`${filtered.length} of ${nodes.length}`}>
            <div className="tp-toolbar">
              <input
                type="search"
                placeholder="Search resources"
                aria-label="Search resources"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                style={{ width: "100%" }}
              />
              <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: "100%" }}>
                <option value="">All types</option>
                {[...new Set(nodes.map((n) => n.kind))].sort().map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k] ?? k}
                  </option>
                ))}
              </select>
            </div>
            <div className="tp-list">
              {filtered.slice(0, RESOURCE_CAP).map((n) => (
                <button
                  key={n.key}
                  type="button"
                  className={n.key === key ? "on" : undefined}
                  onClick={() => select(n.key)}
                >
                  <span style={{ overflowWrap: "anywhere" }}>{n.name}</span>
                  <span className="muted small">{KIND_LABEL[n.kind] ?? n.kind}</span>
                </button>
              ))}
              {filtered.length > RESOURCE_CAP && (
                <p className="muted small">
                  Showing the first {RESOURCE_CAP}. Search to narrow the list.
                </p>
              )}
              {filtered.length === 0 && <p className="muted small">Nothing matches.</p>}
            </div>
          </Panel>
          <div className="stack">
            {node && ego ? (
              <>
                <Panel title={node.name} sub={`${KIND_LABEL[node.kind] ?? node.kind} · ${links.length} relationships`} flush>
                  <Canvas
                    label={`Relationships of ${node.name}`}
                    nodes={ego.nodes.map((n) => toCanvas(n, n.key === key ? "start" : undefined))}
                    links={linkLabels(ego.links, vocabulary).map((l) => ({ ...l, hot: true }))}
                    positions={ego.pos}
                    selected={null}
                    onSelect={select}
                    height={420}
                  />
                  <CanvasLegend />
                </Panel>
                <div className="cx-grid2">
                  <Panel title="Evidence">
                    <NodePanel
                      node={node}
                      graph={data}
                      vocabulary={vocabulary}
                      customerId={id}
                      onSelect={select}
                    />
                  </Panel>
                  <Panel title="By relationship type">
                    {byRelation.length === 0 && <p className="muted small">No relationships recorded.</p>}
                    {byRelation.map(([relation, list]) => (
                      <div key={relation}>
                        <h3 className="tp-h">
                          {relationLabel(vocabulary, relation)} ({list.length})
                        </h3>
                        {list.slice(0, 10).map((l) => (
                          <div key={l.key} className="tp-row small">
                            <button type="button" className="tp-linkbtn" onClick={() => select(l.from === key ? l.to : l.from)}>
                              {name(l.from === key ? l.to : l.from)}
                            </button>
                            <span className="muted">{l.evidence === "configured" ? "recorded" : "discovered"}</span>
                          </div>
                        ))}
                        {list.length > 10 && <p className="muted small">{list.length - 10} more.</p>}
                      </div>
                    ))}
                  </Panel>
                </div>
              </>
            ) : (
              <Panel>
                <p className="muted small">Choose a resource on the left.</p>
              </Panel>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export const CLASS_WORD = {
  confirmed: "Confirmed problem",
  possible: "May be affected",
  clear: "Evidence says fine",
} as const;

// Hosts and log types can run to thousands, so unless they have a confirmed problem they fold into one count per class.
export function impactDrawing(graph: Graph, start: string, entries: ImpactEntry[]) {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]));
  const source = (e: ImpactEntry) => ["host", "logtype"].includes(nodes.get(e.key)?.kind ?? "");
  const drawn = entries.filter((e) => !source(e) || e.class === "confirmed").slice(0, 60);
  const folded = entries.filter((e) => !drawn.includes(e));
  const cls = new Map(drawn.map((e) => [e.key, e.class]));
  const items: CanvasNode[] = [];
  const startNode = nodes.get(start);
  if (startNode) items.push(toCanvas(startNode, "start"));
  for (const e of drawn) {
    const n = nodes.get(e.key);
    if (n) items.push(toCanvas(n, cls.get(e.key)));
  }
  const links: CanvasLink[] = [];
  for (const c of ["possible", "clear"] as const) {
    const count = folded.filter((e) => e.class === c).length;
    if (!count) continue;
    const key = `fold:${c}`;
    items.push({
      key,
      name: `${count} source${count === 1 ? "" : "s"}`,
      sub: CLASS_WORD[c],
      kind: "group",
      state: c === "clear" ? "healthy" : "unknown",
      evidence: "observed",
      mark: c,
    });
    links.push({ key, from: key, to: start, label: "behind this", evidence: "observed" });
  }
  const here = new Set(items.map((i) => i.key));
  for (const l of graph.links)
    if (here.has(l.from) && here.has(l.to) && l.relation !== "observed_by")
      links.push({ key: l.key, from: l.from, to: l.to, label: l.relation.replace("_", " "), evidence: l.evidence, hot: true });
  const positions = autoLayout(items);
  return { items, links, positions, folded };
}

// What a problem could reach. Used here and inside an investigation.
export function ImpactPanel({
  customerId,
  issue,
  node,
  compact,
}: {
  customerId: string;
  issue?: string | null;
  node?: string | null;
  compact?: boolean;
}) {
  const graph = useLoad(() => api.get<Graph>(`/topology/customers/${customerId}`), [customerId]);
  const qs = issue ? `issue=${issue}` : node ? `node=${encodeURIComponent(node)}` : "";
  const impact = useLoad(
    () =>
      qs
        ? api.get<{ start: string | null; entries: ImpactEntry[] }>(
            `/topology/customers/${customerId}/impact?${qs}`,
          )
        : Promise.resolve(null),
    [customerId, qs],
  );
  const [sel, setSel] = useState<string | null>(null);
  const start = impact.data?.start ?? null;
  const entries = useMemo(() => impact.data?.entries ?? [], [impact.data]);
  const drawing = useMemo(
    () => (graph.data && start ? impactDrawing(graph.data, start, entries) : null),
    [graph.data, start, entries],
  );
  if (graph.error || impact.error) return <ErrorNote error={graph.error ?? impact.error} />;
  if (!graph.data || (qs && !impact.data)) return <Loading />;
  if (!qs) return null;
  if (!start || !drawing)
    return (
      <Panel>
        <p className="muted small"><Explain>{"This problem isn't tied to a resource on the topology yet, so OpsX can't show what it could reach."}</Explain></p>
      </Panel>
    );
  const startNode = graph.data.nodes.find((n) => n.key === start);
  const failing = startNode && (startNode.issues.length > 0 || startNode.state === "broken" || startNode.state === "degraded");
  const count = (c: ImpactEntry["class"]) => entries.filter((e) => e.class === c).length;
  const named = sel ? graph.data.nodes.find((n) => n.key === sel) : null;
  return (
    <Panel
      title={`${failing ? "Impact of" : "What if this failed:"} ${startNode?.name ?? ""}`}
      sub="Follows known links only. A nearby problem isn't proof this resource caused it."
      flush
    >
      <div className="cx-metrics" style={{ padding: 12 }}>
        <Metric label={CLASS_WORD.confirmed} value={count("confirmed")} note="Its own evidence shows a problem" state={count("confirmed") ? "broken" : undefined} />
        <Metric label={CLASS_WORD.possible} value={count("possible")} note="Linked, no current evidence" />
        <Metric label={CLASS_WORD.clear} value={count("clear")} note="Linked, fresh healthy check" state={count("clear") ? "healthy" : undefined} />
      </div>
      <Canvas
        label="Impact diagram"
        nodes={drawing.items}
        links={drawing.links}
        positions={drawing.positions}
        selected={sel}
        onSelect={setSel}
        height={compact ? 340 : 480}
      />
      <div className="tp-legend small muted">
        <span>Thick teal: selected start</span>
        <span>Red: confirmed problem</span>
        <span>Amber dashed: may be affected</span>
        <span>Green: evidence says fine</span>
      </div>
      {named && !compact && (
        <div className="cx-body">
          <NodePanel node={named} graph={graph.data} vocabulary={null} customerId={customerId} onSelect={setSel} />
        </div>
      )}
      {compact && (
        <div className="cx-body">
          <Link className="small" to={`/topology/impact?customer=${customerId}&${qs}`}>
            Open in Impact View →
          </Link>
        </div>
      )}
    </Panel>
  );
}

export function ImpactView() {
  const [id, set] = useCustomer();
  const [params, setParams] = useSearchParams();
  const { data, error } = useLoad(
    () => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)),
    [id],
  );
  const issue = params.get("issue");
  const node = params.get("node");
  const problems = useMemo(
    () =>
      (data?.nodes ?? [])
        .filter((n) => n.kind !== "customer")
        .flatMap((n) => n.issues.map((i) => ({ ...i, resource: n.name }))),
    [data],
  );
  const choose = (value: string) => {
    params.delete("node");
    params.delete("issue");
    if (value) params.set("issue", value);
    setParams(params, { replace: true });
  };
  return (
    <>
      <Topbar crumbs={["Topology & Dependencies", "Impact"]} tabs={TOPOLOGY_TABS} />
      <Heading
        title="Impact View"
        sub="Which resources have a confirmed problem, and which may be affected. A suspected dependency failure is never shown as the root cause."
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Loading />}
      {data && id && (
        <>
          <Panel title="Start from an open problem" sub="Or use Impact on any resource to ask what would happen if it failed.">
            {problems.length ? (
              <select aria-label="Open problem" value={issue ?? ""} onChange={(e) => choose(e.target.value)}>
                <option value="">Choose a problem</option>
                {problems.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} · {p.resource}
                  </option>
                ))}
              </select>
            ) : (
              <p className="muted small" style={{ margin: 0 }}>
                No open problems for this customer. Choose a resource in{" "}
                <Link to={`/topology/relationships?customer=${id}`}>Resource Relationships</Link>{" "}
                to ask what would happen if it failed.
              </p>
            )}
          </Panel>
          {(issue || node) && <ImpactPanel customerId={id} issue={issue} node={node} />}
        </>
      )}
    </>
  );
}

export function CustomerTopologyTab({ customerId }: { customerId: string }) {
  return (
    <TopbarOff.Provider value>
      <ArchitectureView customerId={customerId} embedded />
    </TopbarOff.Provider>
  );
}


// Telemetry flow: which sources' logs end up in which index and Splunk. Logical, from Splunk's own data.
export function TelemetryFlow() {
  const [id, set] = useCustomer();
  const { data, error } = useLoad(() => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)), [id]);
  const vocabulary = useLoad(loadVocabulary).data;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const view = useMemo(() => (data ? flowView(data, open) : { nodes: [], links: [] }), [data, open]);
  const finder = useFinder(view.nodes);
  const positions = useMemo(() => autoLayout(view.nodes, false, true), [view.nodes]);
  const node = view.nodes.find((n) => n.key === sel) ?? data?.nodes.find((n) => n.key === sel);
  const pick = (key: string | null) => {
    if (key?.startsWith("group:")) {
      setOpen(new Set(open).add(key.slice(6)));
      setSel(null);
      return;
    }
    setSel(key);
  };
  return (
    <>
      <Topbar crumbs={["Topology & Dependencies", "Telemetry Flow"]} tabs={TOPOLOGY_TABS} />
      <div className="tp-titlebar">
        <h1 className="tp-title">Which sources' logs are stored where?</h1>
        {id && <CustomerSelect id={id} onChange={set} />}
      </div>
      <p className="tp-status">
        A logical view from Splunk's own data. It isn't a network path. Recorded paths are in Architecture. Select a group to show its hosts.
      </p>
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Loading />}
      {data && (
        <div className="tp-layout">
          <div className="tp-stage">
            <div className="tp-toolbar">
              {finder.bar}
              {open.size > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => setOpen(new Set())}>
                  Fold all hosts
                </button>
              )}
            </div>
            <Canvas
              label="Telemetry flow: hosts, indexes and Splunk"
              nodes={view.nodes.map((n) => toCanvas(n, finder.active && !finder.fits(n) ? "dim" : undefined))}
              links={linkLabels(view.links, vocabulary)}
              positions={positions}
              selected={sel}
              onSelect={pick}
              center={finder.first}
              fill
            />
            <CanvasLegend />
          </div>
          {node && (
            <Inspector title={node.name} onClose={() => setSel(null)}>
              <NodePanel node={node} graph={data} vocabulary={vocabulary} customerId={id} onSelect={setSel} />
            </Inspector>
          )}
        </div>
      )}
    </>
  );
}
