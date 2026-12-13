import { Children, createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { AlertTriangle, ArrowRight, Inbox } from "lucide-react";
import { ApiError } from "../api";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ChartTip, useSlots } from "./charts";
import { locate, viewAt } from "./nav";
import { StatusIcon, StatusPip, toneText, type Tone } from "./status";
import { Explain } from "./explain";
import { useBlock } from "./report/source";
import { rememberRow, useLive } from "./motion";

// V3 page building blocks. Every rebuilt page uses these, so pages look and behave alike: one header that answers
// the page's question, sections as cards, figures with a unit and a source, and the four non-happy states
// (loading, empty, error, denied) always handled. A missing value is a dash with a reason, never 0.

export function V3Page({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useContext(InWorkspace);
  // Inside a customer workspace the page is a section of it: no second page width or margins.
  if (inner) return <div className={cn("v3 flex w-full flex-col gap-5", className?.replace(/max-w-\S+/g, ""))}>{children}</div>;
  // Wide screens are used (a 1500 px column left large empty sides); reading text inside a
  // section keeps its own measure.
  return <div className={cn("v3 mx-auto flex w-full max-w-[1840px] flex-col gap-5", className)}>{children}</div>;
}

/**
 * Set by a workspace (a customer) around the pages it hosts as its sections. Their headers then draw as a compact
 * section heading under the workspace's own header, instead of a second page-wide band.
 */
export const InWorkspace = createContext(false);

// The page header is quiet (UX plan P2): the answer as the title with its status, one line under it, actions on the
// right. The eyebrow is no longer drawn: the shell header already names the workspace and the tabs name the view
// (it stays in the API for older callers). A longer explanation shows one line, with "More" to read the rest in place
// (inline, never a floating box, so it is never clipped at a screen edge). Subtitles put scope and freshness first.
export function PageHeader({
  title,
  sub,
  tone,
  actions,
  below,
  identity,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  actions?: ReactNode;
  /** What can be done with the thing the page is about, right under its name and state. */
  below?: ReactNode;
  /** on a resource's workspace, what it is and whose (e.g. "Server · Aster Finance"), beside its state. */
  identity?: ReactNode;
}) {
  const inner = useContext(InWorkspace);
  if (inner)
    return (
      <div data-r="head" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-[min(100%,20rem)] flex-1 space-y-0.5">
          {identity && <p data-r="identity" className="text-[13px] text-muted-foreground">{identity}</p>}
          <h2 data-r="tone" className={cn("flex items-center gap-2 font-heading text-lg leading-tight font-medium", tone && tone !== "info" ? toneText(tone) : "text-foreground")}>
            {tone && tone !== "info" && <StatusPip state={tone === "ok" ? "healthy" : tone === "warn" ? "degraded" : tone === "bad" ? "broken" : "unknown"} />}
            <span data-r="title" className="text-foreground">{title}</span>
          </h2>
          {sub && <OneLine><Explain>{sub}</Explain></OneLine>}
        </div>
        {actions && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    );
  // The page's answer as a quiet heading on the page itself (no tinted band, no shouting label): the state as
  // a sentence-case word with its shape, the title, one line of scope and freshness, actions on the right.
  return (
    <div data-r="head" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-1 pb-1">
      {/* The title keeps at least 20rem (or the full width on a phone); the actions wrap below it instead of
          squeezing it into a narrow column. */}
      <div className="min-w-[min(100%,20rem)] flex-1 space-y-1">
        {((tone && tone !== "info") || identity) && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
            {identity && <span data-r="identity" className="text-muted-foreground">{identity}</span>}
            {identity && tone && tone !== "info" && <span aria-hidden className="text-muted-foreground">·</span>}
            {tone && tone !== "info" && (
              <span data-r="tone" className={cn("inline-flex items-center gap-2 font-medium", toneText(tone))}>
                <StatusPip state={tone === "ok" ? "healthy" : tone === "warn" ? "degraded" : tone === "bad" ? "broken" : "unknown"} />
                {tone === "ok" ? "Healthy" : tone === "warn" ? "Needs attention" : tone === "bad" ? "Broken" : "Unknown"}
              </span>
            )}
          </p>
        )}
        <h1 data-r="title" className="font-heading text-[22px] leading-tight font-medium text-foreground md:text-[26px]">{title}</h1>
        {sub && <OneLine><Explain>{sub}</Explain></OneLine>}
        {below}
      </div>
      {actions && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** One line of muted text; when it doesn't fit, "More" opens the rest in place. */
function OneLine({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);
  return (
    <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <p ref={ref} data-r="sub" className={cn("min-w-0", open ? "whitespace-normal" : "truncate")}>{children}</p>
      {(cut || open) && (
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="shrink-0 text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none">
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

/**
 * A section's way to its full view (a plain teal link read as loose text). A quiet button: the
 * label in secondary text, the arrow in a small round chip; on hover the row lifts to the hover surface, the chip
 * turns teal and the arrow nudges forward, so the target reads as "go there" without shouting at rest.
 */
export function MoreLink({ to, children, state }: { to: string; children: ReactNode; state?: unknown }) {
  return (
    <Link
      to={to}
      state={state}
      data-no-report
      className="group/more -my-1 -mr-1.5 inline-flex h-7 items-center gap-1.5 rounded-full py-0.5 pr-0.5 pl-2.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color] duration-(--dur-1) ease-(--ease-out) hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.97]"
    >
      {children}
      <span aria-hidden className="grid size-6 place-items-center rounded-full bg-accent text-muted-foreground transition-[background-color,color] duration-(--dur-1) ease-(--ease-out) group-hover/more:bg-primary group-hover/more:text-primary-foreground">
        <ArrowRight className="size-3.5 transition-transform duration-(--dur-2) ease-(--ease-out) group-hover/more:translate-x-0.5" />
      </span>
    </Link>
  );
}

export function Section({
  title,
  description,
  action,
  children,
  className,
  flush,
  screenOnly,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** No inner padding: for tables that run edge to edge. */
  flush?: boolean;
  /** A help or choice that means nothing in a report. */
  screenOnly?: boolean;
}) {
  return (
    // A panel (design language §6): the panel colour, a hairline, generous radius; rows and tiles inside sit on bg-card.
    <Card data-no-report={screenOnly ? "" : undefined} className={cn("gap-4 rounded-[14px] bg-sidebar py-[18px] shadow-none", className)}>
      <CardHeader className="px-5">
        <CardTitle className="font-heading text-base font-medium">{title}</CardTitle>
        {description && <CardDescription><Explain>{description}</Explain></CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className={cn("px-5", flush && "px-0")}>{children}</CardContent>
    </Card>
  );
}

/** One figure: label, value with unit, a state, and one line saying where it comes from or what it means. */
export function Kpi({
  label,
  value,
  unit,
  tone,
  state,
  note,
  to,
  title,
  children,
}: {
  label: string;
  value: ReactNode;
  unit?: ReactNode;
  tone?: Tone;
  state?: ReactNode;
  note?: ReactNode;
  to?: string;
  /** What the figure counts, shown on hover (the definition behind a number). */
  title?: string;
  children?: ReactNode;
}) {
  const strip = useContext(InStrip);
  const live = useLive<HTMLSpanElement>();
  const body = (
    // Compact (redesign, 25 Nov): a figure is read, not admired. Smaller value, sentence-case label, tight padding, no
    // lift; a linked figure shows its link on hover with the border only. Inside a KpiStrip it is one cell of the strip.
    <Card
      data-r="stat"
      title={to ? undefined : title}
      className={cn(
        "h-full gap-1.5 shadow-none transition-colors duration-(--dur-1)",
        strip ? "gap-1 rounded-none border-0 py-2.5 ring-0 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)] group-hover/kpi:bg-accent/60" : "py-3 group-hover/kpi:border-primary/50",
      )}
    >
      <CardHeader className="px-4">
        <CardDescription data-r="label" className="text-xs">{label}</CardDescription>
        {state && <CardAction data-r="state">{state}</CardAction>}
      </CardHeader>
      <CardContent className="space-y-1.5 px-4">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span ref={live} data-r="value" className={cn("inline-block font-heading font-medium whitespace-nowrap tabular-nums", strip ? "text-xl" : "text-2xl", tone ? toneText(tone) : "text-foreground")}>
            {value}
          </span>
          {unit && <span data-r="unit" className="text-sm text-muted-foreground">{unit}</span>}
        </div>
        {children}
        {note && <p data-r="note" className="text-xs leading-snug text-muted-foreground"><Explain>{note}</Explain></p>}
      </CardContent>
    </Card>
  );
  return to ? (
    <Link to={to} title={title} className={cn("group/kpi block h-full focus-visible:ring-2 focus-visible:ring-ring", strip ? "focus-visible:ring-inset" : "rounded-xl")}>
      {body}
    </Link>
  ) : (
    body
  );
}

const InStrip = createContext(false);

/**
 * A row of Kpi figures drawn as one strip (hairline rules, no card per figure), the same look as StatStrip. Pages
 * that build each figure with Kpi (state slots, children, links) wrap them in this instead of a grid of cards.
 */
export function KpiStrip({ children, className }: { children: ReactNode; className?: string }) {
  const n = Children.toArray(children).filter(Boolean).length;
  return (
    <InStrip.Provider value={true}>
      <div
        className={cn(
          "grid overflow-hidden rounded-xl border bg-card",
          n >= 7 ? "grid-cols-2 md:grid-cols-4 2xl:grid-cols-7" : n === 6 ? "grid-cols-2 md:grid-cols-3 2xl:grid-cols-6" : n === 5 ? "grid-cols-2 lg:grid-cols-5" : n === 4 ? "grid-cols-2 lg:grid-cols-4" : n === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2",
          className,
        )}
      >
        {children}
      </div>
    </InStrip.Provider>
  );
}

function LiveValue({ children, className }: { children: ReactNode; className: string }) {
  const live = useLive<HTMLSpanElement>();
  return <span ref={live} data-r="value" className={className}>{children}</span>;
}

/**
 * Several figures in one quiet strip instead of a grid of big identical cards: label, value, one short note each,
 * separated by thin rules. Wraps to two columns on a narrow screen. A figure with `to` is a link.
 */
export function StatStrip({
  items,
  className,
}: {
  items: Array<{ label: string; value: ReactNode; unit?: ReactNode; tone?: Tone; note?: ReactNode; title?: string; to?: string }>;
  className?: string;
}) {
  return (
    // Hairline rules from a 1px gap over the border colour: no per-cell border logic, correct at any column count.
    <dl
      className={cn(
        "grid overflow-hidden rounded-xl border bg-card",
        items.length >= 4 ? "grid-cols-2 lg:grid-cols-4" : items.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2",
        className,
      )}
    >
      {items.map((s) => {
        const body = (
          <>
            <dt data-r="label" className="text-xs text-muted-foreground">{s.label}</dt>
            <dd className="flex items-baseline gap-1.5">
              <LiveValue className={cn("inline-block font-heading text-xl font-medium tabular-nums", s.tone ? toneText(s.tone) : "text-foreground")}>{s.value}</LiveValue>
              {s.unit && <span data-r="unit" className="text-xs text-muted-foreground">{s.unit}</span>}
            </dd>
            {s.note && <dd data-r="note" className="truncate text-xs text-muted-foreground" title={typeof s.note === "string" ? s.note : undefined}>{s.note}</dd>}
          </>
        );
        const cls = "min-w-0 bg-card px-4 py-2.5 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]";
        return s.to ? (
          <Link key={s.label} data-r="stat" to={s.to} title={s.title} className={cn(cls, "block transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none")}>
            {body}
          </Link>
        ) : (
          <div key={s.label} data-r="stat" title={s.title} className={cls}>
            {body}
          </div>
        );
      })}
    </dl>
  );
}

/** A filter as one row of chips with counts (was a grid of big clickable figure cards). "" is "all". */
export function FilterChips({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (k: string) => void;
  /** `note` says what the count can't: a part of it wasn't read. */
  options: Array<{ key: string; label: string; count: number; tone?: Tone; note?: string; title?: string }>;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          title={o.title}
          onClick={() => onChange(value === o.key && o.key ? "" : o.key)}
          className={cn(
            "ox-chip",
          )}
        >
          {o.label}
          <span className={cn("font-medium tabular-nums", o.count && o.tone ? toneText(o.tone) : "text-foreground")}>{o.note === "not read" ? "?" : o.count}</span>
          {o.note && <span className="text-xs text-status-warn">{o.note}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * A row of figures that are all zero says so in one line instead of four big zeros (UX plan P2). Only real zeros
 * collapse: a missing or unknown value (null) keeps the full row, because unknown is not nothing.
 */
export function ZeroOr({ values, summary, children }: { values: Array<number | null | undefined>; summary: ReactNode; children: ReactNode }) {
  const allZero = values.length > 0 && values.every((v) => v === 0);
  if (!allZero) return <>{children}</>;
  return (
    <div role="status" className="flex items-center gap-2 rounded-lg border bg-card px-4 py-2.5 text-sm text-muted-foreground">
      <StatusIcon tone="ok" />
      <span className="min-w-0">{summary}</span>
    </div>
  );
}

const BAR: Record<Tone, string> = {
  ok: "bg-status-ok",
  warn: "bg-status-warn",
  bad: "bg-status-bad",
  unk: "bg-status-unknown",
  info: "bg-status-info",
};

/** A percentage bar. `null` shows an empty track and the caller says why in words. */
export function Meter({ percent, tone, label }: { percent: number | null; tone: Tone; label: string }) {
  const p = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  return (
    <div
      role="meter"
      data-no-report
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent === null ? undefined : Math.round(p)}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className={cn("v3-grow-x h-full rounded-full transition-[width] duration-500", BAR[tone])} style={{ width: `${p}%` }} />
    </div>
  );
}

/** Parts of a whole as one stacked bar, with a legend. */
export function SegmentBar({ parts, label }: { parts: Array<{ value: number; tone: Tone; name: string }>; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const data = useBlock(() => ({ k: "share", label, items: parts.map((p) => ({ name: p.name, value: p.value, s: p.tone })) }));
  return (
    <div ref={data} className="space-y-1.5">
      <div role="img" aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.name}`).join(", ")}`} className="v3-grow-x flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
        {total > 0 &&
          parts.map((p) =>
            p.value ? <div key={p.name} className={BAR[p.tone]} style={{ width: `${(p.value / total) * 100}%` }} /> : null,
          )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {parts.map((p) => (
          <span key={p.name} className="inline-flex items-center gap-1">
            <span className={cn("size-2 rounded-full", BAR[p.tone])} aria-hidden />
            {p.value} {p.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The page's one tab row, from the navigation registry (nav.ts): the views of the item you are on. Pages never keep
 * their own list, so a tab can't repeat a sidebar entry or drift from it. A "filter" item (one list by status) draws
 * its views as a pill filter instead of tabs. Renders nothing where the item has no views.
 */
export function ViewTabs() {
  const { pathname } = useLocation();
  // Inside a customer or server workspace the workspace draws its own row.
  const inner = useContext(InWorkspace);
  const here = locate(pathname);
  if (!here || inner) return null;
  const views = here.item.views;
  const current = viewAt(pathname);
  const filter = here.item.viewStyle === "filter";
  // A section with a tab row (nav.ts `tabRow`, Customers): its items are the tabs, the item's own views pills under
  // them. Only on the item's list pages, never on one resource's page under it.
  const row = here.workspace.tabRow;
  if (row?.includes(here.item.to) && (pathname === here.item.to || current)) {
    const tabs = row.map((to) => here.workspace.items.find((i) => i.to === to)).filter((i): i is NonNullable<typeof i> => !!i);
    return (
      <>
        <LinkTabs label={`${here.workspace.label} views`} tabs={tabs.map((i) => ({ label: i.label, to: i.to, active: i === here.item }))} />
        {views && views.length > 1 && <LinkTabs label={`${here.item.label} views`} variant="pills" tabs={views.map((v) => ({ label: v.label, to: v.to, active: v === current }))} />}
      </>
    );
  }
  if (!views?.length) return null;
  return (
    <LinkTabs
      label={filter ? `Show ${here.item.label.toLowerCase()}` : `${here.item.label} views`}
      variant={filter ? "pills" : "tabs"}
      tabs={views.map((v) => ({ label: v.label, to: v.to, active: v === current }))}
    />
  );
}

/** Tabs that are links (the tab lives in the URL, so it can be shared and survives a reload). */
export function LinkTabs({ tabs, label, variant = "tabs" }: { tabs: Array<{ label: string; to: string; active: boolean; extra?: ReactNode }>; label: string; variant?: "tabs" | "pills" }) {
  // On a narrow window the row scrolls: the tab you are on is brought into view, sideways only.
  const row = useRef<HTMLElement>(null);
  const on = tabs.find((t) => t.active)?.to;
  useLayoutEffect(() => {
    const el = row.current;
    const a = el?.querySelector<HTMLElement>("[aria-current]");
    if (!el || !a) return;
    rememberRow(el, label);
    const left = a.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft || left + a.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left - (el.clientWidth - a.offsetWidth) / 2;
  }, [on, label]);
  // A view inside a tab is a small pill group, never a second underlined tab row (one tab row per page).
  if (variant === "pills")
    return (
      <nav ref={row} aria-label={label} data-tabs={label} className="ox-segs v3-noscrollbar">
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} aria-current={t.active ? "page" : undefined} className="ox-seg">
            {t.label}{t.extra}
          </Link>
        ))}
      </nav>
    );
  // "You are here" is drawn by app.css, the same for this row, the rows inside it, switches, filters and the sidebar.
  return (
    <nav ref={row} aria-label={label} data-tabs={label} className="ox-tabs v3-noscrollbar">
      {tabs.map((t) => (
        <Link key={t.to} to={t.to} aria-current={t.active ? "page" : undefined} className="ox-tab">
          {t.label}{t.extra}
        </Link>
      ))}
    </nav>
  );
}

/** Share of healthy checks per day: green 100%, amber some failed, red under 90%, hatched no checks. */
export function HealthStrip({ days, label }: { days: Array<{ day: string; value: number | null }>; label: string }) {
  const data = useBlock(() => ({ k: "bars", label: `${label}: healthy checks per day`, unit: "%", points: days.map((d) => ({ l: d.day, v: d.value, s: d.value === null ? "unk" : d.value >= 100 ? "ok" : d.value >= 90 ? "warn" : "bad" })), axis: days.length ? [days[0]!.day, days[days.length - 1]!.day] : undefined, legend: [{ name: "All healthy", s: "ok" }, { name: "Some failed", s: "warn" }, { name: "Under 90%", s: "bad" }, { name: "No checks", s: "unk" }] }));
  return (
    <div ref={data} role="img" aria-label={`${label}: share of healthy checks per day`} className="flex h-5 w-full gap-px">
      {days.map((d) => (
        <span
          key={d.day}
          title={`${d.day}: ${d.value === null ? "no checks" : `${d.value}% healthy`}`}
          className={cn(
            "flex-1 rounded-[2px]",
            d.value === null
              ? "bg-muted"
              : d.value >= 100
                ? "bg-status-ok/80"
                : d.value >= 90
                  ? "bg-status-warn/80"
                  : "bg-status-bad/80",
          )}
        />
      ))}
    </div>
  );
}

export function Initials({ name, className }: { name: string; className?: string }) {
  const text = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 font-heading text-sm font-medium text-primary",
        className,
      )}
    >
      {text}
    </span>
  );
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="v3-delayed space-y-2" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function EmptyNote({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="v3-fade flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center">
      <Inbox className="size-6 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium text-foreground">{title}</p>
      {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
      {action}
    </div>
  );
}

/** A failed read, said plainly. 403 is "not allowed", not "broken". */
export function ErrorBlock({ error, what }: { error: unknown; what: string }) {
  if (!error) return null;
  const denied = error instanceof ApiError && error.status === 403;
  return (
    <div role="alert" className="v3-fade flex items-start gap-2 rounded-lg border border-status-bad/30 bg-status-bad/8 px-4 py-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-bad" aria-hidden />
      <div>
        <div className="font-medium text-foreground">{denied ? `Your role can't open ${what}` : `Couldn't read ${what}`}</div>
        <div className="text-muted-foreground">
          {denied ? "Ask an administrator for access." : error instanceof Error ? error.message : "Unexpected error."}
        </div>
      </div>
    </div>
  );
}

/** Daily bars against a limit line; the last bar can carry an estimate to the end of the day. Null days are hatched. */
export function DayBars({
  days,
  limit,
  today,
  height = 160,
  format,
}: {
  days: Array<{ day: string; value: number | null }>;
  limit: number | null;
  today?: { used: number | null; estimate: number | null };
  height?: number;
  format: (v: number | null) => string;
}) {
  const values = days.map((d) => d.value ?? 0);
  const max = Math.max(1, limit ?? 0, ...values, today?.estimate ?? 0) * 1.1;
  const w = 100 / Math.max(1, days.length);
  const { i: hot, handlers } = useSlots(days.length);
  const hd = hot === null ? null : days[hot];
  const isToday = hot === days.length - 1 && !!today;
  const data = useBlock(() => ({
    k: "bars",
    label: "Daily volume against the allowance",
    points: days.map((d, n) => { const v = n === days.length - 1 && today ? today.used : d.value; return { l: n === days.length - 1 && today ? `${d.day} (so far${today.estimate !== null ? `, about ${format(today.estimate)} by midnight` : ""})` : `${d.day}: ${format(d.value)}`, v, s: v === null ? "unk" : limit !== null && v > limit ? "warn" : "info" }; }),
    lines: limit === null ? [] : [{ v: limit, label: `Allowance ${format(limit)}`, s: "bad" }],
    axis: days.length ? [days[0]!.day, days[days.length - 1]!.day] : undefined,
    legend: [{ name: "Within the allowance", s: "info" }, { name: "Over the allowance", s: "warn" }, { name: "No data that day (not zero)", s: "unk" }],
  }));
  return (
    <div ref={data} role="group" className="relative rounded-sm outline-offset-2" aria-label="Daily volume against the allowance. Use the arrow keys to read each day." {...handlers}>
    {hd && (
      <ChartTip at={(hot! + 0.5) * w}>
        <div className="font-medium text-foreground">{isToday ? `Today (${hd.day})` : hd.day}</div>
        <div className="tabular-nums">
          {isToday ? `${format(today!.used)} so far${today!.estimate !== null ? ` · ≈ ${format(today!.estimate)} by midnight` : ""}` : hd.value === null ? "No data that day (a gap, not zero)" : format(hd.value)}
        </div>
        {limit !== null && (isToday ? today!.used : hd.value) !== null && (
          <div className="text-muted-foreground tabular-nums">{Math.round((((isToday ? today!.used : hd.value) ?? 0) / limit) * 100)}% of {format(limit)}</div>
        )}
      </ChartTip>
    )}
    {/* HTML bars, not a stretched SVG (design language §6): crisp at any width; dashed limit line; today's estimate
        as a faint bar behind today; a day without data is a dashed stub, never zero. */}
    <div role="img" aria-label="Daily volume against the allowance" className="relative flex items-end gap-[3px] border-b border-border" style={{ height }}>
      {days.map((d, i) => {
        const last = i === days.length - 1 && today;
        const v = last ? (today.used ?? 0) : d.value;
        const over = limit !== null && (v ?? 0) > limit;
        const pct = (x: number) => Math.min(100, (x / max) * 100);
        return (
          <div key={d.day} className={cn("relative flex h-full min-w-[4px] flex-1 items-end transition-opacity duration-(--dur-1)", hot !== null && hot !== i && "opacity-55")}>
            {last && today.estimate !== null && (
              <span className="absolute inset-x-0 bottom-0 rounded-t-[3px] bg-status-info/25" style={{ height: `${pct(today.estimate)}%` }} />
            )}
            {v === null ? (
              <span className="block h-[40%] w-full rounded-t-[3px] border border-b-0 border-dashed border-input" />
            ) : (
              <span
                className={cn("ox-grow relative block w-full rounded-t-[3px]", over ? "bg-status-warn" : "bg-status-info")}
                style={{ height: `${Math.max(1.5, pct(v))}%`, animationDelay: `${Math.min(i, 40) * 12}ms` }}
              />
            )}
          </div>
        );
      })}
      {limit !== null && (
        <span className="pointer-events-none absolute right-0 left-0 border-t-[1.5px] border-dashed border-status-bad" style={{ bottom: `${Math.min(100, (limit / max) * 100)}%` }} title={`Limit ${format(limit)}`} />
      )}
    </div>
    </div>
  );
}
