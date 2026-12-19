import { SetMetadata } from "@nestjs/common";

// Customer scope (Phase 8 M1). A user is limited either to nothing (all customers) or to a list. The rule fails closed:
// a limited user is refused on every route that hasn't declared how it keeps customers apart, so a forgotten route
// can't leak another customer's data.

export const CUSTOMER_SCOPE = "opsx:customer-scope";

/**
 * - `global`: the answer holds no customer data (own account, health, catalogues).
 * - `filtered`: the handler itself returns only the user's customers (it uses `allowedCustomers`).
 * - `{ param }`: the customer id is this route parameter; the guard checks it.
 */
export type ScopeRule = "global" | "filtered" | { param: string };
export const CustomerScope = (rule: ScopeRule) => SetMetadata(CUSTOMER_SCOPE, rule);

export const NOT_DECLARED = "Your account is limited to some customers, and this page isn't available to limited accounts yet.";
export const NOT_YOURS = "Your account doesn't include this customer.";

/** Why a limited user may not call the route (null = allowed). `allowed` null = not limited. */
export function scopeProblem(rule: ScopeRule | undefined, allowed: ReadonlySet<string> | null, params: Record<string, string | undefined>): string | null {
  if (!allowed) return null;
  if (!rule) return NOT_DECLARED;
  if (rule === "global" || rule === "filtered") return null;
  const id = params[rule.param]?.toLowerCase();
  return id && allowed.has(id) ? null : NOT_YOURS;
}

/** For `filtered` handlers: the SQL parameter of `($n::uuid[] IS NULL OR customer_id = ANY($n))`. */
export const allowedCustomers = (auth: { customers: ReadonlySet<string> | null }): string[] | null => (auth.customers ? [...auth.customers] : null);
