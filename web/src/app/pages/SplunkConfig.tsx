import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCog,
  FileText,
  Folder,
  FolderOpen,
  GitCompare,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pencil,
  PanelRightOpen,
  RefreshCw,
  ScrollText,
  Search as SearchIcon,
  X,
} from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page, ViewTabs } from "../page";
import { agoText, StatusBadge } from "../status";
import {
  confTokens,
  counterpart,
  diffCounts,
  diffLines,
  fileKind,
  findLines,
  logTokens,
  modeText,
  outline,
  keyAtLine,
  placeOf,
  scriptTokens,
  settingsOf,
  sizeText,
  stanzaAt,
  type DiffOp,
  type Token,
} from "../conf-text";
import { ChangesView, ConfigEditor } from "./SplunkConfigEdit";
import { EvidenceButton, KeyWithMeaning, RelatedLogs, ServiceStrip, SettingMeaning, type ServiceInfo } from "./SplunkConfigExtras";
import { Explain } from "../explain";

// Platforms › Splunk configuration (Phase 4, ADR-0014). Read-only. One question per view:
// Explorer: "What do this Splunk's configuration files and logs say?" · Effective: "Which settings does Splunk end up
// with after precedence, from which file, and is that what it reports?" · Access: "Who may look, and through what?"
// Everything comes from the read-only reader on the Splunk server; secret values arrive already hidden.

type Role = "viewer" | "engineer" | "soc_lead" | "admin";
export interface Target {
  id: string; name: string; customer: string | null; status: string | null; cloud: boolean; configured: boolean; environment: string | null;
  server: string | null; version: string | null; enabled: boolean; viewRoles: string[]; canView: boolean;
}
interface Info {
  home?: string; version?: string | null; host?: string; user?: string; python?: string; btool?: boolean;
  /** Splunk reader: locations found; server file reader (ADR-0015): scope paths. */
  roots?: Array<{ path: string; kind: string } | string>;
  os?: string | null; groups?: string[]; deny?: string[]; hidden?: boolean;
}
interface Summary {
  configured: boolean; canView?: boolean; cloud?: boolean; splunk: { id: string; name: string; customer?: string | null; shared?: boolean };
  server?: { id: string; name: string; address: string | null; instanceId: string | null }; connection?: { id: string; name: string; kind: string; document: string | null };
  environment?: string; viewRoles?: string[]; enabled?: boolean; info?: Info | null; infoAt?: string | null;
  editRoles?: string[]; applier?: { id: string; name: string; kind: string; document: string | null } | null; canEdit?: boolean;
}
interface Entry {
  name: string; path: string; type: "dir" | "file" | "link" | "other" | "missing" | "fifo" | "socket" | "device"; size?: number; mtime?: number; mode?: string;
  owner?: string; group?: string; link?: boolean; target?: string; readable?: boolean; why?: string; special?: string;
}
interface Listing { path: string; kind: string; entries: Entry[]; more: boolean; skipped?: number; hiddenNotShown?: number; cachedAt?: string | null }
interface FileWindow {
  path: string; kind: string; size: number; mtime: number; mode: string; owner: string; text: string; offset: number; end: number; hidden?: number; truncated?: boolean; binary?: boolean;
  sha256?: string | null;
  group?: string; special?: string; magic?: string;
  /** P4.4: may this file be changed in OpsX, may you propose it, and your open draft. */
  edit?: { editable: boolean; why: string | null; canEdit: boolean; draft: { id: string; updated_at: string } | null };
}
interface Hit { path: string; type: "dir" | "file" | "link"; readable?: boolean }
interface Layer { kind: string; label: string; app: string | null; user: string | null }
interface EffSetting { key: string; value: string; file: string; layer: Layer; reported?: { state: "same" | "different" | "not_reported"; value?: string } }
interface EffStanza { name: string; file: string; layer: Layer; settings: EffSetting[]; count: number }
interface Effective {
  conf: string; stanza: string | null; app: string | null; partial: null | "names" | "some-names"; hidden: number; btool: { exit: number; stderr: string };
  stanzas: EffStanza[]; files: Array<{ path: string; mtime?: number; size?: number; error?: string }>; filesError: string | null; splunkStartedAt: string | null;
  restOk: boolean; splunkVersion?: string | null; splunkHealth?: string | null; service?: ServiceInfo; changedSinceStart: string[]; restartMessages: string[]; messagesError: string | null; reported: { context: string; error: string | null } | null;
}

const COMMON_CONFS = ["inputs", "outputs", "props", "transforms", "indexes", "server", "savedsearches", "limits", "web", "authorize", "distsearch",
  "serverclass", "deploymentclient", "macros", "eventtypes", "tags", "alert_actions", "collections", "app", "health", "authentication"];
const SERVER_QUICK = ["etc/os-release", "etc/hosts", "etc/ssh/sshd_config", "var/log/syslog", "var/log/messages"];
const QUICK = ["etc/system/local/inputs.conf", "etc/system/local/outputs.conf", "etc/system/local/server.conf", "etc/system/local/indexes.conf", "var/log/splunk/splunkd.log"];
export const fieldCls = "h-8 rounded-md border bg-transparent px-2 text-sm";
const enc = encodeURIComponent;
const baseName = (p: string) => p.split("/").pop() || p;
const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const ancestors = (p: string) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));

function useRole() {
  const role = (useAuth().me?.user.role ?? "viewer") as Role;
  return { role, admin: role === "admin" };
}

function stored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function store(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage blocked: works for this visit
  }
}

async function copyText(s: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(s);
    return true;
  } catch {
    const t = document.createElement("textarea");
    t.value = s;
    t.setAttribute("readonly", "");
    t.className = "fixed -left-[9999px] top-0";
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}

export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={cn("inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", className)}
      title={done ? "Copied" : label}
      aria-label={label}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        }
      }}
    >
      {done ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}

function IconButton({ label, onClick, children, active, disabled }: { label: string; onClick: () => void; children: ReactNode; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40",
        active && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// ---- Page ------------------------------------------------------------------------------------------------------------

export function SplunkConfigPage() {
  const { pathname } = useLocation();
  const view = pathname.replace(/\/$/, "").split("/")[3] ?? "explorer";
  const t = useLoad(() => api.get<{ targets: Target[] }>("/splunk/config/targets"), []);
  const [params, setParams] = useSearchParams();
  const viewable = (t.data?.targets ?? []).filter((x) => x.canView);
  const picked = viewable.find((x) => x.id === params.get("splunk")) ?? viewable[0] ?? null;
  const pick = (id: string) => setParams((p) => { p.set("splunk", id); p.delete("path"); return p; }, { replace: true });
  const navigate = useNavigate();
  const titles: Record<string, string> = { explorer: "Splunk configuration", effective: "Effective configuration", changes: "Configuration changes", access: "Who may view or change configuration" };
  // A link to a customer's Splunk configuration (an investigation's "Configuration that may explain it", splunkd.log,
  // the environment's buttons) opens that server's Files inside the customer's workspace, with the same file, settings
  // and investigation, so Save as evidence still goes to it (IA restructure: stay in the customer). A shared server,
  // and the Changes and Access views, keep this page.
  const servers = useLoad(() => api.get<Array<{ id: string; customer_id: string | null }>>("/servers").catch(() => []), []);
  const asked = t.data?.targets.find((x) => x.id === params.get("splunk")) as (Target & { serverId?: string | null }) | undefined;
  const owner = asked?.serverId ? (servers.data?.find((s) => s.id === asked.serverId)?.customer_id ?? null) : null;
  if (owner && asked?.serverId && (view === "explorer" || view === "effective")) {
    const p = new URLSearchParams(params);
    p.delete("splunk");
    p.delete("customer");
    p.set("server", asked.serverId);
    p.set("tab", "files");
    p.set("mode", view === "effective" ? "effective" : "splunk");
    return <Navigate to={`/customers/${owner}/environment?${p}`} replace />;
  }
  return (
    <V3Page className="max-w-[1800px]">
      <PageHeader
        title={titles[view] ?? titles.explorer}
        sub="Read-only: files, merged settings and logs from each Splunk server through a separate reader. Secret values are hidden on the server; nothing here changes Splunk."
      />
      <ViewTabs />
      <ErrorBlock error={t.error} what="the Splunk list" />
      {!t.data && !t.error && <LoadingBlock rows={6} />}
      {t.data && t.data.targets.length === 0 && (
        <EmptyNote title="No Splunk connected" action={<Button asChild variant="outline"><Link to="/connections">Connections</Link></Button>}>
          The Configuration Explorer works on the Splunk connections OpsX already has. Add one in Settings › Connections first.
        </EmptyNote>
      )}
      {t.data && t.data.targets.length > 0 && view === "access" && <AccessView targets={t.data.targets} reload={t.reload} />}
      {t.data && t.data.targets.length > 0 && view !== "access" && !picked && <NotConnected targets={t.data.targets} />}
      {picked && view !== "access" && (
        <>
          <TargetBar targets={viewable} picked={picked} onPick={pick} />
          {view === "effective" ? (
            <EffectiveView key={picked.id} splunk={picked} />
          ) : view === "changes" ? (
            <ChangesView key={picked.id} splunkId={picked.id} onOpenFile={(p, edit) => navigate(`/splunk/config?splunk=${picked.id}&path=${enc(p)}${edit ? "&edit=1" : ""}`)} />
          ) : (
            <FileExplorer key={picked.id} base={`/splunk/config/${picked.id}`} mode="splunk" splunkId={picked.id} />
          )}
        </>
      )}
    </V3Page>
  );
}

/**
 * The target picker with a customer filter (customer relationships): whose Splunk or server you are in is always
 * shown, and with several customers you can narrow the list. "Shared" is a Splunk or server without one customer.
 */
export function CustomerPicker({ items, pickedId, onPick, what }: { items: Array<{ id: string; name: string; customer: string | null }>; pickedId: string; onPick: (id: string) => void; what: string }) {
  const customers = [...new Set(items.map((x) => x.customer ?? "Shared"))].sort();
  const current = items.find((x) => x.id === pickedId);
  const [cust, setCust] = useState(current?.customer ?? (customers.length > 1 ? "" : ""));
  const list = cust ? items.filter((x) => (x.customer ?? "Shared") === cust) : items;
  return (
    <>
      {customers.length > 1 && (
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Customer</span>
          <select
            className={fieldCls}
            value={cust}
            onChange={(e) => {
              setCust(e.target.value);
              const first = items.find((x) => !e.target.value || (x.customer ?? "Shared") === e.target.value);
              if (first && first.id !== pickedId) onPick(first.id);
            }}
          >
            <option value="">All customers</option>
            {customers.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      )}
      <label className="flex items-center gap-2">
        <span className="text-muted-foreground">{what}</span>
        <select className={cn(fieldCls, "min-w-56")} value={pickedId} onChange={(e) => onPick(e.target.value)}>
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}{customers.length > 1 && !cust ? ` · ${x.customer ?? "Shared"}` : ""}</option>)}
        </select>
      </label>
    </>
  );
}

