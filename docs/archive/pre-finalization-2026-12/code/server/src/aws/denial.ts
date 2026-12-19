// Why AWS refused a read, from AWS's own error wording. Pure. A cause is named only when the message states it; otherwise
// it is "unknown" and the original error is kept. Only a missing IAM allow is fixed by adding IAM permissions: a
// service control policy, an explicit deny, a boundary or a session policy is not, so OpsX never recommends it there.

export type DenialCause =
  | "missing_allow" // no identity-based policy allows it → add the action to the OpsX read-only policy
  | "explicit_identity" // an IAM policy explicitly denies it → remove or narrow that Deny
  | "scp" // AWS Organizations service control policy (explicit or no allow) → organization administrators
  | "rcp" // AWS Organizations resource control policy
  | "boundary" // permissions boundary on the OpsX role
  | "session" // session policy used when assuming the role
  | "resource_policy" // a resource-based policy on the target
  | "endpoint_policy" // a VPC endpoint policy on the network path
  | "not_enabled" // the service isn't enabled or available here
  | "plan_required" // the account lacks a capability AWS sells separately (AWS Health needs a Business+ support plan)
  | "temporary" // throttling, a network error or an AWS-side failure: retried, nothing to change
  | "unknown"; // AWS didn't say which policy

export interface Denial {
  cause: DenialCause;
  label: string;
  fix: string;
  iamFixes: boolean; // true only when adding IAM permissions is the documented fix
}

const RULES: Array<[RegExp, DenialCause]> = [
  [
    /explicit deny in a service control policy|no service control policy allows/i,
    "scp",
  ],
  [
    /explicit deny in a resource control policy|no resource control policy allows/i,
    "rcp",
  ],
  [
    /explicit deny in a permissions boundary|no permissions boundary allows/i,
    "boundary",
  ],
  [/explicit deny in a session policy|no session policy allows/i, "session"],
  [
    /explicit deny in a VPC endpoint policy|no VPC endpoint policy allows/i,
    "endpoint_policy",
  ],
  [
    /explicit deny in a resource-based policy|no resource-based policy allows/i,
    "resource_policy",
  ],
  [/explicit deny in an identity-based policy/i, "explicit_identity"],
  [/no identity-based policy allows/i, "missing_allow"],
  // Before "not enabled": AWS Health answers SubscriptionRequiredException when the account has no Business,
  // Enterprise On-Ramp or Enterprise support plan. That is an account capability, not a service to switch on.
  [/Premium Support Subscription|support plan|SubscriptionRequiredException.*health|health.*SubscriptionRequiredException/i, "plan_required"],
  [/Throttl|Rate exceeded|RequestLimitExceeded|TooManyRequests|ServiceUnavailable|InternalFailure|InternalError|timed out|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|socket hang up/i, "temporary"],
  [
    /not subscribed|SubscriptionRequiredException|OptInRequired|not enabled|is not available in|isn't enabled/i,
    "not_enabled",
  ],
];

const WORD: Record<DenialCause, [string, string, boolean]> = {
  missing_allow: [
    "No IAM permission",
    "Add the action to the OpsX read-only policy.",
    true,
  ],
  explicit_identity: [
    "Explicitly denied by an IAM policy",
    "An IAM policy on the OpsX identity denies it. Adding permissions won't help: an administrator must remove or narrow that Deny.",
    false,
  ],
  scp: [
    "Blocked by an AWS Organizations SCP",
    "A service control policy of your AWS organization blocks it. Adding IAM permissions won't help; only the organization's administrators can change the SCP. OpsX keeps this part as unknown.",
    false,
  ],
  rcp: [
    "Blocked by an AWS Organizations RCP",
    "A resource control policy of your AWS organization blocks it. Only the organization's administrators can change it.",
    false,
  ],
  boundary: [
    "Blocked by a permissions boundary",
    "The permissions boundary on the OpsX role doesn't allow it. An administrator must change the boundary, not the policy.",
    false,
  ],
  session: [
    "Blocked by a session policy",
    "The session policy used when OpsX assumes the role doesn't allow it.",
    false,
  ],
  resource_policy: [
    "Blocked by a resource policy",
    "A policy on the resource itself denies OpsX. Its owner must allow the OpsX role.",
    false,
  ],
  endpoint_policy: [
    "Blocked by a VPC endpoint policy",
    "The VPC endpoint OpsX reaches AWS through doesn't allow it. The network team must change the endpoint policy.",
    false,
  ],
  not_enabled: [
    "Service not enabled",
    "The service isn't enabled or available here, so there is nothing to read.",
    false,
  ],
  plan_required: [
    "Needs an AWS support plan",
    "AWS Health's API needs a Business, Enterprise On-Ramp or Enterprise support plan on this account. Adding IAM permissions won't help, and OpsX never changes the plan: without it this part stays unknown.",
    false,
  ],
  temporary: [
    "Temporary failure",
    "Throttling, a network error or an AWS-side failure. OpsX retries on its own schedule; nothing needs changing unless it keeps happening.",
    false,
  ],
  unknown: [
    "Refused, cause not stated",
    "AWS refused it without saying which policy. The original error is kept; check IAM, SCPs and boundaries before changing anything.",
    false,
  ],
};

export function denialCause(
  error: string | null | undefined,
  state = "denied",
): Denial {
  const named = RULES.find(([re]) => re.test(error ?? ""))?.[1];
  // A support-plan answer wins over the collector's own "not enabled" state: the fix differs.
  if (state === "not_enabled" && named !== "plan_required") {
    const [label, fix, iamFixes] = WORD.not_enabled;
    return { cause: "not_enabled", label, fix, iamFixes };
  }
  const cause = named ?? (state === "failed" ? "temporary" : "unknown");
  const [label, fix, iamFixes] = WORD[cause];
  return { cause, label, fix, iamFixes };
}
