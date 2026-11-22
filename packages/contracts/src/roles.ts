// Role model (docs/04-security-and-cost.md D9 §1). A user has role bindings; each binding is org-wide
// (tenantId = null) or scoped to one tenant. Default deny: a permission exists only where a rule below grants it.

export const ROLES = ["viewer", "engineer", "approver", "security_admin", "tenant_admin", "platform_admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  viewer: "Viewer",
  engineer: "Engineer",
  approver: "Approver",
  security_admin: "Security Admin",
  tenant_admin: "Tenant Admin",
  platform_admin: "Platform Admin",
};

/** Roles a tenant admin may grant inside their own tenant. */
export const TENANT_GRANTABLE: readonly Role[] = ["viewer", "engineer", "approver"];

export interface Binding {
  role: Role;
  tenantId: string | null;
}

export type Permission =
  | { kind: "tenant.read"; tenantId: string }
  | { kind: "tenant.create" }
  | { kind: "tenant.update"; tenantId: string }
  | { kind: "environment.manage"; tenantId: string }
  | { kind: "user.manage" }
  | { kind: "binding.grant"; role: Role; tenantId: string | null }
  | { kind: "activity.org.read" }
  | { kind: "evidence.verify" }
  // Operations (D9 §1). Requesting needs an Engineer binding: admins don't operate unless also bound as Engineer.
  | { kind: "operation.request"; tenantId: string }
  | { kind: "operation.approve"; tenantId: string }
  | { kind: "operation.policy.manage"; tenantId: string }
  | { kind: "operations.kill_switch" };

const orgWide = (bs: readonly Binding[], ...roles: Role[]) =>
  bs.some((b) => b.tenantId === null && roles.includes(b.role));
const onTenant = (bs: readonly Binding[], tenantId: string, ...roles: Role[]) =>
  bs.some((b) => (b.tenantId === null || b.tenantId === tenantId) && (roles.length === 0 || roles.includes(b.role)));

export function can(bindings: readonly Binding[], p: Permission): boolean {
  switch (p.kind) {
    case "tenant.read":
      return onTenant(bindings, p.tenantId);
    case "tenant.create":
    case "user.manage":
      return orgWide(bindings, "platform_admin");
    case "tenant.update":
      return orgWide(bindings, "platform_admin") || onTenant(bindings, p.tenantId, "tenant_admin");
    case "environment.manage":
      return orgWide(bindings, "platform_admin") || onTenant(bindings, p.tenantId, "tenant_admin");
    case "binding.grant":
      if (orgWide(bindings, "platform_admin")) return true;
      // A tenant admin grants low roles inside a tenant they administer, never org-wide.
      return (
        p.tenantId !== null &&
        TENANT_GRANTABLE.includes(p.role) &&
        bindings.some((b) => b.role === "tenant_admin" && (b.tenantId === null || b.tenantId === p.tenantId))
      );
    case "activity.org.read":
      return bindings.some((b) => b.tenantId === null);
    case "evidence.verify":
      return orgWide(bindings, "platform_admin", "security_admin");
    case "operation.request":
      return onTenant(bindings, p.tenantId, "engineer");
    case "operation.approve":
      return onTenant(bindings, p.tenantId, "approver", "security_admin");
    case "operation.policy.manage":
      return onTenant(bindings, p.tenantId, "security_admin");
    case "operations.kill_switch":
      return orgWide(bindings, "platform_admin");
  }
}

/** Tenants a user may see: every tenant for an org-wide binding, else the bound ones. */
export function visibleTenants(bindings: readonly Binding[], allTenantIds: readonly string[]): string[] {
  if (bindings.some((b) => b.tenantId === null)) return [...allTenantIds];
  const bound = new Set(bindings.map((b) => b.tenantId));
  return allTenantIds.filter((id) => bound.has(id));
}