function NotConnected({ targets }: { targets: Target[] }) {
  const { admin } = useRole();
  const configured = targets.filter((x) => x.configured);
  return (
    <EmptyNote
      title={configured.length ? "No Splunk configuration you may view" : "Not connected yet"}
      action={<Button asChild variant="outline"><Link to="/splunk/config/access">{admin ? "Set up access" : "See who may view"}</Link></Button>}
    >
      {configured.length
        ? "Configuration access is set up, but not for your role. An admin allows roles per Splunk in Configuration › Access."
        : "No Splunk server has the read-only configuration reader yet. An admin installs it on the Splunk server (one paste) and connects it in Configuration › Access."}
    </EmptyNote>
  );
}

function TargetBar({ targets, picked, onPick }: { targets: Target[]; picked: Target; onPick: (id: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <CustomerPicker items={targets} pickedId={picked.id} onPick={onPick} what="Splunk" />
      <span className="text-muted-foreground">{picked.customer ?? "Shared"}</span>
      {picked.environment && <StatusBadge tone={picked.environment === "production" ? "warn" : "info"} label={picked.environment} />}
      {picked.server && <span className="text-muted-foreground">server <span className="text-foreground">{picked.server}</span></span>}
      {picked.version && <span className="text-muted-foreground">Splunk {picked.version}</span>}
    </div>
  );
}

// ---- Explorer --------------------------------------------------------------------------------------------------------

interface DirState { entries?: Entry[]; loading?: boolean; error?: unknown; more?: boolean; skipped?: number; hiddenNotShown?: number }
interface OpenFile { path: string; win: FileWindow | null; loading: boolean; error: unknown; editing?: boolean }

/**
 * The explorer, shared by the Splunk Configuration Explorer (mode "splunk": paths under SPLUNK_HOME, btool, editing)
 * and the Server File Explorer (mode "server", ADR-0015: paths under /, any registered Linux server). `base` is the API
 * prefix with the same routes on both: GET base (summary), base/list, base/file, base/find, POST base/check.
 */
export function FileExplorer({ base, mode, splunkId, onActive }: { base: string; mode: "splunk" | "server"; splunkId?: string; onActive?: (path: string | null) => void }) {
  const id = base;
  const splunkMode = mode === "splunk";
  const [params, setParams] = useSearchParams();
  const summary = useLoad(() => api.get<Summary>(base), [base]);
  const [info, setInfo] = useState<Info | null>(null);
  const [infoAt, setInfoAt] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState<unknown>(null);
  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(splunkMode ? ["", "etc", "etc/system"] : [""]));
  const [focus, setFocus] = useState<string>("");
  const [tabs, setTabs] = useState<OpenFile[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ left: string; right: string } | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ q: string; hits: Hit[]; partial: boolean; under?: string; deniedFolders?: number } | null>(null);
  const [finding, setFinding] = useState(false);
  const [findErr, setFindErr] = useState<unknown>(null);
  const [treeW, setTreeW] = useState(() => stored("opsx-conf-tree", 300));
  const [side, setSide] = useState(() => stored("opsx-conf-side", true));
  const [treeOpen, setTreeOpen] = useState(() => stored("opsx-conf-tree-open", true));
  // The investigation this was opened from (Configuration to check links carry ?situation=): Save as evidence goes there.
  const situation = params.get("situation");
  const [full, setFull] = useState(false);
  const [line, setLine] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (summary.data?.info) {
      setInfo(summary.data.info);
      setInfoAt(summary.data.infoAt ?? null);
    }
  }, [summary.data]);
  // The server workspace links the same file between the server's file tree and its Splunk view (IA restructure S2).
  useEffect(() => onActive?.(active), [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => store("opsx-conf-tree", treeW), [treeW]);
  useEffect(() => store("opsx-conf-side", side), [side]);
  useEffect(() => store("opsx-conf-tree-open", treeOpen), [treeOpen]);

  const loadDir = useCallback(
    async (path: string, fresh = false) => {
      setDirs((d) => ({ ...d, [path]: { ...d[path], loading: true, error: null } }));
      try {
        const r = await api.get<Listing>(`${base}/list?path=${enc(path)}${fresh ? "&fresh=1" : ""}`);
        setDirs((d) => ({ ...d, [path]: { entries: r.entries, more: r.more, skipped: r.skipped, hiddenNotShown: r.hiddenNotShown } }));
      } catch (e) {
        setDirs((d) => ({ ...d, [path]: { error: e } }));
      }
    },
    [id],
  );
  useEffect(() => {
    for (const p of expanded) if (!dirs[p]) void loadDir(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const openFile = useCallback(
    async (path: string, opts: { from?: "end"; offset?: number; append?: boolean } = {}) => {
      setCompare(null);
      setActive(path);
      setLine(null);
      setParams((p) => { p.set("path", path); return p; }, { replace: true });
      const plain = !opts.append && !opts.from && opts.offset === undefined;
      const open = tabsRef.current.find((t) => t.path === path);
      if (plain && open && (open.win || open.loading)) return; // already open: just show it (no second read or audit entry)
      setTabs((ts) =>
        ts.some((t) => t.path === path)
          ? ts.map((t) => (t.path === path ? { ...t, loading: true, error: null } : t))
          : [...ts.slice(-7), { path, win: null, loading: true, error: null }],
      );
      const from = opts.from ?? (fileKind(path) === "log" && opts.offset === undefined ? "end" : undefined);
      try {
        const w = await api.get<FileWindow>(`${base}/file?path=${enc(path)}${from ? "&from=end" : `&offset=${opts.offset ?? 0}`}`);
        setTabs((ts) =>
          ts.map((t) => {
            if (t.path !== path) return t;
            if (opts.append && t.win && w.offset === t.win.end) return { ...t, loading: false, win: { ...w, offset: t.win.offset, text: t.win.text + w.text, hidden: (t.win.hidden ?? 0) + (w.hidden ?? 0) } };
            return { ...t, loading: false, win: w };
          }),
        );
      } catch (e) {
        setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, loading: false, error: e } : t)));
      }
    },
    [id, setParams],
  );

  // Open the file named in the link (?path=), and show where it is in the tree; ?edit=1 opens your draft of it.
  const initial = useRef(params.get("path"));
  const initialEdit = useRef(params.get("edit") === "1");
  useEffect(() => {
    const p = initial.current;
    if (!p) return;
    initial.current = null;
    reveal(p);
    if (!p.endsWith("/")) void openFile(p).then(() => initialEdit.current && setEditing(p, true));
    setParams((x) => { x.delete("edit"); return x; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setEditing = (path: string, on: boolean) => setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, editing: on } : t)));

  const reveal = (path: string) => {
    setExpanded((s) => new Set([...s, "", ...ancestors(path)]));
    setFocus(path);
  };
  const toggle = (path: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  const closeTab = (path: string) => {
    setTabs((ts) => {
      const rest = ts.filter((t) => t.path !== path);
      if (activeRef.current === path) setActive(rest.length ? rest[rest.length - 1].path : null);
      return rest;
    });
  };

  const check = async () => {
    setChecking(true);
    setCheckErr(null);
    try {
      const r = await api.post<{ info: Info; infoAt: string }>(`${base}/check`);
      setInfo(r.info);
      setInfoAt(r.infoAt);
    } catch (e) {
      setCheckErr(e);
    } finally {
      setChecking(false);
    }
  };
  const find = async () => {
    const s = q.trim();
    if (s.length < 2) return;
    setFinding(true);
    setFindErr(null);
    try {
      // Splunk: every allowed location. Server: under the folder in focus (or the folder of the file in focus).
      const under = splunkMode ? "" : dirs[focus] ? focus : parentOf(focus);
      setHits({ ...(await api.get<{ q: string; hits: Hit[]; partial: boolean }>(`${base}/find?q=${enc(s)}${splunkMode ? "" : `&under=${enc(under)}`}`)), under });
    } catch (e) {
      setFindErr(e);
    } finally {
      setFinding(false);
    }
  };

  // Keyboard: "/" focuses the file search (outside text fields), Escape leaves fullscreen.
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "Escape" && full) setFull(false);
      // Alt+] / Alt+[ next and previous tab, Alt+W closes it (browser shortcuts like Ctrl+Tab stay the browser's).
      if (e.altKey && (e.key === "]" || e.key === "[") && tabsRef.current.length) {
        e.preventDefault();
        const ts = tabsRef.current;
        const i = Math.max(0, ts.findIndex((t) => t.path === activeRef.current));
        setActive(ts[(i + (e.key === "]" ? 1 : ts.length - 1)) % ts.length].path);
      }
      if (e.altKey && e.key.toLowerCase() === "w" && activeRef.current) {
        e.preventDefault();
        closeTab(activeRef.current);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [full]);

  const tab = tabs.find((t) => t.path === active) ?? null;
  const activeRef = useRef(active);
  activeRef.current = active;
  /** Open a path typed or pasted into the search box ("/" first): a file opens, a folder is revealed. */
  const goTo = async (raw: string) => {
    let p = raw.trim();
    const h = splunkMode ? (info?.home ?? "").replace(/\/$/, "") : "";
    if (h && (p === h || p.startsWith(`${h}/`))) p = p.slice(h.length);
    p = p.replace(/^\/+|\/+$/g, "");
    setQ("");
    setHits(null);
    if (!p) return reveal("");
    const parent = parentOf(p);
    reveal(p);
    if (!dirs[parent]) await loadDir(parent);
    try {
      const r = await api.get<Listing>(`${base}/list?path=${enc(parent)}`);
      const e = r.entries.find((x) => x.path === p);
      if (e?.type === "dir") {
        setExpanded((st) => new Set([...st, p]));
        return;
      }
    } catch {
      // the parent can't be listed: try the path as a file, which says why if it can't be opened
    }
    void openFile(p);
  };
  const home = info?.home ?? null;
  const drag = useRef<{ x: number; w: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: e.clientX, w: treeW };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setTreeW(Math.round(Math.min(560, Math.max(200, drag.current.w + e.clientX - drag.current.x))));
  };
  const resizeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") setTreeW((w) => Math.max(200, w - 24));
    if (e.key === "ArrowRight") setTreeW((w) => Math.min(560, w + 24));
  };

  if (summary.error) return <ErrorBlock error={summary.error} what={splunkMode ? "the configuration access" : "the file access"} />;
  return (
    <div className="flex flex-col gap-2">
      <ReaderStrip mode={mode} info={info} infoAt={infoAt} checking={checking} onCheck={check} error={checkErr} />
      <div
        className={cn(
          "flex overflow-hidden rounded-[14px] border bg-sidebar max-lg:flex-col",
          full ? "fixed inset-2 z-50" : "h-[calc(100vh-15rem)] min-h-[560px] max-lg:h-auto max-lg:min-h-0",
        )}
      >
          {/* Left: the file tree, or search results while searching (can be hidden to give the file the width) */}
          {!treeOpen && (
            <div className="flex shrink-0 flex-col items-center border-r py-2 max-lg:flex-row max-lg:border-r-0 max-lg:border-b max-lg:px-2">
              <IconButton label="Show the file tree" onClick={() => setTreeOpen(true)}><PanelLeftOpen className="size-3.5" aria-hidden /></IconButton>
            </div>
          )}
          <aside className={cn("flex min-h-0 shrink-0 flex-col border-r max-lg:max-h-[45vh] max-lg:!basis-auto max-lg:border-r-0 max-lg:border-b", !treeOpen && "hidden")} style={{ flexBasis: treeW }} aria-label="Files">
            <form
              className="flex items-center gap-1 border-b p-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim().startsWith("/")) void goTo(q);
                else void find();
              }}
            >
              <div className="relative flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  ref={searchRef}
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    if (!e.target.value) setHits(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQ("");
                      setHits(null);
                    }
                  }}
                  placeholder={splunkMode ? "Find by name, or paste a path  ( / )" : `Find in /${dirs[focus] ? focus : parentOf(focus)}, or paste /a/path`}
                  aria-label="Find files by name or path"
                  className="h-8 pl-7 text-sm"
                />
              </div>
              <Button size="sm" type="submit" variant="outline" disabled={finding || (q.trim().length < 2 && !q.trim().startsWith("/"))}>{finding ? "…" : q.trim().startsWith("/") ? "Go" : "Find"}</Button>
              <IconButton label="Hide the file tree" onClick={() => setTreeOpen(false)}><PanelLeftClose className="size-3.5" aria-hidden /></IconButton>
            </form>
            <div className="min-h-0 flex-1 overflow-auto py-1">
              {hits || finding || findErr ? (
                <FindResults hits={hits} finding={finding} error={findErr} onOpen={(h) => { reveal(h.path); if (h.type === "file") void openFile(h.path); }} onClear={() => { setQ(""); setHits(null); setFindErr(null); }} />
              ) : (
                <Tree home={splunkMode ? home : "/"} rootLabel={splunkMode ? "SPLUNK_HOME" : "/"} dirs={dirs} expanded={expanded} focus={focus} active={active} onFocus={setFocus} onToggle={toggle} onOpen={(p) => void openFile(p)} onRetry={(p) => void loadDir(p, true)} />
              )}
            </div>
          </aside>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the file tree"
            aria-valuenow={treeW}
            aria-valuemin={200}
            aria-valuemax={560}
            tabIndex={0}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={() => (drag.current = null)}
            onKeyDown={resizeKey}
            className={cn("-ml-px w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none max-lg:hidden", !treeOpen && "hidden")}
          />
          {/* Centre: open files, the viewer, or a comparison */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-card max-lg:min-h-[60vh]" aria-label="Viewer">
            <TabStrip splunkMode={splunkMode} tabs={tabs} active={compare ? null : active} onPick={(p) => { setCompare(null); setActive(p); }} onClose={closeTab} compare={compare} onCloseCompare={() => setCompare(null)} />
            {compare ? (
              <CompareView base={base} splunkMode={splunkMode} left={compare.left} right={compare.right} onSwap={() => setCompare({ left: compare.right, right: compare.left })} />
            ) : tab?.editing ? (
              <ConfigEditor
                key={`edit:${tab.path}`}
                splunkId={splunkId ?? ""}
                path={tab.path}
                onClose={() => {
                  setEditing(tab.path, false);
                  void openFile(tab.path, { offset: 0 });
                }}
                onChanged={() => undefined}
              />
            ) : tab ? (
              <Viewer
                onEdit={() => setEditing(tab.path, true)}
                key={tab.path}
                splunkMode={splunkMode}
                tab={tab}
                home={splunkMode ? home : "/"}
                full={full}
                side={side}
                onFull={() => setFull((f) => !f)}
                onSide={() => setSide((s) => !s)}
                onReveal={reveal}
                onReload={() => void openFile(tab.path, { offset: fileKind(tab.path) === "log" ? undefined : 0, from: fileKind(tab.path) === "log" ? "end" : undefined })}
                onMore={() => tab.win && void openFile(tab.path, { offset: tab.win.end, append: true })}
                onFromStart={() => void openFile(tab.path, { offset: 0 })}
                onLine={setLine}
                line={line}
                base={base}
                situation={situation}
              />
            ) : null}
            {tab && !tab.editing && !compare && splunkMode && fileKind(tab.path) === "conf" && (
              <RelatedLogs base={base} conf={placeOf(tab.path).conf} fileName={baseName(tab.path)} evidenceUrl={`${base}/evidence`} situation={situation} />
            )}
            {!tab && !compare && (
              <Welcome quick={splunkMode ? QUICK : SERVER_QUICK} onOpen={(p) => { reveal(p); void openFile(p); }} />
            )}
          </section>
          {/* Right: details, outline, effective settings */}
          {side && tab?.win && !compare && !tab.editing && (
            <aside className="flex w-80 shrink-0 flex-col overflow-auto border-l max-xl:hidden" aria-label="Details">
              <Details base={base} splunkMode={splunkMode} win={tab.win} line={line} onJump={setLine} onOpen={(p) => { reveal(p); void openFile(p); }} onCompare={(other) => setCompare({ left: tab.path, right: other })} />
            </aside>
          )}
      </div>
    </div>
  );
}

