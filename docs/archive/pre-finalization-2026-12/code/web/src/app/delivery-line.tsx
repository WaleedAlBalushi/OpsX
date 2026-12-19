import { useBlock } from "./report/source";
import type { Cell } from "./report/model";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { StatusPip, type PipState } from "./status";

// The OpsX signature: a customer's delivery drawn as one line with stations (sources → collection → Splunk → OpsX).
// Each station carries its status shape on the line; each segment says what OpsX knows about the hop between two
// stations (final improvements part 1, owner 11 Dec: every state reads apart, and only a verified hop moves):
//  - ok: verified working, teal, with data moving along it;
//  - degraded: verified but late or partial, amber, moving slower;
//  - suspect: where OpsX thinks the break is, purple dashes (a hypothesis until a person confirms it);
//  - down: verified not answering (disconnected), red dots, still;
//  - unknown: a hop OpsX can't observe, grey dashes, still;
//  - none: not connected, a faint line.
// Only recorded or observed facts are drawn; nothing on the line is decoration.

export type Hop = "ok" | "degraded" | "suspect" | "down" | "unknown" | "none";

export interface Station {
  label: string;
  state: PipState | null;
  value: ReactNode;
  note?: ReactNode;
  /** OpsX itself: drawn as the line's terminus. */
  self?: boolean;
  /** Where the station's detail lives. */
  to?: string;
}

function Value({ s }: { s: Station }) {
  return s.to ? (
    <Link to={s.to} className="rounded-sm underline-offset-4 hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      {s.value}
    </Link>
  ) : (
    <>{s.value}</>
  );
}

const SEG: Record<Hop, string> = {
  ok: "bg-primary/70",
  degraded: "bg-status-warn/70",
  suspect: "bg-[repeating-linear-gradient(90deg,var(--shadow)_0_6px,transparent_6px_11px)]",
  down: "bg-[repeating-linear-gradient(90deg,var(--bad)_0_3px,transparent_3px_7px)]",
  unknown: "bg-[repeating-linear-gradient(90deg,var(--dim)_0_4px,transparent_4px_8px)]",
  none: "bg-border",
};
const VSEG: Record<Hop, string> = {
  ok: "bg-primary/70",
  degraded: "bg-status-warn/70",
  suspect: "bg-[repeating-linear-gradient(180deg,var(--shadow)_0_6px,transparent_6px_11px)]",
  down: "bg-[repeating-linear-gradient(180deg,var(--bad)_0_3px,transparent_3px_7px)]",
  unknown: "bg-[repeating-linear-gradient(180deg,var(--dim)_0_4px,transparent_4px_8px)]",
  none: "bg-border",
};
const HOP_TEXT: Record<Hop, string> = {
  ok: "text-muted-foreground",
  degraded: "text-status-warn",
  suspect: "text-hypothesis",
  down: "text-status-bad",
  unknown: "text-muted-foreground",
  none: "text-muted-foreground",
};
export const HOP_MEANING: Record<Hop, string> = {
  ok: "Verified working",
  degraded: "Verified, late or partial",
  suspect: "Probable break (hypothesis)",
  down: "Not answering",
  unknown: "Not observed",
  none: "Not connected",
};

/** Data moving along a verified hop: small dots travelling towards OpsX. Transform only; still with reduced motion. */
function Flow({ s, vertical }: { s: Hop; vertical?: boolean }) {
  if (s !== "ok" && s !== "degraded") return null;
  return <span aria-hidden className={cn("ox-hop-flow", vertical && "v", s === "degraded" && "slow")} />;
}

/** One key for every diagram that draws hops, so the states read the same everywhere. */
export function HopLegend({ show = ["ok", "degraded", "suspect", "down", "unknown"] }: { show?: Hop[] }) {
  return (
    <ul data-no-report className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground" aria-label="What the lines mean">
      {show.map((h) => (
        <li key={h} className="flex items-center gap-1.5">
          <span className={cn("relative block h-[3px] w-6 overflow-hidden rounded-full", SEG[h])}><Flow s={h} /></span>
          {HOP_MEANING[h]}
        </li>
      ))}
    </ul>
  );
}

function Stop({ s, size = "md" }: { s: Station; size?: "md" | "sm" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative z-10 grid shrink-0 place-items-center rounded-full border-2 bg-sidebar",
        size === "md" ? "size-[22px]" : "size-4 border-[1.5px]",
        s.self ? "border-primary" : s.state === "broken" ? "border-status-bad" : s.state === "degraded" ? "border-status-warn" : s.state === "healthy" ? "border-status-ok/70" : "border-input",
      )}
    >
      {s.state && s.state !== "none" ? <StatusPip state={s.state} className={size === "md" ? "scale-[0.8]" : "scale-[0.6]"} /> : s.self ? <span className={cn("rounded-full bg-primary", size === "md" ? "size-2" : "size-1.5")} /> : null}
    </span>
  );
}

