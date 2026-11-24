import type { ReactNode } from "react";
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

// Page anatomy (docs/05-ui-specification.md §3): header with one primary question, KPI row, primary content.

export function PageHeader({ title, question, actions }: { title: string; question: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{question}</p>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A KPI card: value with its unit and context. `value` null renders "—" with the reason, never 0. */
export function Kpi({
  label,
  value,
  context,
  missingReason,
  action,
}: {
  label: string;
  value: ReactNode | null;
  context: ReactNode;
  missingReason?: string;
  action?: ReactNode;
}) {
  return (
    <Card className="@container/card gap-3 py-5">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">
          {value ?? <span className="text-muted-foreground">—</span>}
        </CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardFooter className="text-sm text-muted-foreground">
        {value === null && missingReason ? missingReason : context}
      </CardFooter>
    </Card>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">{children}</div>;
}