function ReaderStrip({ mode, info, infoAt, checking, onCheck, error }: { mode: "splunk" | "server"; info: Info | null; infoAt: string | null; checking: boolean; onCheck: () => void; error: unknown }) {
  if (mode === "server")
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {info ? (
          <>
            {info.host && <span>host <span className="text-foreground">{info.host}</span></span>}
            {info.os && <span>{info.os}</span>}
            {info.user && <span>reads as <span className="text-foreground">{info.user}</span>{info.groups?.length ? ` (groups ${info.groups.join(", ")})` : ""}</span>}
            {info.roots && <span>scope <code className="text-foreground">{info.roots.join(", ")}</code></span>}
            {info.deny && <span>excluded <code>{info.deny.join(", ")}</code></span>}
            {info.hidden === false && <span>dot-files not listed</span>}
            <span>checked {agoText(infoAt) ?? "—"}</span>
          </>
        ) : (
          <span>The reader hasn't been checked yet: run Check to see the user it reads as and its scope.</span>
        )}
        <button type="button" onClick={onCheck} disabled={checking} className="inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-50">
          <RefreshCw className={cn("size-3", checking && "animate-spin")} aria-hidden /> {checking ? "Checking…" : "Check"}
        </button>
        <ErrorBlock error={error} what="the reader check" />
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {info ? (
        <>
          <span>SPLUNK_HOME <code className="text-foreground">{info.home}</code></span>
          {info.version && <span>version <span className="text-foreground">{info.version}</span></span>}
          {info.host && <span>host <span className="text-foreground">{info.host}</span></span>}
          {info.user && <span>reads as <span className="text-foreground">{info.user}</span></span>}
          {info.btool === false && <span className="text-status-warn">btool not found: Effective view unavailable</span>}
          <span>checked {agoText(infoAt) ?? "—"}</span>
        </>
      ) : (
        <span>The reader hasn't been checked yet: run Check to see SPLUNK_HOME and the version it detects.</span>
      )}
      <button type="button" onClick={onCheck} disabled={checking} className="inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-50">
        <RefreshCw className={cn("size-3", checking && "animate-spin")} aria-hidden /> {checking ? "Checking…" : "Check"}
      </button>
      <ErrorBlock error={error} what="the reader check" />
    </div>
  );
}

// ---- Tree ------------------------------------------------------------------------------------------------------------

interface Row { path: string; name: string; depth: number; entry: Entry | null; dir: boolean }

