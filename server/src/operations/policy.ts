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
  /** One resource only, e.g. one Splunk connection. Empty: every resource the other fields allow. */
  resource_id?: string | null;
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
  resource_id?: string;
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
    (!r.resource_id || r.resource_id === c.resource_id) &&
    (r.environment === null || r.environment.toLowerCase() === c.environment)
  );
}

// Actions that always need an approver, whatever the rules say (owner's decisions, 26 Nov 2026, OPEN_ISSUES Q7, Q8).
// Tags decide which customer a resource belongs to and which operation policies apply; stopping or rebooting takes a
// production server (often a customer's Splunk) offline. None of them is ever allowed straight through.
export const ALWAYS_APPROVE: Record<string, string> = {
  "ec2.tags": "Tag changes always need an approver: tags decide which customer a resource belongs to and which policies apply.",
  "ec2.stop": "Stopping an instance always needs an approver: it takes the server and everything on it offline.",
  "ec2.reboot": "Rebooting an instance always needs an approver: the server and everything on it are offline until it is back.",
  // Splunk Control Center (ADR-0011): searches, alerts and data arriving stop while Splunk is down.
  "splunk.stop": "Stopping Splunk always needs an approver: searches, alerts and data arriving stop until someone starts it again.",
  "splunk.restart": "Restarting Splunk always needs an approver: searches, alerts and data arriving stop until it is back.",
  // Search Studio (ADR-0012): macros feed scheduled searches and alerts; a wrong one silently changes detections.
  "splunk.macro.create": "Macro changes always need an approver: macros feed scheduled searches and alerts.",
  "splunk.macro.update": "Macro changes always need an approver: macros feed scheduled searches and alerts.",
  "splunk.macro.disable": "Disabling a macro always needs an approver: every search that uses it stops working.",
  "splunk.macro.enable": "Macro changes always need an approver: macros feed scheduled searches and alerts.",
  // Configuration Explorer (ADR-0014): one setting can stop data arriving or change every search.
  "splunk.config.apply": "Configuration file changes always need an approver: one setting can stop data arriving or change what every search sees.",
  "splunk.config.rollback": "Putting a configuration file back always needs an approver: it changes what Splunk loads next.",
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
        "No operation policy allows this for your role here. An admin adds a rule under Cloud › Operations › rules, or for a Splunk with Add connection.",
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

// OpsX never stops, reboots or resizes the instance it runs on.
export const SELF_REFUSED = ["ec2.stop", "ec2.reboot", "ec2.resize"];
export const SELF_REASON =
  "This is the instance OpsX itself runs on. OpsX won't stop, reboot or resize it (it would cut itself off mid-operation); do it from the AWS console.";

/**
 * Why an action can't be requested now, in the words every page shows, or null. What a person can't change here comes
 * first (OpsX's own server, paused, no connection, policy), the resource's state last.
 */
export function unavailable(
  a: { id: string; states?: string[] },
  c: { self: boolean; paused: boolean; connection: "ready" | "disabled" | "missing"; policy: { decision: string; reason: string }; state: string | null },
): string | null {
  if (c.self && SELF_REFUSED.includes(a.id)) return SELF_REASON;
  if (c.paused) return "All operations are paused by an admin.";
  if (c.connection === "missing") return "OpsX can only read this account. An admin adds a change role in Cloud › Accounts › Change role and policies.";
  if (c.connection === "disabled") return "The change connection for this account is switched off.";
  if (c.policy.decision === "deny") return c.policy.reason;
  if (a.states && c.state && !a.states.includes(c.state)) return `It is ${c.state}; this needs it ${a.states.join(" or ")}.`;
  return null;
}
