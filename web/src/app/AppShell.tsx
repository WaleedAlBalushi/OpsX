import type React from "react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, LogOut, Moon, RefreshCw, Search, Sun, UserRound } from "lucide-react";
import { api, ROLE_LABEL } from "../api";
import { TopbarOff } from "../kit";
import { useAuth, useTheme } from "../auth";
import { Palette, type PageLink } from "../Palette";
import { PortfolioProvider, typing, usePortfolio } from "../portfolio";
import { ControlsProvider, ScopeProvider, usePageControlsState, useScope, WINDOWS } from "../scope";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AddConnection } from "./add-connection";
import { PageSendToManager, SendToManagerHost } from "./send-to-manager";
import { PageReport, ReportHost } from "./report/generate";
import { allowed, headerControls, locate, searchPages, WORKSPACES, type Counter } from "./nav";
import { CrumbProvider, Crumbs } from "./crumbs";
import { useIndicators, useRouteMotion } from "./motion";
import { PROBLEM_DEFINITION, openCount } from "./problems";
import { ProblemsProvider, useProblems } from "./problems-context";
import { ago, pipOf, StatusPip } from "./status";

// OpsX V3 application shell: one sidebar with the ten sections (nav.ts), one header with the breadcrumb and the
// controls every page shares (customer, time window, evidence freshness, Splunk reachability, search), and the
// content area. Old components embedded in V3 pages never draw their own breadcrumb or area tabs here (TopbarOff):
// only the old pages under /classic keep them, for comparison.

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <PortfolioProvider>
      <ScopeProvider>
        <ProblemsProvider>
          <ControlsProvider>
            <CrumbProvider>
            {/* The navigation is open by default, its headings and every link visible (owner, 11 Dec); a person who
                folds it to the icon rail keeps it folded (the sidebar remembers its state in a cookie). */}
            <SidebarProvider
              defaultOpen={typeof document === "undefined" || !document.cookie.includes("sidebar_state=false")}
              style={{ "--sidebar-width-icon": "4.25rem" } as React.CSSProperties}
            >
              <Frame>{children}</Frame>
            </SidebarProvider>
            </CrumbProvider>
          </ControlsProvider>
        </ProblemsProvider>
      </ScopeProvider>
    </PortfolioProvider>
  );
}

