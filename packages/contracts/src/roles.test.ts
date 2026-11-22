import { describe, expect, it } from "vitest";
import { can, visibleTenants, type Binding } from "./roles";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

describe("permissions", () => {
  const platform: Binding[] = [{ role: "platform_admin", tenantId: null }];
  const tenantAdminA: Binding[] = [{ role: "tenant_admin", tenantId: A }];
  const engineerA: Binding[] = [{ role: "engineer", tenantId: A }];
  const orgViewer: Binding[] = [{ role: "viewer", tenantId: null }];

  it("denies by default", () => {
    expect(can([], { kind: "tenant.read", tenantId: A })).toBe(false);
    expect(can([], { kind: "activity.org.read" })).toBe(false);
  });

  it("scopes tenant reads to bindings", () => {
    expect(can(engineerA, { kind: "tenant.read", tenantId: A })).toBe(true);
    expect(can(engineerA, { kind: "tenant.read", tenantId: B })).toBe(false);
    expect(can(orgViewer, { kind: "tenant.read", tenantId: B })).toBe(true);
  });

  it("only platform admins create tenants and users", () => {
    expect(can(platform, { kind: "tenant.create" })).toBe(true);
    expect(can(tenantAdminA, { kind: "tenant.create" })).toBe(false);
    expect(can(tenantAdminA, { kind: "user.manage" })).toBe(false);
  });

  it("tenant admins manage environments of their tenant only", () => {
    expect(can(tenantAdminA, { kind: "environment.manage", tenantId: A })).toBe(true);
    expect(can(tenantAdminA, { kind: "environment.manage", tenantId: B })).toBe(false);
    expect(can(engineerA, { kind: "environment.manage", tenantId: A })).toBe(false);
  });

  it("tenant admins grant only low roles, only in their tenant, never org-wide", () => {
    expect(can(tenantAdminA, { kind: "binding.grant", role: "engineer", tenantId: A })).toBe(true);
    expect(can(tenantAdminA, { kind: "binding.grant", role: "tenant_admin", tenantId: A })).toBe(false);
    expect(can(tenantAdminA, { kind: "binding.grant", role: "viewer", tenantId: B })).toBe(false);
    expect(can(tenantAdminA, { kind: "binding.grant", role: "viewer", tenantId: null })).toBe(false);
    expect(can(platform, { kind: "binding.grant", role: "platform_admin", tenantId: null })).toBe(true);
  });

  it("org-level activity needs an org-wide binding", () => {
    expect(can(orgViewer, { kind: "activity.org.read" })).toBe(true);
    expect(can(tenantAdminA, { kind: "activity.org.read" })).toBe(false);
  });

  it("computes visible tenants", () => {
    expect(visibleTenants(orgViewer, [A, B])).toEqual([A, B]);
    expect(visibleTenants(engineerA, [A, B])).toEqual([A]);
    expect(visibleTenants([], [A, B])).toEqual([]);
  });
});