function Tree({
  home, rootLabel = "SPLUNK_HOME", dirs, expanded, focus, active, onFocus, onToggle, onOpen, onRetry,
}: {
  home: string | null; rootLabel?: string; dirs: Record<string, DirState>; expanded: Set<string>; focus: string; active: string | null;
  onFocus: (p: string) => void; onToggle: (p: string) => void; onOpen: (p: string) => void; onRetry: (p: string) => void;
}) {
  const rows = useMemo(() => {
    const out: Row[] = [{ path: "", name: home ?? rootLabel, depth: 0, entry: null, dir: true }];
    const walk = (p: string, depth: number) => {
      if (!expanded.has(p)) return;
      for (const e of dirs[p]?.entries ?? []) {
        const dir = e.type === "dir" || (e.type === "link" && e.readable !== false && !e.why);
        out.push({ path: e.path, name: e.name, depth, entry: e, dir: e.type === "dir" });
        if (dir && e.readable !== false) walk(e.path, depth + 1);
      }
    };
    walk("", 1);
    return out;
  }, [dirs, expanded, home]);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const go = (p: string) => {
    onFocus(p);
    refs.current.get(p)?.focus();
  };
  const key = (e: KeyboardEvent<HTMLDivElement>, r: Row, i: number) => {
    const locked = r.entry?.readable === false;
    if (e.key === "ArrowDown" && rows[i + 1]) go(rows[i + 1].path);
    else if (e.key === "ArrowUp" && rows[i - 1]) go(rows[i - 1].path);
    else if (e.key === "Home") go(rows[0].path);
    else if (e.key === "End") go(rows[rows.length - 1].path);
    else if (e.key === "ArrowRight" && r.dir && !locked) {
      if (!expanded.has(r.path)) onToggle(r.path);
      else if (rows[i + 1]?.depth > r.depth) go(rows[i + 1].path);
    } else if (e.key === "ArrowLeft") {
      if (r.dir && expanded.has(r.path) && r.path !== "") onToggle(r.path);
      else if (r.path) go(parentOf(r.path));
    } else if (e.key === "Enter" || e.key === " ") {
      if (r.dir) !locked && onToggle(r.path);
      else if (!locked) onOpen(r.path);
    } else return;
    e.preventDefault();
  };
  return (
    <div role="tree" aria-label="Splunk files" className="text-[13px]">
      {rows.map((r, i) => {
        const st = r.dir ? dirs[r.path] : undefined;
        const open = expanded.has(r.path);
        const locked = r.entry?.readable === false;
        const isActive = !r.dir && r.path === active;
        return (
          <Fragment key={r.path || "/"}>
            <div
              ref={(el) => {
                if (el) refs.current.set(r.path, el);
                else refs.current.delete(r.path);
              }}
              role="treeitem"
              aria-level={r.depth + 1}
              aria-expanded={r.dir ? open : undefined}
              aria-selected={isActive}
              aria-disabled={locked || undefined}
              tabIndex={r.path === focus ? 0 : -1}
              onKeyDown={(e) => key(e, r, i)}
              onClick={() => {
                onFocus(r.path);
                if (r.dir) !locked && onToggle(r.path);
                else if (!locked) onOpen(r.path);
              }}
              title={
                locked
                  ? `${r.name}: ${r.entry?.why}`
                  : r.entry?.type === "file"
                    ? `${r.path} · ${sizeText(r.entry.size)}${r.entry.owner ? ` · ${r.entry.owner}${r.entry.group ? `:${r.entry.group}` : ""} ${modeText(r.entry.mode)}` : ""}`
                    : r.entry?.link && r.entry.target
                      ? `${r.path} → ${r.entry.target}`
                      : r.path || undefined
              }
              className={cn(
                "group flex h-7 cursor-default items-center gap-1 pr-2 whitespace-nowrap select-none hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none",
                isActive && "bg-primary/12 text-foreground",
                locked && "text-muted-foreground/70",
              )}
              style={{ paddingLeft: 6 + r.depth * 14 }}
            >
              {r.dir ? (
                open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <span className="w-3.5 shrink-0" />
              )}
              {r.dir ? (
                open ? <FolderOpen className="size-3.5 shrink-0 text-primary/80" aria-hidden /> : <Folder className="size-3.5 shrink-0 text-primary/80" aria-hidden />
              ) : fileKind(r.path) === "log" ? (
                <ScrollText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : fileKind(r.path) === "conf" ? (
                <FileCog className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className={cn("truncate", r.depth === 0 && "font-mono text-xs")}>{r.name}</span>
              {r.entry?.link && <span className="text-[10px] text-muted-foreground" title="symbolic link">↗</span>}
              {locked && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label={r.entry?.why} />}
              {!r.dir && !locked && <span className="ml-auto pl-2 text-[11px] text-muted-foreground opacity-0 group-hover:opacity-100">{sizeText(r.entry?.size)}</span>}
            </div>
            {r.dir && open && st?.loading && !st.entries && <div className="h-7 text-xs leading-7 text-muted-foreground" style={{ paddingLeft: 26 + r.depth * 14 }}>Loading…</div>}
            {r.dir && open && !!st?.error && (
              <div className="py-1 text-xs text-status-bad" style={{ paddingLeft: 26 + r.depth * 14 }}>
                {(st.error as Error).message ?? "Couldn't list this folder."}{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => onRetry(r.path)}>Retry</button>
              </div>
            )}
            {r.dir && open && st?.entries && st.entries.length === 0 && <div className="h-7 text-xs leading-7 text-muted-foreground" style={{ paddingLeft: 26 + r.depth * 14 }}>Empty</div>}
            {r.dir && open && !!st?.hiddenNotShown && <div className="h-7 text-xs leading-7 text-muted-foreground" style={{ paddingLeft: 26 + r.depth * 14 }}>{st.hiddenNotShown} hidden (dot) entries not listed by this reader</div>}
            {r.dir && open && st?.more && <div className="h-7 text-xs leading-7 text-status-warn" style={{ paddingLeft: 26 + r.depth * 14 }}>Only the first entries are shown; use Find.</div>}
          </Fragment>
        );
      })}
    </div>
  );
}

function FindResults({ hits, finding, error, onOpen, onClear }: { hits: { q: string; hits: Hit[]; partial: boolean; under?: string; deniedFolders?: number } | null; finding: boolean; error: unknown; onOpen: (h: Hit) => void; onClear: () => void }) {
  return (
    <div className="flex flex-col text-[13px]">
      <div className="flex items-center justify-between px-3 py-1 text-xs text-muted-foreground">
        <span>{finding ? "Searching on the server…" : hits ? `${hits.hits.length}${hits.partial ? "+" : ""} match${hits.hits.length === 1 ? "" : "es"} for “${hits.q}”${hits.under !== undefined ? ` in /${hits.under}` : ""}` : ""}</span>
        <button type="button" className="text-primary hover:underline" onClick={onClear}>Back to the tree</button>
      </div>
      <ErrorBlock error={error} what="the search" />
      {hits?.partial && <p className="px-3 pb-1 text-xs text-status-warn">Not every file was searched (limit reached). Make the search more specific.</p>}
      {hits && hits.hits.length === 0 && !finding && <p className="px-3 py-2 text-xs text-muted-foreground">Nothing found. Protected files and folders are never searched.</p>}
      {!!hits?.deniedFolders && <p className="px-3 pb-1 text-xs text-muted-foreground">{hits.deniedFolders} folder{hits.deniedFolders === 1 ? "" : "s"} couldn't be searched (permission denied for the reader user).</p>}
      {hits?.hits.map((h) => (
        <button
          key={h.path}
          type="button"
          disabled={h.readable === false}
          onClick={() => onOpen(h)}
          title={h.readable === false ? "This file type isn't shown" : `/${h.path}`}
          className="flex items-center gap-2 px-3 py-1 text-left hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50"
        >
          {h.type === "dir" ? <Folder className="size-3.5 shrink-0 text-primary/80" aria-hidden /> : <FileCog className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0">
            <span className="block truncate">{baseName(h.path)}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{parentOf(h.path)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ---- Viewer ----------------------------------------------------------------------------------------------------------

function TabStrip({ splunkMode = true, tabs, active, onPick, onClose, compare, onCloseCompare }: { splunkMode?: boolean; tabs: OpenFile[]; active: string | null; onPick: (p: string) => void; onClose: (p: string) => void; compare: { left: string; right: string } | null; onCloseCompare: () => void }) {
  if (!tabs.length && !compare) return null;
  return (
    <div role="tablist" aria-label="Open files" className="flex shrink-0 items-stretch overflow-x-auto border-b bg-sidebar">
      {tabs.map((t) => (
        <div key={t.path} className={cn("group flex items-center border-r text-[13px]", t.path === active ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground")}>
          <button
            type="button"
            role="tab"
            aria-selected={t.path === active}
            title={t.path}
            onClick={() => onPick(t.path)}
            onAuxClick={(e) => e.button === 1 && onClose(t.path)}
            className="flex items-center gap-1.5 py-1.5 pr-1 pl-3 focus-visible:underline focus-visible:outline-none"
          >
            {fileKind(t.path) === "log" ? <ScrollText className="size-3.5" aria-hidden /> : <FileCog className="size-3.5" aria-hidden />}
            {baseName(t.path)}
            <span className="max-w-32 truncate text-[11px] text-muted-foreground">{splunkMode ? placeOf(t.path).layer : `/${parentOf(t.path)}`}</span>
          </button>
          <button type="button" aria-label={`Close ${baseName(t.path)}`} onClick={() => onClose(t.path)} className="mr-1 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100 focus-visible:opacity-100">
            <X className="size-3" aria-hidden />
          </button>
        </div>
      ))}
      {compare && (
        <div className="flex items-center gap-1.5 border-r bg-card py-1.5 pr-1 pl-3 text-[13px]">
          <GitCompare className="size-3.5" aria-hidden /> Compare
          <button type="button" aria-label="Close the comparison" onClick={onCloseCompare} className="mr-1 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100"><X className="size-3" aria-hidden /></button>
        </div>
      )}
    </div>
  );
}

function Welcome({ onOpen, quick = QUICK }: { onOpen: (p: string) => void; quick?: string[] }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
      <FileCog className="size-8 text-muted-foreground/60" aria-hidden />
      <p className="max-w-md">Pick a file on the left, or find one by name with <kbd className="rounded border px-1 text-xs">/</kbd>. Arrow keys move through the tree; Enter opens.</p>
      <div className="flex flex-wrap justify-center gap-2">
        {quick.map((p) => (
          <button key={p} type="button" onClick={() => onOpen(p)} className="rounded-md border px-2 py-1 font-mono text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            {quick === QUICK ? p.replace("etc/system/local/", "system/local/").replace("var/log/splunk/", "") : `/${p}`}
          </button>
        ))}
      </div>
      <p className="text-xs">A quick link may not exist on this server; it then says so.</p>
    </div>
  );
}

function Viewer({
  tab, home, full, side, onFull, onSide, onReveal, onReload, onMore, onFromStart, onLine, line, onEdit, splunkMode = true, base, situation,
}: {
  splunkMode?: boolean;
  base: string;
  situation: string | null;
  tab: OpenFile; home: string | null; full: boolean; side: boolean; onFull: () => void; onSide: () => void; onReveal: (p: string) => void; onEdit: () => void;
  onReload: () => void; onMore: () => void; onFromStart: () => void; onLine: (n: number | null) => void; line: number | null;
}) {
  const w = tab.win;
  const kind = fileKind(tab.path);
  const lines = useMemo(() => (w ? w.text.replace(/\n$/, "").split("\n") : []), [w]);
  const [findOpen, setFindOpen] = useState(false);
  const [fq, setFq] = useState("");
  const [cur, setCur] = useState(0);
  const [wrap, setWrap] = useState(false);
  const matches = useMemo(() => findLines(lines, fq), [lines, fq]);
  const body = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const startLine = w && w.offset === 0 ? 1 : null; // line numbers are exact only from the start of the file
  useEffect(() => setCur(0), [fq]);
  useEffect(() => {
    const target = findOpen && matches.length ? matches[Math.min(cur, matches.length - 1)] : line !== null ? line - 1 : null;
    if (target === null) return;
    body.current?.querySelector(`[data-l="${target}"]`)?.scrollIntoView({ block: "center" });
  }, [cur, matches, findOpen, line]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      setFindOpen(true);
      setTimeout(() => findRef.current?.select(), 0);
    }
  };
  const full_path = home ? `${home.replace(/\/$/, "")}/${tab.path}` : tab.path;
  const segs = tab.path.split("/");
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const tokens = (s: string): Token[] => (kind === "conf" ? confTokens(s) : kind === "log" ? logTokens(s) : kind === "script" ? scriptTokens(s) : [{ k: "plain", s }]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={keys}>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1">
        <nav aria-label="Path" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 font-mono text-xs text-muted-foreground">
          {segs.map((s, i) => (
            <Fragment key={i}>
              {i > 0 && <span aria-hidden>/</span>}
              {i < segs.length - 1 ? (
                <button type="button" className="rounded px-0.5 hover:bg-accent hover:text-foreground" onClick={() => onReveal(segs.slice(0, i + 1).join("/"))}>{s}</button>
              ) : (
                <span className="text-foreground">{s}</span>
              )}
            </Fragment>
          ))}
        </nav>
        {w?.edit?.editable && <EditButton edit={w.edit} onEdit={onEdit} />}
        <CopyButton text={full_path} label="Copy the full path" />
        {w && !w.binary && <CopyButton text={w.text} label="Copy what is shown (secrets stay hidden)" />}
        {w && !w.binary && (
          <EvidenceButton
            compact
            url={`${base}/evidence`}
            label={line !== null ? `lines ${Math.max(1, line - 20)}–${line + 20} of ${baseName(tab.path)}` : `${baseName(tab.path)} (as shown)`}
            body={{ path: tab.path, offset: w.offset, ...(line !== null ? { fromLine: Math.max(1, line - 20), toLine: line + 20 } : {}) }}
            situation={situation}
          />
        )}
        <IconButton label="Find in file (Ctrl+F)" active={findOpen} onClick={() => { setFindOpen((o) => !o); setTimeout(() => findRef.current?.focus(), 0); }}><SearchIcon className="size-3.5" aria-hidden /></IconButton>
        <IconButton label={wrap ? "Don't wrap long lines" : "Wrap long lines"} active={wrap} onClick={() => setWrap((x) => !x)}><span className="text-[10px] font-semibold">↵</span></IconButton>
        <IconButton label="Read again from the server" onClick={onReload} disabled={tab.loading}><RefreshCw className={cn("size-3.5", tab.loading && "animate-spin")} aria-hidden /></IconButton>
        <IconButton label={full ? "Leave full screen (Esc)" : "Full screen"} onClick={onFull}>{full ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}</IconButton>
        <IconButton label={side ? "Hide details" : "Show details"} onClick={onSide}>{side ? <PanelRightClose className="size-3.5" aria-hidden /> : <PanelRightOpen className="size-3.5" aria-hidden />}</IconButton>
      </div>
      {findOpen && (
        <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1 text-xs">
          <Input
            ref={findRef}
            value={fq}
            onChange={(e) => setFq(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setCur((c) => (matches.length ? (e.shiftKey ? (c - 1 + matches.length) % matches.length : (c + 1) % matches.length) : 0));
              if (e.key === "Escape") setFindOpen(false);
            }}
            placeholder="Find in this file"
            aria-label="Find in this file"
            className="h-7 max-w-64 text-xs"
          />
          <span className="text-muted-foreground" aria-live="polite">{fq ? (matches.length ? `${Math.min(cur, matches.length - 1) + 1} of ${matches.length}` : "no match") : ""}</span>
          <span className="text-muted-foreground">Enter next · Shift+Enter previous · Esc close</span>
        </div>
      )}
      <div ref={body} className="min-h-0 flex-1 overflow-auto font-mono text-[12.5px] leading-[1.6]" tabIndex={0} aria-label={`Contents of ${baseName(tab.path)}`}>
        {tab.loading && !w && <p className="p-4 font-sans text-sm text-muted-foreground">Reading from the server… (a few seconds over SSM)</p>}
        {!!tab.error && <div className="p-4 font-sans"><ErrorBlock error={tab.error} what={baseName(tab.path)} /></div>}
        {w?.binary && (
          <div className="flex flex-col gap-2 p-4 font-sans text-sm">
            <p className="text-muted-foreground">{w.magic ? `${w.magic}: ` : ""}binary data, so only its details are shown.</p>
            <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Size</dt><dd>{sizeText(w.size)}</dd>
              <dt className="text-muted-foreground">Changed</dt><dd>{new Date(w.mtime * 1000).toLocaleString()}</dd>
              <dt className="text-muted-foreground">Owner</dt><dd>{w.owner}{w.group ? `:${w.group}` : ""}</dd>
              <dt className="text-muted-foreground">Permissions</dt><dd className="font-mono">{modeText(w.mode)} ({w.mode}){w.special ? ` · ${w.special}` : ""}</dd>
            </dl>
          </div>
        )}
        {w && !w.binary && (
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((s, i) => (
                <tr
                  key={i}
                  data-l={i}
                  onClick={() => onLine(i + 1)}
                  className={cn(
                    "align-top hover:bg-accent/40",
                    matchSet.has(i) && "bg-status-warn/10",
                    findOpen && matches[Math.min(cur, matches.length - 1)] === i && "bg-status-warn/25",
                    line === i + 1 && "bg-primary/10",
                  )}
                >
                  <td className="sticky left-0 w-px bg-card pr-3 pl-3 text-right text-muted-foreground/60 select-none">{startLine ? i + startLine : "·"}</td>
                  <td className={cn("pr-4", wrap ? "break-all whitespace-pre-wrap" : "whitespace-pre")}>
                    {tokens(s).map((t, j) => <span key={j} className={TOKEN_CLS[t.k]} title={t.k === "masked" ? "Hidden by OpsX on the server" : undefined}>{t.s}</span>)}
                    {!s && " "}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {w && !w.binary && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-1 text-[11px] text-muted-foreground">
          <span>{w.truncated ? `bytes ${w.offset.toLocaleString()}–${w.end.toLocaleString()} of ${w.size.toLocaleString()}` : `${lines.length.toLocaleString()} lines · ${sizeText(w.size)}`}</span>
          {!startLine && <span>line numbers start at this window, not the file</span>}
          {(w.hidden ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Lock className="size-3" aria-hidden /> {w.hidden} secret value{w.hidden === 1 ? "" : "s"} hidden on the server</span>}
          {w.end < w.size && <button type="button" className="text-primary hover:underline" disabled={tab.loading} onClick={onMore}>Load more</button>}
          {w.offset > 0 && <button type="button" className="text-primary hover:underline" disabled={tab.loading} onClick={onFromStart}>Read from the start</button>}
          <span className="ml-auto">{kind === "log" ? "Log: newest lines at the end" : splunkMode ? placeOf(tab.path).layer : `/${tab.path}`}</span>
        </div>
      )}
    </div>
  );
}

/** Edit (or continue your draft) when this file may be changed and your role may propose it; otherwise says why not. */
function EditButton({ edit, onEdit }: { edit: NonNullable<FileWindow["edit"]>; onEdit: () => void }) {
  const why = edit.why ?? (!edit.canEdit ? "Your role can't propose changes here, or no apply channel is set (Configuration › Access)." : null);
  return (
    <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={!!why} title={why ?? "Edit a draft: nothing changes on the server until an approved operation runs"} onClick={onEdit}>
      <Pencil className="size-3.5" aria-hidden /> {edit.draft ? "Continue draft" : "Edit"}
    </Button>
  );
}

const TOKEN_CLS: Record<Token["k"], string> = {
  comment: "text-muted-foreground italic",
  stanza: "font-semibold text-primary",
  key: "text-[color:var(--info)]",
  eq: "text-muted-foreground",
  value: "text-foreground",
  masked: "rounded bg-muted px-0.5 text-muted-foreground",
  plain: "",
  "level-error": "font-semibold text-status-bad",
  "level-warn": "font-semibold text-status-warn",
  time: "text-muted-foreground",
};

// ---- Details (right panel) -------------------------------------------------------------------------------------------

function Details({ base, splunkMode = true, win, line, onJump, onOpen, onCompare }: { base: string; splunkMode?: boolean; win: FileWindow; line: number | null; onJump: (n: number) => void; onOpen: (p: string) => void; onCompare: (p: string) => void }) {
  const place = placeOf(win.path);
  const kind = fileKind(win.path);
  const items = useMemo(() => (kind === "conf" && win.offset === 0 ? outline(win.text) : []), [kind, win]);
  const current = line !== null ? stanzaAt(items, line) : null;
  const twin = splunkMode ? counterpart(win.path) : null;
  const [copies, setCopies] = useState<Hit[] | null>(null);
  const [copiesErr, setCopiesErr] = useState<unknown>(null);
  const [loadingCopies, setLoadingCopies] = useState(false);
  const findCopies = async () => {
    setLoadingCopies(true);
    setCopiesErr(null);
    try {
      const r = await api.get<{ hits: Hit[] }>(`${base}/find?q=${enc(baseName(win.path))}${splunkMode ? "" : "&under="}`);
      setCopies(r.hits.filter((h) => h.type === "file" && baseName(h.path) === baseName(win.path) && h.path !== win.path));
    } catch (e) {
      setCopiesErr(e);
    } finally {
      setLoadingCopies(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 p-3 text-[13px]">
      <PanelPart title="File">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Where</dt><dd className="break-all">{splunkMode ? `${place.layer}${place.app ? ` · app ${place.app}` : ""}` : `/${parentOf(win.path)}`}</dd>
          <dt className="text-muted-foreground">Size</dt><dd>{sizeText(win.size)}</dd>
          <dt className="text-muted-foreground">Changed</dt><dd title={new Date(win.mtime * 1000).toISOString()}>{new Date(win.mtime * 1000).toLocaleString()} ({agoText(new Date(win.mtime * 1000).toISOString())})</dd>
          <dt className="text-muted-foreground">Permissions</dt><dd className="font-mono">{modeText(win.mode)} <span className="text-muted-foreground">({win.mode})</span></dd>
          <dt className="text-muted-foreground">Owner</dt><dd>{win.owner}{win.group ? `:${win.group}` : ""}{win.special ? ` · ${win.special}` : ""}</dd>
        </dl>
      </PanelPart>
      {kind === "conf" && (
        <PanelPart title={`Stanzas (${items.length})`}>
          {win.offset > 0 ? <p className="text-xs text-muted-foreground">Read from the start to see the outline.</p> : items.length === 0 ? <p className="text-xs text-muted-foreground">No stanzas in this file.</p> : (
            <ul className="flex max-h-56 flex-col overflow-auto">
              {items.map((it) => (
                <li key={`${it.name}:${it.line}`}>
                  <button type="button" onClick={() => onJump(it.line)} className={cn("flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left font-mono text-xs hover:bg-accent", current?.line === it.line && "bg-primary/10")}>
                    <span className="truncate">[{it.name}]</span><span className="text-muted-foreground">{it.line}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PanelPart>
      )}
      {splunkMode && place.conf && line !== null && win.offset === 0 && keyAtLine(win.text, line) && (
        <SettingMeaning base={base} conf={place.conf} keyName={keyAtLine(win.text, line)!} stanza={current?.name ?? null} />
      )}
      {splunkMode && place.conf && current && <StanzaEffective base={base} win={win} conf={place.conf} stanza={current.name} onOpen={onOpen} />}
      {splunkMode && place.conf && !current && items.length > 0 && <p className="text-xs text-muted-foreground"><Layers className="mr-1 inline size-3" aria-hidden />Click a line or a stanza to see which settings Splunk actually uses for it.</p>}
      {(twin || (splunkMode && kind === "conf")) && (
        <PanelPart title="Related files">
          <div className="flex flex-col gap-1.5 text-xs">
            {twin && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-mono" title={twin}>{placeOf(twin).layer}/{baseName(twin)}</span>
                <button type="button" className="text-primary hover:underline" onClick={() => onOpen(twin)}>Open</button>
                <button type="button" className="text-primary hover:underline" onClick={() => onCompare(twin)}>Compare</button>
              </div>
            )}
            <button type="button" className="self-start text-primary hover:underline disabled:opacity-50" disabled={loadingCopies} onClick={findCopies}>
              {loadingCopies ? "Finding…" : `Find every ${baseName(win.path)}`}
            </button>
            <ErrorBlock error={copiesErr} what="the search" />
            {copies && copies.length === 0 && <p className="text-muted-foreground">No other copy in the allowed locations.</p>}
            {copies?.map((h) => (
              <div key={h.path} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono" title={h.path}>{placeOf(h.path).layer}{placeOf(h.path).app ? ` · ${placeOf(h.path).app}` : ""}</span>
                <button type="button" className="text-primary hover:underline" onClick={() => onOpen(h.path)}>Open</button>
                <button type="button" className="text-primary hover:underline" onClick={() => onCompare(h.path)}>Compare</button>
              </div>
            ))}
          </div>
        </PanelPart>
      )}
    </div>
  );
}

function PanelPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** For the stanza under the cursor: does this file's value win, or which file overrides it (btool's answer)? */
function StanzaEffective({ base, win, conf, stanza, onOpen }: { base: string; win: FileWindow; conf: string; stanza: string; onOpen: (p: string) => void }) {
  const [e, setE] = useState<Effective | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setE(null);
    setErr(null);
  }, [conf, stanza]);
  const load = async () => {
    setBusy(true);
    setErr(null);
    try {
      setE(await api.get<Effective>(`${base}/effective?conf=${enc(conf)}&stanza=${enc(stanza)}`));
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const mine = settingsOf(win.text, stanza);
  const eff = e?.stanzas.find((s) => s.name === stanza) ?? null;
  return (
    <PanelPart title="Used by Splunk">
      <p className="font-mono text-xs">[{stanza}]</p>
      {!e && (
        <Button size="sm" variant="outline" className="self-start" disabled={busy} onClick={load}>
          <Layers className="size-3.5" aria-hidden /> {busy ? "Running btool…" : "Show effective settings"}
        </Button>
      )}
      <ErrorBlock error={err} what="the effective settings" />
      {e && !eff && <p className="text-xs text-muted-foreground">btool shows no [{stanza}] stanza in {conf}.conf{e.btool.exit ? ` (btool exit ${e.btool.exit})` : ""}.</p>}
      {eff && (
        <ul className="flex flex-col gap-1 text-xs">
          {eff.settings.map((s) => {
            const here = s.file === win.path;
            const shadowed = !here && mine.has(s.key);
            return (
              <li key={s.key} className="rounded-md border bg-card px-2 py-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono">{s.key}</span>
                  {here ? <span className="text-status-ok">this file</span> : shadowed ? <span className="text-status-warn" title="This file sets it too, but another file wins">overridden</span> : <span className="text-muted-foreground">elsewhere</span>}
                </div>
                <div className="truncate font-mono text-muted-foreground" title={s.value}>{s.value || "(empty)"}</div>
                {!here && (
                  <button type="button" className="truncate text-left text-[11px] text-primary hover:underline" title={s.file} onClick={() => onOpen(s.file)}>
                    from {s.layer.label}
                  </button>
                )}
                {s.reported && <ReportedLine r={s.reported} />}
              </li>
            );
          })}
        </ul>
      )}
      {e && <PendingNote e={e} />}
    </PanelPart>
  );
}

function ReportedLine({ r }: { r: NonNullable<EffSetting["reported"]> }) {
  if (r.state === "same") return <div className="text-[11px] text-muted-foreground">Splunk reports the same</div>;
  if (r.state === "different") return <div className="text-[11px] text-status-warn" title={r.value}>Splunk reports “{r.value}”: not loaded yet, or another context</div>;
  return <div className="text-[11px] text-muted-foreground">Splunk doesn't report this key</div>;
}

function PendingNote({ e }: { e: Effective }) {
  return (
    <div className="flex flex-col gap-1 text-[11px]">
      {e.changedSinceStart.length > 0 && (
        <p className="text-status-warn">
          {e.changedSinceStart.length} source file{e.changedSinceStart.length === 1 ? "" : "s"} changed after Splunk last started{e.splunkStartedAt ? ` (${new Date(e.splunkStartedAt).toLocaleString()})` : ""}: those settings may not be in use until a reload or restart.
        </p>
      )}
      {e.restartMessages.map((m, i) => <p key={i} className="text-status-warn">Splunk says: {m}</p>)}
      {!e.splunkStartedAt && <p className="text-muted-foreground">Splunk's start time is unknown (REST didn't answer), so OpsX can't tell which changes are pending.</p>}
      {e.reported?.error && <p className="text-muted-foreground">What Splunk reports: not available ({e.reported.error}).</p>}
      {e.hidden > 0 && <p className="text-muted-foreground">{e.hidden} secret value{e.hidden === 1 ? "" : "s"} hidden on the server.</p>}
    </div>
  );
}

// ---- Compare ---------------------------------------------------------------------------------------------------------

function CompareView({ base, splunkMode = true, left, right, onSwap }: { base: string; splunkMode?: boolean; left: string; right: string; onSwap: () => void }) {
  const a = useLoad(() => api.get<FileWindow>(`${base}/file?path=${enc(left)}&offset=0`), [left]);
  const b = useLoad(() => api.get<FileWindow>(`${base}/file?path=${enc(right)}&offset=0`), [right]);
  const label = (p: string) => (splunkMode ? `${placeOf(p).layer}/${baseName(p)}` : `/${p}`);
  const [changesOnly, setChangesOnly] = useState(true);
  const ops = useMemo<DiffOp[] | null | undefined>(() => {
    if (!a.data || !b.data) return undefined;
    return diffLines(a.data.text.replace(/\n$/, "").split("\n"), b.data.text.replace(/\n$/, "").split("\n"));
  }, [a.data, b.data]);
  const shown = useMemo(() => {
    if (!ops || !changesOnly) return ops ?? [];
    const keep = new Set<number>();
    ops.forEach((o, i) => {
      if (o.t !== "same") for (let j = Math.max(0, i - 3); j <= Math.min(ops.length - 1, i + 3); j++) keep.add(j);
    });
    return ops.filter((_, i) => keep.has(i));
  }, [ops, changesOnly]);
  const counts = ops ? diffCounts(ops) : null;
  const notWhole = (a.data?.truncated || b.data?.truncated) ?? false;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
        <span className="font-mono text-status-bad" title={left}>− {label(left)}</span>
        <button type="button" onClick={onSwap} className="rounded px-1 text-muted-foreground hover:bg-accent" title="Swap sides">⇄</button>
        <span className="font-mono text-status-ok" title={right}>+ {label(right)}</span>
        {counts && <span className="text-muted-foreground">{counts.added} added · {counts.removed} removed</span>}
        <label className="ml-auto flex items-center gap-1"><input type="checkbox" checked={changesOnly} onChange={(e) => setChangesOnly(e.target.checked)} /> Changes only</label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[12.5px] leading-[1.6]">
        <ErrorBlock error={a.error ?? b.error} what="a file to compare" />
        {(a.loading || b.loading) && !a.error && !b.error && <p className="p-4 font-sans text-sm text-muted-foreground">Reading both files…</p>}
        {notWhole && <p className="p-2 font-sans text-xs text-status-warn">One file is larger than one read, so only its first part is compared.</p>}
        {ops === null && <p className="p-4 font-sans text-sm text-muted-foreground">These files differ too much to show line by line. Open them side by side instead.</p>}
        {ops && ops.length > 0 && counts && counts.added + counts.removed === 0 && <p className="p-4 font-sans text-sm text-muted-foreground">The two files are identical (as shown, with secrets hidden).</p>}
        {ops && (
          <table className="w-full border-collapse">
            <tbody>
              {shown.map((o, i) => (
                <tr key={i} className={cn(o.t === "add" && "bg-status-ok/12", o.t === "del" && "bg-status-bad/12")}>
                  <td className="w-px pr-2 pl-3 text-right text-muted-foreground/60 select-none">{o.a ?? ""}</td>
                  <td className="w-px pr-2 text-right text-muted-foreground/60 select-none">{o.b ?? ""}</td>
                  <td className="w-px pr-2 select-none">{o.t === "add" ? "+" : o.t === "del" ? "−" : " "}</td>
                  <td className="pr-4 whitespace-pre">{o.s || " "}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---- Effective view --------------------------------------------------------------------------------------------------

export function EffectiveView({ splunk }: { splunk: Target }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [conf, setConf] = useState(params.get("conf") ?? "inputs");
  const [stanza, setStanza] = useState(params.get("stanza") ?? "");
  const [app, setApp] = useState(params.get("app") ?? "");
  const [filter, setFilter] = useState("");
  const [e, setE] = useState<Effective | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setErr(null);
    setParams((p) => { p.set("conf", conf); stanza ? p.set("stanza", stanza) : p.delete("stanza"); app ? p.set("app", app) : p.delete("app"); p.delete("run"); return p; }, { replace: true });
    try {
      setE(await api.get<Effective>(`/splunk/config/${splunk.id}/effective?conf=${enc(conf.trim())}${stanza.trim() ? `&stanza=${enc(stanza.trim())}` : ""}${app.trim() ? `&app=${enc(app.trim())}` : ""}`));
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  // A link from an investigation (?run=1) shows the answer straight away; btool is read-only and the read is audited.
  const autoRun = useRef(params.get("run") === "1" && !!params.get("conf"));
  useEffect(() => {
    if (!autoRun.current) return;
    autoRun.current = false;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openFile = (p: string) => navigate(`/splunk/config?splunk=${splunk.id}&path=${enc(p)}`);
  const shown = (e?.stanzas ?? []).filter((s) => !filter || s.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="flex flex-col gap-4">
      <Section title="Which settings does Splunk end up with?" description="Runs btool on the server: Splunk's own merge of every file by precedence, with the file each setting comes from. For one stanza, OpsX also asks Splunk's REST interface what it reports.">
        <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={(x) => { x.preventDefault(); void run(); }}>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Configuration file</span>
            <span className="flex items-center gap-1"><Input list="opsx-confs" value={conf} onChange={(x) => setConf(x.target.value)} className="h-8 w-44 font-mono" aria-label="Configuration file name" /><span className="text-muted-foreground">.conf</span></span>
            <datalist id="opsx-confs">{COMMON_CONFS.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Stanza (optional)</span>
            <Input value={stanza} onChange={(x) => setStanza(x.target.value)} placeholder="e.g. monitor:///var/log/messages" className="h-8 w-72 font-mono" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Only this app (optional)</span>
            <Input value={app} onChange={(x) => setApp(x.target.value)} placeholder="app folder name" className="h-8 w-44 font-mono" />
          </label>
          <Button type="submit" size="sm" disabled={busy || !/^[a-z0-9_]{1,40}$/.test(conf.trim().replace(/\.conf$/, ""))}>{busy ? "Running btool…" : "Show"}</Button>
        </form>
        <ErrorBlock error={err} what="the effective configuration" />
      </Section>
      {busy && !e && <LoadingBlock rows={4} />}
      {e && (
        <>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <span><b>{e.stanzas.length}</b> stanza{e.stanzas.length === 1 ? "" : "s"}</span>
            <span><b>{e.files.length}</b> source file{e.files.length === 1 ? "" : "s"}</span>
            <span className={e.changedSinceStart.length ? "text-status-warn" : "text-muted-foreground"}>{e.changedSinceStart.length} changed since Splunk last started</span>
            <span className={e.restartMessages.length ? "text-status-warn" : "text-muted-foreground"}>{e.restartMessages.length ? `${e.restartMessages.length} restart message${e.restartMessages.length === 1 ? "" : "s"} from Splunk` : "no restart message from Splunk"}</span>
            {e.stanzas.length > 8 && <Input value={filter} onChange={(x) => setFilter(x.target.value)} placeholder="Filter stanzas" className="ml-auto h-8 w-56" aria-label="Filter stanzas" />}
          </div>
          <ServiceStrip service={e.service} version={e.splunkVersion ?? null} health={e.splunkHealth ?? null} startedAt={e.splunkStartedAt} restOk={e.restOk} splunkId={splunk.id} />
          <div className="flex flex-wrap items-center gap-2">
            <EvidenceButton
              url={`/splunk/config/${splunk.id}/evidence`}
              label={`effective ${e.conf}.conf${e.stanza ? ` [${e.stanza}]` : ""}`}
              body={{ effective: { conf: e.conf, ...(e.stanza ? { stanza: e.stanza } : {}), ...(e.app ? { app: e.app } : {}) } }}
              situation={params.get("situation")}
            />
            <span className="text-xs text-muted-foreground">Click a setting's name to see what it means (from this Splunk's own spec file).</span>
          </div>
          {e.btool.exit !== 0 && <p className="text-sm text-status-bad">btool ended with exit {e.btool.exit}: <code className="text-xs">{e.btool.stderr || "no message"}</code></p>}
          {e.partial && <p className="text-sm text-status-warn">This file has too many settings to send at once{e.partial === "some-names" ? ", and too many stanzas: only some are listed" : ""}. Pick a stanza to see its settings.</p>}
          <PendingNote e={e} />
          <div className="flex flex-col gap-2">
            {shown.length === 0 && <EmptyNote title="No stanza">{e.stanzas.length ? "No stanza matches the filter." : `btool returned no settings for ${e.conf}.conf${e.stanza ? ` [${e.stanza}]` : ""}.`}</EmptyNote>}
            {shown.slice(0, 200).map((s) => (
              <EffStanzaCard key={s.name} base={`/splunk/config/${splunk.id}`} conf={e.conf} s={s} open={shown.length <= 6} changed={e.changedSinceStart} onOpen={openFile} onPick={(n) => { setStanza(n); }} />
            ))}
            {shown.length > 200 && <p className="text-xs text-muted-foreground">Showing 200 of {shown.length}; filter to narrow.</p>}
          </div>
          {e.files.length > 0 && (
            <Section title="Source files" description="Every file btool read for this view, with when it last changed.">
              <ul className="grid gap-1 text-xs md:grid-cols-2">
                {e.files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2">
                    <button type="button" className="min-w-0 truncate text-left font-mono text-primary hover:underline" title={f.path} onClick={() => openFile(f.path)}>{f.path}</button>
                    <span className={cn("shrink-0", e.changedSinceStart.includes(f.path) ? "text-status-warn" : "text-muted-foreground")}>
                      {f.error ? f.error : f.mtime ? agoText(new Date(f.mtime * 1000).toISOString()) : ""}
                    </span>
                  </li>
                ))}
              </ul>
              {e.filesError && <p className="mt-1 text-xs text-muted-foreground">File times not available: {e.filesError}</p>}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function EffStanzaCard({ base, conf, s, open: initial, changed, onOpen, onPick }: { base: string; conf: string; s: EffStanza; open: boolean; changed: string[]; onOpen: (p: string) => void; onPick: (n: string) => void }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="rounded-xl border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none">
        {open ? <ChevronDown className="size-4 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 flex-1 truncate font-mono font-medium">[{s.name}]</span>
        <span className="shrink-0 text-xs text-muted-foreground">{s.count} setting{s.count === 1 ? "" : "s"} · header in {s.layer.label}</span>
      </button>
      {open && (
        <div className="border-t px-3 py-2">
          {s.settings.length === 0 ? (
            <p className="text-xs text-muted-foreground">Settings not sent (too many). <button type="button" className="text-primary hover:underline" onClick={() => onPick(s.name)}>Show only this stanza</button></p>
          ) : (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs md:grid-cols-[minmax(10rem,auto)_1fr_auto]">
              {s.settings.map((x) => (
                <Fragment key={x.key}>
                  <dt><KeyWithMeaning base={base} conf={conf} keyName={x.key} stanza={s.name} /></dt>
                  <dd className="min-w-0 font-mono break-all">{x.value || <span className="text-muted-foreground">(empty)</span>}{x.reported && <ReportedLine r={x.reported} />}</dd>
                  <dd className="flex items-center gap-1 md:justify-end">
                    <button type="button" className={cn("truncate text-left hover:underline", changed.includes(x.file) ? "text-status-warn" : "text-primary")} title={`${x.file}${changed.includes(x.file) ? " (changed after Splunk last started)" : ""}`} onClick={() => onOpen(x.file)}>
                      {x.layer.label}
                    </button>
                  </dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

// ---- Access ----------------------------------------------------------------------------------------------------------

interface ServerOpt { id: string; name: string; os: string; address: string | null; aws_instance_id?: string | null }
interface ConnOpt { id: string; name: string; kind: string; username?: string | null; settings?: Record<string, string> | null }

function AccessView({ targets, reload }: { targets: Target[]; reload: () => void }) {
  const { admin } = useRole();
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Who may view which Splunk's configuration"
        description="Nothing is visible until an admin connects a Splunk server's read-only reader and picks the roles that may view it. Viewers never see configuration. Every file opened, search and effective view is in the audit log."
      >
        <div className="grid gap-3 lg:grid-cols-2">
          {targets.map((x) => <AccessCard key={x.id} x={x} admin={admin} onDone={reload} />)}
        </div>
      </Section>
      {admin && <InstallBlock />}
    </div>
  );
}

function AccessCard({ x, admin, onDone }: { x: Target; admin: boolean; onDone: () => void }) {
  const s = useLoad(() => (x.configured && admin ? api.get<Summary>(`/splunk/config/${x.id}`) : Promise.resolve(null)), [x.id, x.configured, admin]);
  const [edit, setEdit] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Info | null>(null);
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      onDone();
      s.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{x.name}</span>
        <span className="text-xs text-muted-foreground">{x.customer ?? "Shared"}</span>
      </div>
      {x.cloud ? (
        <p className="text-muted-foreground">Splunk Cloud: no file access, so the Configuration Explorer doesn't apply.</p>
      ) : !x.configured ? (
        <p className="text-muted-foreground">Not connected. {admin ? "Install the reader on its server (below), then connect it here." : "An admin connects it."}</p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">State</dt><dd>{x.enabled ? <StatusBadge tone="ok" label="On" /> : <StatusBadge tone="unk" label="Switched off" />}</dd>
          <dt className="text-muted-foreground">Server</dt><dd>{x.server ?? "—"}</dd>
          {s.data?.connection && (<><dt className="text-muted-foreground">Through</dt><dd>{s.data.connection.name} ({s.data.connection.kind === "ssh" ? "SSH" : `SSM ${s.data.connection.document ?? ""}`})</dd></>)}
          <dt className="text-muted-foreground">Environment</dt><dd>{x.environment}</dd>
          <dt className="text-muted-foreground">May view</dt><dd>{x.viewRoles.length ? x.viewRoles.map((r) => r.replace("_", " ")).join(", ") : "nobody yet"}</dd>
          {s.data && (<><dt className="text-muted-foreground">May propose changes</dt><dd>{s.data.applier ? (s.data.editRoles?.length ? `${s.data.editRoles.map((r) => r.replace("_", " ")).join(", ")} (always approved)` : "nobody yet") : "off (no apply channel)"}</dd></>)}
          {x.version && (<><dt className="text-muted-foreground">Splunk</dt><dd>{x.version}</dd></>)}
        </dl>
      )}
      {admin && !x.cloud && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEdit((v) => !v)}>{x.configured ? "Change" : "Connect"}</Button>
          {x.configured && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setErr(null); setBusy(true); try { setCheck((await api.post<{ info: Info }>(`/splunk/config/${x.id}/check`)).info); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>{busy ? "Checking…" : "Check reader"}</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.del(`/splunk/config/${x.id}/access`))}>Remove</Button>
            </>
          )}
        </div>
      )}
      {check && <p className="text-xs text-status-ok">Reader answers: SPLUNK_HOME {check.home}, Splunk {check.version ?? "?"}, reads as {check.user}, {check.roots?.length ?? 0} locations found{check.btool ? ", btool available" : ", btool not found"}.</p>}
      {edit && admin && <AccessForm x={x} initial={s.data} onDone={() => { setEdit(false); onDone(); s.reload(); }} />}
      <ErrorBlock error={err} what="the access change" />
    </div>
  );
}

function AccessForm({ x, initial, onDone }: { x: Target; initial: Summary | null; onDone: () => void }) {
  const servers = useLoad(() => api.get<ServerOpt[]>("/servers"));
  const conns = useLoad(() => api.get<ConnOpt[]>("/connections"));
  const [serverId, setServerId] = useState(initial?.server?.id ?? "");
  const [connectionId, setConnectionId] = useState(initial?.connection?.id ?? "");
  const [environment, setEnvironment] = useState(initial?.environment ?? x.environment ?? "");
  const [roles, setRoles] = useState<string[]>(initial?.viewRoles ?? x.viewRoles);
  const [editRoles, setEditRoles] = useState<string[]>(initial?.editRoles ?? []);
  const [applierId, setApplierId] = useState(initial?.applier?.id ?? "");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  // Only the dedicated reader: the SSM document OpsX-SplunkConfig, or the SSH user opsx-splunkconf.
  const readers = (conns.data ?? []).filter((k) => (k.kind === "aws_ssm" && k.settings?.document === "OpsX-SplunkConfig") || (k.kind === "ssh" && k.username === "opsx-splunkconf"));
  // The apply channel (P4.4): only the SSM document OpsX-SplunkConfigApply or the SSH user opsx-splunkapply.
  const appliers = (conns.data ?? []).filter((k) => (k.kind === "aws_ssm" && k.settings?.document === "OpsX-SplunkConfigApply") || (k.kind === "ssh" && k.username === "opsx-splunkapply"));
  const linux = (servers.data ?? []).filter((s) => s.os === "linux");
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/splunk/config/${x.id}/access`, {
        serverId, connectionId, environment, viewRoles: roles, enabled,
        editRoles: applierId ? editRoles.filter((r) => roles.includes(r)) : [], applierConnectionId: applierId || undefined,
      });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <ErrorBlock error={servers.error ?? conns.error} what="servers and connections" />
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-28 text-muted-foreground">Server</span>
        <select className={cn(fieldCls, "min-w-56")} value={serverId} onChange={(e) => setServerId(e.target.value)}>
          <option value="">Pick a registered Linux server…</option>
          {linux.map((s) => <option key={s.id} value={s.id}>{s.name}{s.aws_instance_id ? ` (${s.aws_instance_id})` : s.address ? ` (${s.address})` : ""}</option>)}
        </select>
      </label>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-28 text-muted-foreground">Reader channel</span>
        <select className={cn(fieldCls, "min-w-56")} value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
          <option value="">Pick the reader connection…</option>
          {readers.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.kind === "ssh" ? "SSH opsx-splunkconf" : "SSM OpsX-SplunkConfig"})</option>)}
        </select>
      </label>
      {conns.data && readers.length === 0 && (
        <p className="text-xs text-status-warn">No reader connection yet. Add one in Settings › Connections: AWS SSM with document <code>OpsX-SplunkConfig</code>, or SSH for user <code>opsx-splunkconf</code>. Never reuse the control or diagnostic one.</p>
      )}
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-28 text-muted-foreground">Environment</span>
        <select className={fieldCls} value={environment} onChange={(e) => setEnvironment(e.target.value)}>
          <option value="">Pick…</option>
          {["production", "staging", "test", "lab"].map((e) => <option key={e}>{e}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-28 text-muted-foreground">May view</span>
        {(["engineer", "soc_lead", "admin"] as const).map((r) => (
          <label key={r} className="flex items-center gap-1">
            <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((y) => y !== r))} />
            {r.replace("_", " ")}
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-2 rounded-lg border border-dashed p-2">
        <p className="text-xs text-muted-foreground"><Explain>{"Editing (optional): proposing changes to local .conf files. Every change is an operation that someone else approves (or an Admin Override where permitted), applied through a separate apply channel."}</Explain></p>
        <label className="flex flex-wrap items-center gap-2">
          <span className="w-28 text-muted-foreground">Apply channel</span>
          <select className={cn(fieldCls, "min-w-56")} value={applierId} onChange={(e) => setApplierId(e.target.value)}>
            <option value="">None: editing off</option>
            {appliers.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.kind === "ssh" ? "SSH opsx-splunkapply" : "SSM OpsX-SplunkConfigApply"})</option>)}
          </select>
        </label>
        {applierId && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-28 text-muted-foreground">May propose</span>
            {(["engineer", "soc_lead", "admin"] as const).map((r) => (
              <label key={r} className={cn("flex items-center gap-1", !roles.includes(r) && "opacity-50")}>
                <input type="checkbox" disabled={!roles.includes(r)} checked={editRoles.includes(r) && roles.includes(r)} onChange={(e) => setEditRoles(e.target.checked ? [...editRoles, r] : editRoles.filter((y) => y !== r))} />
                {r.replace("_", " ")}
              </label>
            ))}
          </div>
        )}
        {conns.data && appliers.length === 0 && <p className="text-xs text-muted-foreground">No apply connection yet: AWS SSM with document <code>OpsX-SplunkConfigApply</code>, or SSH for user <code>opsx-splunkapply</code>. An operation policy must also allow <code>splunk.config.apply</code>.</p>}
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> On (switch off to stop all reads and changes at once)</label>
      <div><Button size="sm" disabled={busy || !serverId || !connectionId || !environment} onClick={save}>{busy ? "Saving…" : "Save"}</Button></div>
      <ErrorBlock error={err} what="the access" />
    </div>
  );
}

function InstallBlock() {
  const [ssh, setSsh] = useState(false);
  const [key, setKey] = useState("");
  const [apply, setApply] = useState(false);
  const [applyKey, setApplyKey] = useState("");
  const [cmd, setCmd] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const show = async () => {
    setErr(null);
    try {
      setCmd(
        (
          await api.post<{ command: string }>("/splunk/control/install-command", {
            config: true, configSshKey: ssh ? key.trim() : undefined, apply, applySshKey: ssh && apply ? applyKey.trim() : undefined,
          })
        ).command,
      );
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <Section title="Install the reader on a Splunk server" description="One paste in a terminal on the Splunk server (needs sudo). It also installs or refreshes the Splunk control wrapper, never starts or stops Splunk, and runs a check. Plain text: read it before pasting.">
      <div className="flex flex-col gap-2 text-sm">
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Show the command, copy it and paste it on the Splunk server.</li>
          <li>AWS: create the SSM document <code>OpsX-SplunkConfig</code> from <code>deploy/splunk-config/OpsX-SplunkConfig.ssm.json</code>, allow OpsX's role to send it to the server, and add an SSM connection with that document. SSH: use the key's user <code>opsx-splunkconf</code>.</li>
          <li>Bind that connection to the server in Automation › Access › Servers & access and run Check access.</li>
          <li>Connect it here (Connect), pick who may view, then Check reader.</li>
        </ol>
        <label className="flex items-center gap-2"><input type="checkbox" checked={ssh} onChange={(e) => setSsh(e.target.checked)} /> Use SSH instead of AWS SSM</label>
        {ssh && <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="ssh-ed25519 AAAA… (public key for the opsx-splunkconf user)" className="font-mono text-xs" />}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={apply} onChange={(e) => setApply(e.target.checked)} />
          <span className="min-w-0">
            Also install the apply step: editing local .conf files through approved operations, on its own channel (SSM document <code className="font-mono text-xs">OpsX-SplunkConfigApply</code>, file <code className="font-mono text-xs break-all">deploy/splunk-config/OpsX-SplunkConfigApply.ssm.json</code>)
          </span>
        </label>
        {ssh && apply && <Input value={applyKey} onChange={(e) => setApplyKey(e.target.value)} placeholder="ssh-ed25519 AAAA… (a different key, for the opsx-splunkapply user)" className="font-mono text-xs" />}
        <div><Button size="sm" variant="outline" disabled={(ssh && !key.trim()) || (ssh && apply && !applyKey.trim())} onClick={show}>Show the command</Button></div>
        <ErrorBlock error={err} what="the install command" />
        {cmd && (
          <div className="relative">
            <CopyButton text={cmd} label="Copy the command" className="absolute top-1 right-1" />
            <pre className="max-h-72 overflow-auto rounded-lg border bg-card p-3 text-[11px] leading-relaxed">{[...cmd.split("\n").slice(0, 3), "…", ...cmd.trimEnd().split("\n").slice(-1)].join("\n")}</pre>
            <p className="mt-1 text-xs text-muted-foreground">Shortened above; Copy takes the whole command ({cmd.split("\n").length} lines), including the files it writes.</p>
          </div>
        )}
      </div>
    </Section>
  );
}
