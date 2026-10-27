import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  Activity,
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
  Network,
  Plug,
  Radio,
  ScrollText,
  Server,
  Sun,
  Users,
} from "lucide-react";
import { ROLE_LABEL } from "./api";
import { useAuth, useTheme } from "./auth";

interface Item {
  label: string;
  to: string;
  icon: ReactNode;
  pending?: boolean;
  roles?: string[];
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
        pending: true,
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
      {
        label: "Telemetry",
        to: "/telemetry",
        icon: <Radio size={16} />,
        pending: true,
      },
      {
        label: "Infrastructure",
        to: "/infrastructure",
        icon: <Server size={16} />,
        pending: true,
      },
    ],
  },
  {
    head: "Act",
    items: [
      {
        label: "Playbooks",
        to: "/playbooks",
        icon: <BookOpen size={16} />,
        pending: true,
      },
      {
        label: "Change Approval",
        to: "/changes",
        icon: <CheckSquare size={16} />,
        pending: true,
      },
      {
        label: "Reports",
        to: "/reports",
        icon: <FileText size={16} />,
        pending: true,
      },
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
        pending: true,
      },
    ],
  },
  {
    head: "Admin",
    items: [
      {
        label: "Users & roles",
        to: "/admin/users",
        icon: <Network size={16} />,
        roles: ["admin"],
      },
      {
        label: "Audit log",
        to: "/admin/audit",
        icon: <ScrollText size={16} />,
        roles: ["admin", "soc_lead"],
      },
      {
        label: "Platform health",
        to: "/admin/platform",
        icon: <Gauge size={16} />,
        roles: ["admin", "soc_lead"],
      },
    ],
  },
];

const TITLES: Record<string, string> = {
  "": "Home",
  customers: "Customers",
  packages: "Service & Packages",
  connections: "Connections",
  account: "My account",
  admin: "Admin",
};

export function Shell({ children }: { children: ReactNode }) {
  const { me, logout } = useAuth();
  const [theme, toggle] = useTheme();
  const { pathname } = useLocation();
  if (!me) return null;
  const initials = me.user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const section = pathname.split("/")[1] ?? "";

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
        <div className="nav">
          {GROUPS.map((g) => {
            const items = g.items.filter(
              (i) => !i.roles || i.roles.includes(me.user.role),
            );
            if (!items.length) return null;
            return (
              <div key={g.head}>
                <div className="nav-head">{g.head}</div>
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === "/"}>
                    {i.icon}
                    <span>{i.label}</span>
                    {i.pending && <span className="soon">needs data</span>}
                  </NavLink>
                ))}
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
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {me.user.name}
              </div>
              <div className="muted small">{ROLE_LABEL[me.user.role]}</div>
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
          <Activity size={15} aria-hidden="true" />
          <b>
            {TITLES[section] ??
              section.charAt(0).toUpperCase() + section.slice(1)}
          </b>
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  );
}
