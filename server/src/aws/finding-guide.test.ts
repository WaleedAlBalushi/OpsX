import { describe, expect, it } from "vitest";
import { guideFor } from "./finding-guide";

describe("finding guide", () => {
  it("explains SSH open to the world as a configuration fact with a rule action", () => {
    const g = guideFor({ id: "sg-open:sg-1", title: "Security group allows TCP 22 from the internet", severity: "high" });
    expect(g.class).toBe("configuration");
    expect(g.plain).toMatch(/remote login/);
    expect(g.action?.kind).toBe("security_group_rules");
  });
  it("calls a reachable instance an exposure path, never verified", () => {
    const g = guideFor({ id: "reachable:i-1", title: "Instance configured as reachable from the internet on TCP 22", severity: "high" });
    expect(g.class).toBe("exposure_path");
    expect(g.why).toMatch(/didn't test/);
  });
  it("offers no action where OpsX has none (root MFA is the account owner's)", () => {
    expect(guideFor({ id: "root-mfa", title: "Root user has no MFA", severity: "high" }).action).toBeNull();
  });
});
