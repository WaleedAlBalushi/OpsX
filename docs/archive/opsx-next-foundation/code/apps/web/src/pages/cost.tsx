import type { CostOverview } from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlugZap, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { DataState } from "@/components/opsx/data-state";
import { DayBars } from "@/components/opsx/day-bars";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, messageOf } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { useCan } from "@/lib/session";

// Cost Intelligence (Phase 2c part 2). Three kinds of number, each labelled: AWS's billing figures (with AWS's
// "estimated" flag), OpsX's comparisons of those figures, and OpsX's own measured cost of reading the account.

const money = (v: number | null | undefined, unit = "USD") => {
  if (v == null) return "—";
  const sign = v < 0 ? "−" : "";
  const abs = Math.abs(v).toFixed(2);
  return unit === "USD" ? `${sign}$${abs}` : `${sign}${abs} ${unit}`;
};

const PART_LABEL: Record<string, string> = {
  daily: "Daily cost",
  record_types: "Credits and refunds",
  forecast: "AWS forecast",
  budgets: "Budgets",
};
const PART_STATE: Record<string, string> = {
  denied: "denied by IAM",
  not_enabled: "Cost Explorer not enabled",
  failed: "failed",
  cap: "daily request cap reached",
};

export function CostPage() {
  const [connection, setConnection] = useState<string | undefined>();
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["cost", connection ?? ""],
    queryFn: () => api.get<CostOverview>(`/aws/cost${connection ? `?connection=${connection}` : ""}`),
  });
  const refresh = useMutation({
    mutationFn: (id: string) => api.post(`/aws/connections/${id}/billing-refresh`),
    onSuccess: async () => {
      toast.success("Cost refresh queued. Cost Explorer requests count against the daily cap.");
      await qc.invalidateQueries({ queryKey: ["cost"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const header = (actions?: React.ReactNode) => (
    <PageHeader
      title="Cost Intelligence"
      question="What does it cost, why did it change, and what does OpsX itself cost?"
      actions={actions}
    />
  );
  if (q.isLoading)
    return (
      <>
        {header()}
        <DataState kind="loading" rows={6} />
      </>
    );
  if (q.error)
    return (
      <>
        {header()}
        <DataState kind="error" error={q.error} onRetry={() => void q.refetch()} />
      </>
    );
  const d = q.data!;
  if (!d.connections.length)
    return (
      <>
        {header()}
        <DataState
          kind="not-connected"
          title="No AWS account connected"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/customers">
                <PlugZap /> Connect an account
              </Link>
            </Button>
          }
        >
          Costs come from AWS Cost Explorer through a connected account. Nothing is estimated without it.
        </DataState>
      </>
    );

  const picker =
    d.connections.length > 1 ? (
      <Select value={d.connectionId ?? undefined} onValueChange={setConnection}>
        <SelectTrigger className="w-64" aria-label="AWS connection">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {d.connections.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.environment_name} · {c.tenant_name}
              {c.billing_enabled ? "" : " (cost off)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : null;
  const chosen = d.connections.find((c) => c.id === d.connectionId);
  const refreshBtn =
    d.billingEnabled && chosen && can({ kind: "environment.manage", tenantId: chosen.tenant_id }) ? (
      <Button
        variant="outline"
        onClick={() => refresh.mutate(chosen.id)}
        disabled={refresh.isPending || d.ce.usedToday >= d.ce.cap}
      >
        <RefreshCw /> Refresh costs
      </Button>
    ) : null;
  const failing = Object.entries(d.parts).filter(([, p]) => p.state !== "ok");
  const credits =
    d.aws?.recordTypes.filter((r) => /credit|refund/i.test(r.key)).reduce((s, r) => s + r.amount, 0) ?? null;

  return (
    <>
      {header(
        <>
          {picker}
          {refreshBtn}
        </>,
      )}
      {!d.billingEnabled ? (
        <DataState
          kind="not-connected"
          title="Cost reading is off for this account"
          action={
            d.connectionId ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/customers/aws/${d.connectionId}`}>Turn it on in the connection's Setup</Link>
              </Button>
            ) : undefined
          }
        >
          Reading costs needs three billing permissions and Cost Explorer requests (charged per request, capped per
          day). It is off until an administrator turns it on.
        </DataState>
      ) : (
        <>
          {failing.length > 0 && (
            <DataState kind="partial" title="Some cost data couldn't be read">
              {failing.map(([k, p]) => `${PART_LABEL[k] ?? k}: ${PART_STATE[p.state] ?? p.state}`).join(" · ")}. What
              was read before is kept and dated.
            </DataState>
          )}
          {!d.aws ? (
            <DataState kind="empty" title="No cost read yet">
              The first daily refresh hasn't completed.{" "}
              {d.refreshedAt ? "" : "It runs once the connection's doctor passes."}
            </DataState>
          ) : (
            <>
              <KpiRow>
                <Kpi
                  label="Month to date · AWS"
                  value={money(d.aws.mtd, d.aws.unit)}
                  context={`Before credits and refunds · read ${formatAgo(d.refreshedAt)}`}
                />
                <Kpi
                  label="Same days last month · OpsX comparison"
                  value={d.opsx ? money(d.opsx.prevSame, d.aws.unit) : null}
                  context={d.opsx ? `Whole last month ${money(d.opsx.prevMonth, d.aws.unit)}` : ""}
                />
                <Kpi
                  label="Rest of month · AWS forecast"
                  value={d.aws.forecast ? money(d.aws.forecast.amount, d.aws.forecast.unit) : null}
                  missingReason="AWS gave no forecast (needs some history)"
                  context={
                    d.aws.forecast
                      ? `${d.aws.forecast.from} to ${d.aws.forecast.to} · 80% range ${money(d.aws.forecast.low)}–${money(d.aws.forecast.high)}`
                      : ""
                  }
                />
                <Kpi
                  label="Credits and refunds this month · AWS"
                  value={credits === null ? null : money(credits, d.aws.unit)}
                  context="Negative amounts reduce the bill"
                />
              </KpiRow>
              <Card>
                <CardHeader>
                  <CardTitle>Daily cost · AWS</CardTitle>
                  <CardDescription>
                    Before credits, by day, as Cost Explorer reported it. AWS updates these numbers at least daily.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <DayBars days={d.aws.daily} unit={d.aws.unit} label="Daily cost" />
                </CardContent>
              </Card>
              <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>By service</CardTitle>
                    <CardDescription>
                      AWS's figures; the comparison column is OpsX's (same number of days last month).
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {!d.aws.services.length ? (
                      <DataState kind="empty">No service cost above one cent.</DataState>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Service</TableHead>
                            <TableHead className="text-right">This month</TableHead>
                            <TableHead className="text-right">Same days last month</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {d.aws.services.slice(0, 12).map((s) => (
                            <TableRow key={s.service}>
                              <TableCell className="max-w-64 truncate" title={s.service}>
                                {s.service}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{money(s.mtd, d.aws!.unit)}</TableCell>
                              <TableCell className="text-right tabular-nums text-muted-foreground">
                                {money(s.prevSame, d.aws!.unit)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
                <div className="grid grid-cols-1 gap-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Increases · OpsX comparison</CardTitle>
                      <CardDescription>
                        Services whose last 7 days cost clearly more than the 7 before, from AWS's daily numbers.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {!d.opsx?.increases.length ? (
                        <DataState kind="empty">No clear increase in the last 7 days.</DataState>
                      ) : (
                        <ul className="divide-y text-sm">
                          {d.opsx.increases.map((x) => (
                            <li key={x.service} className="flex justify-between gap-3 py-2">
                              <span className="truncate">{x.service}</span>
                              <span className="tabular-nums">
                                {money(x.prev7)} → {money(x.last7)}
                                {x.change !== null && (
                                  <span className="text-muted-foreground"> (+{Math.round(x.change * 100)}%)</span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Budgets · AWS</CardTitle>
                      <CardDescription>
                        Your AWS Budgets as AWS calculates them (their own filters and cost types).
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {d.aws.budgets === null ? (
                        <DataState kind="partial" title="Budgets not read">
                          The budgets read failed; see the note above.
                        </DataState>
                      ) : !d.aws.budgets.length ? (
                        <DataState kind="empty">No AWS budget is defined in this account.</DataState>
                      ) : (
                        <ul className="grid gap-3">
                          {d.aws.budgets.map((b) => {
                            const pct = b.limit && b.actual !== null ? (b.actual / b.limit) * 100 : null;
                            return (
                              <li key={b.name} className="grid gap-1">
                                <div className="flex justify-between gap-2 text-sm">
                                  <span className="font-medium">{b.name}</span>
                                  <StatusText
                                    tone={pct === null ? "unknown" : pct >= 100 ? "bad" : pct >= 80 ? "warn" : "ok"}
                                  >
                                    {pct === null ? "no amount" : `${Math.round(pct)}% used`}
                                  </StatusText>
                                </div>
                                <div
                                  className="h-2 overflow-hidden rounded-full bg-muted"
                                  role="meter"
                                  aria-valuenow={pct ?? 0}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-label={`${b.name} budget used`}
                                >
                                  <div
                                    className={
                                      pct !== null && pct >= 100 ? "h-full bg-status-bad" : "h-full bg-chart-2"
                                    }
                                    style={{ width: `${Math.min(pct ?? 0, 100)}%` }}
                                  />
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {money(b.actual, b.unit ?? "USD")} of {money(b.limit, b.unit ?? "USD")}{" "}
                                  {b.timeUnit?.toLowerCase() ?? ""}
                                  {b.forecast !== null && ` · AWS forecast ${money(b.forecast, b.unit ?? "USD")}`}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </div>
            </>
          )}
        </>
      )}
      <OwnCost own={d.own} ce={d.ce} billing={d.billingEnabled} />
    </>
  );
}

function OwnCost({ own, ce, billing }: { own: CostOverview["own"]; ce: CostOverview["ce"]; billing: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          What OpsX itself costs this account
          {own.withinTargets === true && <Badge variant="secondary">Within targets</Badge>}
          {own.withinTargets === false && <Badge variant="destructive">Above targets</Badge>}
        </CardTitle>
        <CardDescription>
          Measured: every AWS call OpsX made, from its ledger, at AWS list prices. Each call is also one CloudTrail
          management event in this account. The monthly figures are a projection from the measured days, not a bill.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <div className="text-sm text-muted-foreground">
              Measured ({own.days} complete day{own.days === 1 ? "" : "s"})
            </div>
            <div className="text-xl font-semibold tabular-nums">
              {own.calls.toLocaleString()} calls · ${own.usd.toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-sm text-muted-foreground">
              Projected per month (target ≤ ${own.targets.usdPerMonth})
            </div>
            <div className="text-xl font-semibold tabular-nums">
              {own.usdPerMonth === null ? "—" : `$${own.usdPerMonth.toFixed(2)}`}
            </div>
          </div>
          <div>
            <div className="text-sm text-muted-foreground">
              Events per month (target ≤ {own.targets.eventsPerMonth.toLocaleString()})
            </div>
            <div className="text-xl font-semibold tabular-nums">
              {own.eventsPerMonth === null ? "—" : Math.round(own.eventsPerMonth).toLocaleString()}
            </div>
          </div>
        </div>
        {own.withinTargets === null && (
          <p className="text-sm text-muted-foreground">
            The targets are judged after 7 complete days of measurement{own.days ? ` (${own.days} so far)` : ""}.
          </p>
        )}
        {billing && (
          <p className="text-sm text-muted-foreground">
            Cost Explorer today: {ce.usedToday} of {ce.cap} requests ($0.01 each).
          </p>
        )}
        {own.byService.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Call (7 complete days)</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Est. cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {own.byService.map((s) => (
                <TableRow key={`${s.service}:${s.operation}`}>
                  <TableCell className="font-mono text-xs">
                    {s.service}:{s.operation}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{s.calls.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">${s.usd.toFixed(4)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">
          Not included: logging costs these calls may cause in this account (CloudTrail copies, GuardDuty), estimated in
          docs D10.
        </p>
      </CardContent>
    </Card>
  );
}
