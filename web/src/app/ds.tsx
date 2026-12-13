import { useBlock } from "./report/source";
import { useState, type ReactNode } from "react";
import type { PortfolioRow } from "../portfolio";
import type { Problem } from "./problems";
import { cn } from "@/lib/utils";
import { ago, pipOf, StatusPip } from "./status";
import { Explain } from "./explain";

// Shared building blocks of the OpsX design language (docs/frontend/design-language.md), first built for Home and
// used on every page that shows the same kind of thing: panels, tags, a ranked problem row, a customer posture card.

export const WORD: Record<string, string> = { broken: "Broken", degraded: "Degraded", unknown: "Unknown", healthy: "Healthy" };
export const TEXT: Record<string, string> = { broken: "text-status-bad", degraded: "text-status-warn", unknown: "text-muted-foreground", healthy: "text-status-ok", recovering: "text-status-ok" };
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const areaWord = (p: Problem) =>
  p.levelLabel === "Licence allowance" ? "Licence" : p.area === "Splunk Operations" ? "Splunk server" : p.area === "AWS Operations" ? "AWS" : p.area;

/** The Splunk environment fields a posture card reads (from /api/console/overview). */
export interface PostureEnv {
  name: string;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  infrastructure?: { condition: string; note: string };
}

export function Panel({ title, sub, right, className, delay = 0, children }: { title: string; sub?: ReactNode; right?: ReactNode; className?: string; delay?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("ox-rise min-w-0 rounded-[14px] border bg-sidebar p-4 sm:p-5", className)} style={{ animationDelay: `${delay}s` }}>
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 px-0.5">
        <h2 className="font-heading text-base font-medium text-foreground">{title}</h2>
        {sub && <span className="text-[12.5px] text-muted-foreground"><Explain>{sub}</Explain></span>}
        {right && <span className="ml-auto text-xs text-muted-foreground">{right}</span>}
      </div>
      {children}
    </section>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex h-5 items-center rounded-md border bg-background/30 px-[7px] text-[11.5px] text-muted-foreground", className)}>{children}</span>;
}

/** One open problem in a ranked list: status spine, title, customer, area, state, probable cause, age, impact. */
export function ProblemRow({ p, selected, onOpen }: { p: Problem; selected: boolean; onOpen: (key: string) => void }) {
  const rec = p.state === "recovering";
  return (
            <button type="button" onClick={() => onOpen(p.key)} aria-label={`${p.title}, ${WORD[p.condition] ?? "Unknown"}, ${p.customer}, open ${ago(p.opened) ?? "now"}`}
              className={cn("group relative grid w-full grid-cols-1 items-center gap-x-[18px] gap-y-1.5 overflow-hidden rounded-[10px] border border-transparent bg-card py-3 pr-4 pl-5 text-left transition-[background-color,border-color] duration-(--dur-1) hover:border-input hover:bg-accent sm:grid-cols-[minmax(0,1fr)_auto]", selected && "border-primary/50 bg-primary/8")}>
              <span className={cn("absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r", p.condition === "broken" ? "bg-status-bad" : p.condition === "degraded" ? "bg-status-warn" : "ox-spine-unknown")} />
              <span className="flex min-w-0 flex-col gap-[5px]">
                <span className="flex min-w-0 items-center gap-2.5"><StatusPip state={pipOf(p.condition, rec)} /><span className="truncate text-[14.5px] font-medium text-foreground">{p.title}</span></span>
                {/* Where and what as quiet text; only the work state is a tag, because it asks for something. */}
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                  <span>{p.customerId ? p.customer : `Shared · ${p.customer.replace(/^Shared · /, "")}`}</span>
                  <span aria-hidden>·</span>
                  <span>{areaWord(p)}</span>
                  {p.alarms.length > 1 && <><span aria-hidden>·</span><span className="font-mono">{plural(p.alarms.length, "alarm")}</span></>}
                  <Tag className={cn("ml-1", rec ? "border-status-ok/30 text-status-ok" : p.owner || p.acknowledged ? "" : "border-status-warn/30 text-status-warn")}>{rec ? "Recovering · not verified" : p.owner ? `With ${p.owner}` : p.acknowledged ? "Acknowledged" : "Not acknowledged"}</Tag>
                </span>
                {p.cause && <span className="truncate text-[12.5px] text-muted-foreground"><span className={p.cause.confirmed ? "text-status-ok" : "text-hypothesis"}>{p.cause.confirmed ? "cause" : "probably"}</span> {p.cause.text}</span>}
              </span>
              <span className="flex flex-row items-center gap-3 sm:min-w-[120px] sm:flex-col sm:items-end sm:gap-[7px]">
                <span className="font-mono text-[12.5px] text-foreground" title="Open for">{ago(p.opened) ?? "now"}</span>
                <span className="flex flex-col gap-1 text-[11.5px] sm:items-end">
                  <span className="h-1 w-[110px] overflow-hidden rounded-sm bg-muted"><span className={cn("block h-full rounded-sm", p.condition === "broken" ? "bg-status-bad" : p.condition === "degraded" ? "bg-status-warn" : "bg-muted-foreground")} style={{ width: `${Math.min(100, Math.round((p.impact / 60) * 100))}%` }} /></span>
                  <span className="text-muted-foreground">{p.impact ? `${p.impact} more may be affected` : "no wider impact found"}</span>
                </span>
              </span>
            </button>
  );
}

