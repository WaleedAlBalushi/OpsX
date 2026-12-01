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

// Phase 5: the one tag key cost is allocated by. Grouping cost by two keys would count the same cost twice, so OpsX
// uses the key most approved rules use (ties: alphabetical) and lists the others as not used for cost.
export function allocationKey(rules: Array<{ tag_key: string }>): {
  key: string | null;
  unused: string[];
} {
  const n = new Map<string, number>();
  for (const r of rules) n.set(r.tag_key, (n.get(r.tag_key) ?? 0) + 1);
  const keys = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { key: keys[0]?.[0] ?? null, unused: keys.slice(1).map(([k]) => k) };
}

// The customer of one resource: by tag rule when exactly one customer matches, else the account's only customer,
// else shared (null). `how` says which, for display.
// Which customer a resource belongs to, and how OpsX knows (owner decision D5, 1 Dec). A tag rule wins. The account's
// one customer applies only when nothing OpsX knows says otherwise: if an OpsX connection on this instance belongs to
// another customer (R18: opsx-splunk-02 serves Cedar in an account mapped to Aster), it stays unattributed and says why.
export function attribution(
  owner: { customerId: string | null; how: string; rules: Array<{ tag_key: string; tag_value: string }> },
  ownerName: string | null,
  links: Array<{ connection: { name: string; customer: string | null; customerId: string | null } }>,
) {
  const rules = owner.rules.map((r) => `${r.tag_key} = ${r.tag_value}`);
  const other = links.filter((l) => l.connection.customerId && l.connection.customerId !== owner.customerId);
  if (owner.how === "account" && other.length)
    return {
      id: null,
      name: null,
      how: "evidence_conflict",
      rules,
      note: `The account belongs to ${ownerName ?? "one customer"}, but OpsX connection ${other.map((l) => `${l.connection.name} (${l.connection.customer ?? "another customer"})`).join(", ")} runs on it. Add a tag rule to say whose it is.`,
    };
  const note =
    owner.how === "tag_rule"
      ? `Tag rule ${rules.join(", ")}.`
      : owner.how === "account"
        ? "The AWS account belongs to this customer only."
        : owner.how === "conflict"
          ? `Tag rules give it to several customers (${rules.join(", ")}).`
          : "The account is shared or has no customer, and no tag rule matches.";
  return { id: owner.customerId, name: ownerName, how: owner.how, rules, note };
}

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
