import { AlertTriangle, CircleSlash, Clock, Inbox, PlugZap, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/api";
import { cn } from "@/lib/utils";

// One component for every non-happy state (docs/05-ui-specification.md §4). Pages never invent placeholder
// values: they render one of these instead.

type Kind = "loading" | "empty" | "error" | "not-connected" | "stale" | "partial" | "planned";

const ICON: Record<Exclude<Kind, "loading">, typeof Inbox> = {
  empty: Inbox,
  error: AlertTriangle,
  "not-connected": PlugZap,
  stale: Clock,
  partial: CircleSlash,
  planned: Clock,
};

interface Props {
  kind: Kind;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  error?: unknown;
  onRetry?: () => void;
  rows?: number;
  className?: string;
}

export function DataState({ kind, title, children, action, error, onRetry, rows = 3, className }: Props) {
  if (kind === "loading")
    return (
      <div className={cn("space-y-2", className)} aria-busy="true" aria-live="polite">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  if (kind === "stale" || kind === "partial")
    return (
      <Alert className={className}>
        {kind === "stale" ? <Clock /> : <CircleSlash />}
        <AlertTitle>{title ?? (kind === "stale" ? "This data is old" : "Some data is missing")}</AlertTitle>
        <AlertDescription>{children}</AlertDescription>
      </Alert>
    );
  const Icon = ICON[kind];
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center",
        className,
      )}
    >
      <Icon className={cn("size-8", kind === "error" ? "text-status-bad" : "text-muted-foreground")} aria-hidden />
      <div className="max-w-md space-y-1">
        <p className="font-medium">
          {title ??
            (kind === "error" ? "Couldn't load this" : kind === "not-connected" ? "Not connected" : "Nothing here yet")}
        </p>
        <div className="text-sm text-muted-foreground">
          {kind === "error" && !children ? messageOf(error) : children}
        </div>
      </div>
      {(action || onRetry) && (
        <div className="flex gap-2">
          {action}
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw /> Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
