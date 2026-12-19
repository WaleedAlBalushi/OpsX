import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, ChevronRight, Pencil, Plug, Trash2, X } from "lucide-react";
import { api } from "../api";
import { useCanEdit } from "../topology/NodePanel";
import { EVIDENCE_LABEL, KIND_LABEL, relationLabel, type Graph, type TopoNode, type Vocabulary } from "../topology/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorBlock } from "./page";
import { agoText, StatusBadge } from "./status";
import { Explain } from "./explain";

// The selected topology resource (V3): what OpsX knows about it, its checks, open alarms and relationships, and the
// audited edits (engineers and up). Same API and the same rules as topology/NodePanel.tsx, which old pages keep.
// A recorded component has no evidence of health, so it never gets a health word.

const CHECK_LABEL: Record<string, string> = {
  telemetry_index: "Data keeps arriving",
  telemetry_host: "Host keeps reporting",
  telemetry_logtype: "Log type keeps arriving",
  telemetry_sourcetype: "Log type in this index",
  telemetry_forwarder: "Forwarder connected",
  ingestion_allowance: "Daily allowance",
  scheduled_search: "Scheduled search runs",
};

const field = "h-9 w-full rounded-md border bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/**
 * The map's key (owner review 11 Dec: the old one was a run-on paragraph). Three groups side by side, each mark drawn
 * the way the canvas draws it: what a box's border means, what a line's style means, what a badge's shape means.
 * Folded by default, under the map, so it never takes space from the diagram.
 */
/** A line sample drawn like the canvas draws links: a round-capped stroke with its own dash pattern. */
function Stroke({ color, dash, faint }: { color: string; dash: string; faint?: boolean }) {
  return (
    <svg width="28" height="6" viewBox="0 0 28 6" aria-hidden className={cn("shrink-0", faint && "opacity-60")}>
      <line x1="2" y1="3" x2="26" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash} strokeLinecap="round" />
    </svg>
  );
}

export function MapLegend() {
  const box = "inline-block h-3 w-6 shrink-0 rounded-[3px] border-[1.5px]";
  const badge = "grid size-4 shrink-0 place-items-center rounded-full text-[10px] font-semibold leading-none";
  const Row = ({ mark, children }: { mark: ReactNode; children: ReactNode }) => (
    <li className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
      <span className="flex w-7 shrink-0 justify-center">{mark}</span>
      <span className="min-w-0">{children}</span>
    </li>
  );
  return (
    <details className="group/key border-t">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-[13px] text-muted-foreground transition-colors select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform duration-(--dur-2) ease-(--ease-out) group-open/key:rotate-90" aria-hidden />
        <span className="font-medium">Legend</span>
        <span className="text-xs">boxes, lines and status marks</span>
      </summary>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 px-4 pt-1 pb-4 md:grid-cols-3">
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-foreground">Boxes: how OpsX knows it</h3>
          <ul className="space-y-1.5">
            <Row mark={<i className={cn(box, "border-[var(--dim)]")} />}>Monitored: a live check</Row>
            <Row mark={<i className={cn(box, "border-input")} />}>Observed: seen, no check</Row>
            <Row mark={<i className={cn(box, "border-dashed border-muted-foreground")} />}>Configured: recorded by a person, health unknown</Row>
          </ul>
        </section>
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-foreground">Lines: what arrives</h3>
          <ul className="space-y-1.5">
            <Row mark={<Stroke color="var(--muted-fg)" dash="1.5 3" faint />}>Logical: logs arrive here, the path isn't recorded</Row>
            <Row mark={<Stroke color="var(--warn)" dash="5 3" />}>Late or partial</Row>
            <Row mark={<Stroke color="var(--bad)" dash="1.5 3" />}>Not arriving</Row>
            <Row mark={<Stroke color="var(--muted-fg)" dash="1.5 3" />}>Can't be verified (source to Splunk only)</Row>
          </ul>
        </section>
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-foreground">Status marks</h3>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <Row mark={<i className={cn(badge, "bg-status-ok text-background")}>✓</i>}>Healthy</Row>
            <Row mark={<i className={cn(badge, "bg-status-warn text-background")}>!</i>}>Degraded</Row>
            <Row mark={<i className={cn(badge, "bg-status-bad text-background")}>✕</i>}>Broken</Row>
            <Row mark={<i className={cn(badge, "border border-dashed border-muted-foreground text-muted-foreground")}>?</i>}>Unknown</Row>
            <Row mark={<i className={cn(badge, "border border-input text-muted-foreground")}>–</i>}>Not checked</Row>
          </ul>
        </section>
        <p data-no-report className="text-xs text-muted-foreground md:col-span-3"><Explain>{"Point at a box to light its path and see how OpsX knows each link. Click selects, double-click opens. A line shows a relationship, never health or traffic."}</Explain></p>
      </div>
    </details>
  );
}

/** Add or edit a recorded component. The same fields in both places. */
export function NodeFormV3({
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
  const [f, setF] = useState({ kind: node?.kind ?? "collector", name: node?.name ?? "", site: node?.site ?? "", address: node?.address ?? "", note: node?.note ?? "" });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (node) await api.patch(`/topology/nodes/${node.recordId}`, f);
      else await api.post("/topology/nodes", { ...f, customerId });
      onDone();
    } catch (error) {
      setErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-3" onSubmit={save}>
      <ErrorBlock error={err} what="the component" />
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Component type</span>
        <select value={f.kind} onChange={set("kind")} className={field}>
          {vocabulary.kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Name</span>
        <Input value={f.name} onChange={set("name")} maxLength={120} required />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Site</span>
          <Input value={f.site} onChange={set("site")} maxLength={120} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Address or identifier</span>
          <Input value={f.address} onChange={set("address")} maxLength={200} />
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Technical note</span>
        <textarea value={f.note} onChange={set("note")} maxLength={500} rows={3} className={cn(field, "h-auto py-2")} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!f.name.trim() || busy}>{node ? "Save" : "Add component"}</Button>
        <Button size="sm" type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
      <p className="text-xs text-muted-foreground">Recorded components show as Configured. OpsX has no evidence of their health until an integration watches them.</p>
    </form>
  );
}

