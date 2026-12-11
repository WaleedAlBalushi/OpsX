// Run with: npm test (the server's vitest with globals, as in src/facts.test.ts). The web app has no test dependency,
// so this file declares the globals it uses instead of importing vitest: the production build type-checks it too.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allowed, crumbsFor, locate, REDIRECTS, searchPages, viewAt, WORKSPACES } from "./nav";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => {
  toBe: (w: unknown) => void;
  toBeNull: () => void;
  toEqual: (w: unknown) => void;
};

const at = (path: string) => {
  const l = locate(path);
  return l ? `${l.workspace.id} / ${l.item.label}` : null;
};
const trail = (path: string, object?: string) => crumbsFor(path, object).map((c) => (c.to ? `${c.label}→${c.to}` : c.label)).join(" › ");

// Every route path declared in main.tsx for a signed-in user (the auth routes come first and are left out).
const MAIN = readFileSync(fileURLToPath(new URL("../main.tsx", import.meta.url)), "utf8");
const ROUTES = [...MAIN.slice(MAIN.indexOf("<AppShell>")).matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]!);
const items = WORKSPACES.flatMap((w) => w.items.map((i) => ({ w, i })));

describe("V3 navigation registry: one home per capability", () => {
  it("has eight working sections plus Settings, and no duplicate sidebar destination", () => {
    expect(WORKSPACES.length).toBe(9);
    const all = items.map(({ i }) => i.to);
    expect(new Set(all).size).toBe(all.length);
  });

  it("never repeats a sidebar destination as a tab", () => {
    const sidebar = new Set(items.map(({ i }) => i.to));
    const clashes = items.flatMap(({ i }) => (i.views ?? []).filter((v) => v.to !== i.to && sidebar.has(v.to)).map((v) => `${i.label} › ${v.label}`));
    expect(clashes).toEqual([]);
    // Nor uses a sibling sidebar entry's name as a tab name.
    const named = WORKSPACES.flatMap((w) =>
      w.items.flatMap((i) => (i.views ?? []).filter((v) => w.items.some((o) => o !== i && !o.hidden && o.label === v.label)).map((v) => `${w.label}: ${v.label}`)),
    );
    expect(named).toEqual([]);
  });

  it("puts every view under the item that shows it, once", () => {
    const wrong = items.flatMap(({ i }) => (i.views ?? []).filter((v) => locate(v.to)?.item !== i).map((v) => v.to));
    expect(wrong).toEqual([]);
    const views = items.flatMap(({ i }) => (i.views ?? []).map((v) => v.to));
    expect(new Set(views).size).toBe(views.length);
    // An item with views starts on its first view.
    expect(items.filter(({ i }) => i.views && i.views[0]!.to !== i.to).map(({ i }) => i.label)).toEqual([]);
  });

  it("matches the shift board exactly, not every path", () => {
    expect(at("/")).toBe("home / Shift board");
    expect(at("/nowhere")).toBeNull();
  });

  it("gives each capability one home (longest prefix wins)", () => {
    expect(at("/issues")).toBe("problems / Queue");
    expect(at("/issues/0b9f-alarm")).toBe("problems / Queue");
    expect(at("/issues/situations/42")).toBe("problems / Situations & maintenance");
    expect(at("/aws/investigate/abc")).toBe("problems / AWS problems");
    expect(at("/changes/0b9f-change")).toBe("changes / Change history");
    expect(at("/telemetry/matrix")).toBe("customers / Telemetry");
    expect(at("/telemetry/delivery")).toBe("customers / Telemetry");
    expect(at("/connections/baselines")).toBe("customers / Baselines");
    expect(at("/ingestion/capacity")).toBe("customers / Ingestion & licence");
    expect(at("/connections/manage")).toBe("settings / Connections");
    expect(at("/customers/abc")).toBe("customers / Customers");
    expect(at("/topology/flow")).toBe("infrastructure / Fleet map");
    expect(at("/topology/aws")).toBe("infrastructure / Fleet map");
  });

  it("splits AWS by what the engineer is doing", () => {
    expect(at("/aws")).toBe("infrastructure / Cloud");
    expect(at("/aws/resource/abc")).toBe("infrastructure / Cloud");
    expect(at("/recovery")).toBe("infrastructure / Recovery & Portability");
    expect(at("/aws/operations")).toBe("changes / Operations queue");
  });

  it("keeps automation and changes apart, with status as a filter", () => {
    expect(at("/workflows")).toBe("automation / Workflows");
    expect(at("/workflows/abc-123")).toBe("automation / Workflows");
    expect(at("/workflows/activity")).toBe("automation / Workflows");
    // Part 4: set-up moved to Settings; Playbooks are automatic investigations, catalogued there.
    expect(at("/workflows/commands")).toBe("settings / Automation access");
    expect(at("/workflows/integrations")).toBe("settings / Automation access");
    expect(at("/settings/playbooks")).toBe("settings / Automatic investigations");
    expect(REDIRECTS.find(([f]) => f === "/playbooks")?.[1]).toBe("/settings/playbooks");
    expect(WORKSPACES.flatMap((w) => w.items).some((i) => i.to === "/playbooks")).toBe(false);
    expect(at("/changes/history")).toBe("changes / Change requests");
    expect(at("/changes/scheduled")).toBe("changes / Change requests");
    expect(locate("/changes/requests")!.item.viewStyle).toBe("filter");
    expect(at("/changes")).toBe("changes / Change history");
  });

  it("has one Change History in place of change requests, operations and the timeline, and no KPIs page", () => {
    const visible = WORKSPACES.flatMap((w) => w.items.filter((i) => !i.hidden).map((i) => i.to));
    expect(visible.includes("/changes")).toBe(true);
    for (const gone of ["/changes/requests", "/aws/operations", "/issues/changed", "/activity", "/reports/kpis"]) expect(visible.includes(gone)).toBe(false);
    const to = (from: string) => REDIRECTS.find(([f]) => f === from)?.[1];
    expect(to("/activity")).toBe("/changes");
    expect(to("/issues/changed")).toBe("/changes");
    expect(to("/reports/kpis")).toBe("/reports");
    expect(to("/kpis")).toBe("/reports");
  });

  it("gives every sidebar entry an icon and a static heading", () => {
    const missing = WORKSPACES.flatMap((w) => w.items.filter((i) => !i.hidden && !i.icon).map((i) => i.to));
    expect(missing).toEqual([]);
    const headings = [...new Set(WORKSPACES.map((w) => w.group ?? w.label))];
    expect(headings).toEqual(["Workspace", "Problems", "Infrastructure", "Changes", "Automation", "Reporting", "Settings"]);
  });

  it("keeps the portfolio in Customers: one sidebar entry, fleet summaries as its tab row (Part 5)", () => {
    const customers = WORKSPACES.find((w) => w.id === "customers")!;
    expect(customers.items.filter((i) => !i.hidden).map((i) => i.to)).toEqual(["/customers"]);
    expect(customers.tabRow).toEqual(["/customers", "/servers", "/splunk", "/telemetry", "/ingestion", "/connections/baselines"]);
    expect(WORKSPACES.some((w) => w.id === "services")).toBe(false);
    // A customer's own server or Splunk is inside that customer; a shared one keeps its page under the summary.
    expect(at("/customers/c1/environment/splunk/s1")).toBe("customers / Customers");
    expect(at("/customers/c1/environment/server/s1")).toBe("customers / Customers");
    expect(at("/splunk/0b9f-env")).toBe("customers / Splunk");
    expect(at("/servers/0b9f-srv/files")).toBe("customers / Servers");
    expect(at("/splunk/performance")).toBe("customers / Splunk");
    expect(at("/splunk/search/runs")).toBe("search / Search studio");
    expect(at("/splunk/config/access")).toBe("settings / Splunk configuration access");
    expect(at("/servers/files/access")).toBe("settings / Server file access");
  });

  it("keeps old addresses working", () => {
    expect(at("/infrastructure/abc")).toBe("customers / Splunk");
    expect(at("/servers")).toBe("customers / Servers");
    expect(at("/changes/decide/token")).toBe("changes / Change requests");
    expect(at("/account")).toBe("settings / My account");
  });

  it("hides admin pages from roles that can't open them", () => {
    const settings = WORKSPACES.find((w) => w.id === "settings")!;
    const users = settings.items.find((i) => i.to === "/admin/users")!;
    const audit = settings.items.find((i) => i.to === "/admin/audit")!;
    expect(allowed(users, "soc_lead")).toBe(false);
    expect(allowed(users, "admin")).toBe(true);
    expect(allowed(audit, "soc_lead")).toBe(true);
    expect(allowed(audit, "engineer")).toBe(false);
  });
});

