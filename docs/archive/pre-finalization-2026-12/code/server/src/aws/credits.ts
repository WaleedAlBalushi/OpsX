// AWS credits as AWS reports them (Phase 5). The AWS Billing API's GetCredits (API version 2023-09-07) returns each
// credit's initial and remaining amount, start, expiry and status. OpsX only reads it: it never redeems or changes a
// credit. The SDK package (@aws-sdk/client-billing) is optional: until the owner approves adding it, OpsX says the
// remaining balance is unavailable and never estimates it.

export interface CreditMoney {
  amount: number | null;
  currency: string | null;
}
export interface Credit {
  id: string | null;
  type: string | null;
  description: string | null;
  status: string | null;
  initial: CreditMoney;
  remaining: CreditMoney;
  // AWS's own estimate including open (not yet final) bills.
  estimated: CreditMoney;
  start: string | null;
  expires: string | null;
  // When the balance reached zero, if it did.
  exhausted: string | null;
  services: string[];
}

export class BillingSdkMissing extends Error {
  constructor() {
    super(
      "Remaining credits need the AWS Billing SDK package (@aws-sdk/client-billing), which waits for the owner's approval.",
    );
    this.name = "Unavailable";
  }
}

const money = (m: unknown): CreditMoney => {
  const x = (m ?? {}) as { currencyAmount?: unknown; currencyCode?: unknown };
  const n = Number(x.currencyAmount);
  return {
    amount: x.currencyAmount === undefined || x.currencyAmount === null || !Number.isFinite(n) ? null : n,
    currency: typeof x.currencyCode === "string" ? x.currencyCode : null,
  };
};

// AWS documents these as timestamps in epoch seconds; the SDK may hand back a Date. Both become an ISO date-time.
export function isoOf(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  if (typeof v === "number") {
    const ms = v > 1e12 ? v : v * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n) && /^\d+(\.\d+)?$/.test(v)) return isoOf(n);
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  return null;
}

export function parseCredits(items: unknown[] | undefined): Credit[] {
  return (items ?? []).map((raw) => {
    const c = (raw ?? {}) as Record<string, unknown>;
    return {
      id: typeof c.creditId === "string" ? c.creditId : null,
      type: typeof c.creditType === "string" ? c.creditType : null,
      description: typeof c.description === "string" ? c.description : null,
      status: typeof c.creditStatus === "string" ? c.creditStatus : null,
      initial: money(c.initialAmount),
      remaining: money(c.remainingAmount),
      estimated: money(c.estimatedAmount),
      start: isoOf(c.startDate),
      expires: isoOf(c.endDate),
      exhausted: isoOf(c.exhaustDate),
      services: Array.isArray(c.applicableProductNames)
        ? c.applicableProductNames.filter((s): s is string => typeof s === "string")
        : [],
    };
  });
}

interface BillingSdk {
  BillingClient: new (cfg: unknown) => { send(c: unknown): Promise<any>; destroy(): void };
  GetCreditsCommand: new (input: Record<string, unknown>) => unknown;
}

// The package name is held in a variable so TypeScript doesn't need it installed; a missing package means "not yet".
const BILLING_SDK = "@aws-sdk/client-billing";
export async function loadBillingSdk(): Promise<BillingSdk | null> {
  try {
    const m = (await import(BILLING_SDK)) as Partial<BillingSdk>;
    return m.BillingClient && m.GetCreditsCommand ? (m as BillingSdk) : null;
  } catch {
    return null;
  }
}

// Reads every credit active since `from` for the account, paged (at most 5 pages). The Billing API isn't Cost Explorer,
// so it doesn't use the Cost Explorer request budget.
export async function readCredits(
  client: { send(c: unknown): Promise<any> },
  Command: BillingSdk["GetCreditsCommand"],
  accountId: string,
  from: Date,
): Promise<Credit[]> {
  const all: unknown[] = [];
  let token: string | undefined;
  for (let page = 0; page < 5; page++) {
    const o = await client.send(
      new Command({ accountId, startDate: from, ...(token ? { nextToken: token } : {}) }),
    );
    all.push(...((o?.credits as unknown[]) ?? []));
    token = typeof o?.nextToken === "string" && o.nextToken ? o.nextToken : undefined;
    if (!token) break;
  }
  return parseCredits(all);
}
