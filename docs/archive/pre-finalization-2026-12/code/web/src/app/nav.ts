import {
  BookOpen,
  Building2,
  CalendarClock,
  Cloud,
  DatabaseBackup,
  FileText,
  FlaskConical,
  HeartPulse,
  History,
  House,
  KeyRound,
  LayoutDashboard,
  Mail,
  Network,
  PlugZap,
  ScrollText,
  SearchCode,
  Server,
  Settings,
  Siren,
  Cable,
  UserCog,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";

// OpsX V3 navigation registry: the single source for the sidebar, every page's one tab row, breadcrumbs, search and
// redirects of old addresses. The route and capability map that explains each choice is
// docs/rebuild/NAVIGATION_MAP.md; the tests in nav.test.ts keep the two honest.
//
// Rules (Phase 1):
// - Sidebar = primary destinations (sections → items). A section with one item is a direct link.
// - Tabs = `views` of the item you are on: distinct views of the same thing, never a copy of sidebar entries.
//   `viewStyle: "filter"` draws them as a filter (same list, different status), not as tabs.
// - Objects (an alarm, a customer, a resource) live under the item that lists them; the page names itself in the
//   breadcrumb with useCrumb().
// - Every old address redirects (REDIRECTS) or keeps a home (`match`); the longest matching prefix wins.

export type Counter = "issues" | "changes" | "approvals";
export type Role = "viewer" | "engineer" | "soc_lead" | "admin";

export interface NavView {
  label: string;
  to: string;
  /** Other paths that show this view (an old address, a nested page). Defaults to [to], matched exactly. */
  match?: string[];
}
export interface NavItem {
  label: string;
  to: string;
  /** Path prefixes this item owns ("/" is matched exactly). Defaults to [to]. */
  match?: string[];
  counter?: Counter;
  roles?: Role[];
  /** Has a home (breadcrumb, active section) but no sidebar entry. */
  hidden?: boolean;
  /** A hidden item that search still offers (a real page reached from elsewhere, e.g. the user menu). */
  searchable?: boolean;
  /** The page's one tab row: distinct views of this item. */
  views?: NavView[];
  viewStyle?: "tabs" | "filter";
  /** Where the breadcrumb for this item links, when `to` is only a prefix and not a page of its own. */
  crumbTo?: string;
  /** Sidebar icon and name, when they differ from the section's (the sidebar lists every visible item flat). */
  icon?: LucideIcon;
  navLabel?: string;
}
export interface Workspace {
  id: string;
  label: string;
  question: string;
  icon: LucideIcon;
  /** The static sidebar heading this section is listed under (consecutive sections share one). Defaults to label. */
  group?: string;
  items: NavItem[];
  /** Drawn at the bottom of the rail (Settings), apart from the working sections. */
  bottom?: boolean;
  /**
   * Items (by `to`) drawn as one tab row on their own pages, in this order; the item's views become pills under it.
   * Customers uses it: the portfolio list and the fleet summaries across customers (Part 5).
   */
  tabRow?: string[];
}

const LEADS: Role[] = ["soc_lead", "admin"];

// IA restructure S1 (docs/rebuild/IA_RESTRUCTURE.md): 8 working sections plus Settings at the bottom of the rail.
// Customer-specific work opens in the customer workspace (/customers/:id/<section>), server work in the server
// workspace (/servers/:id/<section>); these sections keep the shared, cross-customer views and every old address.
export const WORKSPACES: Workspace[] = [
  {
    id: "home",
    label: "Home",
    question: "What needs me now, across every customer?",
    icon: LayoutDashboard,
    group: "Workspace",
    items: [
      { label: "Shift board", to: "/", navLabel: "Home", icon: House },
      // The previous Home, kept for side-by-side comparison only (no sidebar entry).
      { label: "Previous Home", to: "/home/previous", hidden: true },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    question: "What did we promise each customer, and is it delivered?",
    icon: Building2,
    group: "Workspace",
    // Part 5 (owner, 12 Dec): Customers is the one workspace for the portfolio. Its tab row holds the fleet summaries
    // across every customer; any customer in them opens that customer's own workspace at the matching section, the same
    // page as reached from the customer. A customer's server or Splunk opens inside that customer
    // (/customers/:id/environment/server|splunk/:rid); shared, internal and unassigned ones keep /servers/:id, /splunk/:id.
    tabRow: ["/customers", "/servers", "/splunk", "/telemetry", "/ingestion", "/connections/baselines"],
    items: [
      { label: "Customers", to: "/customers", icon: Building2 },
      { label: "Servers", to: "/servers", hidden: true, searchable: true },
      {
        label: "Splunk",
        to: "/splunk",
        hidden: true,
        searchable: true,
        match: ["/splunk", "/infrastructure", "/siem"],
        views: [
          { label: "Environments", to: "/splunk" },
          { label: "Server performance", to: "/splunk/performance" },
          { label: "Scheduled searches", to: "/splunk/searches" },
          { label: "Forwarders", to: "/splunk/forwarders" },
        ],
      },
      {
        label: "Telemetry",
        to: "/telemetry",
        hidden: true,
        searchable: true,
        views: [
          { label: "Overview", to: "/telemetry" },
          { label: "Volume & quality", to: "/telemetry/volume" },
          { label: "Blind spots", to: "/telemetry/blindspots" },
        ],
      },
      {
        label: "Ingestion & licence",
        to: "/ingestion",
        hidden: true,
        searchable: true,
        views: [
          { label: "All customers", to: "/ingestion" },
          { label: "Capacity warnings", to: "/ingestion/capacity" },
        ],
      },
      { label: "Baselines", to: "/connections/baselines", hidden: true, searchable: true },
    ],
  },
  {
    id: "search",
    label: "Search",
    question: "What does the data say, in one or many Splunks?",
    icon: SearchCode,
    group: "Workspace",
    items: [
      // Phase 3 (ADR-0012): shared across customers; opened from a customer it starts on that customer's Splunks.
      {
        label: "Search studio",
        to: "/splunk/search",
        navLabel: "Search",
        icon: SearchCode,
        views: [
          { label: "Search", to: "/splunk/search" },
          { label: "Library", to: "/splunk/search/library" },
          { label: "Macros", to: "/splunk/search/macros" },
          { label: "Runs", to: "/splunk/search/runs" },
          { label: "Access", to: "/splunk/search/access" },
        ],
      },
    ],
  },
  {
    id: "problems",
    label: "Problems",
    question: "What is wrong across the fleet, why, and is it fixed?",
    icon: Siren,
    items: [
      { label: "Queue", to: "/issues", counter: "issues", icon: Siren },
      { label: "Situations & maintenance", to: "/issues/situations", icon: CalendarClock },
      // An AWS problem opens its investigation here, wherever it was listed (Home, AWS overview, AWS Security).
      { label: "AWS problems", to: "/aws/investigate", hidden: true, crumbTo: "/aws" },
    ],
  },
  {
    id: "infrastructure",
    label: "Infrastructure",
    question: "What runs in the cloud, how is it connected, and can we recover it?",
    icon: Cloud,
    items: [
      {
        // Infrastructure › Cloud (ADR-0020): the provider and account are picked on the page. AWS keeps its addresses.
        label: "Cloud",
        to: "/aws",
        icon: Cloud,
        // One AWS workspace (Phase 5 rebuild): five questions, one tab row. Pages switch their own views in the header.
        views: [
          { label: "Overview", to: "/aws" },
          { label: "Resources", to: "/aws/explore" },
          { label: "Security", to: "/aws/security" },
          { label: "Cost", to: "/aws/cost" },
          { label: "Accounts", to: "/aws/accounts" },
        ],
      },
      {
        label: "Fleet map",
        to: "/topology",
        icon: Network,
        views: [
          { label: "Fleet", to: "/topology" },
          { label: "Architecture", to: "/topology/architecture" },
          { label: "Telemetry flow", to: "/topology/flow" },
          { label: "Impact", to: "/topology/impact" },
          { label: "Dependencies", to: "/topology/relationships" },
          { label: "AWS network", to: "/topology/aws" },
        ],
      },
      // Recovery & Portability (ADR-0016, ADR-0026): the whole environment's protection and migration preparation.
      { label: "Recovery & Portability", to: "/recovery", icon: DatabaseBackup },
    ],
  },
  {
    // Final improvements part 1 (owner, 11 Dec): one Change History replaces Change requests, Operations and Timeline.
    // Every change made anywhere in OpsX is recorded centrally (server/src/change-recorder.ts) and shows here; any of
    // them, or one still to be done, can be sent to a manager from where the engineer works (SendToManager).
    // Change requests and the operations queue keep their pages: critical and production work still needs their
    // approval, and email decision links open them.
    id: "changes",
    label: "Changes",
    question: "What changed, who did it, and did it work?",
    icon: Wrench,
    items: [
      { label: "Change history", to: "/changes", counter: "changes", icon: History },
      {
        label: "Change requests",
        to: "/changes/requests",
        hidden: true,
        searchable: true,
        match: ["/changes/requests", "/changes/scheduled", "/changes/history", "/changes/new", "/changes/decide"],
        // Waiting, scheduled and decided are one list filtered by status.
        viewStyle: "filter",
        views: [
          { label: "Waiting for a decision", to: "/changes/requests" },
          { label: "Scheduled", to: "/changes/scheduled" },
          { label: "Decided", to: "/changes/history" },
        ],
      },
      // AWS and Splunk service operations (ADR-0010, ADR-0011): approvals for production and critical operations.
      { label: "Operations queue", to: "/aws/operations", hidden: true, searchable: true },
    ],
  },
  {
    id: "automation",
    label: "Automation",
    question: "What runs by itself, and did it work?",
    icon: Workflow,
    items: [
      // Runs and their approvals are a view of the workflows they belong to.
      {
        label: "Workflows",
        to: "/workflows",
        icon: Workflow,
        counter: "approvals",
        views: [
          { label: "Workflows", to: "/workflows" },
          { label: "Runs & approvals", to: "/workflows/activity" },
        ],
      },
      // Part 4: Playbooks and Access are set-up, not daily work; they moved to Settings.
    ],
  },
  {
    id: "reports",
    label: "Reports",
    question: "What can we prove for a period?",
    icon: FileText,
    group: "Reporting",
    // The KPIs page was removed (owner, 11 Dec): OpsX is an engineering platform; its operational numbers live on the
    // pages they belong to, and the reports keep the period evidence.
    items: [{ label: "Reports", to: "/reports", icon: FileText }],
  },
  {
    id: "settings",
    label: "Settings",
    question: "Connections, people and the platform itself.",
    icon: Settings,
    bottom: true,
    items: [
      // What the one command connected (ADR-0021); Connections keeps every connection and the manual forms.
      { label: "Add connection", to: "/connect", roles: ["engineer", "soc_lead", "admin"], icon: PlugZap },
      {
        label: "Connections",
        to: "/connections",
        icon: Cable,
        views: [
          { label: "Onboarding & doctor", to: "/connections" },
          { label: "Manage", to: "/connections/manage" },
          { label: "Notifications", to: "/connections/notifications" },
          { label: "Integrations", to: "/connections/integrations" },
        ],
      },
      // S5: one list of every read / run / send set-up; each keeps its own page.
      { label: "Integrations & access", to: "/settings/access", icon: KeyRound },
      {
        // Servers, commands and APIs automation may reach (was Automation › Access).
        label: "Automation access",
        to: "/workflows/servers",
        icon: Server,
        match: ["/workflows/servers", "/workflows/commands", "/workflows/integrations"],
        views: [
          { label: "Servers & access", to: "/workflows/servers" },
          { label: "Allowed commands", to: "/workflows/commands" },
          { label: "API integrations", to: "/workflows/integrations" },
        ],
      },
      // Part 4: playbooks run by themselves when a problem opens; their findings show on the problem (and in the side
      // panel wherever it is listed). This is only their catalogue and a test run on a past problem.
      { label: "Automatic investigations", to: "/settings/playbooks", icon: BookOpen },
      // Who may use the two read-only readers. One Splunk's configuration opens in its workspace (Configuration) and one
      // server's files in the server's (Files); the old explorer addresses forward there.
      { label: "Splunk configuration access", to: "/splunk/config/access", match: ["/splunk/config"], hidden: true, searchable: true },
      { label: "Server file access", to: "/servers/files/access", match: ["/servers/files"], hidden: true, searchable: true },
      { label: "Users & roles", to: "/admin/users", roles: ["admin"], icon: UserCog },
      { label: "Email sign-in", to: "/admin/email", roles: ["admin"], icon: Mail },
      { label: "Audit log", to: "/admin/audit", roles: LEADS, icon: ScrollText },
      { label: "Platform health", to: "/admin/platform", roles: LEADS, icon: HeartPulse },
      { label: "Lab & scenarios", to: "/lab", icon: FlaskConical },
      // In the user menu; listed here only so the page has a home.
      { label: "My account", to: "/account", hidden: true, searchable: true },
    ],
  },
];
// Old addresses → their one home. main.tsx renders these; nav.test.ts checks that every target has a home and that
// no redirect leads to another redirect. Query strings in a target are kept.
export const REDIRECTS: Array<[from: string, to: string]> = [
  ["/cloud", "/aws"],
  ["/coverage", "/telemetry/blindspots"],
  ["/packages/*", "/telemetry/blindspots"],
  ["/telemetry/coverage", "/telemetry/blindspots"],
  ["/telemetry/licence", "/ingestion/detail"],
  ["/telemetry/siem", "/splunk"],
  ["/siem", "/splunk"],
  ["/siem/performance", "/splunk/performance"],
  ["/siem/diagnostics", "/splunk/diagnostics"],
  ["/siem/searches", "/splunk/searches"],
  ["/siem/topology", "/topology"],
  ["/infrastructure", "/splunk/performance"],
  ["/infrastructure/map", "/topology"],
  ["/infrastructure/logs", "/splunk/diagnostics"],
  ["/kpis", "/reports"],
  ["/reports/kpis", "/reports"],
  // Change History replaced the timeline and the activity log (filters in the address are kept).
  ["/issues/changed", "/changes"],
  ["/activity", "/changes"],
  // Part 4: the playbook catalogue is a setting; one Splunk's configuration and one server's files open in their
  // workspaces (SplunkConfigPage / ServerFilesPage move a link that names the Splunk or server there).
  ["/playbooks", "/settings/playbooks"],
];

// Pages that search (Ctrl K) finds besides the sidebar items: every view of every item is added automatically
// (searchPages); these are actions and comparison pages.
export const SEARCH_EXTRA: Array<{ label: string; to: string; group: string; roles?: Role[] }> = [
  { label: "New change request", to: "/changes/new", group: "Changes" },
  { label: "New workflow", to: "/workflows?new=1", group: "Automation" },
  // Phase 7: the /classic comparison pages stay reachable by address only; search offers the current product.
];

/** Every destination search offers: sidebar items, each item's views, then SEARCH_EXTRA. Allowed for `role` only. */
export function searchPages(role: string): Array<{ label: string; to: string; group: string }> {
  const out: Array<{ label: string; to: string; group: string }> = [];
  const seen = new Set<string>();
  const add = (label: string, to: string, group: string) => {
    if (seen.has(to)) return;
    seen.add(to);
    out.push({ label, to, group });
  };
  for (const w of WORKSPACES)
    for (const i of w.items) {
      if (!allowed(i, role) || (i.hidden && !i.searchable)) continue;
      add(i.label, i.to, w.label);
      for (const v of i.views ?? []) add(v.to === i.to ? i.label : `${i.label} · ${v.label}`, v.to, w.label);
    }
  for (const e of SEARCH_EXTRA) if (allowed(e, role)) add(e.label, e.to, e.group);
  return out;
}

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

/** The view of the current item that a path shows (exact match), or null on an object page or an item without views. */
export function viewAt(path: string): NavView | null {
  const here = locate(path);
  return here?.item.views?.find((v) => (v.match ?? [v.to]).includes(path)) ?? null;
}

export interface Crumb {
  label: string;
  to?: string;
}
/**
 * Where a path sits: section › item › view, then the object's own name when the page set one. The last crumb has no
 * link (it is the current page). A section with one item doesn't repeat its name (Customers › Customers).
 */
export function crumbsFor(path: string, trail?: string | Crumb[] | null): Crumb[] {
  // A trail (Part 5: customer › section › resource) is several crumbs after the item; its last one is the page.
  const extra: Crumb[] = !trail ? [] : typeof trail === "string" ? [{ label: trail }] : trail.map((c) => ({ ...c }));
  const object = extra.length ? extra[extra.length - 1]!.label : null;
  const here = locate(path);
  if (!here) return extra;
  const { workspace: w, item } = here;
  const visible = w.items.filter((i) => !i.hidden);
  const first = visible[0] ?? item;
  const showItem = item.label !== w.label && !(visible.length === 1 && visible[0] === item) && w.id !== "home";
  // A section is not a page: with an item crumb after it, it is a plain label; alone, it links to its one item.
  const out: Crumb[] = [showItem ? { label: w.label } : { label: w.label, to: first.crumbTo ?? first.to }];
  if (showItem) out.push({ label: item.label, to: item.crumbTo ?? item.to });
  const view = viewAt(path);
  if (view && view.to !== item.to && view.label !== item.label) out.push({ label: view.label, to: view.to });
  // A page under the item that isn't one of its views (an object, a form) names itself.
  const atItemOrView = path === item.to || !!view;
  if (object && !atItemOrView) out.push(...extra);
  // The current page is not a link.
  const last = out[out.length - 1]!;
  if (last.to === path || (!object && atItemOrView)) delete last.to;
  return out;
}

export const allowed = (i: { roles?: Role[] }, role: string) => !i.roles || (i.roles as string[]).includes(role);

// Part 4 (owner): the header's customer filter exists only on fleet lists that are split by customer. Everywhere else
// it is not shown and not applied: an object page already knows its customer, a customer's workspace is that customer,
// and account-level pages (AWS, Recovery with its own customer filter, settings, automation) are not customer lists.
// An explicit list, so a new page starts without the filter instead of silently inheriting it.
const CUSTOMER_LISTS = [
  "/",
  "/issues",
  "/issues/situations",
  "/telemetry",
  "/telemetry/volume",
  "/telemetry/blindspots",
  "/telemetry/matrix",
  "/telemetry/history",
  "/telemetry/delivery",
  "/ingestion",
  "/ingestion/capacity",
  "/connections/baselines",
  "/splunk",
  "/splunk/performance",
  "/splunk/searches",
  "/splunk/forwarders",
  "/splunk/diagnostics",
  "/servers",
  "/changes",
  "/changes/requests",
  "/changes/scheduled",
  "/changes/history",
  "/topology",
  "/topology/architecture",
  "/topology/flow",
  "/topology/impact",
  "/topology/relationships",
  "/reports",
];
const CUSTOMER_PATH = /^\/customers\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/|$)/i;

/** The customer a customer-workspace address is about (/customers/<id>/…), else null. */
export const workspaceCustomer = (path: string): string | null => CUSTOMER_PATH.exec(path)?.[1]?.toLowerCase() ?? null;

/**
 * Which shared header controls apply at this address. `customer`: the header's customer filter narrows this page.
 * `time`: the page reads the shared time window. Both are false where they would change nothing.
 */
export function headerControls(path: string): { customer: boolean; time: boolean } {
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  const customer = CUSTOMER_LISTS.includes(path) || under("/splunk/search");
  const time = path === "/" || path === "/aws" || !!workspaceCustomer(path) || ["/home", "/issues", "/telemetry"].some(under);
  return { customer, time };
}
