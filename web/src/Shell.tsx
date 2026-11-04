import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  BookOpen,
  Boxes,
  CheckSquare,
  FileText,
  FlaskConical,
  Gauge,
  Home,
  LogOut,
  Menu,
  Moon,
  Plug,
  Radio,
  Search,
  Server,
  Sun,
  Users,
} from "lucide-react";
import { api, ROLE_LABEL } from "./api";
import { useAuth, useTheme } from "./auth";
import { Palette, type PageLink } from "./Palette";
import { PortfolioProvider, typing, usePortfolio } from "./portfolio";
import { toneOf } from "./kit";
import { ScopePicker, ScopeProvider } from "./scope";

// App shell from the design canvas: sidebar (search, groups, live counters, theme, user card)
// and a top bar that each page fills with its breadcrumb and area tabs (see Topbar in kit.tsx).

type Counter = "issues" | "changes";
interface Item {
  label: string;
  to: string;
  icon: ReactNode;
  roles?: string[];
  counter?: Counter;
}

const GROUPS: Array<{ head: string; items: Item[] }> = [
  {
    head: "Workspace",
    items: [
      { label: "Home", to: "/", icon: <Home size={16} /> },
      {
        label: "Issues",
        to: "/issues",
        icon: <AlertTriangle size={16} />,
        counter: "issues",
      },
      { label: "Customers", to: "/customers", icon: <Users size={16} /> },
    ],
  },
  {
    head: "Assurance areas",
    items: [
      {
        label: "Service & Packages",
        to: "/packages",
        icon: <Boxes size={16} />,
      },
      { label: "Telemetry", to: "/telemetry", icon: <Radio size={16} /> },
      {
        label: "Infrastructure",
        to: "/infrastructure",
        icon: <Server size={16} />,
      },
    ],
  },
  {
    head: "Act",
    items: [
      { label: "Playbooks", to: "/playbooks", icon: <BookOpen size={16} /> },
      {
        label: "Change Approval",
        to: "/changes",
        icon: <CheckSquare size={16} />,
        counter: "changes",
      },
      { label: "Reports", to: "/reports", icon: <FileText size={16} /> },
      { label: "Assurance KPIs", to: "/kpis", icon: <Gauge size={16} /> },
    ],
  },
  {
    head: "Setup",
    items: [
      { label: "Connections", to: "/connections", icon: <Plug size={16} /> },
      {
        label: "Lab & Scenarios",
        to: "/lab",
        icon: <FlaskConical size={16} />,
      },
      {
        label: "Admin",
        to: "/admin/users",
        icon: <Gauge size={16} />,
        roles: ["admin"],
      },
      {
        label: "Admin",
        to: "/admin/audit",
        icon: <Gauge size={16} />,
        roles: ["soc_lead"],
      },
    ],
  },
];

// Everything the search box can open, besides customers and records: sidebar pages plus area tabs.
const PAGES: PageLink[] = [
  ...GROUPS.flatMap((g) =>
    g.items
      .filter((i) => !i.roles)
      .map((i) => ({ label: i.label, to: i.to, group: g.head })),
  ),
  { label: "Situations", to: "/issues/situations", group: "Issues" },
  {
    label: "Ingestion & licence",
    to: "/telemetry/licence",
    group: "Telemetry",
  },
  { label: "SIEM health", to: "/telemetry/siem", group: "Telemetry" },
  {
    label: "Delivery check (did we receive …?)",
    to: "/telemetry/delivery",
    group: "Telemetry",
  },
  { label: "Coverage", to: "/packages/coverage", group: "Service & Packages" },
  {
    label: "Dependency map",
    to: "/infrastructure/map",
    group: "Infrastructure",
  },
  {
    label: "Splunk logs (splunkd.log errors)",
    to: "/infrastructure/logs",
    group: "Infrastructure",
  },
  { label: "New change request", to: "/changes/new", group: "Change Approval" },
  {
    label: "Integrations",
    to: "/connections/integrations",
    group: "Connections",
  },
  {
    label: "Notifications",
    to: "/connections/notifications",
    group: "Connections",
  },
  {
    label: "Manage connections",
    to: "/connections/manage",
    group: "Connections",
  },
  { label: "Audit log", to: "/admin/audit", group: "Admin" },
  { label: "Platform health", to: "/admin/platform", group: "Admin" },
  { label: "My account", to: "/account", group: "Account" },
];