describe("Routes in main.tsx against the registry", () => {
  const redirectFrom = new Set(REDIRECTS.map(([f]) => f));
  // The sign-in addresses aren't pages: ReturnAfterLogin leaves them at once.
  const special = new Set(["/:area", "*", "/login/*", "/setup"]);

  it("gives every page route a home", () => {
    const homeless = ROUTES.filter((p) => !p.startsWith("/classic") && !special.has(p) && !redirectFrom.has(p) && !locate(p));
    expect(homeless).toEqual([]);
  });

  it("has a route for every sidebar entry and every view", () => {
    const paths = new Set(ROUTES);
    const routed = (to: string) => {
      const path = to.split("?")[0]!;
      return paths.has(path) || ROUTES.some((r) => r.includes(":") && new RegExp(`^${r.replace(/:[^/]+/g, "[^/]+")}$`).test(path));
    };
    const missing = items
      .filter(({ i }) => !i.crumbTo)
      .flatMap(({ i }) => [i.to, ...(i.views ?? []).map((v) => v.to)])
      .filter((to) => !routed(to));
    expect(missing).toEqual([]);
  });

  it("redirects old addresses to a home, in one step, and never shadows a page", () => {
    expect(REDIRECTS.filter(([, to]) => !locate(to.split("?")[0]!)).map(([f]) => f)).toEqual([]);
    expect(REDIRECTS.filter(([, to]) => redirectFrom.has(to.split("?")[0]!)).map(([f]) => f)).toEqual([]);
    // A redirect source is not also declared as a page route; main.tsx renders the map.
    expect(ROUTES.filter((p) => redirectFrom.has(p))).toEqual([]);
    expect(MAIN.includes("REDIRECTS.map")).toBe(true);
  });
});

