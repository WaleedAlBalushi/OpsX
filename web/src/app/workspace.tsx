import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Tone } from "./status";

// The workspace kit (final improvements part 3): one set of parts for the AWS, Recovery and resource workspaces, so they
// read the same. A Box is a compact panel with an icon in its category's colour, a status, its actions in the header and
// its content always visible; deep or advanced content opens in a Drawer beside the page instead of a new page or a stack
// of folds. Colour means something: the category of a thing (network, compute, storage…) or a state, never decoration.

export type Accent = "network" | "compute" | "storage" | "database" | "security" | "identity" | "monitoring" | "backup" | "customer" | "neutral";

const ACCENT: Record<Accent, string> = {
  network: "bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300",
  compute: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300",
  storage: "bg-violet-500/12 text-violet-700 ring-violet-500/25 dark:text-violet-300",
  database: "bg-fuchsia-500/12 text-fuchsia-700 ring-fuchsia-500/25 dark:text-fuchsia-300",
  security: "bg-rose-500/12 text-rose-700 ring-rose-500/25 dark:text-rose-300",
  identity: "bg-indigo-500/12 text-indigo-700 ring-indigo-500/25 dark:text-indigo-300",
  monitoring: "bg-teal-500/12 text-teal-700 ring-teal-500/25 dark:text-teal-300",
  backup: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
  customer: "bg-primary/12 text-primary ring-primary/25",
  neutral: "bg-muted text-muted-foreground ring-border",
};
/** The bar colour of an accent, for charts that show categories. */
export const ACCENT_BAR: Record<Accent, string> = {
  network: "bg-sky-500", compute: "bg-amber-500", storage: "bg-violet-500", database: "bg-fuchsia-500", security: "bg-rose-500",
  identity: "bg-indigo-500", monitoring: "bg-teal-500", backup: "bg-emerald-500", customer: "bg-primary", neutral: "bg-muted-foreground",
};
const DOT: Record<Tone, string> = { ok: "bg-status-ok", warn: "bg-status-warn", bad: "bg-status-bad", unk: "bg-status-unknown", info: "bg-status-info" };
const TXT: Record<Tone, string> = { ok: "text-status-ok", warn: "text-status-warn", bad: "text-status-bad", unk: "text-muted-foreground", info: "text-status-info" };

type Icon = ComponentType<{ className?: string }>;

/** A category icon on a tinted tile. */
export function Glyph({ icon: I, accent = "neutral", size = "md", className }: { icon: Icon; accent?: Accent; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-lg ring-1 ring-inset", ACCENT[accent], size === "sm" ? "size-7" : size === "lg" ? "size-11 rounded-xl" : "size-9", className)} aria-hidden>
      <I className={size === "sm" ? "size-3.5" : size === "lg" ? "size-5" : "size-[18px]"} />
    </span>
  );
}

