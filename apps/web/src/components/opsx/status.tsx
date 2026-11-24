import { CheckCircle2, CircleDashed, CircleHelp, Loader2, PlugZap, XCircle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// State as icon + word + colour, never colour alone (AGENTS UI rules).

export type Tone = "ok" | "warn" | "bad" | "unknown" | "info" | "running";

const TONE: Record<Tone, { icon: LucideIcon; cls: string }> = {
  ok: { icon: CheckCircle2, cls: "text-status-ok" },
  warn: { icon: CircleDashed, cls: "text-status-warn" },
  bad: { icon: XCircle, cls: "text-status-bad" },
  unknown: { icon: CircleHelp, cls: "text-status-unknown" },
  info: { icon: PlugZap, cls: "text-status-info" },
  running: { icon: Loader2, cls: "text-status-info" },
};

export function StatusText({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  const { icon: Icon, cls } = TONE[tone];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium", cls, className)}>
      <Icon className={cn("size-4 shrink-0", tone === "running" && "animate-spin")} aria-hidden />
      <span>{children}</span>
    </span>
  );
}
