import { CircleCheck, CircleHelp, OctagonX, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { STATE_WORD } from "../console/ui";

// One status vocabulary and one status look for every V3 page: an icon and a word, never colour alone.
// Words come from STATE_WORD (console/ui.tsx), shared with the old pages, so old and new never disagree.

export type Tone = "ok" | "warn" | "bad" | "unk" | "info";

export const toneOf = (condition: string | null | undefined): Tone =>
  condition === "healthy" ? "ok" : condition === "degraded" ? "warn" : condition === "broken" ? "bad" : "unk";

const TEXT: Record<Tone, string> = {
  ok: "text-status-ok",
  warn: "text-status-warn",
  bad: "text-status-bad",
  unk: "text-status-unknown",
  info: "text-status-info",
};
const SOFT: Record<Tone, string> = {
  ok: "bg-status-ok/12 text-status-ok ring-status-ok/25",
  warn: "bg-status-warn/12 text-status-warn ring-status-warn/25",
  bad: "bg-status-bad/12 text-status-bad ring-status-bad/25",
  unk: "bg-muted text-muted-foreground ring-border",
  info: "bg-status-info/12 text-status-info ring-status-info/25",
};
const DOT: Record<Tone, string> = {
  ok: "bg-status-ok",
  warn: "bg-status-warn",
  bad: "bg-status-bad",
  unk: "bg-status-unknown",
  info: "bg-status-info",
};
export const toneText = (t: Tone) => TEXT[t];

/** A status as a shape (docs/design/DESIGN_LANGUAGE.md §5): Broken diamond, Degraded triangle, Unknown dashed ring,
 *  Healthy dot, Recovering open ring. Always next to a word; never the only signal. */
export type PipState = "broken" | "degraded" | "unknown" | "healthy" | "recovering" | "none";
export const pipOf = (condition: string | null | undefined, recovering = false): PipState =>
  recovering ? "recovering" : condition === "broken" || condition === "degraded" || condition === "healthy" ? condition : "unknown";
export function StatusPip({ state, className }: { state: PipState; className?: string }) {
  return <span aria-hidden className={cn("ox-pip", className)} data-s={state} />;
}

export function StatusIcon({ tone, className }: { tone: Tone; className?: string }) {
  const Icon = tone === "ok" ? CircleCheck : tone === "warn" ? TriangleAlert : tone === "bad" ? OctagonX : CircleHelp;
  return <Icon aria-hidden className={cn("size-4 shrink-0", TEXT[tone], className)} />;
}

/** A state as a small pill: icon + word. `label` overrides the word (e.g. "Integration unavailable"). */
export function StatusBadge({
  condition,
  tone,
  label,
  className,
}: {
  condition?: string | null;
  tone?: Tone;
  label?: string;
  className?: string;
}) {
  const t = tone ?? toneOf(condition);
  const word = label ?? (condition ? (STATE_WORD[condition] ?? condition) : "Not checked");
  return (
    <span
      data-badge
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        SOFT[t],
        className,
      )}
    >
      {/* The status shape (design language §5); info has no condition, so it keeps its icon. */}
      {t === "info" ? <StatusIcon tone={t} className="size-3.5" /> : <StatusPip state={PIP[t]} className="mr-0.5 scale-90" />}
      {word}
    </span>
  );
}

const PIP: Record<Exclude<Tone, "info">, PipState> = { ok: "healthy", warn: "degraded", bad: "broken", unk: "unknown" };

export function StatusDot({ tone, label }: { tone: Tone; label?: string }) {
  // A condition dot is its status shape (design language §5); a plain info dot stays a dot.
  if (tone !== "info")
    return (
      <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="inline-flex shrink-0 items-center">
        <StatusPip state={PIP[tone]} className="scale-90" />
      </span>
    );
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT[tone])}
    />
  );
}

/** Age of an ISO time in words, from now: "now", "4 min", "3 h", "2 d". */
export function ago(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const min = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} d`;
}

/** For sentences: "just now", "5 min ago", "3 h ago" (ago() + " ago" read "now ago"). Null when there is no time. */
export function agoText(iso: string | null | undefined, now = Date.now()): string | null {
  const a = ago(iso, now);
  return a === null ? null : a === "now" ? "just now" : `${a} ago`;
}
