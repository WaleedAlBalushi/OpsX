import { capAll } from "../report/source";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Link2, Plus, RotateCcw, Save, X } from "lucide-react";
import { api } from "../../api";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { customerParam } from "../../scope-url";
import { useLoad } from "../../ui";
import { Canvas, type CanvasNode } from "../../topology/Canvas";
import { useElk } from "../../topology/elk";
import { useCanEdit } from "../../topology/NodePanel";
import { MapLegend, NodeFormV3 as NodeForm, NodePanelV3 as NodePanel } from "../topology-panel";
import {
  architectureView,
  autoLayout,
  EXPAND_MAX,
  flowView,
  KIND_LABEL,
  loadVocabulary,
  matches,
  relationLabel,
  type Graph,
  type ImpactEntry,
  type Point,
  type TopoLink,
  type TopoNode,
  type Vocabulary,
} from "../../topology/model";
import { CLASS_WORD, impactDrawing, linkLabels, toCanvas, useDraft } from "../../pages/Topology";
import { AwsTopologyView } from "../../pages/AwsTopology";
import type { Account } from "../../pages/AwsOperations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SidePanel } from "../panel";
import { EmptyNote, ErrorBlock, Kpi, LoadingBlock, PageHeader, Section, V3Page, KpiStrip, ViewTabs } from "../page";

// Infrastructure & Cloud · Topology (V3). One graph from /api/topology for every view, so the fleet, a customer's
// architecture, telemetry flow, impact and dependencies never disagree. The canvas (topology/Canvas.tsx) gives hover
// cards, lit paths, zoom, pan and fit. Only recorded or discovered links are drawn; a link never gets a health colour.
// Writes (engineers and up, audited): add a component, link two resources, save or reset a layout.

