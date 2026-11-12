// Customer tag rules (pure): which OpsX customer a discovered AWS resource belongs to. A rule an admin approved says
// "tag <key> = <value> → customer". Only the resource's own AWS tags count (no inheritance is guessed). When rules give
// one resource two customers, it's marked as a conflict and treated as shared, never assigned to either.

export interface TagRule {
  id: string;
  account_id: string | null;
  tag_key: string;
  tag_value: string;
  customer_id: string;
  customer?: string | null;
}
export interface Tagged {
  account_id: string;
  tags: Record<string, string> | null;
}

export function matchRules<T extends Tagged>(
  r: T,
  rules: TagRule[],
): TagRule[] {
  const tags = r.tags ?? {};
  return rules.filter(
    (x) =>
      (x.account_id === null || x.account_id === r.account_id) &&
      Object.prototype.hasOwnProperty.call(tags, x.tag_key) &&
      tags[x.tag_key] === x.tag_value,
  );
}

// The customer of one resource: by tag rule when exactly one customer matches, else the account's only customer,
// else shared (null). `how` says which, for display.
export function customerFor(
  r: Tagged,
  rules: TagRule[],
  accountCustomers: string[],
): {
  customerId: string | null;
  how: "tag_rule" | "account" | "conflict" | "shared";
  rules: TagRule[];
} {
  const m = matchRules(r, rules);
  const ids = [...new Set(m.map((x) => x.customer_id))];
  if (ids.length === 1)
    return { customerId: ids[0]!, how: "tag_rule", rules: m };
  if (ids.length > 1) return { customerId: null, how: "conflict", rules: m };
  if (accountCustomers.length === 1)
    return { customerId: accountCustomers[0]!, how: "account", rules: [] };
  return { customerId: null, how: "shared", rules: [] };
}
