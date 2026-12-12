import { capAll } from "../report/source";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronRight } from "lucide-react";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import type { R360, Source } from "../../pages/AwsResource360";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";
import { StatusBadge, StatusPip, type PipState, type Tone } from "../status";

// AWS Resource 360° parts in the V3 language: what changed (OpsX's diffs, CloudTrail calls, AWS Config history) and
// how the resource connects (what it depends on, what depends on it, every link with the AWS call it came from).
// Same API (GET /api/aws/resource360/:row) and the same source labels as pages/AwsResource360.tsx, which old pages keep.

type Ref = R360["relations"]["dependsOn"][number];
const TONE: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unk", info: "info", muted: "unk" };
const PIP: Record<Tone, PipState> = { ok: "healthy", warn: "degraded", bad: "broken", unk: "unknown", info: "unknown" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Where a fact comes from, always next to it. */
export function SrcV3({ s }: { s: Source | null | undefined }) {
  if (!s) return null;
  const base = "inline-flex max-w-full items-center gap-1 rounded px-1.5 py-px align-middle text-[11px] font-medium";
  if (s.kind === "aws")
    return (
      <span className={cn(base, "bg-status-info/12 text-status-info")} title={`Read from AWS: ${s.call}${s.field ? ` · ${s.field}` : ""}${s.at ? ` · ${when(s.at)}` : ""}`}>
        AWS · <span className="truncate font-mono">{s.call}</span>
      </span>
    );
  if (s.kind === "opsx" || s.kind === "splunk")
    return (
      <span className={cn(base, "bg-accent text-muted-foreground")} title={s.kind === "opsx" ? s.rule : `Reported by Splunk on its own server: ${s.call}`}>
        {s.kind === "opsx" ? "OpsX analysis" : "Splunk-reported"}
      </span>
    );
  if (s.kind === "inferred")
    return <span className={cn(base, "bg-hypothesis/12 text-hypothesis")} title={s.why}>Inferred, not verified</span>;
  return (
    <span className={cn(base, "bg-muted text-muted-foreground")} title={`${s.why}${s.needs ? ` · needs ${s.needs}` : ""}`}>
      Unknown: {s.why}
      {s.needs && <> · needs <span className="font-mono">{s.needs}</span></>}
    </span>
  );
}

function RefLink({ r, className }: { r: Ref | R360["relations"]["direct"][number]["other"]; className?: string }) {
  return r.row ? (
    <Link to={`/aws/resource/${r.row}`} className={cn("break-words text-foreground hover:text-primary hover:underline", className)}>{r.name}</Link>
  ) : (
    <span className={cn("break-words", className)} title="Named by AWS, but its own record wasn't read">{r.name}</span>
  );
}

function Fold({ title, note, children, defaultOpen }: { title: ReactNode; note?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="rounded-lg border bg-card">
      <CollapsibleTrigger className="group/fold flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/50">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) group-data-[state=open]/fold:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1 font-medium text-foreground">{title}</span>
        {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-3 py-2.5">{children}</CollapsibleContent>
    </Collapsible>
  );
}

const pre = "max-h-80 overflow-auto rounded-md bg-muted/50 p-2.5 font-mono text-xs whitespace-pre-wrap";

// --- What changed ------------------------------------------------------------------------------------------------

export function ActivityV3({ x }: { x: R360 }) {
  const items = [
    ...x.activity.changes.map((c) => ({ at: c.at, key: `c${c.id}`, kind: "change" as const, c })),
    ...x.activity.events.map((e) => ({ at: e.event_time, key: `e${e.event_id}`, kind: "event" as const, e })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="space-y-3">
      {x.activity.trailGap && (
        <p className="text-sm text-muted-foreground">CloudTrail events: <SrcV3 s={{ kind: "unknown", why: x.activity.trailGap, needs: "cloudtrail:LookupEvents" }} /></p>
      )}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No configuration change observed and no CloudTrail write event naming this resource in the kept history (90 days).</p>
      ) : (
        <ol className="relative space-y-3 border-l pl-4">
          {items.slice(0, capAll(30)).map((i) => {
            const tone: Tone = i.kind === "change" ? (i.c.kind === "deleted" ? "bad" : i.c.kind === "created" ? "ok" : "info") : i.e.outcome === "failed" ? "warn" : "unk";
            return (
              <li key={i.key} className="relative text-sm">
                <span aria-hidden className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-sidebar", tone === "bad" ? "bg-status-bad" : tone === "ok" ? "bg-status-ok" : tone === "warn" ? "bg-status-warn" : tone === "info" ? "bg-status-info" : "bg-muted-foreground/60")} />
                {i.kind === "change" ? (
                  <div className="space-y-1">
                    <p className="text-foreground">
                      <span className="font-medium">Configuration {i.c.kind}</span>
                      {i.c.fields?.length ? <span className="text-muted-foreground">: {i.c.fields.slice(0, 6).join(", ")}{i.c.fields.length > 6 ? ` +${i.c.fields.length - 6}` : ""}</span> : null}
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="tabular-nums">{when(i.at)}</span>
                      <SrcV3 s={{ kind: "opsx", rule: "Difference between two AWS reads of this resource" }} />
                    </p>
                    {i.c.kind === "changed" && (
                      <Fold title="Before and after" note="as read from AWS">
                        <pre className={pre}>{JSON.stringify({ before: i.c.before, after: i.c.after }, null, 2)}</pre>
                      </Fold>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-foreground">
                      <span className="font-mono text-[13px]">{i.e.event_name}</span>
                      <span className="text-muted-foreground"> by {i.e.actor ?? "unknown"}{i.e.source_ip ? ` · from ${i.e.source_ip}` : ""}</span>
                      {i.e.outcome === "failed" && <span className="text-status-warn"> · refused{i.e.error_code ? ` (${i.e.error_code})` : ""}</span>}
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="tabular-nums">{when(i.at)}</span>
                      <SrcV3 s={{ kind: "aws", call: "cloudtrail:LookupEvents" }} />
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {items.length > 30 && <p className="text-xs text-muted-foreground">{items.length - 30} older entries in the Activity log.</p>}
      <ConfigHistoryV3 row={x.resource.row} />
      <p className="text-sm text-muted-foreground">
        <Link to={`/activity?resource=${encodeURIComponent(x.resource.id)}&days=90`} className="text-primary hover:underline">Open this resource in the Activity log</Link> to see everyone who viewed or changed it, including actions taken through OpsX.
      </p>
    </div>
  );
}

// AWS Config's own history (older than OpsX's, when Config records it). Loaded on request: one read-only call
// (config:GetResourceConfigHistory), cached 10 minutes by the API.
function ConfigHistoryV3({ row }: { row: string | null }) {
  const [on, setOn] = useState(false);
  const d = useLoad(
    () =>
      on && row
        ? api.get<{ state: string; why: string | null; items: Array<{ at: string; status: string | null; config: string | null; events: string[]; changed: string[] }> }>(`/aws/resource360/${row}/config-history`)
        : Promise.resolve(null),
    [on, row],
  );
  if (!row) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">AWS Config history</span>
        <SrcV3 s={{ kind: "aws", call: "config:GetResourceConfigHistory" }} />
      </div>
      {!on ? (
        <Button size="sm" variant="outline" onClick={() => setOn(true)}>Load AWS Config history</Button>
      ) : d.error ? (
        <ErrorBlock error={d.error} what="AWS Config history" />
      ) : !d.data ? (
        <LoadingBlock rows={2} />
      ) : d.data.state !== "complete" ? (
        <SrcV3 s={{ kind: "unknown", why: d.data.why ?? d.data.state }} />
      ) : d.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">AWS Config has no configuration item for this resource.</p>
      ) : (
        <ul className="divide-y">
          {d.data.items.map((it, i) => (
            <li key={i} className="space-y-1 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={it.status === "ResourceDeleted" ? "bad" : it.status === "ResourceDiscovered" ? "ok" : "info"} label={it.status ?? "Captured"} />
                <span className="text-muted-foreground tabular-nums">{when(it.at)}</span>
              </div>
              <p className="text-foreground">{it.changed.length ? `Changed: ${it.changed.slice(0, 8).join(", ")}` : i === d.data!.items.length - 1 ? "Oldest item read" : "No field changed"}</p>
              {it.config && (
                <Fold title="Configuration as AWS Config recorded it" note="JSON">
                  <pre className={pre}>{it.config}</pre>
                </Fold>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- How it connects ---------------------------------------------------------------------------------------------

function RefCard({ r }: { r: Ref }) {
  const tone = TONE[r.tone] ?? "unk";
  return (
    <li className="rounded-lg border bg-card px-3 py-2">
      <div className="flex items-start gap-2">
        <StatusPip state={PIP[tone]} className="mt-1 scale-90" />
        <div className="min-w-0 flex-1">
          <RefLink r={r} className="text-sm font-medium" />
          <p className="text-xs text-muted-foreground">
            {typeLabel(r.type)} · {r.depth === 1 ? "direct" : `${r.depth} steps away`} · {r.via.replace(/_/g, " ")}
          </p>
        </div>
      </div>
    </li>
  );
}

function Column({ title, items, empty, cap = 8 }: { title: string; items: Ref[]; empty: string; cap?: number }) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title} ({items.length})</h3>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1.5">{[...items].sort((a, b) => a.depth - b.depth).slice(0, cap).map((r) => <RefCard key={`${r.type}:${r.id}`} r={r} />)}</ul>
      )}
      {items.length > cap && <p className="text-xs text-muted-foreground">{items.length - cap} more in the table below.</p>}
    </div>
  );
}

export function RelationsV3({ x }: { x: R360 }) {
  const rel = x.relations;
  const r = x.resource;
  const tone = x.goneAt ? "unk" : (TONE[x.health.tone] ?? "unk");
  return (
    <div className="@container space-y-4">
      {/* Left to right: what it relies on → this resource → what relies on it (the potential blast radius). Laid out by
          the box's own width (container query), so it stays readable in a half-width column too. */}
      <div className="grid grid-cols-1 items-start gap-3 @2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,13rem)_auto_minmax(0,1fr)]">
        <Column title="Depends on" items={rel.dependsOn} empty="No dependency read." />
        <ArrowRight aria-hidden className="mx-auto hidden size-4 self-center text-muted-foreground/70 @2xl:block" />
        <div className="space-y-2 @2xl:self-center">
          <h3 className="text-xs font-medium text-muted-foreground @2xl:text-center">This resource</h3>
          <div className="rounded-xl border-2 border-primary/60 bg-primary/5 px-3 py-3 text-center">
            <p className="text-sm font-medium break-words text-foreground">{r.name}</p>
            <p className="text-xs text-muted-foreground">{typeLabel(r.type)}</p>
            <StatusBadge tone={tone} label={x.goneAt ? "Deleted" : x.health.word} className="mt-1.5" />
          </div>
        </div>
        <ArrowRight aria-hidden className="mx-auto hidden size-4 self-center text-muted-foreground/70 @2xl:block" />
        <div className="min-w-0 space-y-2">
          <Column title="Potential blast radius" items={rel.impacted} empty="Nothing OpsX read depends on this resource." />
          <div className="pt-0.5"><SrcV3 s={rel.impactSource} /></div>
        </div>
      </div>
      {x.opsx && x.opsx.connections.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">OpsX services it reaches</h3>
          <ul className="flex flex-wrap gap-2">
            {x.opsx.connections.map((c) => (
              <li key={c.connection.id + (c.through ?? "")} className="rounded-lg border bg-card px-3 py-1.5 text-sm">
                <span className="font-medium text-foreground">{c.connection.name}</span>
                <span className="text-muted-foreground"> · {c.connection.kind}{c.connection.customer ? ` · ${c.connection.customer}` : ""} · {c.through ? `through ${c.through}` : "this resource"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Fold title="Every relationship read from AWS" note={`${rel.direct.length} · with the call and field each came from`}>
        {rel.direct.length === 0 ? (
          <p className="text-sm text-muted-foreground">No relationship read.</p>
        ) : (
          <div className="-mx-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1.5 pl-3 font-medium">Relation</th>
                  <th className="py-1.5 font-medium">Resource</th>
                  <th className="py-1.5 font-medium">Evidence</th>
                  <th className="py-1.5 pr-3 font-medium">Layer</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rel.direct.slice(0, capAll(60)).map((l) => (
                  <tr key={`${l.direction}${l.relation}${l.other.type}${l.other.id}`}>
                    <td className="py-1.5 pl-3 text-muted-foreground">{l.direction === "out" ? `this ${l.relation.replace(/_/g, " ")}` : `${l.relation.replace(/_/g, " ")} this`}</td>
                    <td className="py-1.5"><span className="text-xs text-muted-foreground">{typeLabel(l.other.type)} </span><RefLink r={l.other} /></td>
                    <td className="max-w-72 py-1.5"><span className="block truncate font-mono text-xs text-muted-foreground" title={`${l.evidence.call} · ${l.evidence.field}${l.evidence.detail ? ` · ${l.evidence.detail}` : ""}`}>{l.evidence.call} · {l.evidence.field}</span></td>
                    <td className="py-1.5 pr-3">{l.layer === "inferred" ? <span className="rounded bg-hypothesis/12 px-1.5 py-px text-[11px] font-medium text-hypothesis">Inferred</span> : <span className="text-xs text-muted-foreground">Configured</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rel.direct.length > 60 && <p className="px-3 pt-2 text-xs text-muted-foreground">{rel.direct.length - 60} more not shown.</p>}
          </div>
        )}
      </Fold>
    </div>
  );
}