// Open problems (the shared definition in problems.ts, all customers plus shared), changes waiting for a decision and
// workflow steps waiting for approval, refreshed every minute.
function useCounters(): Record<Counter, number> {
  const [c, setC] = useState<Record<Counter, number>>({ issues: 0, changes: 0, approvals: 0 });
  const { rows } = useProblems();
  const open = rows ? openCount(rows) : 0;
  useEffect(() => {
    let alive = true;
    const load = () => {
      api
        .get<{ counts: Record<string, number> }>("/overview")
        .then((o) => alive && setC((p) => ({ ...p, changes: o.counts.changes_waiting ?? 0 })))
        .catch(() => undefined);
      api
        .get<Array<{ status: string }>>("/workflow-approvals")
        .then((a) => alive && setC((p) => ({ ...p, approvals: a.filter((x) => x.status === "pending").length })))
        .catch(() => undefined);
    };
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return { ...c, issues: open };
}

// On a phone every old table row shows as a block with each value under its column name (styles.css): the names
// are copied from each table's header into its cells.
function useTableLabels() {
  useEffect(() => {
    const page = document.querySelector(".page");
    if (!page) return;
    const label = () =>
      page.querySelectorAll<HTMLTableElement>(".flush-table table, .card.flush > table").forEach((t) => {
        const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        if (!heads.length) return;
        t.querySelectorAll("tbody tr").forEach((tr) => {
          let col = 0;
          for (const td of tr.children) {
            const name = heads[col] ?? "";
            if (td.getAttribute("data-label") !== name) td.setAttribute("data-label", name);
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
  const { me } = useAuth();
  const { tick } = useScope();
  const [searching, setSearching] = useState(false);
  const { pathname, search } = useLocation();
  const { setOpenMobile } = useSidebar();
  useEffect(() => setOpenMobile(false), [pathname, search, setOpenMobile]);
  useTableLabels();
  // The page, tab or view changed: its content arrives, the shell stays (motion.ts). A filter in the address is not one.
  const q = new URLSearchParams(search);
  const main = useRouteMotion<HTMLElement>([pathname, q.get("tab"), q.get("mode"), q.get("view"), q.get("report")].join("|"));
  useIndicators();
  // Ctrl+K / Cmd+K anywhere, or "/" outside a text field, opens search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
  const role = me.user.role;
  const pages: PageLink[] = searchPages(role);
  return (
    <>
      {/* Keyboard: the first Tab offers to jump past the sidebar and header (about 20 stops) to the page itself. */}
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
        className="v3 sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <AppSidebar onSearch={() => setSearching(true)} />
      <SidebarInset className="min-w-0">
        <Header onSearch={() => setSearching(true)} />
        {me.limited && (
          <div role="status" className="v3 border-b border-status-info/40 bg-status-info/10 px-4 py-1.5 text-center text-xs text-foreground">
            Your account is limited to some customers. Pages that can't keep customers apart yet are closed to you.
          </div>
        )}
        <ContextBar />
        <header className="topbar">
          <div id="topbar-slot" />
        </header>
        <main id="main" tabIndex={-1} className="page outline-none" key={tick} ref={main}>
          <TopbarOff.Provider value={!pathname.startsWith("/classic")}>{children}</TopbarOff.Provider>
        </main>
      </SidebarInset>
      {searching && <Palette pages={pages} onClose={() => setSearching(false)} />}
      <ReportHost />
      <SendToManagerHost />
    </>
  );
}

// Part 4: where you came from and what is filtered, in one thin line under the header. "Back to …" appears when a
// link said where it came from (Link state `from`, e.g. a customer's Environment opening a server); the filter note
// appears whenever the header's customer narrows this page, so a short list is never mistaken for the whole fleet.
export interface CameFrom {
  label: string;
  to: string;
}
function ContextBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { scope, customer, setScope } = useScope();
  const from = (location.state as { from?: CameFrom } | null)?.from;
  const filtered = !!scope && headerControls(location.pathname).customer;
  if (!from && !filtered) return null;
  return (
    <div className="v3 flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-card/40 px-4 py-1.5 text-xs text-muted-foreground">
      {from && (
        <button type="button" onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-primary hover:underline">
          <ChevronLeft className="size-3.5" /> Back to {from.label}
        </button>
      )}
      {filtered && (
        <span className="inline-flex items-center gap-2">
          Showing <b className="font-medium text-foreground">{customer?.name ?? "one customer"}</b> and the shared infrastructure it relies on
          <button type="button" onClick={() => setScope(null, "push")} className="text-primary hover:underline">
            Show all customers
          </button>
        </span>
      )}
    </div>
  );
}

function AppSidebar({ onSearch }: { onSearch: () => void }) {
  const { me } = useAuth();
  const { pathname } = useLocation();
  const counters = useCounters();
  const here = locate(pathname);
  const { state, isMobile } = useSidebar();
  // As a rail, a section with several pages opens a flyout beside it (folded lists can't show in a 68 px rail).
  const rail = state === "collapsed" && !isMobile;
  if (!me) return null;
  const role = me.user.role;
  type Entry = { w: (typeof WORKSPACES)[number]; i: (typeof WORKSPACES)[number]["items"][number]; first: boolean };
  const groups: Array<{ label: string; bottom: boolean; items: Entry[] }> = [];
  for (const w of WORKSPACES) {
    const items = w.items.filter((i) => allowed(i, role) && !i.hidden).map((i, n) => ({ w, i, first: n === 0 }));
    if (!items.length) continue;
    const label = w.group ?? w.label;
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(...items);
    else groups.push({ label, bottom: !!w.bottom, items });
  }
  const entry = ({ w, i, first }: Entry) => {
    const n = i.counter ? counters[i.counter] : 0;
    const label = i.navLabel ?? i.label;
    const Icon = i.icon ?? w.icon;
    const active = here?.item === i || (!!here?.item.hidden && here.workspace === w && first);
    return (
      <SidebarMenuItem key={i.to}>
        <SidebarMenuButton asChild tooltip={n ? `${label} · ${n}` : label} isActive={active} className="ox-nav-item">
          {/* One entry is current, the lit one: NavLink also marked "Queue" while you were on "Situations". */}
          <Link to={i.to} aria-current={active ? "page" : undefined} aria-label={n ? `${label}, ${n} need attention` : undefined}>
            <Icon />
            <span className="truncate">{label}</span>
          </Link>
        </SidebarMenuButton>
        {n > 0 && (
          <SidebarMenuBadge
            title={i.counter === "issues" ? `${n} open problem${n === 1 ? "" : "s"}, all customers and shared. ${PROBLEM_DEFINITION}` : undefined}
            className={cn("ox-nav-count font-mono tabular-nums", i.counter === "issues" ? "text-status-bad" : "text-status-warn")}
          >
            {n}
          </SidebarMenuBadge>
        )}
        {n > 0 && rail && <span aria-hidden className={cn("ox-nav-dot", i.counter === "issues" ? "bg-status-bad" : "bg-status-warn")} />}
      </SidebarMenuItem>
    );
  };
  return (
    <Sidebar collapsible="icon" className="v3 [&_[data-sidebar=menu-button]]:group-data-[collapsible=icon]:mx-auto [&_[data-sidebar=menu-button]]:group-data-[collapsible=icon]:size-11! [&_[data-sidebar=menu-button]]:group-data-[collapsible=icon]:justify-center [&_[data-sidebar=menu-button]>svg]:group-data-[collapsible=icon]:size-5 [&_[data-sidebar=menu-button]>span:not(:first-child)]:group-data-[collapsible=icon]:hidden [&_[data-sidebar=menu-button]>svg:not(:first-child)]:group-data-[collapsible=icon]:hidden">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="OpsX">
              <Link to="/">
                <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary font-heading text-sm font-semibold text-primary-foreground">
                  Ox
                </span>
                <span className="grid flex-1 text-left leading-tight">
                  <span className="font-heading text-base font-medium text-foreground">OpsX</span>
                  <span className="text-xs text-muted-foreground">SOC Engineering</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Search (Ctrl K)" onClick={onSearch} className="text-muted-foreground">
              <Search />
              <span className="flex-1">Search</span>
              <kbd className="rounded border px-1.5 font-mono text-[10px] group-data-[collapsible=icon]:hidden">
                Ctrl K
              </kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="ox-nav gap-0 py-1">
        {/* Static headings with every destination listed under them (owner, 11 Dec: nothing folds). A page that has
            no sidebar entry of its own (a server, a change request) lights the first entry of its section. */}
        {groups.map((g) =>
          g.bottom ? (
            <SettingsGroup key={g.label} label={g.label} icon={g.items[0]!.w.icon} rail={rail} active={here?.workspace === g.items[0]!.w} entries={g.items}>
              {g.items.map(entry)}
            </SettingsGroup>
          ) : (
            <SidebarGroup key={g.label} className="px-2 py-1.5">
              <SidebarGroupLabel className="ox-nav-heading">{g.label}</SidebarGroupLabel>
              <SidebarMenu className="gap-0.5">{g.items.map(entry)}</SidebarMenu>
            </SidebarGroup>
          ),
        )}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

// Settings folds (owner, 11 Dec, part 2): the working sections stay listed, the platform pages sit behind one row at the
// bottom. It opens by itself on a settings page and remembers what you chose. As an icon rail it opens a flyout.
function SettingsGroup({ label, icon: Icon, rail, active, entries, children }: { label: string; icon: React.ComponentType; rail: boolean; active: boolean; entries: Array<{ i: { to: string; label: string; navLabel?: string } }>; children: ReactNode }) {
  const [open, setOpen] = useState(() => active || localStorage.getItem("ox-settings-open") === "1");
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  const toggle = () => {
    localStorage.setItem("ox-settings-open", open ? "0" : "1");
    setOpen(!open);
  };
  if (rail)
    return (
      <SidebarGroup className="mt-auto px-2 py-1.5">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton tooltip={label} isActive={active} className="ox-nav-item">
                  <Icon />
                  <span>{label}</span>
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" sideOffset={10} className="v3 w-56">
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{label}</DropdownMenuLabel>
                {entries.map(({ i }) => (
                  <DropdownMenuItem key={i.to} asChild>
                    <NavLink to={i.to}>{i.navLabel ?? i.label}</NavLink>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    );
  return (
    <SidebarGroup className="mt-auto px-2 py-1.5">
      <SidebarMenu className="gap-0.5">
        <SidebarMenuItem>
          <SidebarMenuButton onClick={toggle} aria-expanded={open} className={cn("ox-nav-item ox-nav-fold", active && !open && "ox-nav-within")}>
            <Icon />
            <span className="flex-1 truncate">{label}</span>
            <ChevronRight className={cn("ox-nav-chevron", open && "rotate-90")} />
          </SidebarMenuButton>
        </SidebarMenuItem>
        {open && (
          <li>
            <ul className="ox-nav-sub flex flex-col gap-0.5">{children}</ul>
          </li>
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function UserMenu() {
  const { me, logout } = useAuth();
  const [theme, toggle] = useTheme();
  const navigate = useNavigate();
  if (!me) return null;
  const initials = me.user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* Non-modal: a modal menu locks scrolling with an injected <style>, which the CSP (style-src 'self') blocks. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={me.user.name}>
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-primary/15 text-primary">{initials}</AvatarFallback>
              </Avatar>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium text-foreground">{me.user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{ROLE_LABEL[me.user.role]}</span>
              </span>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-60">
            <DropdownMenuLabel className="font-normal">
              <div className="text-sm font-medium">{me.user.name}</div>
              <div className="truncate text-xs text-muted-foreground">{me.user.username}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate("/account")}>
              <UserRound /> My account
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggle}>
              {theme === "light" ? <Moon /> : <Sun />} {theme === "light" ? "Dark mode" : "Light mode"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => logout()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// The customer shown on every page: one dropdown, so the header stays one line with 2 or 200 customers. Each entry
// shows its worst state and its own open problems (shared problems are counted apart); a find box appears once the
// list is long.
function CustomerPicker({
  rows,
  scope,
  off,
  note,
  openOf,
  total,
  onPick,
}: {
  rows: Array<{ id: string; name: string; overall: string | null }>;
  scope: string | null;
  off: boolean;
  note?: string;
  openOf: (id: string) => number;
  total: number;
  onPick: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const cur = rows.find((r) => r.id === scope) ?? null;
  const worstAll = rows.some((x) => x.overall === "broken") ? "broken" : rows.some((x) => x.overall === "degraded") ? "degraded" : rows.some((x) => x.overall) ? "healthy" : null;
  const state = (overall: string | null) => (overall ? pipOf(overall) : "none");
  const find = q.trim().toLowerCase();
  const list = rows.filter((r) => !find || r.name.toLowerCase().includes(find));
  const item = "flex items-center gap-2";
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => !open && setQ("")}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={off}
          aria-label={`Customer shown on every page: ${cur?.name ?? "All customers"}`}
          title={note ?? "The number is open problems: that customer's own, or all of them; shared problems are counted apart."}
          className={cn(
            "inline-flex h-8 max-w-64 items-center gap-2 rounded-md border px-2.5 text-[13px] font-medium text-foreground transition-colors duration-(--dur-1) hover:bg-accent",
            scope && !off && "border-primary/60 bg-primary/10",
            off && "opacity-60",
          )}
        >
          <StatusPip state={state(cur ? cur.overall : worstAll)} />
          <span className="truncate">{cur?.name ?? "All customers"}</span>
          <span className="font-mono text-xs text-muted-foreground">{cur ? openOf(cur.id) : total}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="v3 w-72">
        {rows.length > 8 && (
          <div className="p-1">
            {/* Keys go to the box, not to the menu's own type-to-jump. */}
            <Input aria-label="Find a customer" placeholder="Find a customer…" className="h-8" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
        )}
        <DropdownMenuItem onSelect={() => onPick("")} className={cn(item, !scope && "bg-accent font-medium")}>
          <StatusPip state={state(worstAll)} />
          <span className="flex-1">All customers</span>
          <span className="font-mono text-xs text-muted-foreground">{total}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="max-h-80 overflow-y-auto">
          {list.map((r) => (
            <DropdownMenuItem key={r.id} onSelect={() => onPick(r.id)} className={cn(item, r.id === scope && "bg-accent font-medium")}>
              <StatusPip state={state(r.overall)} />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{openOf(r.id)}</span>
            </DropdownMenuItem>
          ))}
          {list.length === 0 && <div className="px-2 py-1.5 text-sm text-muted-foreground">No customer matches “{q}”</div>}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The header every page shares: where you are, which customer and period, and how fresh the evidence is.
function Header({ onSearch }: { onSearch: () => void }) {
  const { pathname } = useLocation();
  const { rows } = usePortfolio();
  const { byCustomer } = useProblems();
  const { scope, setScope, hours, setHours, refresh, tick } = useScope();
  const controls = usePageControlsState();
  const navigate = useNavigate();
  const [env, setEnv] = useState<{ total: number; reachable: number; last: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{
          environments: Array<{ reachable: boolean }>;
          lastCheck: string | null;
        }>(`/console/overview${scope ? `?customerId=${scope}` : ""}`)
        .then(
          (o) =>
            alive &&
            setEnv({
              total: o.environments.length,
              reachable: o.environments.filter((e) => e.reachable).length,
              last: o.lastCheck,
            }),
        )
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [scope, tick]);
  const age = ago(env?.last);
  const fresh = !!env?.last && Date.now() - new Date(env.last).getTime() < 15 * 60_000;
  // The route decides whether the customer filter exists here (headerControls; the scope provider applies the same
  // rule to the data), and a page may only switch it off. The time window: a page's own declaration wins.
  const byRoute = headerControls(pathname);
  const customerOff = !byRoute.customer || (!!controls && !controls.customer);
  const timeOff = controls ? !controls.time : !byRoute.time;
  // A person's choice goes into the address as a new history entry, so Back undoes it.
  const pick = (id: string) => setScope(id || null, "push");
  return (
    <header className="v3 sticky top-0 z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <Crumbs />
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <AddConnection variant="outline" short />
        <PageReport />
        <PageSendToManager />
        {/* Phase 7: a control shows only where it changes the page. A page that isn't split by customer or uses its own
            periods says so itself; the header no longer carries a greyed-out picker there. */}
        {rows?.length && !customerOff ? (
          <CustomerPicker
            rows={rows}
            scope={scope}
            off={false}
            openOf={(id) => byCustomer.get(id)?.open ?? 0}
            total={[...byCustomer.values()].reduce((a, b) => a + b.open, 0)}
            onPick={pick}
          />
        ) : null}
        {!timeOff && (
          <div role="group" aria-label="Time window" className="ox-segs h-8" title="Time window for every page">
            {WINDOWS.map((w) => (
              <button
                key={w.hours}
                type="button"
                aria-pressed={hours === w.hours}
                onClick={() => setHours(w.hours, "push")}
                className="ox-seg h-full px-2 text-xs"
              >
                {w.label}
              </button>
            ))}
          </div>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="hidden h-8 items-center gap-2 rounded-full border px-2.5 text-xs whitespace-nowrap text-muted-foreground lg:flex">
              <span className={cn("size-2 rounded-full", fresh ? "bg-status-ok" : "border-[1.5px] border-dashed border-muted-foreground")} />
              Checks <b className="font-medium text-foreground">{env?.last ? (age === "now" ? "read just now" : `read ${age} ago`) : "not read yet"}</b>
            </span>
          </TooltipTrigger>
          <TooltipContent>Latest successful check run. Older than 15 minutes is stale, never Healthy.</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="hidden h-8 items-center gap-2 rounded-full border px-2.5 text-xs whitespace-nowrap text-muted-foreground lg:flex">
              <StatusPip state={!env?.total ? "unknown" : env.reachable === env.total ? "healthy" : "broken"} />
              Splunk{" "}
              <b className="font-medium text-foreground">{env ? `${env.reachable} of ${env.total}` : "—"}</b>
            </span>
          </TooltipTrigger>
          <TooltipContent>Splunk environments OpsX could read in the last 15 minutes.</TooltipContent>
        </Tooltip>
        <Button variant="outline" size="icon-sm" aria-label="Read the latest results" onClick={refresh}>
          <RefreshCw />
        </Button>
        <Button variant="outline" size="icon-sm" className="md:hidden" aria-label="Search" onClick={onSearch}>
          <Search />
        </Button>
      </div>
    </header>
  );
}