describe("Breadcrumbs", () => {
  it("names section, item and view; the current page is not a link", () => {
    expect(trail("/")).toBe("Home");
    expect(trail("/telemetry")).toBe("Customers › Telemetry");
    expect(trail("/telemetry/volume")).toBe("Customers › Telemetry→/telemetry › Volume & quality");
    // Part 2: the matrix is per customer; its old shared address has a home but no view of its own.
    expect(trail("/telemetry/matrix")).toBe("Customers › Telemetry→/telemetry");
    expect(trail("/customers")).toBe("Customers");
    expect(trail("/aws/explore")).toBe("Infrastructure › Cloud→/aws › Resources");
    expect(trail("/changes/history")).toBe("Changes › Change requests→/changes/requests › Decided");
  });

  it("adds an object page's own name after the item that lists it", () => {
    expect(trail("/customers/abc", "Aster")).toBe("Customers→/customers › Aster");
    expect(trail("/issues/abc", "Host not reporting")).toBe("Problems › Queue→/issues › Host not reporting");
    expect(trail("/aws/investigate/x", "Instance down")).toBe("Problems › AWS problems→/aws › Instance down");
    expect(trail("/splunk/env1", "shared-search-hub")).toBe("Customers › Splunk→/splunk › shared-search-hub");
    expect(trail("/servers/s1", "opsx-01")).toBe("Customers › Servers→/servers › opsx-01");
    // Part 5: a customer's own resource names the customer and the section it sits in.
    const inCustomer = crumbsFor("/customers/c1/environment/server/s1", [{ label: "Aster", to: "/customers/c1" }, { label: "Environment", to: "/customers/c1/environment" }, { label: "aster-splunk-01" }]);
    expect(inCustomer.map((c) => (c.to ? `${c.label}→${c.to}` : c.label)).join(" › ")).toBe("Customers→/customers › Aster→/customers/c1 › Environment→/customers/c1/environment › aster-splunk-01");
    // While the object loads, the trail ends at its list, still a link back.
    expect(trail("/issues/abc")).toBe("Problems › Queue→/issues");
  });

  it("knows which view a path shows", () => {
    expect(viewAt("/topology/aws")?.label).toBe("AWS network");
    expect(viewAt("/issues/abc")).toBeNull();
  });
});

describe("Search finds every destination once", () => {
  it("lists sidebar items and their views, by role", () => {
    const pages = searchPages("engineer");
    const tos = pages.map((p) => p.to);
    expect(new Set(tos).size).toBe(tos.length);
    expect(tos.includes("/telemetry/volume")).toBe(true);
    // Customer-only views are reached from a customer, not offered as shared pages.
    expect(tos.includes("/telemetry/matrix")).toBe(false);
    expect(tos.includes("/workflows/commands")).toBe(true);
    expect(tos.includes("/admin/users")).toBe(false);
    expect(searchPages("admin").some((p) => p.to === "/admin/users")).toBe(true);
    expect(tos.includes("/aws/investigate")).toBe(false); // a prefix, not a page
    expect(tos.includes("/account")).toBe(true); // in the user menu, still searchable
    expect(tos.includes("/home/previous")).toBe(false);
  });
});