function TopologyFrame({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <V3Page className="max-w-none">
      <PageHeader title={title} sub={sub} actions={actions} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

// The customer a view is about: the link, then the header's customer, then the only customer there is.
function useCustomer(): [string | null, (id: string) => void] {
  const [params, setParams] = useSearchParams();
  const { scope } = useScope();
  const { rows } = usePortfolio();
  const id = customerParam(params) ?? scope ?? (rows?.length === 1 ? rows[0]!.id : null);
  const set = (next: string) => {
    params.set("customer", next);
    params.delete("node");
    params.delete("issue");
    setParams(params, { replace: true });
  };
  return [id, set];
}

function CustomerSelect({ id, onChange }: { id: string | null; onChange: (id: string) => void }) {
  const { rows } = usePortfolio();
  return (
    <select aria-label="Customer" value={id ?? ""} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
      <option value="" disabled>Choose a customer</option>
      {rows?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

function NeedCustomer({ onPick }: { onPick: (id: string) => void }) {
  const { rows } = usePortfolio();
  return rows?.length === 0 ? (
    <EmptyNote title="No customers yet" action={<Button asChild size="sm"><Link to="/connections">Register a customer</Link></Button>}>
      Register a customer and connect its Splunk. Nothing is drawn until OpsX has seen it.
    </EmptyNote>
  ) : (
    <Section title="Choose a customer" description="This view shows one customer at a time.">
      <CustomerSelect id={null} onChange={onPick} />
    </Section>
  );
}

// Search and filter dim what doesn't match, so the shape of the environment stays visible.
function useFinder(nodes: TopoNode[]) {
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const [problems, setProblems] = useState(false);
  const fits = (n: TopoNode) => matches(n, term) && (!kind || n.kind === kind) && (!problems || n.issues.length > 0 || n.state === "broken" || n.state === "degraded");
  const active = !!term.trim() || !!kind || problems;
  const kinds = [...new Set(nodes.map((n) => n.kind))].sort();
  const first = active ? (nodes.find(fits)?.key ?? null) : null;
  const shown = active ? nodes.filter(fits).length : null;
  const bar = (
    <>
      <Input type="search" placeholder="Search this diagram" aria-label="Search this diagram" className="h-8 w-52" value={term} onChange={(e) => setTerm(e.target.value)} />
      <select aria-label="Resource type" value={kind} onChange={(e) => setKind(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
        <option value="">All types</option>
        {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
      </select>
      <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <input type="checkbox" className="size-4 accent-(--primary)" checked={problems} onChange={(e) => setProblems(e.target.checked)} />
        Problems only
      </label>
      {shown !== null && <span className="text-xs text-muted-foreground tabular-nums">{shown} match{shown === 1 ? "" : "es"}</span>}
    </>
  );
  return { fits, active, first, bar };
}

// Link two resources: Connect on the first, then select the other. Groups have no identity of their own.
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
  const controls = (v: Vocabulary | null) =>
    from &&
    v && (
      <span className="flex items-center gap-2">
        <select aria-label="Relationship" value={relation} onChange={(e) => setRelation(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
          {v.relations.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={() => setFrom(null)}>Cancel link</Button>
      </span>
    );
  return { from, err, tryLink, controls, toggle: (key: string) => setFrom(from === key ? null : key) };
}

function LayoutButtons({ dirty, save, reset, saved }: { dirty: boolean; save: () => void; reset: () => void; saved: boolean }) {
  if (!useCanEdit()) return null;
  return (
    <>
      <Button size="sm" disabled={!dirty} onClick={save}><Save /> Save layout</Button>
      {saved && <Button size="sm" variant="outline" onClick={reset}><RotateCcw /> Reset layout</Button>}
    </>
  );
}

// The selected resource, beside the diagram on a wide screen; on a narrower one (half-screen, laptop) in the side
// panel over the map, so the detail never drops below the diagram out of sight. Its detail is the existing panel.
function useWide() {
  const q = "(min-width: 1280px)";
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

function Inspector({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const wide = useWide();
  if (!wide)
    return (
      <SidePanel open onClose={onClose} title={title} report={{ title: typeof title === "string" ? title : "Resource", kind: "Map: one resource", filters: [] }}>
        {children}
      </SidePanel>
    );
  return (
    <aside aria-label="Selected resource" className="v3-fade flex max-h-[calc(100vh-180px)] min-w-0 flex-col overflow-hidden rounded-xl border bg-card xl:sticky xl:top-20">
      <header className="flex items-start gap-2 border-b px-4 py-3">
        <h2 className="min-w-0 flex-1 font-heading text-base font-medium break-words">{title}</h2>
        <Button size="icon" variant="ghost" className="size-7" aria-label="Close" onClick={onClose}><X /></Button>
      </header>
      <div className="overflow-y-auto p-4">{children}</div>
    </aside>
  );
}

function Stage({ toolbar, status, children, aside }: { toolbar: ReactNode; status?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className={cn("grid grid-cols-1 items-start gap-4", aside && "xl:grid-cols-[minmax(0,1fr)_340px]")}>
      <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">{toolbar}</div>
        {status && <div className="border-b px-4 py-2 text-sm text-muted-foreground">{status}</div>}
        <div className="legacy">{children}</div>
      </div>
      {aside}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Fleet

export function FleetPage() {
  const { data, error, reload } = useLoad(() => api.get<Graph>("/topology/fleet"));
  const vocabulary = useLoad(loadVocabulary).data ?? null;
  const nodes = useMemo(() => data?.nodes ?? [], [data]);
  const finder = useFinder(nodes);
  const draft = useDraft("fleet", nodes, data, true, reload, data?.links);
  const canEdit = useCanEdit();
  const connect = useConnect(null, reload);
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const pick = (key: string | null) => {
    if (!connect.tryLink(key)) setSel(key);
  };
  const node = nodes.find((n) => n.key === sel);
  const customers = nodes.filter((n) => n.kind === "customer").length;
  const splunks = nodes.filter((n) => n.kind === "splunk").length;
  const failing = nodes.filter((n) => n.state === "broken" || n.state === "degraded").length;
  return (
    <TopologyFrame title="Every monitored environment" sub="Customers, their Splunk environments, indexes and OpsX, as OpsX has seen them. Hover a box for its health; its path stays lit.">
      <ErrorBlock error={error ?? draft.err ?? connect.err} what="the fleet topology" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && customers === 0 && (
        <EmptyNote title="No environments yet" action={<Button asChild size="sm"><Link to="/connections">Register a customer</Link></Button>}>
          Register a customer and connect its Splunk. Nothing is drawn until OpsX has seen it.
        </EmptyNote>
      )}
      {data && customers > 0 && (
        <>
          <KpiStrip>
            <Kpi label="Customers" value={customers} note="each with its own environment" />
            <Kpi label="Splunk environments" value={splunks} note="connected to OpsX" />
            <Kpi label="Resources with a problem" value={failing} tone={failing ? "warn" : "ok"} note="Degraded or Broken now" />
          </KpiStrip>
          <Stage
            toolbar={
              <>
                {finder.bar}
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {connect.controls(vocabulary)}
                  {canEdit && <Button size="sm" variant="outline" onClick={() => { setAdding(true); setSel(null); }}><Plus /> Shared component</Button>}
                  <LayoutButtons dirty={draft.dirty} save={draft.save} reset={draft.reset} saved={!!data.layout.length} />
                </span>
              </>
            }
            status={connect.from ? `Linking from ${nodes.find((n) => n.key === connect.from)?.name}. Select the other end.` : undefined}
            aside={
              (adding || node) && (
                <Inspector title={adding ? "Add a shared component" : (node?.name ?? "")} onClose={() => { setAdding(false); setSel(null); }}>
                  {adding && vocabulary ? (
                    <NodeForm customerId={null} vocabulary={vocabulary} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />
                  ) : node ? (
                    <>
                      <NodePanel node={node} graph={data} vocabulary={vocabulary} customerId={node.customerId} onSelect={setSel} onChanged={reload} connecting={connect.from === node.key} onConnect={() => connect.toggle(node.key)} />
                      {node.customerId && <Button size="sm" variant="outline" className="mt-3" asChild><Link to={`/topology/architecture?customer=${node.customerId}`}>Open customer architecture</Link></Button>}
                    </>
                  ) : null}
                </Inspector>
              )
            }
          >
            <Canvas
              label="Fleet topology of customers, Splunk environments, indexes and OpsX"
              nodes={nodes.map((n) => toCanvas(n, finder.active && !finder.fits(n) ? "dim" : undefined))}
              links={linkLabels(data.links, vocabulary, data.nodes)}
              positions={draft.positions} fitKey={draft.laidOut ? "auto" : "columns"}
              selected={sel}
              onSelect={pick}
              onMove={canEdit ? draft.move : undefined}
              center={finder.first}
              fill
            />
            <MapLegend />
          </Stage>
        </>
      )}
    </TopologyFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Architecture (also the Customer 360° topology tab)

export function ArchitectureCanvas({ customerId, embedded }: { customerId: string; embedded?: boolean }) {
  const { data, error, reload } = useLoad(() => api.get<Graph>(`/topology/customers/${customerId}`), [customerId]);
  const vocabulary = useLoad(loadVocabulary).data ?? null;
  const canEdit = useCanEdit();
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [params] = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get("node"));
  const connect = useConnect(customerId, reload);
  const view = useMemo(() => (data ? architectureView(data, expanded) : { nodes: [], links: [] }), [data, expanded]);
  const finder = useFinder(view.nodes);
  const draft = useDraft(customerId, view.nodes, data, false, reload, view.links);
  const hosts = data?.nodes.filter((n) => n.kind === "host").length ?? 0;
  const node = view.nodes.find((n) => n.key === sel) ?? data?.nodes.find((n) => n.key === sel);
  const pick = (key: string | null) => {
    if (!connect.tryLink(key)) setSel(key);
  };
  const [mode, setMode] = useState<"architecture" | "impact">("architecture");
  // Same diagram, same positions: impact only changes how boxes are marked.
  const target = mode === "impact" && sel && !sel.startsWith("group:") ? sel : null;
  const impact = useLoad(
    () => (target ? api.get<{ entries: ImpactEntry[] }>(`/topology/customers/${customerId}/impact?node=${encodeURIComponent(target)}`) : Promise.resolve(null)),
    [customerId, target],
  );
  const marks = useMemo(() => {
    if (mode !== "impact" || !impact.data) return null;
    const m = new Map<string, CanvasNode["mark"]>();
    for (const e of impact.data.entries) m.set(e.key, e.class);
    return m;
  }, [mode, impact.data]);
  const countOf = (c: ImpactEntry["class"]) => impact.data?.entries.filter((e) => e.class === c).length ?? 0;
  if (error) return <ErrorBlock error={error} what="this customer's topology" />;
  if (!data) return <LoadingBlock rows={6} />;
  const hasSplunk = data.nodes.some((n) => n.kind === "splunk");
  const status = connect.from
    ? `Linking from ${data.nodes.find((n) => n.key === connect.from)?.name}. Select the other end.`
    : mode === "impact"
      ? !sel
        ? "Select a resource to see what a failure there could reach."
        : !impact.data
          ? "Reading…"
          : `Confirmed ${countOf("confirmed")} · may be affected ${countOf("possible")} · evidence says fine ${countOf("clear")}. Known links only, never proof of cause.`
      : !hasSplunk
        ? "No Splunk connection for this customer yet. You can still record the planned path."
        : undefined;
  return (
    <div className="flex flex-col gap-3">
      <ErrorBlock error={draft.err ?? connect.err} what="the change" />
      <Stage
        toolbar={
          <>
            {finder.bar}
            {/* A what-if on this diagram, not a second Architecture/Impact switch (the layers above are those). */}
            <label className="flex items-center gap-1.5 text-sm text-muted-foreground" title="Select a resource to mark what a failure there could reach">
              <input type="checkbox" className="size-4 accent-(--primary)" checked={mode === "impact"} onChange={(e) => setMode(e.target.checked ? "impact" : "architecture")} />
              What if it fails
            </label>
            {hosts > 0 && hosts <= EXPAND_MAX && (
              <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <input type="checkbox" className="size-4 accent-(--primary)" checked={expanded} onChange={(e) => setExpanded(e.target.checked)} />
                Show all hosts
              </label>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {connect.controls(vocabulary)}
              {canEdit && <Button size="sm" variant="outline" onClick={() => { setAdding(true); setSel(null); }}><Plus /> Component</Button>}
              <LayoutButtons dirty={draft.dirty} save={draft.save} reset={draft.reset} saved={!!data.layout.length} />
            </span>
          </>
        }
        status={status}
        aside={
          (adding || node) && (
            <Inspector title={adding ? "Add a component" : (node?.name ?? "")} onClose={() => { setAdding(false); setSel(null); }}>
              {adding && vocabulary ? (
                <NodeForm customerId={customerId} vocabulary={vocabulary} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />
              ) : node ? (
                <NodePanel node={node} graph={data} vocabulary={vocabulary} customerId={customerId} onSelect={setSel} onChanged={reload} connecting={connect.from === node.key} onConnect={() => connect.toggle(node.key)} />
              ) : null}
            </Inspector>
          )
        }
      >
        <Canvas
          label="Customer architecture diagram"
          nodes={view.nodes.map((n) => toCanvas(n, marks ? (n.key === sel ? "start" : (marks.get(n.key) ?? "dim")) : finder.active && !finder.fits(n) ? "dim" : undefined))}
          links={linkLabels(view.links, vocabulary, view.nodes)}
          positions={draft.positions} fitKey={draft.laidOut ? "auto" : "columns"}
          selected={sel}
          onSelect={pick}
          onMove={canEdit ? draft.move : undefined}
          center={finder.first}
          fill={!embedded}
          height={embedded ? 520 : undefined}
        />
        <MapLegend />
      </Stage>
    </div>
  );
}

export function ArchitecturePage() {
  const [id, set] = useCustomer();
  return (
    <TopologyFrame
      title="How is this environment connected?"
      sub="Add what Splunk can't see, then select a box and choose Connect to draw the real path. Discovered resources stay separate from what people record."
    >
      {id ? <ArchitectureCanvas key={id} customerId={id} /> : <NeedCustomer onPick={set} />}
    </TopologyFrame>
  );
}

export function CustomerTopologyV3({ customerId }: { customerId: string }) {
  return <ArchitectureCanvas customerId={customerId} embedded />;
}

// ---------------------------------------------------------------------------------------------------------------
// Telemetry flow: which sources' logs end up in which index and Splunk. Logical, from Splunk's own data.

export function FlowPage() {
  const [id, set] = useCustomer();
  const { data, error } = useLoad(() => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)), [id]);
  const vocabulary = useLoad(loadVocabulary).data ?? null;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const view = useMemo(() => (data ? flowView(data, open) : { nodes: [], links: [] }), [data, open]);
  const finder = useFinder(view.nodes);
  const columns = useMemo(() => autoLayout(view.nodes, false, true), [view.nodes]);
  const { positions, laidOut } = useElk(view.nodes, view.links, columns);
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
    <TopologyFrame
      title="Which sources' logs are stored where?"
      sub="A logical view from Splunk's own data. It isn't a network path; recorded paths are in Architecture. Select a group to show its hosts."
    >
      <ErrorBlock error={error} what="the telemetry flow" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={6} />}
      {data && (
        <Stage
          toolbar={
            <>
              {finder.bar}
              {open.size > 0 && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setOpen(new Set())}>Fold all hosts</Button>}
            </>
          }
          aside={
            node && (
              <Inspector title={node.name} onClose={() => setSel(null)}>
                <NodePanel node={node} graph={data} vocabulary={vocabulary} customerId={id} onSelect={setSel} />
              </Inspector>
            )
          }
        >
          <Canvas
            label="Telemetry flow: hosts, indexes and Splunk"
            nodes={view.nodes.map((n) => toCanvas(n, finder.active && !finder.fits(n) ? "dim" : undefined))}
            links={linkLabels(view.links, vocabulary, view.nodes)}
            positions={positions} fitKey={laidOut ? "auto" : "columns"}
            selected={sel}
            onSelect={pick}
            center={finder.first}
            fill
          />
          <MapLegend />
        </Stage>
      )}
    </TopologyFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Impact

/** What a problem (or a resource failing) could reach. Also the Impact view of an investigation (`compact`). */
export function ImpactSection({ customerId, issue, node, compact }: { customerId: string; issue: string | null; node: string | null; compact?: boolean }) {
  const graph = useLoad(() => api.get<Graph>(`/topology/customers/${customerId}`), [customerId]);
  const qs = issue ? `issue=${issue}` : node ? `node=${encodeURIComponent(node)}` : "";
  const impact = useLoad(() => (qs ? api.get<{ start: string | null; entries: ImpactEntry[] }>(`/topology/customers/${customerId}/impact?${qs}`) : Promise.resolve(null)), [customerId, qs]);
  const [sel, setSel] = useState<string | null>(null);
  const start = impact.data?.start ?? null;
  const entries = useMemo(() => impact.data?.entries ?? [], [impact.data]);
  const drawing = useMemo(() => (graph.data && start ? impactDrawing(graph.data, start, entries) : null), [graph.data, start, entries]);
  if (graph.error || impact.error) return <ErrorBlock error={graph.error ?? impact.error} what="the impact" />;
  if (!graph.data || (qs && !impact.data)) return <LoadingBlock rows={5} />;
  if (!start || !drawing) return <EmptyNote title="Not on the topology yet">This problem isn't tied to a resource on the topology, so OpsX can't show what it could reach.</EmptyNote>;
  const startNode = graph.data.nodes.find((n) => n.key === start);
  const failing = startNode && (startNode.issues.length > 0 || startNode.state === "broken" || startNode.state === "degraded");
  const count = (c: ImpactEntry["class"]) => entries.filter((e) => e.class === c).length;
  const named = sel ? graph.data.nodes.find((n) => n.key === sel) : null;
  return (
    <>
      <KpiStrip>
        <Kpi label={CLASS_WORD.confirmed} value={count("confirmed")} tone={count("confirmed") ? "bad" : "ok"} note="its own evidence shows a problem" />
        <Kpi label={CLASS_WORD.possible} value={count("possible")} tone={count("possible") ? "warn" : undefined} note="linked, no current evidence" />
        <Kpi label={CLASS_WORD.clear} value={count("clear")} tone={count("clear") ? "ok" : undefined} note="linked, fresh healthy check" />
      </KpiStrip>
      <Stage
        toolbar={
          <span className="text-sm">
            <span className="font-medium">{failing ? "Impact of" : "What if this failed:"} {startNode?.name ?? ""}</span>
            <span className="text-muted-foreground"> · follows known links only; a nearby problem isn't proof this resource caused it</span>
          </span>
        }
        status={
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span><span className="font-medium text-primary">Thick teal</span>: the start</span>
            <span><span className="font-medium text-status-bad">Red</span>: confirmed problem</span>
            <span><span className="font-medium text-status-warn">Amber dashed</span>: may be affected</span>
            <span><span className="font-medium text-status-ok">Green</span>: evidence says fine</span>
          </span>
        }
        aside={
          named && (
            <Inspector title={named.name} onClose={() => setSel(null)}>
              <NodePanel node={named} graph={graph.data} vocabulary={null} customerId={customerId} onSelect={setSel} />
            </Inspector>
          )
        }
      >
        <Canvas label="Impact diagram" nodes={drawing.items} links={drawing.links} positions={drawing.positions} selected={sel} onSelect={setSel} height={compact ? 360 : 480} />
      </Stage>
      {compact && (
        <Link className="self-start text-sm text-primary hover:underline" to={`/topology/impact?customer=${customerId}&${issue ? `issue=${issue}` : `node=${encodeURIComponent(node ?? "")}`}`}>
          Open in Impact view
        </Link>
      )}
    </>
  );
}

export function ImpactPage() {
  const [id, set] = useCustomer();
  const [params, setParams] = useSearchParams();
  const { data, error } = useLoad(() => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)), [id]);
  const issue = params.get("issue");
  const node = params.get("node");
  const problems = useMemo(() => (data?.nodes ?? []).filter((n) => n.kind !== "customer").flatMap((n) => n.issues.map((i) => ({ ...i, resource: n.name }))), [data]);
  const choose = (value: string) => {
    params.delete("node");
    params.delete("issue");
    if (value) params.set("issue", value);
    setParams(params, { replace: true });
  };
  return (
    <TopologyFrame
      title="Impact"
      sub="Which resources have a confirmed problem, and which may be affected. A suspected dependency failure is never shown as the root cause."
    >
      <ErrorBlock error={error} what="the topology" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={4} />}
      {data && id && (
        <>
          <Section title="Start from an open problem" description="Or use Impact on any resource in Architecture to ask what would happen if it failed.">
            {problems.length ? (
              <select aria-label="Open problem" value={issue ?? ""} onChange={(e) => choose(e.target.value)} className="h-9 w-full max-w-xl rounded-md border bg-transparent px-2 text-sm">
                <option value="">Choose a problem</option>
                {problems.map((p) => <option key={p.id} value={p.id}>{p.title}{p.title.includes(p.resource) ? "" : ` · ${p.resource}`}</option>)}
              </select>
            ) : (
              <p className="text-sm text-muted-foreground">
                No open problems for this customer. Choose a resource in <Link className="text-primary hover:underline" to={`/topology/relationships?customer=${id}`}>Dependencies</Link> to ask what would happen if it failed.
              </p>
            )}
          </Section>
          {(issue || node) && <ImpactSection key={`${issue}|${node}`} customerId={id} issue={issue} node={node} />}
        </>
      )}
    </TopologyFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Dependencies: what relies on a resource, and what it relies on

const RESOURCE_CAP = 150;
const NEIGHBOUR_CAP = 24;

export function DependenciesPage() {
  const [id, set] = useCustomer();
  const [params, setParams] = useSearchParams();
  const { data, error } = useLoad(() => (id ? api.get<Graph>(`/topology/customers/${id}`) : Promise.resolve(null)), [id]);
  const vocabulary = useLoad(loadVocabulary).data ?? null;
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const key = params.get("node");
  const select = (next: string | null) => {
    if (!next) return;
    params.set("node", next);
    setParams(params, { replace: true });
  };
  const nodes = useMemo(() => (data?.nodes ?? []).filter((n) => n.kind !== "customer" && n.kind !== "opsx"), [data]);
  const filtered = nodes.filter((n) => matches(n, term) && (!kind || n.kind === kind));
  const node = nodes.find((n) => n.key === key) ?? null;
  const links = useMemo(() => (data && key ? data.links.filter((l) => l.from === key || l.to === key) : []), [data, key]);
  const ego = useMemo(() => {
    if (!data || !node) return null;
    const incoming = links.filter((l) => l.to === key).slice(0, NEIGHBOUR_CAP);
    const outgoing = links.filter((l) => l.from === key).slice(0, NEIGHBOUR_CAP);
    const byKey = new Map(data.nodes.map((n) => [n.key, n]));
    const pos = new Map<string, Point>([[node.key, { x: 280, y: 0 }]]);
    const lay = (list: TopoLink[], x: number, end: "from" | "to") =>
      list.forEach((l, i) => {
        if (!pos.has(l[end])) pos.set(l[end], { x, y: (i - (list.length - 1) / 2) * 76 });
      });
    lay(incoming, 0, "from");
    lay(outgoing, 560, "to");
    return { pos, links: [...incoming, ...outgoing], nodes: [...pos.keys()].map((k) => byKey.get(k)).filter((n): n is TopoNode => !!n) };
  }, [data, node, links, key]);
  const byRelation = useMemo(() => {
    const groups = new Map<string, TopoLink[]>();
    for (const l of links) groups.set(l.relation, [...(groups.get(l.relation) ?? []), l]);
    return [...groups];
  }, [links]);
  const name = (k: string) => data?.nodes.find((n) => n.key === k)?.name ?? k;
  return (
    <TopologyFrame title="Dependencies" sub="What relies on a resource, and what it relies on. Choose one on the left.">
      <ErrorBlock error={error} what="the topology" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={6} />}
      {data && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <Section title="Resources" description={`${filtered.length} of ${nodes.length}`} flush className="xl:sticky xl:top-20">
            <div className="space-y-2 px-5 pb-2">
              <Input type="search" placeholder="Search resources" aria-label="Search resources" className="h-8" value={term} onChange={(e) => setTerm(e.target.value)} />
              <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)} className="h-8 w-full rounded-md border bg-transparent px-2 text-sm">
                <option value="">All types</option>
                {[...new Set(nodes.map((n) => n.kind))].sort().map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
              </select>
            </div>
            <ul className="max-h-[60vh] divide-y overflow-y-auto border-t">
              {filtered.slice(0, capAll(RESOURCE_CAP)).map((n) => (
                <li key={n.key}>
                  <button type="button" aria-pressed={n.key === key} onClick={() => select(n.key)} className={cn("flex w-full flex-col px-5 py-2 text-left transition-colors hover:bg-accent", n.key === key && "bg-accent")}>
                    <span className="text-sm break-words">{n.name}</span>
                    <span className="text-xs text-muted-foreground">{KIND_LABEL[n.kind] ?? n.kind}</span>
                  </button>
                </li>
              ))}
            </ul>
            {filtered.length > RESOURCE_CAP && <p className="px-5 pt-2 text-xs text-muted-foreground">Showing the first {RESOURCE_CAP}. Search to narrow the list.</p>}
            {filtered.length === 0 && <p className="px-5 pt-2 text-sm text-muted-foreground">Nothing matches.</p>}
          </Section>
          <div className="flex min-w-0 flex-col gap-4">
            {node && ego ? (
              <>
                <Stage toolbar={<span className="text-sm"><span className="font-medium">{node.name}</span><span className="text-muted-foreground"> · {KIND_LABEL[node.kind] ?? node.kind} · {links.length} relationship{links.length === 1 ? "" : "s"} · relied on (left), relies on (right)</span></span>}>
                  <Canvas
                    label={`Relationships of ${node.name}`}
                    nodes={ego.nodes.map((n) => toCanvas(n, n.key === key ? "start" : undefined))}
                    links={linkLabels(ego.links, vocabulary, ego.nodes).map((l) => ({ ...l, hot: true }))}
                    positions={ego.pos}
                    selected={null}
                    onSelect={select}
                    height={420}
                  />
                  <MapLegend />
                </Stage>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <Section title="Evidence">
                    <NodePanel node={node} graph={data} vocabulary={vocabulary} customerId={id} onSelect={select} />
                  </Section>
                  <Section title="By relationship type">
                    {byRelation.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No relationships recorded.</p>
                    ) : (
                      <div className="space-y-3">
                        {byRelation.map(([relation, list]) => (
                          <div key={relation}>
                            <h3 className="mb-1 text-xs font-medium text-muted-foreground">{relationLabel(vocabulary, relation)} ({list.length})</h3>
                            <ul className="space-y-1">
                              {list.slice(0, 10).map((l) => (
                                <li key={l.key} className="flex items-center justify-between gap-2 text-sm">
                                  <button type="button" className="min-w-0 truncate text-left text-primary hover:underline" onClick={() => select(l.from === key ? l.to : l.from)}>
                                    <Link2 className="mr-1 inline size-3.5" />{name(l.from === key ? l.to : l.from)}
                                  </button>
                                  <span className="text-xs text-muted-foreground">{l.evidence === "configured" ? "recorded" : "discovered"}</span>
                                </li>
                              ))}
                            </ul>
                            {list.length > 10 && <p className="text-xs text-muted-foreground">{list.length - 10} more.</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </Section>
                </div>
              </>
            ) : (
              <EmptyNote title="Choose a resource">Select one on the left to see what relies on it and what it relies on.</EmptyNote>
            )}
          </div>
        </div>
      )}
    </TopologyFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// AWS network (was AWS › Explore › Map): how the AWS resources OpsX discovered connect (VPCs, subnets, instances,
// security groups). Every diagram lives in Map; the AWS read is the same one Explore uses (GET /api/aws/accounts and
// the topology read inside the view). Read-only.

export function AwsNetworkPage() {
  const accounts = useLoad(() => api.get<Account[]>("/aws/accounts"));
  const list = accounts.data ?? [];
  return (
    <TopologyFrame title="AWS network" sub="How the discovered AWS resources connect: VPCs, subnets, instances and their security groups. Only what AWS reported is drawn.">
      <ErrorBlock error={accounts.error} what="AWS accounts" />
      {!accounts.data && !accounts.error && <LoadingBlock rows={6} />}
      {accounts.data && list.length === 0 && (
        <EmptyNote title="No AWS account connected" action={<Button asChild size="sm"><Link to="/aws/accounts?view=accounts">Connect an AWS account</Link></Button>}>
          OpsX draws no AWS network until it has read it from an authorized account. Splunk monitoring doesn't depend on this.
        </EmptyNote>
      )}
      {list.length > 0 && <div className="legacy"><AwsTopologyView accounts={list} /></div>}
    </TopologyFrame>
  );
}
