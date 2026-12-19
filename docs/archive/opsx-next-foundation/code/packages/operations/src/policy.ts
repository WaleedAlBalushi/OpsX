import type { Role } from "@opsx/contracts";
import type { Risk } from "./types";

// Who may change what, and how many people must agree (docs/04-security-and-cost.md D9 §1–2). Authorization and
// approval are separate answers. Ported from OpsX v2 `operations/policy.ts` (deny > approve > allow, no matching rule =
// denied) with the D9 matrix added as a floor: it closes gap G3 (a production reboot ran with 0 approvals).

// --- Environment (owner decision 4) -----------------------------------------------------------------------------------

export type EnvClass = "production" | "non_production";
const NON_PRODUCTION = new Set(["dev", "development", "test", "testing", "lab", "staging", "stage", "sandbox", "qa"]);
const PRODUCTION = new Set(["prod", "production"]);

/** The resource's environment from its `Environment` / `environment` tag. No tag, or an unknown value, is production. */
export function environmentOf(tags: Record<string, string>): { cls: EnvClass; value: string | null; reason: string } {
  const key = Object.keys(tags).find((k) => k.toLowerCase() === "environment");
  const value = key ? tags[key]!.trim().toLowerCase() || null : null;
  if (value && NON_PRODUCTION.has(value)) return { cls: "non_production", value, reason: `Tag ${key}=${tags[key!]}` };
  if (value && PRODUCTION.has(value)) return { cls: "production", value, reason: `Tag ${key}=${tags[key!]}` };
  return {
    cls: "production",
    value,
    reason: value
      ? `Tag ${key}=${tags[key!]} isn't a known non-production value, so it counts as production`
      : "No Environment tag, so it counts as production",
  };
}

// --- Approval matrix (D9 §2) ------------------------------------------------------------------------------------------

export const MATRIX: Record<Risk, Record<EnvClass, 0 | 1 | 2>> = {
  low: { non_production: 0, production: 0 },
  medium: { non_production: 0, production: 1 },
  high: { non_production: 1, production: 2 },
  critical: { non_production: 2, production: 2 },
};

// --- Policy rules ---------------------------------------------------------------------------------------------------

export interface PolicyRule {
  id: string;
  effect: "allow" | "approve" | "deny";
  /** Requester roles the rule applies to (Phase 3: engineers request). */
  roles: string[];
  /** Catalog action IDs; empty = every action. */
  actions: string[];
  connectionId: string | null;
  region: string | null;
  resourceType: string | null;
  environment: EnvClass | null;
  note: string;
}

export interface PolicyContext {
  /** The requester's roles on this tenant. */
  roles: readonly Role[];
  action: string;
  connectionId: string;
  region: string;
  resourceType: string;
  environment: EnvClass;
  risk: Risk;
}

export interface Decision {
  decision: "deny" | "allow" | "approve";
  approvals: 0 | 1 | 2;
  /** Critical changes in production also need a Security Admin among the approvers. */
  securityAdmin: boolean;
  rule: string | null;
  reason: string;
}

export function matches(r: PolicyRule, c: PolicyContext): boolean {
  return (
    r.roles.some((x) => c.roles.includes(x as Role)) &&
    (!r.actions.length || r.actions.includes(c.action)) &&
    (r.connectionId === null || r.connectionId === c.connectionId) &&
    (r.region === null || r.region === c.region) &&
    (r.resourceType === null || r.resourceType === c.resourceType) &&
    (r.environment === null || r.environment === c.environment)
  );
}

const deny = (reason: string, rule: string | null = null): Decision => ({
  decision: "deny",
  approvals: 0,
  securityAdmin: false,
  rule,
  reason,
});

export function decide(rules: readonly PolicyRule[], c: PolicyContext): Decision {
  // D9: engineers request changes. Admins and approvers don't, unless also bound as Engineer (admin ≠ operator).
  if (!c.roles.includes("engineer"))
    return deny("Only Engineers request changes. An admin or approver who also operates needs an Engineer binding.");
  const m = rules.filter((r) => matches(r, c));
  const d = m.find((r) => r.effect === "deny");
  if (d) return deny(`Denied by policy: ${d.note}`, d.id);
  const approve = m.find((r) => r.effect === "approve");
  const allow = m.find((r) => r.effect === "allow");
  if (!approve && !allow)
    return deny(
      "No operation policy allows this here. A Security Admin adds policies in Operations Studio › Policies.",
    );
  const floor = MATRIX[c.risk][c.environment];
  const approvals = Math.max(floor, approve ? 1 : 0) as 0 | 1 | 2;
  const securityAdmin = c.risk === "critical" && c.environment === "production";
  const env = c.environment === "production" ? "production" : "non-production";
  if (!approvals)
    return {
      decision: "allow",
      approvals: 0,
      securityAdmin: false,
      rule: allow!.id,
      reason: `Allowed by policy (${allow!.note}); ${c.risk} risk in ${env} needs no approval. It is still recorded.`,
    };
  const who = approvals === 2 ? "two approvers" : "one approver";
  return {
    decision: "approve",
    approvals,
    securityAdmin,
    rule: (approve ?? allow)!.id,
    reason:
      approve && approvals === 1 && floor < 1
        ? `Needs ${who} by policy: ${approve.note}`
        : `${c.risk[0]!.toUpperCase()}${c.risk.slice(1)} risk in ${env} needs ${who}${securityAdmin ? ", one of them a Security Admin" : ""} (approval matrix).`,
  };
}