// One customer: mode, problems, four areas, checks and 14 days of "share of checks healthy". Click scopes the page.
// One formatter for every bar: building one per label was most of Home's drawing time.
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const fmtDay = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));
export function Posture({ c, env, problems, selected, onPick, pickLabel }: { c: PortfolioRow; env: PostureEnv | null; problems: number; selected: boolean; onPick: () => void; /** What the header click does, for screen readers (default: scope the page). */ pickLabel?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const failing = Math.max(0, c.checks.total - c.checks.healthy - c.checks.unknown);
  const splunk = env ? (env.reachable ? env.health : "unknown") : null;
  const areas: Array<[string, string | null, string]> = [
    ["Telemetry", c.areas.telemetry, "Sources, log types, volume and forwarders"],
    ["Splunk server", splunk, env ? `${env.name}${env.healthNote ? `: ${env.healthNote.split("(")[0]!.trim()}` : ""}` : "No Splunk connected"],
    ["Service", c.areas.service, "Scheduled searches and service checks"],
    ["Infrastructure", env?.infrastructure?.condition ?? c.areas.infrastructure, env?.infrastructure?.note ?? "Server CPU, memory and disk"],
  ];
  const days = c.days.slice(-14);
  const last = days.length - 1;
  const fill = (v: number | null) => (v === null ? "" : v >= 98 ? "bg-status-ok" : v >= 90 ? "bg-status-ok/60" : v >= 70 ? "bg-status-warn" : "bg-status-bad");
  const h = hover !== null ? days[hover] : null;
  const tone = (s: string | null) => (s ? ({ broken: "bad", degraded: "warn", healthy: "ok" } as Record<string, "bad" | "warn" | "ok">)[s] ?? "unk" : undefined);
  const data = useBlock(() => ({
    k: "table",
    head: ["Customer", ...areas.map(([l]) => l), "Checks healthy", "Today", "Open problems"],
    rows: [[{ t: c.name, sub: c.status === "live" ? "Live" : "Onboarding", s: tone(c.overall ?? "unknown") }, ...areas.map(([, s]) => ({ t: s ? (WORD[s] ?? "Unknown") : "None", s: tone(s) })), { t: `${c.checks.healthy} of ${c.checks.total}`, ...(c.checks.unknown ? { sub: `${c.checks.unknown} unknown` } : {}) }, days[last]?.value != null ? `${days[last]!.value}%` : "Not measured", String(problems)]],
  }));
  return (
    <article ref={data} className={cn("rounded-[14px] border border-transparent bg-card p-3.5 pb-3 transition-colors duration-(--dur-2) hover:border-input", selected && "border-primary/50")}>
      <button type="button" onClick={onPick} className="flex w-full items-center gap-2.5 text-left" aria-pressed={pickLabel ? undefined : selected} aria-label={pickLabel ?? (selected ? `Show all customers` : `Scope the page to ${c.name}`)}>
        <StatusPip state={pipOf(c.overall)} />
        <span className="flex min-w-0 flex-col"><span className="truncate font-heading text-[15.5px] font-medium">{c.name}</span><span className="text-[11.5px] text-muted-foreground">{c.status === "live" ? "Live · alerts on" : "Onboarding · shadow mode, no alerts sent"}</span></span>
        <span className="ml-auto flex items-baseline gap-1.5"><b className={cn("font-heading text-[22px] font-semibold", problems ? TEXT[c.overall ?? "unknown"] : "text-foreground")}>{problems}</b><span className="text-muted-foreground">{problems === 1 ? "problem" : "problems"}</span></span>
      </button>
      {/* Four areas as a quiet row of readings, not four boxes inside the card. */}
      <div className="my-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        {areas.map(([label, cond, title]) => (
          <span key={label} title={title} className="flex min-w-0 flex-col gap-[3px]">
            <span className="text-[11.5px] text-muted-foreground">{label}</span>
            <span className="flex items-center gap-1.5 text-[12.5px] font-medium"><StatusPip state={cond ? pipOf(cond) : "none"} /><span className={TEXT[cond ?? "unknown"]}>{cond ? (WORD[cond] ?? "Unknown") : "None"}</span></span>
          </span>
        ))}
      </div>
      {c.why && c.why.reasons[0] && (
        <p className="mb-2.5 truncate text-[12px] text-muted-foreground" title={c.why.reasons.map((r) => `${r.area}: ${r.what}. ${r.explanation}`).join("\n")}>
          <span className={TEXT[c.overall ?? "unknown"]}>{WORD[c.overall ?? "unknown"] ?? "Unknown"}</span> because of {c.why.reasons[0].area === "Splunk" ? "Splunk " : ""}<span className="font-mono text-[11.5px] text-foreground">{c.why.reasons[0].what}</span>{c.why.total > 1 ? ` and ${c.why.total - 1} more` : ""}
        </p>
      )}
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" title={`${c.checks.healthy} healthy, ${failing} failing, ${c.checks.unknown} unknown`}>
        <span className="bg-status-ok" style={{ width: `${(c.checks.healthy / Math.max(1, c.checks.total)) * 100}%` }} />
        <span className="bg-status-bad" style={{ width: `${(failing / Math.max(1, c.checks.total)) * 100}%` }} />
        <span className="bg-status-unknown" style={{ width: `${(c.checks.unknown / Math.max(1, c.checks.total)) * 100}%` }} />
      </div>
      <div className="mt-1.5 mb-2 flex justify-between gap-2 text-[11.5px] text-muted-foreground"><span>{c.checks.healthy} of {c.checks.total} checks healthy{c.checks.unknown ? ` · ${c.checks.unknown} unknown` : ""}</span><span>{plural(c.issues.open, "open alarm")}</span></div>
      <div className="group/rib flex h-[46px] items-end gap-[3px] py-0.5" aria-label={`${c.name}: share of checks healthy per day, last 14 days`} onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <span key={d.day} title={`${fmtDay(d.day)}: ${d.value === null ? "no checks ran" : `${d.value}% of checks healthy`}`} onMouseEnter={() => setHover(i)}
            className={cn("ox-grow min-w-1 flex-1 rounded-t-[3px] rounded-b-[1px] transition-opacity duration-(--dur-1) group-hover/rib:opacity-45 hover:!opacity-100", d.value === null ? "border border-dashed border-input" : fill(d.value))}
            style={{ height: `${d.value === null ? 30 : Math.max(6, d.value)}%`, animationDelay: `${i * 0.025}s` }} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span>{h ? fmtDay(h.day) : days[0] ? fmtDay(days[0].day) : ""}</span>
        <b className="font-medium text-foreground">{h ? (h.value === null ? "no checks ran" : `${h.value}% of checks healthy${hover === last ? " so far" : ""}`) : days[last]?.value != null ? `today ${days[last]!.value}% healthy` : "today not measured yet"}</b>
      </div>
    </article>
  );
}