/** Everything OpsX knows about one resource. The one evidence panel, whichever view selected it. */
export function NodePanelV3({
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
  const links = graph.links.filter((l) => l.from === node.key || l.to === node.key);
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
      <NodeFormV3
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
  const facts: Array<[string, string]> = [
    ["Type", KIND_LABEL[node.kind] ?? node.kind],
    ...(node.lastEvidence ? ([["Last evidence", agoText(node.lastEvidence) ?? "—"]] as Array<[string, string]>) : []),
    ...node.facts,
    ...(node.note ? ([["Note", node.note]] as Array<[string, string]>) : []),
  ];
  return (
    <div className="space-y-4 text-sm">
      <ErrorBlock error={err} what="the change" />
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {node.evidence === "configured" ? (
            <StatusBadge tone="unk" label="Health unknown" />
          ) : (
            <StatusBadge condition={node.state} label={node.state ? undefined : "Not checked"} />
          )}
          <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{EVIDENCE_LABEL[node.evidence].word}</span>
        </div>
        <p className="text-xs text-muted-foreground">{EVIDENCE_LABEL[node.evidence].means}</p>
      </div>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      {node.checks.length > 0 && (
        <Block title={`Checks (${node.checks.length})`}>
          <ul className="divide-y rounded-lg border bg-card">
            {node.checks.slice(0, 12).map((c) => (
              <li key={c.itemId} className="flex items-center gap-2 px-3 py-1.5">
                <StatusBadge condition={c.condition} />
                <span className="min-w-0 flex-1 truncate" title={c.actual ?? undefined}>
                  {CHECK_LABEL[c.kind] ?? c.kind}
                  {c.actual && <span className="text-muted-foreground"> · {c.actual}</span>}
                </span>
              </li>
            ))}
          </ul>
          {node.checks.length > 12 && <p className="text-xs text-muted-foreground">{node.checks.length - 12} more on this resource.</p>}
        </Block>
      )}
      <Block title="Open alarms">
        {node.issues.length ? (
          <ul className="divide-y rounded-lg border bg-card">
            {node.issues.map((i) => (
              <li key={i.id}>
                <Link to={`/issues/${i.id}`} className="flex items-center gap-2 px-3 py-1.5 transition-colors hover:bg-accent">
                  <StatusBadge condition={i.condition} />
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">None on this resource.</p>
        )}
      </Block>
      {!synthetic && (
        <Block title={`Relationships (${links.length})`}>
          {links.length === 0 ? (
            <p className="text-muted-foreground">None recorded or discovered.</p>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {shown.map((l) => {
                const out = l.from === node.key;
                const other = names.get(out ? l.to : l.from);
                const Dir = out ? ArrowRight : ArrowLeft;
                return (
                  <li key={l.key} className="flex items-center gap-2 px-3 py-1.5">
                    <Dir className="size-3.5 shrink-0 text-muted-foreground" aria-label={out ? "outgoing" : "incoming"} />
                    <span className="shrink-0 text-xs text-muted-foreground">{relationLabel(vocabulary, l.relation)}</span>
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-foreground hover:text-primary hover:underline" onClick={() => other && onSelect(other.key)}>
                      {other?.name ?? "unknown"}
                    </button>
                    <span className="shrink-0 text-xs text-muted-foreground">{l.evidence === "configured" ? "recorded" : "discovered"}</span>
                    {canEdit && l.recordId && (
                      <Button size="icon" variant="ghost" className="size-6" aria-label={`Remove link to ${other?.name ?? "resource"}`} onClick={() => remove(`/topology/links/${l.recordId}`, "Remove this recorded link?")}>
                        <X />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {links.length > shown.length && <p className="text-xs text-muted-foreground">{links.length - shown.length} more in Dependencies.</p>}
        </Block>
      )}
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {node.to && <Button size="sm" variant="outline" asChild><Link to={node.to}>Open details</Link></Button>}
        {customerId && !synthetic && (
          <>
            <Button size="sm" variant="outline" asChild><Link to={`/topology/relationships?customer=${customerId}&node=${encodeURIComponent(node.key)}`}>Dependencies</Link></Button>
            <Button size="sm" variant="outline" asChild><Link to={`/topology/impact?customer=${customerId}&node=${encodeURIComponent(node.key)}`}>Impact</Link></Button>
          </>
        )}
        {canEdit && onConnect && !synthetic && (
          <Button size="sm" variant={connecting ? "default" : "outline"} onClick={onConnect}><Plug /> {connecting ? "Pick the other end…" : "Connect"}</Button>
        )}
        {canEdit && node.recordId && (
          <>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil /> Edit</Button>
            <Button size="sm" variant="outline" className="text-status-bad" onClick={() => remove(`/topology/nodes/${node.recordId}`, `Remove ${node.name} and its recorded links?`)}><Trash2 /> Remove</Button>
          </>
        )}
      </div>
    </div>
  );
}