// Customers listed under "Customers" in the sidebar: all of them while the list is short,
// otherwise the ones needing attention first. One click from anywhere.
const SIDE_MAX = 8;
function CustomerLinks() {
  const { rows } = usePortfolio();
  const { pathname } = useLocation();
  if (!rows?.length) return null;
  const shown =
    rows.length <= SIDE_MAX
      ? rows
      : [...rows]
          .sort(
            (a, b) =>
              Number(!a.overall || a.overall === "healthy") -
                Number(!b.overall || b.overall === "healthy") ||
              b.issues.open - a.issues.open ||
              a.name.localeCompare(b.name),
          )
          .slice(0, SIDE_MAX - 1);
  return (
    <div className="nav-sub" aria-label="Customers">
      {shown.map((c) => (
        <NavLink
          key={c.id}
          to={`/customers/${c.id}`}
          className={() =>
            pathname.startsWith(`/customers/${c.id}`) ? "active" : undefined
          }
          title={`${c.name} · ${c.overall ?? "not checked yet"}`}
        >
          <span
            className={`dot bg-${c.overall ? toneOf(c.overall) : "muted"}`}
            aria-label={c.overall ?? "not checked"}
          />
          <span className="nm">{c.name}</span>
          {c.issues.open > 0 && (
            <span
              className={`nb ${c.issues.broken ? "nb-bad" : "nb-warn"}`}
              aria-label={`${c.issues.open} open issues`}
            >
              {c.issues.open}
            </span>
          )}
        </NavLink>
      ))}
      {rows.length > shown.length && (
        <NavLink to="/customers" end className="more">
          All {rows.length} customers →
        </NavLink>
      )}
    </div>
  );
}

// Breadcrumb for pages that do not set their own (see Topbar in kit.tsx).
const TITLES: Record<string, string> = {
  customers: "Customers",
  packages: "Service & Packages",
  playbooks: "Act / Playbooks",
  changes: "Act / Change Approval",
  reports: "Act / Reports",
  connections: "Setup / Connections",
  lab: "Setup / Lab & Scenarios",
  admin: "Admin",
  account: "My account",
};

// Open issues and waiting decisions, refreshed every minute for the sidebar badges.
function useCounters(): Record<Counter, number> {
  const [c, setC] = useState<Record<Counter, number>>({
    issues: 0,
    changes: 0,
  });
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ counts: Record<string, number> }>("/overview")
        .then(
          (o) =>
            alive &&
            setC({
              issues: o.counts.open_issues ?? 0,
              changes: o.counts.changes_waiting ?? 0,
            }),
        )
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return c;
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <PortfolioProvider>
      <ScopeProvider>
        <Frame>{children}</Frame>
      </ScopeProvider>
    </PortfolioProvider>
  );
}

