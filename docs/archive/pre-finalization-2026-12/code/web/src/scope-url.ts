// The customer and time window every page shares live in the address (P1, docs/rebuild/UX_REDESIGN_PLAN.md), so Back
// and Forward restore them, a reload keeps them and a copied link opens the same view. Pure: tested in
// scope-url.test.ts.
//
//   ?customer=<id>   one customer       ?customer=all   All customers (written out, so "absent" can mean "not set yet")
//   ?hours=6|24|168  the time window
//
// A page address without them is filled in from the current choice (replacing that history entry, never adding one).

export const ALL = "all";
export const WINDOW_HOURS = [6, 24, 168] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The customer a URL names: an id, null for All customers, undefined when the URL doesn't say. */
export function customerOf(params: URLSearchParams): string | null | undefined {
  const v = params.get("customer");
  if (v === null) return undefined;
  if (v === "" || v === ALL) return null;
  return UUID.test(v) ? v : undefined; // anything else is ignored, never trusted as an id
}

/** For pages that read ?customer= as "this customer, else fall back": an id or null. */
export const customerParam = (params: URLSearchParams): string | null => customerOf(params) ?? null;

/** The time window a URL names, or undefined when it names none (or an unsupported one). */
export function hoursOf(params: URLSearchParams): number | undefined {
  const n = Number(params.get("hours"));
  return (WINDOW_HOURS as readonly number[]).includes(n) ? n : undefined;
}

/** Which of the two a page uses (nav.ts headerControls). Part 4: a page only carries the ones it uses. */
export interface Uses {
  customer: boolean;
  time: boolean;
}
const BOTH: Uses = { customer: true, time: true };

/** The search string with the customer and window set to these values (only the ones the page uses). */
export function withScope(search: string, customer: string | null, hours: number, uses: Uses = BOTH): string {
  const p = new URLSearchParams(search);
  if (uses.customer) p.set("customer", customer ?? ALL);
  if (uses.time) p.set("hours", String(hours));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/**
 * The search string that makes the address carry exactly what the page uses: fills a missing customer or window, and
 * drops one the page doesn't use (a stale ?customer= on an AWS or resource page). Null when nothing changes.
 */
export function fillScope(search: string, customer: string | null, hours: number, uses: Uses = BOTH): string | null {
  const p = new URLSearchParams(search);
  const needCustomer = uses.customer && customerOf(p) === undefined;
  const needTime = uses.time && hoursOf(p) === undefined;
  const extra = (!uses.customer && p.has("customer")) || (!uses.time && p.has("hours"));
  if (!needCustomer && !needTime && !extra) return null;
  if (!uses.customer) p.delete("customer");
  if (!uses.time) p.delete("hours");
  return withScope(p.toString(), customerOf(p) === undefined ? customer : (customerOf(p) ?? null), hoursOf(p) ?? hours, uses);
}
