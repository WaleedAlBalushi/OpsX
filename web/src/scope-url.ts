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

/** The search string with the customer and window set to these values. */
export function withScope(search: string, customer: string | null, hours: number): string {
  const p = new URLSearchParams(search);
  p.set("customer", customer ?? ALL);
  p.set("hours", String(hours));
  return `?${p.toString()}`;
}

/** If the URL is missing the customer or the window, the search string that fills them in; otherwise null. */
export function fillScope(search: string, customer: string | null, hours: number): string | null {
  const p = new URLSearchParams(search);
  if (customerOf(p) !== undefined && hoursOf(p) !== undefined) return null;
  return withScope(search, customerOf(p) === undefined ? customer : (customerOf(p) ?? null), hoursOf(p) ?? hours);
}
