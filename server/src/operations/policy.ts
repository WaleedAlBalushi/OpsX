import type { Risk } from "./catalog";

// Operation policy (ADR-0010 rule 3): authorization and approval are separate answers. No matching rule = denied;
// deny beats approve beats allow. Whatever the rules say, high risk needs one approver and critical two.

export interface PolicyRule {
  id: string;
  effect: "allow" | "approve" | "deny";
  roles: string[];
  actions: string[];
  account_ref: string | null;
  region: string | null;
  customer_id: string | null;
  resource_type: string | null;
  environment: string | null;
  note: string;
}

export interface PolicyContext {
  role: string;
  action: string;
  account_ref: string;
  region: string;
  customer_id: string | null;
  resource_type: string;
  environment: string | null;
  risk: Risk;
}

export interface Decision {
  decision: "deny" | "allow" | "approve";
  approvals: 0 | 1 | 2;
  rule: string | null;
  reason: string;
}

export function matches(r: PolicyRule, c: PolicyContext): boolean {
  return (
    r.roles.includes(c.role) &&
    (!r.actions.length || r.actions.includes(c.action)) &&
    (r.account_ref === null || r.account_ref === c.account_ref) &&
    (r.region === null || r.region === c.region) &&
    (r.customer_id === null || r.customer_id === c.customer_id) &&
    (r.resource_type === null || r.resource_type === c.resource_type) &&
    (r.environment === null || r.environment.toLowerCase() === c.environment)
  );
}

// Actions that always need an approver, whatever the rules say (owner's decision, 26 Nov 2026, OPEN_ISSUES Q7).
// Tags decide which customer a resource belongs to and which operation policies apply, so a tag change is never
// allowed straight through, even at low risk.
export const ALWAYS_APPROVE: Record<string, string> = {
  "ec2.tags": "Tag changes always need an approver: tags decide which customer a resource belongs to and which policies apply.",
};

export function decide(rules: PolicyRule[], c: PolicyContext): Decision {
  if (c.role === "viewer")
    return {
      decision: "deny",
      approvals: 0,
      rule: null,
      reason: "Viewers can't run operations.",
    };
  const m = rules.filter((r) => matches(r, c));
  const deny = m.find((r) => r.effect === "deny");
  if (deny)
    return {
      decision: "deny",
      approvals: 0,
      rule: deny.id,
      reason: `Denied by policy: ${deny.note}`,
    };
  const approve = m.find((r) => r.effect === "approve");
  const allow = m.find((r) => r.effect === "allow");
  if (!approve && !allow)
    return {
      decision: "deny",
      approvals: 0,
      rule: null,
      reason:
        "No operation policy allows this for your role here. An admin adds policies in AWS Operations › Accounts & Regions.",
    };
  const always = ALWAYS_APPROVE[c.action];
  const floor = c.risk === "critical" ? 2 : c.risk === "high" || always ? 1 : 0;
  if (approve || floor) {
    const r = approve ?? allow!;
    return {
      decision: "approve",
      approvals: Math.max(1, floor) as 1 | 2,
      rule: r.id,
      reason: approve
        ? `Needs approval by policy: ${approve.note}`
        : c.risk === "high" || c.risk === "critical"
          ? `Allowed by policy (${allow!.note}), but ${c.risk} risk always needs ${floor === 2 ? "two approvers" : "an approver"}.`
          : `Allowed by policy (${allow!.note}). ${always}`,
    };
  }
  return {
    decision: "allow",
    approvals: 0,
    rule: allow!.id,
    reason: `Allowed by policy: ${allow!.note}`,
  };
}