/** A state as a dot and a word. */
export function Pill({ tone, children, className, title }: { tone: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium whitespace-nowrap", TXT[tone], className)}>
      <span className={cn("size-1.5 rounded-full", DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}

/** A compact panel: icon, title, one line under it, a status, header actions, then its content. */
export function Box({
  icon,
  accent = "neutral",
  title,
  sub,
  status,
  action,
  children,
  className,
  id,
  tone,
  flush,
}: {
  icon?: Icon;
  accent?: Accent;
  title: ReactNode;
  sub?: ReactNode;
  status?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
  /** A box about a problem gets a thin coloured edge. */
  tone?: Tone;
  /** No inner padding below the header (tables edge to edge). */
  flush?: boolean;
}) {
  return (
    <section
      id={id}
      className={cn(
        "min-w-0 scroll-mt-20 rounded-[14px] border bg-sidebar",
        tone === "bad" && "border-l-[3px] border-l-status-bad",
        tone === "warn" && "border-l-[3px] border-l-status-warn",
        className,
      )}
    >
      <header className="flex items-start gap-3 px-4 pt-4 pb-3">
        {icon && <Glyph icon={icon} accent={accent} />}
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-heading text-[15px] leading-6 font-medium text-foreground">
            <span className="min-w-0">{title}</span>
            {status}
          </h2>
          {sub && <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{sub}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">{action}</div>}
      </header>
      {children != null && <div className={cn(flush ? "pb-1" : "px-4 pb-4")}>{children}</div>}
    </section>
  );
}

/** Label-value pairs in a grid: short, scannable, the full value on hover. */
export function Facts({ items, cols = 2, className }: { items: Array<{ label: string; value: ReactNode; mono?: boolean; title?: string; tone?: Tone } | null | false>; cols?: 1 | 2 | 3 | 4; className?: string }) {
  return (
    <dl className={cn("grid gap-x-5 gap-y-3 text-sm", cols === 1 ? "grid-cols-1" : cols === 2 ? "grid-cols-2" : cols === 3 ? "grid-cols-2 md:grid-cols-3" : "grid-cols-2 md:grid-cols-4", className)}>
      {items.filter(Boolean).map((f) => {
        const x = f as Exclude<typeof f, null | false>;
        return (
          <div key={x.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{x.label}</dt>
            <dd title={x.title ?? (typeof x.value === "string" ? x.value : undefined)} className={cn("mt-0.5 truncate", x.mono && "font-mono text-[13px]", x.tone ? TXT[x.tone] : "text-foreground")}>
              {x.value ?? "—"}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * Capacity: what is allocated and what is used, when used is measured. `used` null draws the allocation alone (hatched)
 * and says it isn't measured: allocated capacity is never shown as used.
 */
export function CapacityBar({ label, total, used, format, warnAt = 80, badAt = 90, note }: { label: ReactNode; total: number; used: number | null; format: (n: number) => string; warnAt?: number; badAt?: number; note?: ReactNode }) {
  const pct = used == null || !total ? null : Math.min(100, (used / total) * 100);
  const tone: Tone = pct == null ? "unk" : pct >= badAt ? "bad" : pct >= warnAt ? "warn" : "ok";
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-foreground">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {pct == null ? `${format(total)} allocated` : <><span className={cn("font-medium", TXT[tone])}>{Math.round(pct)}%</span> · {format(used!)} of {format(total)}</>}
        </span>
      </div>
      <div role="meter" aria-label={typeof label === "string" ? label : "capacity"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct == null ? undefined : Math.round(pct)}
        className="h-2 overflow-hidden rounded-full bg-muted">
        {pct == null ? (
          <div className="h-full w-full bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_2px,transparent_2px_6px)] opacity-25" />
        ) : (
          <div className={cn("h-full rounded-full", DOT[tone])} style={{ width: `${Math.max(pct, 1)}%` }} />
        )}
      </div>
      {(note || pct != null) && (
        <p className="text-xs text-muted-foreground">{note ?? `${format(Math.max(0, total - (used ?? 0)))} free`}</p>
      )}
    </div>
  );
}

/** Two independent columns: each stacks its own boxes, so a short box never stretches to match a long one. */
export function TwoStacks({ left, right, wide = "left", className }: { left: ReactNode; right: ReactNode; wide?: "left" | "right" | "even"; className?: string }) {
  return (
    <div className={cn("grid items-start gap-5", wide === "left" ? "xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]" : wide === "right" ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]" : "xl:grid-cols-2", className)}>
      <div className="flex min-w-0 flex-col gap-5">{left}</div>
      <div className="flex min-w-0 flex-col gap-5">{right}</div>
    </div>
  );
}

/** Deep or advanced content beside the page: AWS evidence, full lists, settings. The page stays where it was. */
export function Drawer({ open, onOpenChange, title, description, children, size = "lg" }: { open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; children: ReactNode; size?: "md" | "lg" | "xl" }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className={cn("w-full gap-0 bg-sidebar p-0", size === "md" ? "sm:max-w-md" : size === "lg" ? "sm:max-w-2xl" : "sm:max-w-5xl")}>
        <SheetHeader className="border-b px-5 py-4 pr-12">
          <SheetTitle className="font-heading text-lg font-medium">{title}</SheetTitle>
          {description && <SheetDescription>{description}</SheetDescription>}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

/** One small figure inside a box: value over a label. */
export function Figure({ value, label, tone, className }: { value: ReactNode; label: ReactNode; tone?: Tone; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className={cn("font-heading text-xl leading-tight font-medium tabular-nums", tone ? TXT[tone] : "text-foreground")}>{value}</p>
      <p className="truncate text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/** A thin bar split into parts (done, problems, off…), with the numbers beside it. */
export function PartsBar({ parts, className }: { parts: Array<{ value: number; tone: Tone; label: string }>; className?: string }) {
  const total = parts.reduce((m, p) => m + p.value, 0);
  return (
    <div role="img" aria-label={parts.map((p) => `${p.value} ${p.label}`).join(", ")} className={cn("flex h-1.5 overflow-hidden rounded-full bg-muted", className)}>
      {total > 0 && parts.map((p) => (p.value ? <span key={p.label} title={`${p.value} ${p.label}`} className={DOT[p.tone]} style={{ width: `${(p.value / total) * 100}%` }} /> : null))}
    </div>
  );
}
