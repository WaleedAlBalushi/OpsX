// Execution access (Workflow Studio U3, docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.1–3.2). Pure rules: which
// execution connection can reach a server, and if none can, why. Monitoring connections never appear here: only the
// execution kinds (SSH, AWS SSM) can be bound to servers. Reaching a server is not permission to run anything on it;
// that is decided per command by the allow-list, actions and roles (U4, U7).

export const EXEC_KINDS = ["ssh", "aws_ssm"] as const;
export type ExecKind = (typeof EXEC_KINDS)[number];
export const KIND_WORD: Record<ExecKind, string> = {
  ssh: "SSH",
  aws_ssm: "AWS SSM",
};

export interface ServerRow {
  id: string;
  name: string;
  address: string | null;
  os: "linux" | "windows";
  customer_id: string | null;
  environment: string;
  tags: Record<string, string>;
  aws_instance_id: string | null;
}

export interface ExecConnection {
  id: string;
  name: string;
  kind: ExecKind;
  status: string | null;
  customer_id: string | null;
}

export interface Selector {
  customerId?: string;
  environment?: string;
  os?: "linux" | "windows";
  nameContains?: string;
  tag?: { key: string; value: string };
}

export interface Binding {
  id: string;
  connection_id: string;
  server_id: string | null;
  selector: Selector | null;
  priority: number;
  enabled: boolean;
}

export interface Route {
  bindingId: string;
  connectionId: string;
  connectionName: string;
  kind: ExecKind;
  explicit: boolean;
  usable: boolean;
  why: string;
  // Everything but the server's own check is in place, so the check can be run.
  checkable: boolean;
  check: AccessCheck | null;
}

export interface Capability {
  key: string;
  available: boolean;
  why: string;
}

// A rule needs at least one condition: "every server" is never a default.
export function selectorProblem(s: Selector | null | undefined): string | null {
  if (!s || typeof s !== "object")
    return "A rule needs at least one condition.";
  const has =
    !!s.customerId ||
    !!s.environment ||
    !!s.os ||
    !!s.nameContains ||
    !!(s.tag?.key && s.tag.value !== undefined);
  return has ? null : "A rule needs at least one condition.";
}

export function selectorMatches(s: Selector, v: ServerRow): boolean {
  if (selectorProblem(s)) return false;
  if (s.customerId && v.customer_id !== s.customerId) return false;
  if (
    s.environment &&
    v.environment.toLowerCase() !== s.environment.toLowerCase()
  )
    return false;
  if (s.os && v.os !== s.os) return false;
  if (
    s.nameContains &&
    !v.name.toLowerCase().includes(s.nameContains.toLowerCase())
  )
    return false;
  if (s.tag?.key && (v.tags ?? {})[s.tag.key] !== s.tag.value) return false;
  return true;
}

// Every way a server could be reached, best first: explicit bindings, then rules by priority (lower first).
export interface AccessCheck {
  status: "ok" | "failed" | "needs_trust";
  detail: string;
  host_key: string | null;
  offered_host_key: string | null;
  checked_at: string;
}
export const checkKey = (serverId: string, connectionId: string) =>
  `${serverId}|${connectionId}`;

export function routesFor(
  v: ServerRow,
  bindings: Binding[],
  conns: ExecConnection[],
  checks: Map<string, AccessCheck> = new Map(),
): Route[] {
  const byId = new Map(conns.map((c) => [c.id, c]));
  const out: Route[] = [];
  const mine = bindings
    .filter((b) =>
      b.server_id
        ? b.server_id === v.id
        : !!b.selector && selectorMatches(b.selector, v),
    )
    .sort(
      (a, b) =>
        Number(!!b.server_id) - Number(!!a.server_id) ||
        a.priority - b.priority,
    );
  for (const b of mine) {
    const k = byId.get(b.connection_id);
    if (!k) continue;
    const check = checks.get(checkKey(v.id, k.id)) ?? null;
    const route = (usable: boolean, why: string, checkable = false): Route => ({
      bindingId: b.id,
      connectionId: k.id,
      connectionName: k.name,
      kind: k.kind,
      explicit: !!b.server_id,
      usable,
      why,
      checkable: usable || checkable,
      check,
    });
    if (!b.enabled)
      out.push(route(false, `${k.name}: this binding is switched off.`));
    else if (k.customer_id && k.customer_id !== v.customer_id)
      out.push(
        route(
          false,
          `${k.name} belongs to another customer and can't reach this server.`,
        ),
      );
    else if (k.status !== "ok")
      out.push(
        route(
          false,
          `${k.name}: the Connection Doctor hasn't fully passed (${k.status ?? "not tested"}). Execution needs every step OK.`,
        ),
      );
    else if (k.kind === "ssh" && !v.address)
      out.push(route(false, `${k.name}: the server has no address for SSH.`));
    else if (k.kind === "aws_ssm" && !v.aws_instance_id)
      out.push(
        route(false, `${k.name}: the server isn't linked to an EC2 instance.`),
      );
    // Everything is in place; the server itself must still have passed its own check through this connection.
    else if (!check)
      out.push(
        route(
          false,
          `${k.name}: not checked on this server yet. A SOC lead or admin presses Check access.`,
          true,
        ),
      );
    else if (check.status === "needs_trust")
      out.push(
        route(
          false,
          `${k.name}: ${check.detail || `the server's host key (${check.offered_host_key}) waits for an admin to trust it.`}`,
          true,
        ),
      );
    else if (check.status !== "ok")
      out.push(
        route(
          false,
          `${k.name}: the last access check failed: ${check.detail}`,
          true,
        ),
      );
    else
      out.push(
        route(
          true,
          `Through ${k.name} (${KIND_WORD[k.kind]}, ${b.server_id ? "set for this server" : "by rule"}; checked ${check.checked_at.slice(0, 16).replace("T", " ")} UTC).`,
        ),
      );
  }
  return out;
}

export function execCapability(routes: Route[]): Capability {
  const ok = routes.find((r) => r.usable);
  if (ok) return { key: "exec.command", available: true, why: ok.why };
  return {
    key: "exec.command",
    available: false,
    why:
      routes[0]?.why ??
      "No execution connection reaches this server. An admin adds a binding (SSH or AWS SSM).",
  };
}
