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
  const { me, logout } = useAuth();
  const [theme, toggle] = useTheme();
  const [filter, setFilter] = useState("");
  const counters = useCounters();
  const { pathname } = useLocation();
  if (!me) return null;
  const initials = me.user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const q = filter.trim().toLowerCase();

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="logo">Ox</div>
          <div>
            <strong>OpsX</strong>
            <div className="muted small">SOC Engineering</div>
          </div>
        </div>
        <label className="side-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search pages…"
            aria-label="Search pages"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="nav">
          {GROUPS.map((g) => {
            const items = g.items.filter(
              (i) =>
                (!i.roles || i.roles.includes(me.user.role)) &&
                (!q || i.label.toLowerCase().includes(q)),
            );
            if (!items.length) return null;
            return (
              <div key={g.head}>
                <div className="nav-head">{g.head}</div>
                {items.map((i) => {
                  const n = i.counter ? counters[i.counter] : 0;
                  return (
                    <NavLink
                      key={i.to}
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
      <div className="main">
        <header className="topbar">
          <div id="topbar-slot" />
          <span className="crumbs crumbs-default">
            <span className="here">
              {TITLES[pathname.split("/")[1] ?? ""] ?? "OpsX"}
            </span>
          </span>
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  );
}
