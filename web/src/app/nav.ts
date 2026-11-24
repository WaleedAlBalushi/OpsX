import {
  ArchiveRestore,
  Building2,
  FileText,
  LayoutDashboard,
  Server,
  Settings,
  Siren,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";

// OpsX V3 navigation: nine workspaces, each a question an engineer asks. Automation Studio and Operations sit right
// after Investigations: OpsX is where engineers act, not only where they look (owner, 25 Nov 2026). Every existing route has one home here
// (docs/rebuild/FEATURE_PARITY.md "Home" column); nothing was removed. The active item is the one whose `match`
// prefix is the longest match for the current path, so /aws/recovery lands in Backup & Recovery, not AWS.

export type Counter = "issues" | "changes" | "approvals";
export type Role = "viewer" | "engineer" | "soc_lead" | "admin";

export interface NavItem {
  label: string;
  to: string;
  /** Path prefixes this item owns ("/" is matched exactly). Defaults to [to]. */
  match?: string[];
  counter?: Counter;
  roles?: Role[];
}
export interface Workspace {
  id: string;
  label: string;
  question: string;
  icon: LucideIcon;
  items: NavItem[];
}

const LEADS: Role[] = ["soc_lead", "admin"];

export const WORKSPACES: Workspace[] = [
  {
    id: "command",
    label: "Command Center",
    question: "What needs me now, across every customer and provider?",
    icon: LayoutDashboard,
    items: [
      { label: "Shift overview", to: "/" },
      { label: "What changed", to: "/issues/changed" },
    ],
  },
  {
    id: "investigations",
    label: "Investigations",
    question: "What is wrong, why, and is it fixed?",
    icon: Siren,
    items: [
      { label: "Open alarms", to: "/issues", counter: "issues" },
      { label: "Situations", to: "/issues/situations" },
      { label: "Delivery check", to: "/telemetry/delivery" },
    ],
  },
  {
    id: "automation",
    label: "Automation Studio",
    question: "What runs by itself, and did it work?",
    icon: Workflow,
    items: [
      { label: "Workflows", to: "/workflows" },
      { label: "Runs & approvals", to: "/workflows/activity", counter: "approvals" },
      { label: "Playbooks", to: "/playbooks" },
      { label: "Servers & access", to: "/workflows/servers" },
      { label: "Allowed commands", to: "/workflows/commands" },
      { label: "API integrations", to: "/workflows/integrations" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    question: "What am I changing, is it approved, and did it work?",
    icon: Wrench,
    items: [
      { label: "Change requests", to: "/changes", counter: "changes" },
      { label: "Scheduled changes", to: "/changes/scheduled" },
      { label: "AWS operations", to: "/aws/operations" },
      { label: "Change history", to: "/changes/history" },
      { label: "Activity log", to: "/activity", roles: ["engineer", "soc_lead", "admin"] },
    ],
  },
  {
    id: "customers",
    label: "Customers & Services",
    question: "What did we promise, what is configured, what do we observe?",
    icon: Building2,
    items: [
      { label: "Customers", to: "/customers" },
      { label: "Telemetry", to: "/telemetry" },
      { label: "Ingestion & licensing", to: "/ingestion" },
      { label: "Baselines", to: "/connections/baselines" },
    ],
  },
  {
    id: "infrastructure",
    label: "Infrastructure & Cloud",
    question: "Is every environment reachable, healthy and secure?",
    icon: Server,
    items: [
      { label: "Splunk", to: "/splunk", match: ["/splunk", "/infrastructure", "/siem"] },
      { label: "AWS", to: "/aws" },
      { label: "Topology", to: "/topology" },
    ],
  },
  {
    id: "recovery",
    label: "Backup & Recovery",
    question: "Is it protected, and is it proven recoverable?",
    icon: ArchiveRestore,
    items: [{ label: "Protection & recovery", to: "/aws/recovery" }],
  },
  {
    id: "reports",
    label: "Reports & Evidence",
    question: "What can we prove for a period?",
    icon: FileText,
    items: [
      { label: "Reports", to: "/reports" },
      { label: "KPIs", to: "/reports/kpis", match: ["/reports/kpis", "/kpis"] },
    ],
  },
  {
    id: "admin",
    label: "Administration",
    question: "Connections, people and the platform itself.",
    icon: Settings,
    items: [
      { label: "Connections", to: "/connections" },
      { label: "Users & roles", to: "/admin/users", roles: ["admin"] },
      { label: "Email sign-in", to: "/admin/email", roles: ["admin"] },
      { label: "Audit log", to: "/admin/audit", roles: LEADS },
      { label: "Platform health", to: "/admin/platform", roles: LEADS },
      { label: "Lab & scenarios", to: "/lab" },
      { label: "My account", to: "/account" },
    ],
  },
];

// Pages that search (Ctrl K) finds besides the sidebar items: area tabs and actions the old search listed.
export const SEARCH_EXTRA: Array<{ label: string; to: string; group: string; roles?: Role[] }> = [
  { label: "Host and log type matrix", to: "/telemetry/matrix", group: "Telemetry" },
  { label: "Reporting history", to: "/telemetry/history", group: "Telemetry" },
  { label: "Blind spots", to: "/telemetry/blindspots", group: "Telemetry" },
  { label: "Volume & quality", to: "/telemetry/volume", group: "Telemetry" },
  { label: "Ingestion detail", to: "/ingestion/detail", group: "Ingestion & licensing" },
  { label: "Licence capacity", to: "/ingestion/capacity", group: "Ingestion & licensing" },
  { label: "Splunk server performance", to: "/splunk/performance", group: "Splunk" },
  { label: "Splunk logs (splunkd.log errors)", to: "/splunk/diagnostics", group: "Splunk" },
  { label: "Scheduled searches", to: "/splunk/searches", group: "Splunk" },
  { label: "Forwarders", to: "/splunk/forwarders", group: "Splunk" },
  { label: "AWS explore (inventory, map, alarms)", to: "/aws/explore", group: "AWS" },
  { label: "AWS security & IAM", to: "/aws/security", group: "AWS" },
  { label: "AWS cost & budgets", to: "/aws/cost", group: "AWS" },
  { label: "AWS accounts & access", to: "/aws/accounts", group: "AWS" },
  { label: "Customer architecture", to: "/topology/architecture", group: "Topology" },
  { label: "Resource relationships", to: "/topology/relationships", group: "Topology" },
  { label: "Impact view", to: "/topology/impact", group: "Topology" },
  { label: "Telemetry flow", to: "/topology/flow", group: "Topology" },
  { label: "New change request", to: "/changes/new", group: "Operations" },
  { label: "New workflow", to: "/workflows?new=1", group: "Automation Studio" },
  { label: "Integrations", to: "/connections/integrations", group: "Connections" },
  { label: "Notifications", to: "/connections/notifications", group: "Connections" },
  { label: "Manage connections", to: "/connections/manage", group: "Connections" },
  { label: "Classic overview (old OpsX, for comparison)", to: "/classic/overview", group: "Command Center" },
  { label: "Classic customers (old OpsX, for comparison)", to: "/classic/customers", group: "Customers" },
];

const prefixes = (i: NavItem) => i.match ?? [i.to];

function matchLength(prefix: string, path: string): number {
  if (prefix === "/") return path === "/" ? 1 : -1;
  return path === prefix || path.startsWith(`${prefix}/`) ? prefix.length : -1;
}

/** The workspace and item that own a path (longest prefix wins), or null for an unknown path. */
export function locate(path: string): { workspace: Workspace; item: NavItem } | null {
  let best: { workspace: Workspace; item: NavItem; len: number } | null = null;
  for (const workspace of WORKSPACES)
    for (const item of workspace.items)
      for (const p of prefixes(item)) {
        const len = matchLength(p, path);
        if (len > (best?.len ?? 0)) best = { workspace, item, len };
      }
  return best && { workspace: best.workspace, item: best.item };
}

export const allowed = (i: { roles?: Role[] }, role: string) => !i.roles || (i.roles as string[]).includes(role);