/** The full line: stations with their readings under them (horizontal from md, vertical below). */
export function DeliveryLine({ stations, hops, label }: { stations: Station[]; hops: Array<{ s: Hop; label?: string }>; label: string }) {
  const n = stations.length;
  const data = useBlock(() => ({
    k: "table",
    head: ["Path", ...stations.map((s, i) => (i === 2 && n === 4 ? "Splunk" : s.label))],
    rows: [[label.split(":")[0]!, ...stations.map((s, i): Cell => {
      const said = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
      const hop = i > 0 ? hops[i - 1] : undefined;
      const sub = [i === 2 && n === 4 ? s.label : "", said(s.note), hop && hop.s !== "none" ? `data in: ${(hop.label ?? HOP_MEANING[hop.s]).toLowerCase()}` : ""].filter(Boolean).join(" · ");
      const tone = s.state ? ({ broken: "bad", degraded: "warn", healthy: "ok", recovering: "ok", unknown: "unk" } as const)[s.state as "broken"] : undefined;
      return { t: said(s.value) || "—", ...(sub ? { sub } : {}), ...(tone ? { s: tone } : {}) };
    })]],
  }));
  // Pointing at a station or its reading picks it out: its stop grows a little and its reading comes forward, the
  // others step back. Colour and transform only, so the line never moves under the pointer.
  const [hot, setHot] = useState<number | null>(null);
  const on = (i: number) => ({ onPointerEnter: () => setHot(i), onPointerLeave: () => setHot(null) });
  return (
    <div ref={data} role="group" aria-label={label}>
      {/* Wide: one horizontal line, stations evenly spaced, readings centred under each. */}
      <div className="hidden md:block">
        <div className="relative h-[34px]">
          {hops.slice(0, n - 1).map((h, i) => (
            <div key={i} className="absolute top-[22px]" style={{ left: `${((i + 0.5) / n) * 100}%`, width: `${(1 / n) * 100}%` }} title={`${HOP_MEANING[h.s]}${h.label ? `: ${h.label}` : ""}`}>
              <div className={cn("relative h-[3px] -translate-y-1/2 overflow-hidden rounded-full", SEG[h.s])}><Flow s={h.s} /></div>
              {h.label && <span className={cn("absolute bottom-[7px] left-1/2 max-w-full -translate-x-1/2 truncate px-1 text-[11px] whitespace-nowrap", HOP_TEXT[h.s])}>{h.label}</span>}
            </div>
          ))}
          {stations.map((s, i) => (
            <div key={s.label} {...on(i)} className="absolute top-[22px] -translate-x-1/2 -translate-y-1/2 p-1" style={{ left: `${((i + 0.5) / n) * 100}%` }}>
              <span className={cn("block transition-transform duration-(--dur-2) ease-(--ease-out)", hot === i && "scale-[1.18]")}>
                <Stop s={s} />
              </span>
            </div>
          ))}
        </div>
        <div className="mt-2 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {stations.map((s, i) => (
            <div
              key={s.label}
              {...on(i)}
              className={cn("min-w-0 rounded-[10px] px-2 py-1 text-center transition-[opacity,background-color] duration-(--dur-1) ease-(--ease-out)", hot === i && "bg-accent", hot !== null && hot !== i && "opacity-60")}
            >
              <p className="truncate text-xs text-muted-foreground" title={s.label}>{s.label}</p>
              <p className="mt-0.5 text-sm leading-snug font-medium text-foreground"><Value s={s} /></p>
              {/* A long reading (a Splunk health message with every disk path) stops at two lines; all of it on hover. */}
              {s.note && <p className="mt-0.5 line-clamp-2 text-xs leading-snug break-words text-muted-foreground" title={typeof s.note === "string" ? s.note : undefined}>{s.note}</p>}
            </div>
          ))}
        </div>
      </div>
      {/* Narrow: the same line, vertical, readings beside each station. */}
      <ol className="md:hidden">
        {stations.map((s, i) => (
          <li key={s.label} className="relative grid grid-cols-[22px_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0">
            {i < n - 1 && <span aria-hidden className={cn("absolute top-[22px] bottom-0 left-[10px] w-[3px] overflow-hidden rounded-full", VSEG[hops[i]?.s ?? "none"])}><Flow s={hops[i]?.s ?? "none"} vertical /></span>}
            <Stop s={s} />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="text-sm leading-snug font-medium text-foreground"><Value s={s} /></p>
              {s.note && <p className="line-clamp-3 text-xs leading-snug break-words text-muted-foreground" title={typeof s.note === "string" ? s.note : undefined}>{s.note}</p>}
              {i < n - 1 && hops[i]?.label && <p className={cn("mt-1 text-[11px]", HOP_TEXT[hops[i]!.s])}>↓ {hops[i]!.label}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The same line in one row of small stops, for lists (a customer card, a table row). Words on hover and for screen readers. */
export function MiniLine({ stations, hops, className }: { stations: Array<Pick<Station, "label" | "state" | "self">>; hops: Hop[]; className?: string }) {
  const words = stations.map((s) => `${s.label}: ${s.self ? "OpsX" : (s.state ?? "not connected")}`).join(", ");
  return (
    <span role="img" aria-label={words} title={words} className={cn("flex items-center", className)}>
      {stations.map((s, i) => (
        <span key={s.label} className="flex flex-1 items-center last:flex-none">
          <Stop s={s as Station} size="sm" />
          {i < stations.length - 1 && <span className={cn("relative mx-0.5 h-[2px] min-w-3 flex-1 overflow-hidden rounded-full", SEG[hops[i] ?? "none"])}><Flow s={hops[i] ?? "none"} /></span>}
        </span>
      ))}
    </span>
  );
}
