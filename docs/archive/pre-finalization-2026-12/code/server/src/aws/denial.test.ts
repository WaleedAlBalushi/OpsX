import { describe, expect, it } from "vitest";
import { denialCause } from "./denial";

const arn = "arn:aws:sts::123456789012:assumed-role/OpsX-EC2-Role/i-0f0000000000a0003";
describe("denial cause (from AWS's own wording)", () => {
  it("an SCP is never fixed by adding IAM permissions", () => {
    const d = denialCause(`AccessDeniedException: User: ${arn} is not authorized to perform: guardduty:ListDetectors on resource: arn:aws:guardduty:eu-north-1:123456789012:detector/* with an explicit deny in a service control policy`);
    expect(d).toMatchObject({ cause: "scp", iamFixes: false });
    expect(d.fix).toMatch(/Adding IAM permissions won't help/);
    expect(denialCause(`User: ${arn} is not authorized to perform: x:Y because no service control policy allows the x:Y action`).cause).toBe("scp");
  });
  it("only a missing identity-based allow recommends IAM", () => {
    expect(denialCause(`User: ${arn} is not authorized to perform: securityhub:GetFindings because no identity-based policy allows the securityhub:GetFindings action`)).toMatchObject({ cause: "missing_allow", iamFixes: true });
  });
  it("explicit denies, boundaries, session and resource policies are named", () => {
    expect(denialCause("... with an explicit deny in an identity-based policy").cause).toBe("explicit_identity");
    expect(denialCause("... because no permissions boundary allows the s3:GetObject action").cause).toBe("boundary");
    expect(denialCause("... with an explicit deny in a session policy").cause).toBe("session");
    expect(denialCause("... with an explicit deny in a resource-based policy").cause).toBe("resource_policy");
    expect(denialCause("... with an explicit deny in a resource control policy").cause).toBe("rcp");
    expect(denialCause("... with an explicit deny in a VPC endpoint policy").cause).toBe("endpoint_policy");
  });
  it("an unstated cause stays unknown, and not-enabled is its own state", () => {
    expect(denialCause("AccessDeniedException: You do not have sufficient access to perform this action.")).toMatchObject({ cause: "unknown", iamFixes: false });
    expect(denialCause(null).cause).toBe("unknown");
    expect(denialCause("NotEnabled", "not_enabled").cause).toBe("not_enabled");
  });
  it("tells a support plan, a temporary failure and an SCP apart (part 2: the five AWS reads)", () => {
    const health = denialCause("SubscriptionRequiredException: The AWS Premium Support Subscription is required to use this service.", "not_enabled");
    expect(health).toMatchObject({ cause: "plan_required", iamFixes: false });
    expect(denialCause("ThrottlingException: Rate exceeded", "failed").cause).toBe("temporary");
    expect(denialCause("connect ETIMEDOUT 52.94.1.1:443", "failed").cause).toBe("temporary");
    for (const action of ["access-analyzer:ListAnalyzers", "securityhub:GetFindings", "guardduty:ListDetectors", "inspector2:ListFindings"])
      expect(denialCause(`AccessDeniedException: User: arn:aws:sts::123456789012:assumed-role/OpsX/x is not authorized to perform: ${action} with an explicit deny in a service control policy`)).toMatchObject({ cause: "scp", iamFixes: false });
  });
});
