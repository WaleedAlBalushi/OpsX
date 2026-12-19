// API call ledger (docs/04-security-and-cost.md D10 C8). Every AWS call OpsX makes is counted per
// Region × service × operation, with a price estimate from the table below. The table states what AWS charges for
// the call itself; it is an estimate (prices vary by Region and free tiers), and is labelled as such everywhere.

export interface CallRecord {
  region: string;
  service: string;
  operation: string;
  units: number;
  error: boolean;
}

export interface LedgerLine {
  region: string;
  service: string;
  operation: string;
  calls: number;
  units: number;
  errors: number;
  estUsd: number;
}

/** USD per billed unit, by service and operation. Unlisted = no per-call charge known (control-plane reads). */
export const PRICES: Record<string, { perUnit: number; unit: string; source: string }> = {
  // $0.01 per 1,000 metrics requested; GetMetricData is outside the CloudWatch API free tier.
  "CloudWatch:GetMetricData": { perUnit: 0.01 / 1000, unit: "metric", source: "aws.amazon.com/cloudwatch/pricing" },
  // $0.01 per request (each page counts).
  "CostExplorer:GetCostAndUsage": {
    perUnit: 0.01,
    unit: "request",
    source: "aws.amazon.com/aws-cost-management/pricing",
  },
  "CostExplorer:GetCostForecast": {
    perUnit: 0.01,
    unit: "request",
    source: "aws.amazon.com/aws-cost-management/pricing",
  },
  "CostExplorer:GetAnomalies": { perUnit: 0.01, unit: "request", source: "assumed billable (safe side)" },
};

export function priceOf(service: string, operation: string, units: number): number {
  const p = PRICES[`${service}:${operation}`];
  return p ? p.perUnit * units : 0;
}

export class Ledger {
  private readonly lines = new Map<string, LedgerLine>();

  record(r: CallRecord): void {
    const key = `${r.region}|${r.service}|${r.operation}`;
    const l = this.lines.get(key) ?? {
      region: r.region,
      service: r.service,
      operation: r.operation,
      calls: 0,
      units: 0,
      errors: 0,
      estUsd: 0,
    };
    l.calls += 1;
    l.units += r.units;
    if (r.error) l.errors += 1;
    l.estUsd += priceOf(r.service, r.operation, r.units);
    this.lines.set(key, l);
  }

  /** Lines recorded since the last drain (then cleared), for a durable write. */
  drain(): LedgerLine[] {
    const out = [...this.lines.values()];
    this.lines.clear();
    return out;
  }

  get calls(): number {
    let n = 0;
    for (const l of this.lines.values()) n += l.calls;
    return n;
  }
}

export interface Budget {
  callsPerDay: number;
  usdPerDay: number;
}

export interface Spent {
  calls: number;
  usd: number;
}

/** null = within budget; otherwise the reason collection pauses until the next UTC day. */
export function overBudget(spent: Spent, budget: Budget): string | null {
  if (spent.calls >= budget.callsPerDay)
    return `Daily call budget reached (${spent.calls} of ${budget.callsPerDay} calls). Collection resumes at 00:00 UTC.`;
  if (spent.usd >= budget.usdPerDay)
    return `Daily cost budget reached (est. $${spent.usd.toFixed(4)} of $${budget.usdPerDay.toFixed(2)}). Collection resumes at 00:00 UTC.`;
  return null;
}