// On a phone every table row is shown as a small block with each value under its column name (styles.css). The
// names are copied from each table's header into its cells, so every table gets this without its own markup.
function useTableLabels() {
  useEffect(() => {
    const page = document.querySelector(".page");
    if (!page) return;
    const label = () =>
      page
        .querySelectorAll<HTMLTableElement>(
          ".flush-table table, .card.flush > table",
        )
        .forEach((t) => {
          const heads = [...t.querySelectorAll("thead th")].map(
            (th) => th.textContent?.trim() ?? "",
          );
          if (!heads.length) return;
          t.querySelectorAll("tbody tr").forEach((tr) => {
            let col = 0;
            for (const td of tr.children) {
              const name = heads[col] ?? "";
              if (td.getAttribute("data-label") !== name)
                td.setAttribute("data-label", name);
              col += (td as HTMLTableCellElement).colSpan || 1;
            }
          });
        });
    label();
    const obs = new MutationObserver(label);
    obs.observe(page, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
}

function Frame({ children }: { children: ReactNode }) {
  const { me, logout } = useAuth();
  const [theme, toggle] = useTheme();
  const [searching, setSearching] = useState(false);
  // Below 1024 px the sidebar is a slide-in menu: closed by default, closed again on every page change or Esc.
  const [navOpen, setNavOpen] = useState(false);
  const counters = useCounters();
  const { pathname, search } = useLocation();
  useEffect(() => setNavOpen(false), [pathname, search]);
  useTableLabels();
  // Ctrl+K / Cmd+K anywhere, or "/" outside a text field, opens search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching((s) => !s);
      } else if (e.key === "/" && !typing(e) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!me) return null;
  const initials = me.user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="app">
      <nav
        id="main-nav"
        className={`sidebar${navOpen ? " open" : ""}`}
        aria-label="Main navigation"
      >
        <div className="brand">
          <div className="logo">Ox</div>
          <div>
            <strong>OpsX</strong>
            <div className="muted small">SOC Engineering</div>
          </div>
        </div>
        <button
          type="button"
          className="side-search"
          onClick={() => setSearching(true)}
          aria-keyshortcuts="Control+K"
        >
          <Search size={14} aria-hidden="true" />
          <span>Search customers, hosts…</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div className="nav">
          {GROUPS.map((g) => {
            const items = g.items.filter(
              (i) => !i.roles || i.roles.includes(me.user.role),
            );
            if (!items.length) return null;
            return (
              <div key={g.head}>
                <div className="nav-head">{g.head}</div>
                {items.map((i) => {
                  const n = i.counter ? counters[i.counter] : 0;
                  return (
                    <div key={i.to} className="nav-item">
                      <NavLink
                        to={i.to}
                        end={i.to === "/"}
                        className={({ isActive }) =>
                          isActive ||
                          (i.label === "Admin" && pathname.startsWith("/admin"))
                            ? "active"
                            : undefined
                        }
                      >
                        {i.icon}
                        <span>{i.label}</span>
                        {n > 0 && (
                          <span
                            className={`nb ${i.counter === "issues" ? "nb-bad" : "nb-warn"}`}
                            aria-label={`${n} waiting`}
                          >
                            {n}
                          </span>
                        )}
                      </NavLink>
                      {i.to === "/customers" && <CustomerLinks />}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div className="side-foot">
          <button type="button" className="btn btn-sm" onClick={toggle}>
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
          <div className="who">
            <NavLink
              to="/account"
              className="avatar"
              aria-label="My account"
              style={{ textDecoration: "none" }}
            >
              {initials}
            </NavLink>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {me.user.name}{" "}
                <span className="role-chip">{ROLE_LABEL[me.user.role]}</span>
              </div>
              <div
                className="muted"
                style={{
                  fontSize: 11,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {me.user.email}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => logout()}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </nav>
      {navOpen && (
        <div
          className="nav-back"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
        />
      )}
      <div className="main">
        <header className="topbar">
          <button
            type="button"
            className="btn nav-toggle"
            aria-label="Menu"
            aria-controls="main-nav"
            aria-expanded={navOpen}
            onClick={() => setNavOpen((o) => !o)}
          >
            <Menu size={18} aria-hidden="true" />
          </button>
          <div id="topbar-slot" />
          <span className="crumbs crumbs-default">
            <span className="here">
              {TITLES[pathname.split("/")[1] ?? ""] ?? "OpsX"}
            </span>
          </span>
          <ScopePicker />
        </header>
        <main className="page">{children}</main>
      </div>
      {searching && (
        <Palette
          pages={PAGES.filter(
            (p) =>
              !p.to.startsWith("/admin") ||
              me.user.role === "admin" ||
              (me.user.role === "soc_lead" && p.to !== "/admin/users"),
          )}
          onClose={() => setSearching(false)}
        />
      )}
    </div>
  );
}
