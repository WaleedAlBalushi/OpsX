import { Fragment, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity, Boxes, Building2, ChevronRight, Cloud, Copy, Cpu, Database, FileJson, Globe2, HardDrive, KeyRound, Network, PlugZap, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Stethoscope, Trash2, Users,
} from "lucide-react";
import { EnableManagement } from "./enable-management";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { usePortfolio } from "../../portfolio";
import { NewAccount, type Account } from "../../pages/AwsOperations";
import type { Collector, Coverage } from "../../pages/AwsDiscovery";
import { ControlCenterSetup } from "../../pages/AwsControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { Box, Drawer, Facts, Glyph, PartsBar, Pill, type Accent } from "../workspace";
import { OrgAccountsV3, TagRulesV3 } from "./admin-parts";
import { RegionsMap } from "../pages/AwsRegions";
import { KIND, KIND_ORDER, services, tally, type Kind, type Service } from "./account-coverage";

// AWS account workspace: one page of compact boxes, each answering one
// question, with its actions beside it. Identity and connection health; what OpsX can't read and who fixes it (IAM,
// organisation SCP, support plan, not enabled, not in the Region, off in OpsX, temporary); coverage by service category and
// Region; Regions; collectors; ownership; management. Full lists, settings and AWS's raw answers open in a drawer beside
// the page (?panel=), so nothing is buried in a long page and no new page is needed. API: /api/aws/accounts/:id/{coverage,
// scope,doctor,refresh,policy}, /api/aws/collectors, /api/aws/operations/*.

export const CATEGORY_LOOK: Record<string, { icon: typeof Cpu; accent: Accent }> = {
  Networking: { icon: Network, accent: "network" },
  Compute: { icon: Cpu, accent: "compute" },
  Storage: { icon: HardDrive, accent: "storage" },
  Databases: { icon: Database, accent: "database" },
  Security: { icon: ShieldAlert, accent: "security" },
  Identity: { icon: KeyRound, accent: "identity" },
  Monitoring: { icon: Activity, accent: "monitoring" },
};
const lookOf = (c: string) => CATEGORY_LOOK[c] ?? { icon: Boxes, accent: "neutral" as Accent };
const CELL: Record<Kind, string> = {
  ok: "bg-status-ok/80",
  org: "bg-status-bad",
  iam: "bg-status-warn",
  unknown: "bg-status-warn/70",
  temporary: "bg-status-info/70",
  plan: "border border-dashed border-muted-foreground/70",
  not_enabled: "border border-dashed border-muted-foreground/70",
  never: "bg-status-unknown/40",
  unsupported: "bg-muted",
  off: "bg-muted/60 bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_1px,transparent_1px_4px)] opacity-50",
};
type Panel = "checks" | "scope" | "policy" | "ownership" | "management" | "enable" | "doctor" | "connect" | null;

export function AccountWorkspace({ a, list, reload }: { a: Account; list: Account[]; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const canRun = admin || role === "soc_lead" || role === "engineer";
  const cov = useLoad(() => api.get<Coverage>(`/aws/accounts/${a.id}/coverage`), [a.id]);
  const cols = useLoad(() => api.get<Collector[]>("/aws/collectors"), []);
  const [sp, setSp] = useSearchParams();
  const panel = (sp.get("panel") as Panel) ?? null;
  const [checkFilter, setCheckFilter] = useState<{ kind?: Kind | "problems"; category?: string }>({});
  const open = (p: Panel, f: typeof checkFilter = {}) => {
    setCheckFilter(f);
    const n = new URLSearchParams(sp);
    if (p) n.set("panel", p);
    else n.delete("panel");
    setSp(n, { replace: true });
  };
  const c = cov.data;
  const svc = useMemo(() => (c && cols.data ? services(cols.data, c.rows, c.regions, c.global, c.collectorsOff) : []), [c, cols.data]);
  const t = tally(svc);
  const reloadAll = () => { cov.reload(); reload(); };

  if (cov.error || cols.error) return <ErrorBlock error={cov.error ?? cols.error} what="this account's coverage" />;
  if (!c || !cols.data) return <LoadingBlock rows={6} />;
  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <Health a={a} c={c} canRun={canRun} admin={admin} reload={reloadAll} openDoctor={() => open("doctor")} />
        <Problems svc={svc} t={t} open={open} />
      </div>
      <CoverageGrid svc={svc} regions={c.regions} global={c.global} onCell={(category, kind) => open("checks", { category, kind })} />
      <div className="grid items-start gap-5 lg:grid-cols-2 2xl:grid-cols-4">
        <Regions a={a} c={c} svc={svc} admin={admin} open={() => open("scope")} />
        <Collectors svc={svc} cols={cols.data} admin={admin} open={() => open("scope")} />
        <Ownership a={a} open={() => open("ownership")} admin={admin} reload={reload} />
        <Management a={a} open={(p) => open(p)} />
      </div>

      <Drawer open={panel === "checks"} onOpenChange={(o) => !o && open(null)} title="Permission checks" description="Every AWS read OpsX makes in this account, worst first. Open one for AWS's own answer." size="xl">
        <Checks svc={svc} initial={checkFilter} regions={c.regions} global={c.global} />
      </Drawer>
      <Drawer open={panel === "doctor"} onOpenChange={(o) => !o && open(null)} title="Connection Doctor" description={a.doctor_at ? `Run ${agoText(a.doctor_at)}` : "Not run yet"}>
        <DoctorList a={a} />
      </Drawer>
      <Drawer open={panel === "scope"} onOpenChange={(o) => !o && open(null)} title="Regions and collectors" description="What OpsX reads in this account. A read switched off leaves the IAM policy too. OpsX never enables a Region or a service in AWS." size="xl">
        <div className="mb-6"><RegionsMap /></div>
        {admin ? <ScopeForm a={a} c={c} cols={cols.data} onSaved={() => { reloadAll(); open(null); }} /> : <p className="text-sm text-muted-foreground">Only an admin changes what OpsX reads.</p>}
      </Drawer>
      <Drawer open={panel === "policy"} onOpenChange={(o) => !o && open(null)} title="Read-only IAM policy" description="Exactly the reads switched on, for the Regions in scope. OpsX never changes IAM: an administrator applies it.">
        <PolicyBody id={a.id} />
      </Drawer>
      <Drawer open={panel === "ownership"} onOpenChange={(o) => !o && open(null)} title="Who owns which resource" size="xl">
        <div className="space-y-5">
          <TagRulesV3 accounts={list} />
          <OrgAccountsV3 registered={list.map((x) => x.account_id)} />
        </div>
      </Drawer>
      <Drawer open={panel === "connect"} onOpenChange={(o) => !o && open(null)} title="Connect another AWS account" description="The one connection command (Add connection) does this for you; this form is for a role you set up yourself.">
        {admin ? <div className="legacy dk-page"><NewAccount onDone={() => { reloadAll(); open(null); }} /></div> : <p className="text-sm text-muted-foreground">Only an admin connects an account.</p>}
      </Drawer>
      <Drawer open={panel === "enable"} onOpenChange={(o) => !o && open(null)} title={`Manage ${a.name} from OpsX`} description="One command in AWS, then OpsX sets up and checks the rest.">
        <EnableManagement id={a.id} onDone={reloadAll} />
      </Drawer>
      <Drawer open={panel === "management"} onOpenChange={(o) => !o && open(null)} title="Changes from OpsX" description="The separate change role, what it may do and who approves." size="xl">
        <div className="legacy dk-page flex flex-col gap-4"><ControlCenterSetup accounts={list} /></div>
      </Drawer>
    </div>
  );
}

// ---- Identity and connection health ---------------------------------------------------------------------------------

function Health({ a, c, canRun, admin, reload, openDoctor }: { a: Account; c: Coverage; canRun: boolean; admin: boolean; reload: () => void; openDoctor: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [note, setNote] = useState<string | null>(null);
  const ok = a.status === "ok" || a.status === "partial";
  const core = (a.doctor ?? []).filter((s) => !s.name.startsWith("Coverage · "));
  const alive = !!c.collector && Date.now() - new Date(c.collector.heartbeat_at).getTime() < 3 * 60_000;
  const act = async (what: "doctor" | "refresh" | "remove") => {
    if (what === "remove" && !window.confirm(`Remove ${a.name} from OpsX? Its stored inventory and metrics go too. Nothing changes in AWS.`)) return;
    setBusy(what); setErr(null); setNote(null);
    try {
      if (what === "remove") await api.del(`/aws/accounts/${a.id}`);
      else await api.post(`/aws/accounts/${a.id}/${what}`);
      if (what === "refresh") setNote("Queued: the collector reads every service on its next cycle, within a minute.");
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const mismatch = a.expected_account_id && a.account_id && a.expected_account_id !== a.account_id;
  return (
    <Box
      icon={Cloud}
      accent="compute"
      title="Identity and connection"
      status={<Pill tone={!ok ? "bad" : a.status === "partial" ? "warn" : "ok"}>{!ok ? "Not connected" : a.status === "partial" ? "Connected, some reads refused" : "Connected"}</Pill>}
      sub={`Doctor ${a.doctor_at ? `run ${agoText(a.doctor_at)}` : "not run yet"} · last collection ${agoText(a.last_success) ?? "never"}`}
      action={
        canRun ? (
          <>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("doctor")}><Stethoscope /> {busy === "doctor" ? "Checking…" : "Run Doctor"}</Button>
            <Button size="sm" variant="ghost" disabled={!!busy || !ok} onClick={() => void act("refresh")}><RefreshCw /> Collect now</Button>
          </>
        ) : undefined
      }
    >
      <Facts
        cols={2}
        items={[
          { label: "AWS account", value: <>{a.account_id ?? "not read"}{mismatch ? <span className="text-status-bad"> · registered {a.expected_account_id}</span> : null}</>, mono: true },
          { label: "Signs in with", value: a.auth_mode === "default_chain" ? "Instance role, no stored keys" : "Assumed role" },
          { label: "Regions read", value: a.region_mode === "all" ? `All enabled (${c.regions.length})` : c.regions.join(", ") },
          { label: "Collector", value: alive ? `Running · cycle ${agoText(c.collector!.last_cycle?.at) ?? "starting"}` : c.collector ? `Not seen since ${agoText(c.collector.heartbeat_at)}` : "Never started", tone: alive ? undefined : "warn" },
        ]}
      />
      <div className="mt-3 flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2">
        <span className="shrink-0 text-xs text-muted-foreground">Identity</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={a.identity ?? undefined}>{a.identity ?? "not read"}</span>
        {a.identity && <Button size="icon-xs" variant="ghost" aria-label="Copy the identity" onClick={() => void navigator.clipboard?.writeText(a.identity!)}><Copy /></Button>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {core.length ? core.map((s) => (
          <span key={s.name} title={s.detail} className={cn("inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs", s.state === "ok" ? "text-foreground" : s.state === "fail" ? "border-status-bad/40 text-status-bad" : "border-status-warn/40 text-status-warn")}>
            <StatusIcon tone={s.state === "ok" ? "ok" : s.state === "fail" ? "bad" : s.state === "warn" ? "warn" : "unk"} className="size-3.5" />{s.name}
          </span>
        )) : <span className="text-sm text-muted-foreground">Run the Doctor to check credentials, identity, account and Regions.</span>}
        {(a.doctor ?? []).length > 0 && <Button size="xs" variant="link" className="ml-auto" onClick={openDoctor}>Doctor details <ChevronRight /></Button>}
      </div>
      {!alive && <p className="mt-3 text-xs text-status-warn">The aws-collector isn't running, so nothing new is read. Start it with <span className="font-mono">cli/opsxctl start</span>. Splunk monitoring isn't affected.</p>}
      {note && <p className="mt-3 text-xs text-muted-foreground">{note}</p>}
      <ErrorBlock error={err} what="the action" />
      {admin && (
        <div className="mt-3 flex justify-end border-t pt-3">
          <Button size="xs" variant="ghost" className="text-status-bad hover:text-status-bad" disabled={!!busy} onClick={() => void act("remove")}><Trash2 /> Remove from OpsX</Button>
        </div>
      )}
    </Box>
  );
}

function DoctorList({ a }: { a: Account }) {
  const steps = a.doctor ?? [];
  const core = steps.filter((s) => !s.name.startsWith("Coverage · "));
  const perms = steps.filter((s) => s.name.startsWith("Coverage · "));
  const bad = perms.filter((s) => s.state !== "ok");
  const line = (s: (typeof steps)[number], name: string) => (
    <li key={s.name} className="flex items-start gap-2 py-2">
      <StatusIcon tone={s.state === "ok" ? "ok" : s.state === "fail" ? "bad" : s.state === "warn" ? "warn" : "unk"} className="mt-0.5" />
      <span className="min-w-0">
        <span className="font-medium">{name}</span>
        {s.fix && <span className="block text-sm">{s.fix}</span>}
        <span className="block font-mono text-xs break-words text-muted-foreground">{s.detail}</span>
      </span>
    </li>
  );
  return (
    <div className="space-y-5 text-sm">
      <section>
        <h3 className="mb-1 font-medium">Connection</h3>
        <ul className="divide-y">{core.map((s) => line(s, s.name))}</ul>
      </section>
      {perms.length > 0 && (
        <section>
          <h3 className="mb-1 font-medium">Permission per service <span className="font-normal text-muted-foreground">· {perms.length - bad.length} of {perms.length} allowed</span></h3>
          <ul className="divide-y">{bad.map((s) => line(s, s.name.slice(11)))}</ul>
          {bad.length < perms.length && <p className="mt-2 text-xs text-muted-foreground">Allowed: {perms.filter((s) => s.state === "ok").map((s) => s.name.slice(11)).join(", ")}</p>}
        </section>
      )}
    </div>
  );
}

// ---- What OpsX can't read, and who fixes it ---------------------------------------------------------------------------

function Problems({ svc, t, open }: { svc: Service[]; t: ReturnType<typeof tally>; open: (p: Panel, f?: { kind?: Kind | "problems"; category?: string }) => void }) {
  const groups = KIND_ORDER.filter((k) => k !== "ok").map((k) => ({ k, list: svc.filter((s) => s.kind === k) })).filter((g) => g.list.length);
  const pct = t.on ? Math.round((t.readable / t.on) * 100) : 0;
  return (
    <Box
      icon={ShieldAlert}
      accent="security"
      title="Permission issues"
      status={<Pill tone={t.problems ? "warn" : "ok"}>{t.problems ? `${t.problems} need someone` : "Nothing to fix"}</Pill>}
      sub={`${t.readable} of ${t.on} services readable everywhere${t.total > t.on ? ` · ${t.total - t.on} off in OpsX` : ""}`}
      action={<Button size="sm" variant="outline" onClick={() => open("checks", {})}>All {t.total} checks</Button>}
    >
      <div className="mb-3 flex items-center gap-3">
        <span className="font-heading text-2xl font-medium tabular-nums">{pct}%</span>
        <PartsBar className="h-2 flex-1" parts={[{ value: t.readable, tone: "ok", label: "readable" }, ...groups.map((g) => ({ value: g.list.length, tone: KIND[g.k].tone, label: KIND[g.k].short }))]} />
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every service OpsX reads answered in full.</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {groups.map(({ k, list }) => (
            <li key={k}>
              <button type="button" onClick={() => open("checks", { kind: k })} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none">
                <StatusIcon tone={KIND[k].tone} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{KIND[k].label}</span>
                  <span className="block truncate text-xs text-muted-foreground" title={list.map((s) => s.title).join(", ")}>{list.map((s) => s.title).join(" · ")}</span>
                  <span className="block truncate text-xs text-muted-foreground"><span className="text-foreground/80">Who:</span> {KIND[k].who}</span>
                </span>
                <span className="flex items-center gap-1 text-sm tabular-nums text-muted-foreground">{list.length}<ChevronRight className="size-4" /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

/** Every check, filterable by category and state; AWS's answer one click away. */
function Checks({ svc, initial, regions, global }: { svc: Service[]; initial: { kind?: Kind | "problems"; category?: string }; regions: string[]; global: string }) {
  const [kind, setKind] = useState<string>(initial.kind ?? "");
  const [cat, setCat] = useState(initial.category ?? "");
  const [q, setQ] = useState("");
  const [openId, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Only what a missing IAM allow refused: an SCP or support plan is never fixed by adding actions.
  const missing = [...new Set(svc.filter((s) => s.kind === "iam").flatMap((s) => s.refused))].sort();
  const cats = [...new Set(svc.map((s) => s.category))];
  const rows = svc
    .filter((s) => (!cat || s.category === cat) && (!kind || (kind === "problems" ? KIND[s.kind].problem : s.kind === kind)) && (!q || `${s.title} ${s.id}`.toLowerCase().includes(q.toLowerCase())))
    .sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || x.title.localeCompare(y.title));
  const count = (k: string) => svc.filter((s) => (!cat || s.category === cat) && (k === "problems" ? KIND[s.kind].problem : s.kind === k)).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input type="search" aria-label="Search checks" placeholder="Search services" className="h-8 w-56 pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </span>
        <select aria-label="Category" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>
          {cats.map((x) => <option key={x}>{x}</option>)}
        </select>
        {missing.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(missing.join("\n")).then(() => setCopied(true))} title={missing.join(", ")}>
            <Copy /> {copied ? "Copied" : `Copy the ${missing.length} missing IAM action${missing.length === 1 ? "" : "s"}`}
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{rows.length} of {svc.length}</span>
      </div>
      <div role="group" aria-label="State" className="flex flex-wrap gap-1.5">
        {[["", "All", svc.filter((s) => !cat || s.category === cat).length], ["problems", "Needs someone", count("problems")], ...KIND_ORDER.map((k) => [k, KIND[k].short, count(k)])]
          .filter(([k, , n]) => k === "" || Number(n) > 0)
          .map(([k, l, n]) => (
            <button key={String(k)} type="button" aria-pressed={kind === k} onClick={() => setKind(String(k))}
              className="ox-chip h-7 text-xs">
              {l}<span className="font-medium text-foreground tabular-nums">{n}</span>
            </button>
          ))}
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {rows.map((s) => {
          const look = lookOf(s.category);
          const isOpen = openId === s.id;
          return (
            <li key={s.id}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 text-left hover:bg-accent/40">
                <Glyph icon={look.icon} accent={look.accent} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{s.title}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">{s.id}</span>
                </span>
                <span className="hidden items-center gap-1 sm:flex" aria-label="By Region">
                  {s.cells.map((x) => <span key={x.region} title={`${x.region}: ${KIND[x.kind].short}`} className={cn("size-3 rounded-[3px]", CELL[x.kind])} />)}
                </span>
                <Pill tone={KIND[s.kind].tone}>{KIND[s.kind].short}</Pill>
              </button>
              {isOpen && (
                <div className="space-y-2 border-t bg-background/40 px-4 py-3 pl-14 text-sm">
                  {s.kind !== "ok" && <p><span className="font-medium">Who fixes it:</span> {KIND[s.kind].who}.</p>}
                  {s.fix && <p className="text-muted-foreground">{s.fix}</p>}
                  {s.refused.length > 0 && <p>Add to the policy: <span className="font-mono text-xs">{s.refused.join(", ")}</span></p>}
                  <table className="w-full text-xs">
                    <tbody className="divide-y">
                      {s.cells.map((x) => (
                        <tr key={x.region}>
                          <td className="py-1 pr-3 font-mono">{x.region === global ? "Global" : x.region}</td>
                          <td className="py-1 pr-3"><span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-[2px]", CELL[x.kind])} />{KIND[x.kind].short}</span></td>
                          <td className="py-1 text-muted-foreground">last success {agoText(x.row?.last_success) ?? "never"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {s.errors.length > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground">AWS's own answer</p>
                      {s.errors.map((e) => <pre key={e} className="mt-1 overflow-x-auto rounded-md bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">{e}</pre>)}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {!rows.length && <li className="px-3 py-6 text-center text-sm text-muted-foreground">No check matches.</li>}
      </ul>
      <p className="text-xs text-muted-foreground">Regions read: {[...regions, global].join(", ")}.</p>
    </div>
  );
}

// ---- Coverage: service category × Region --------------------------------------------------------------------------------

function CoverageGrid({ svc, regions, global, onCell }: { svc: Service[]; regions: string[]; global: string; onCell: (category: string, kind?: Kind) => void }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const order = (c: string) => (Object.keys(CATEGORY_LOOK).indexOf(c) + 99) % 99; // unknown categories last
  const cats = [...new Set(svc.map((s) => s.category))].sort((x, y) => order(x) - order(y));
  const cols = [...regions, global];
  const cant = svc.filter((s) => s.kind !== "ok" && s.kind !== "off" && s.kind !== "never");
  const cell = (list: Service[], region: string) => {
    const kinds = list.flatMap((s) => s.cells.filter((c) => c.region === region).map((c) => c.kind));
    if (!kinds.length) return null;
    const ok = kinds.filter((k) => k === "ok").length;
    const on = kinds.filter((k) => k !== "off").length;
    const w = KIND_ORDER.find((k) => k !== "ok" && k !== "off" && kinds.includes(k)) ?? null;
    return { ok, on, worst: w, n: kinds.length };
  };
  const Cell = ({ list, region, category }: { list: Service[]; region: string; category: string }) => {
    const x = cell(list, region);
    if (!x) return <td className="px-2 py-2 text-center text-xs text-muted-foreground/60">—</td>;
    const tone: Tone = x.worst ? KIND[x.worst].tone : "ok";
    return (
      <td className="px-1.5 py-1.5">
        <button type="button" onClick={() => onCell(category, x.worst ?? undefined)} title={x.worst ? `${KIND[x.worst].label} in ${region}` : `Everything readable in ${region}`}
          className={cn("flex w-full flex-col gap-1 rounded-md border px-2 py-1.5 text-left transition-colors hover:border-primary/50",
            tone === "bad" ? "border-status-bad/40 bg-status-bad/8" : tone === "warn" ? "border-status-warn/40 bg-status-warn/8" : tone === "ok" ? "bg-card" : "bg-card")}>
          <span className="flex items-baseline justify-between gap-1 text-xs tabular-nums"><span className="font-medium text-foreground">{x.ok}/{x.on}</span>{x.worst && <span className={cn("truncate text-[11px]", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : "text-muted-foreground")}>{KIND[x.worst].short}</span>}</span>
          <PartsBar parts={[{ value: x.ok, tone: "ok", label: "readable" }, { value: x.on - x.ok, tone: tone === "ok" ? "unk" : tone, label: "not readable" }]} />
        </button>
      </td>
    );
  };
  return (
    <Box
      id="coverage"
      icon={Globe2}
      accent="network"
      title="What OpsX can monitor"
      sub={cant.length ? `Can't see: ${cant.slice(0, 6).map((s) => `${s.title} (${KIND[s.kind].short.toLowerCase()})`).join(", ")}${cant.length > 6 ? `, and ${cant.length - 6} more` : ""}` : "Every service it reads, in every Region in scope"}
      action={
        <span className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground lg:flex">
          {(["ok", "org", "iam", "temporary", "plan", "unsupported", "off"] as Kind[]).map((k) => <span key={k} className="inline-flex items-center gap-1"><span className={cn("size-2.5 rounded-[2px]", CELL[k])} />{KIND[k].short}</span>)}
        </span>
      }
      flush
    >
      <div className="overflow-x-auto px-4 pb-3">
        <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="w-[30%] py-2 pr-3 font-medium">Service category</th>
              {cols.map((r) => <th key={r} className="px-1.5 py-2 font-mono font-medium">{r === global ? "Global" : r}</th>)}
            </tr>
          </thead>
          <tbody>
            {cats.map((cat) => {
              const list = svc.filter((s) => s.category === cat);
              const look = lookOf(cat);
              const isOpen = expanded === cat;
              const bad = list.filter((s) => KIND[s.kind].problem).length;
              return (
                <Fragment key={cat}>
                  <tr className="border-t">
                    <th className="py-1.5 pr-3 text-left font-normal">
                      <button type="button" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : cat)} className="flex w-full items-center gap-2.5 rounded-md py-1 text-left hover:text-foreground">
                        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)", isOpen && "rotate-90")} aria-hidden />
                        <Glyph icon={look.icon} accent={look.accent} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">{cat}</span>
                          <span className={cn("block text-xs", bad ? "text-status-warn" : "text-muted-foreground")}>{list.length} service{list.length === 1 ? "" : "s"}{bad ? ` · ${bad} blocked` : ""}</span>
                        </span>
                      </button>
                    </th>
                    {cols.map((r) => <Cell key={r} list={list} region={r} category={cat} />)}
                  </tr>
                  {isOpen && list.map((s) => (
                    <tr key={s.id} className="text-xs">
                      <td className="py-1 pr-3 pl-[3.25rem]"><span className="block truncate" title={s.id}>{s.title}</span></td>
                      {cols.map((r) => {
                        const x = s.cells.find((c) => c.region === r);
                        return (
                          <td key={r} className="px-1.5 py-1">
                            {x ? <span title={`${s.title} · ${r}: ${KIND[x.kind].label}`} className="flex items-center gap-1.5"><span className={cn("size-3 shrink-0 rounded-[3px]", CELL[x.kind])} /><span className="truncate text-muted-foreground">{KIND[x.kind].short}</span></span> : <span className="text-muted-foreground/50">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Box>
  );
}

// ---- Regions, collectors, ownership, management ----------------------------------------------------------------------

function Regions({ a, c, svc, admin, open }: { a: Account; c: Coverage; svc: Service[]; admin: boolean; open: () => void }) {
  const regional = svc.filter((s) => !s.global && s.kind !== "off");
  return (
    <Box icon={Globe2} accent="network" title="Regions" sub={a.region_mode === "all" ? `All enabled Regions${c.excludedRegions.length ? `, ${c.excludedRegions.length} excluded` : ""}` : "Only the Regions listed"}
      action={admin ? <Button size="sm" variant="ghost" onClick={open}><SlidersHorizontal /> Change</Button> : undefined}>
      <ul className="space-y-2.5">
        {c.regions.map((r, i) => {
          const cells = regional.map((s) => s.cells.find((x) => x.region === r)?.kind ?? "never");
          const ok = cells.filter((k) => k === "ok").length;
          return (
            <li key={r} className="space-y-1">
              <p className="flex items-baseline justify-between gap-2 text-sm"><span className="font-mono">{r}{i === 0 ? <span className="ml-1.5 font-sans text-xs text-muted-foreground">home</span> : null}</span><span className="text-xs text-muted-foreground tabular-nums">{ok}/{cells.length} readable</span></p>
              <PartsBar parts={[{ value: ok, tone: "ok", label: "readable" }, { value: cells.length - ok, tone: "warn", label: "not readable" }]} />
            </li>
          );
        })}
      </ul>
      {c.enabledRegions && a.region_mode === "list" && c.enabledRegions.length > c.regions.length && (
        <p className="mt-3 text-xs text-muted-foreground">{c.enabledRegions.length - c.regions.length} other enabled Region{c.enabledRegions.length - c.regions.length === 1 ? " isn't" : "s aren't"} read: {c.enabledRegions.filter((r) => !c.regions.includes(r)).join(", ")}.</p>
      )}
    </Box>
  );
}

function Collectors({ svc, cols, admin, open }: { svc: Service[]; cols: Collector[]; admin: boolean; open: () => void }) {
  const cats = [...new Set(cols.map((x) => x.categoryLabel))];
  const on = svc.filter((s) => s.kind !== "off").length;
  return (
    <Box icon={SlidersHorizontal} accent="monitoring" title="Collectors" sub={`${on} of ${cols.length} on`} action={admin ? <Button size="sm" variant="ghost" onClick={open}><SlidersHorizontal /> Configure</Button> : undefined}>
      <ul className="space-y-2">
        {cats.map((cat) => {
          const list = svc.filter((s) => s.category === cat);
          const n = list.filter((s) => s.kind !== "off").length;
          const look = lookOf(cat);
          return (
            <li key={cat} className="flex items-center gap-2.5 text-sm">
              <Glyph icon={look.icon} accent={look.accent} size="sm" />
              <span className="min-w-0 flex-1 truncate">{cat}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{n}/{list.length}</span>
            </li>
          );
        })}
      </ul>
    </Box>
  );
}

const OWNERSHIP_WORD = { dedicated: "Dedicated to one customer", shared: "Shared by several customers", internal: "Internal (the provider's own)" } as const;

// what the account is (dedicated, shared, internal) is said once, by an admin; each resource's owner then comes
// from evidence. Only a dedicated account gives its untagged resources to its customer; otherwise they stay unassigned.
function Ownership({ a, open, admin, reload }: { a: Account; open: () => void; admin: boolean; reload: () => void }) {
  const servers = useLoad(() => api.get<Array<{ aws_instance_id: string | null; customer_name: string | null; tags: Record<string, unknown> }>>("/servers").catch(() => []), []);
  const { rows: customers } = usePortfolio();
  const kind = a.ownership ?? "shared";
  const [edit, setEdit] = useState<{ kind: string; ids: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const owners = new Map<string, number>();
  for (const s of servers.data ?? []) {
    if (!s.aws_instance_id) continue;
    const o = String(s.tags?.ownership ?? "").toLowerCase();
    const k = s.customer_name ?? (o === "internal" ? "Internal (OpsX)" : "Shared");
    owners.set(k, (owners.get(k) ?? 0) + 1);
  }
  const problem = !edit ? null : edit.kind === "dedicated" && edit.ids.length !== 1 ? "A dedicated account belongs to exactly one customer." : edit.kind === "internal" && edit.ids.length ? "An internal account serves no customer directly: clear the customers." : null;
  const save = async () => {
    if (!edit || problem) return;
    setBusy(true);
    setErr(null);
    try {
      await api.patch(`/aws/accounts/${a.id}/ownership`, { ownership: edit.kind, customers: edit.ids });
      setEdit(null);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box
      icon={Users}
      accent="customer"
      title="Ownership"
      sub="Whose the resources here are, from evidence only"
      status={<Pill tone={kind === "dedicated" ? "ok" : "info"}>{OWNERSHIP_WORD[kind]}</Pill>}
      action={<div className="flex gap-1">{admin && !edit && <Button size="sm" variant="ghost" onClick={() => setEdit({ kind, ids: a.customers.map((c) => c.id) })}>Change</Button>}<Button size="sm" variant="ghost" onClick={open}>Tag rules</Button></div>}
    >
      <div className="space-y-3 text-sm">
        {!edit ? (
          <div>
            <p className="text-xs text-muted-foreground">{kind === "dedicated" ? "Belongs to" : "Serves"}</p>
            <p className="mt-0.5">
              {a.customers.length ? a.customers.map((c, i) => <Fragment key={c.id}>{i ? ", " : ""}<Link to={`/customers/${c.id}`} className="font-medium hover:underline">{c.name}</Link></Fragment>) : <span className="text-muted-foreground">{kind === "internal" ? "No customer directly" : "No customer linked"}</span>}
            </p>
          </div>
        ) : (
          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 text-xs text-muted-foreground">What this account is</legend>
            {(Object.keys(OWNERSHIP_WORD) as Array<keyof typeof OWNERSHIP_WORD>).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="radio" name={`own-${a.id}`} checked={edit.kind === k} onChange={() => setEdit({ ...edit, kind: k, ids: k === "internal" ? [] : edit.ids })} />
                {OWNERSHIP_WORD[k]}
              </label>
            ))}
            {edit.kind !== "internal" && (
              <div className="max-h-44 space-y-1 overflow-y-auto border-t pt-2">
                <p className="text-xs text-muted-foreground">{edit.kind === "dedicated" ? "Its one customer" : "Customers it serves"}</p>
                {(customers ?? []).map((c) => (
                  <label key={c.id} className="flex items-center gap-2">
                    <input
                      type={edit.kind === "dedicated" ? "radio" : "checkbox"}
                      name={`own-c-${a.id}`}
                      checked={edit.ids.includes(c.id)}
                      onChange={(e) => setEdit({ ...edit, ids: edit.kind === "dedicated" ? [c.id] : e.target.checked ? [...edit.ids, c.id] : edit.ids.filter((x) => x !== c.id) })}
                    />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            )}
            {problem && <p className="text-xs text-status-warn">{problem}</p>}
            <ErrorBlock error={err} what="the change" />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !!problem} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            </div>
          </fieldset>
        )}
        <ol className="space-y-1 text-xs text-muted-foreground">
          <li><span className="text-foreground">1.</span> An approved tag rule claims what it matches.</li>
          <li><span className="text-foreground">2.</span> An OpsX server registered on an instance gives it that server's owner.</li>
          <li><span className="text-foreground">3.</span> {kind === "dedicated" ? "The rest belongs to the account's customer." : kind === "internal" ? "The rest is internal." : "The rest stays unassigned: OpsX doesn't guess."}</li>
        </ol>
        {owners.size > 0 && (
          <ul className="space-y-1 border-t pt-2">
            {[...owners].sort((x, y) => y[1] - x[1]).map(([o, k]) => (
              <li key={o} className="flex justify-between gap-2"><span className="truncate">{o}</span><span className="text-xs text-muted-foreground tabular-nums">{k} server{k === 1 ? "" : "s"}</span></li>
            ))}
          </ul>
        )}
      </div>
    </Box>
  );
}

interface CtlConn { id: string; name: string; account_ref: string; tier: string; enabled: boolean; doctor: { status: string; checks: Array<{ name: string; state: string; detail: string }> } | null; doctor_at: string | null }

function Management({ a, open }: { a: Account; open: (p: Panel) => void }) {
  const settings = useLoad(() => api.get<{ paused: boolean }>("/aws/operations/settings").catch(() => null), []);
  const conns = useLoad(() => api.get<CtlConn[]>("/aws/operations/connections").catch(() => [] as CtlConn[]), []);
  const mine = (conns.data ?? []).filter((c) => c.account_ref === a.id);
  const on = mine.filter((c) => c.enabled);
  const failing = mine.filter((c) => c.doctor && c.doctor.status !== "ok");
  const state: [Tone, string] = settings.data?.paused ? ["warn", "Paused"] : failing.length ? ["bad", "Change role failing"] : on.length ? ["ok", "On"] : ["unk", "Read-only"];
  return (
    <Box icon={PlugZap} accent="compute" title="Management" status={<Pill tone={state[0]}>{state[1]}</Pill>} sub={on.length ? `${on.length} change connection${on.length === 1 ? "" : "s"}: ${on.map((c) => c.tier).join(", ")}` : "OpsX only reads this account"}>
      <div className="space-y-2 text-sm">
        {failing.map((c) => (
          <p key={c.id} className="rounded-lg border border-status-bad/30 bg-status-bad/5 px-3 py-2 text-xs">
            <span className="font-medium text-status-bad">{c.name}</span>: {c.doctor!.checks.find((x) => x.state !== "ok")?.detail ?? c.doctor!.status}
          </p>
        ))}
        <ul className="divide-y rounded-lg border bg-card">
          {[
            ["enable", PlugZap, on.length ? "Management roles" : "Enable management", on.length ? "Check, update or extend what OpsX may change" : "Start, stop and reboot instances from OpsX, with approval"],
            ["management", Building2, "Policies and approvals", "Who may ask for what, who approves, pause everything"],
            ["policy", FileJson, "Read-only IAM policy", "Copy the exact policy to apply"],
            ["connect", Cloud, "Connect another account", "Another AWS account, read-only"],
          ].map(([p, I, t, s]) => {
            const Icon = I as typeof Cpu;
            return (
              <li key={p as string}>
                <button type="button" onClick={() => open(p as Panel)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-accent/50">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm">{t as string}</span><span className="block truncate text-xs text-muted-foreground">{s as string}</span></span>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Box>
  );
}

function PolicyBody({ id }: { id: string }) {
  const p = useLoad(() => api.get<{ document: unknown; lines: Array<{ action: string; scope: string; usedBy: string[] }>; regions: string[] | null }>(`/aws/accounts/${id}/policy`), [id]);
  const [copied, setCopied] = useState(false);
  if (p.error) return <ErrorBlock error={p.error} what="the IAM policy" />;
  if (!p.data) return <LoadingBlock rows={3} />;
  const doc = JSON.stringify(p.data.document, null, 2);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void navigator.clipboard?.writeText(doc).then(() => setCopied(true))}><Copy /> {copied ? "Copied" : "Copy policy JSON"}</Button>
        <span className="text-xs text-muted-foreground">{p.data.lines.length} actions · Describe, List and Get-metadata only{p.data.regions ? ` · limited to ${p.data.regions.join(", ")}` : ""}</span>
      </div>
      <pre className="max-h-[50vh] overflow-auto rounded-lg border bg-background p-3 font-mono text-xs">{doc}</pre>
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-medium">Action</th><th className="py-1 font-medium">Needed for</th></tr></thead>
        <tbody className="divide-y">{p.data.lines.map((l) => <tr key={l.action}><td className="py-1 pr-3 font-mono">{l.action}</td><td className="py-1 text-muted-foreground">{l.usedBy.join(", ")}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

// ---- Scope: Regions and collectors, by category ---------------------------------------------------------------------

function ScopeForm({ a, c, cols, onSaved }: { a: Account; c: Coverage; cols: Collector[]; onSaved: () => void }) {
  const [mode, setMode] = useState(c.regionMode);
  const [regions, setRegions] = useState(a.regions.join(", "));
  const [excluded, setExcluded] = useState<string[]>(c.excludedRegions);
  const [off, setOff] = useState<string[]>(c.collectorsOff);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const toggle = (l: string[], v: string) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const cats = [...new Set(cols.map((x) => x.categoryLabel))];
  const changed = mode !== c.regionMode || regions !== a.regions.join(", ") || excluded.join() !== c.excludedRegions.join() || [...off].sort().join() !== [...c.collectorsOff].sort().join();
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.patch(`/aws/accounts/${a.id}/scope`, { regionMode: mode, regions: regions.split(/[\s,]+/).filter(Boolean), excludedRegions: excluded, collectorsOff: off });
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-6 pb-16">
      <section className="space-y-3">
        <h3 className="font-heading text-base font-medium">Regions</h3>
        <div role="radiogroup" aria-label="Which Regions" className="grid gap-2 sm:grid-cols-2">
          {([["all", "All enabled Regions", "New Regions are read when the account enables them"], ["list", "Only the Regions I list", "Nothing else is read"]] as const).map(([v, t, s]) => (
            <label key={v} className={cn("flex cursor-pointer items-start gap-2.5 rounded-xl border bg-card p-3 transition-colors hover:border-primary/50", mode === v && "border-primary/60 bg-primary/5")}>
              <input type="radio" name="region-mode" className="mt-1 accent-primary" checked={mode === v} onChange={() => setMode(v)} />
              <span><span className="block text-sm font-medium">{t}</span><span className="block text-xs text-muted-foreground">{s}</span></span>
            </label>
          ))}
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">{mode === "all" ? "Home Region" : "Regions, comma separated (the first is home)"}</span>
          <Input value={regions} onChange={(e) => setRegions(e.target.value)} className="h-9 font-mono" />
        </label>
        {mode === "all" && c.enabledRegions && (
          <div>
            <p className="mb-1.5 text-xs text-muted-foreground">Enabled in the account: untick to leave one out</p>
            <div className="flex flex-wrap gap-1.5">
              {c.enabledRegions.map((r) => (
                <label key={r} className={cn("inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 font-mono text-xs", excluded.includes(r) ? "text-muted-foreground line-through" : "bg-card")}>
                  <input type="checkbox" className="accent-primary" checked={!excluded.includes(r)} onChange={() => setExcluded(toggle(excluded, r))} />{r}
                </label>
              ))}
            </div>
          </div>
        )}
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto font-heading text-base font-medium">Collectors <span className="text-sm font-normal text-muted-foreground">· {cols.length - off.length} of {cols.length} on</span></h3>
          <Input type="search" aria-label="Search collectors" placeholder="Search collectors" className="h-8 w-56" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {cats.map((cat) => {
            const all = cols.filter((x) => x.categoryLabel === cat);
            const list = all.filter((x) => !q.trim() || `${x.title} ${x.id} ${x.service}`.toLowerCase().includes(q.trim().toLowerCase()));
            if (!list.length) return null;
            const n = all.filter((x) => !off.includes(x.id)).length;
            const look = lookOf(cat);
            return (
              <fieldset key={cat} className="min-w-0 rounded-xl border bg-card">
                <legend className="sr-only">{cat}</legend>
                <div className="flex items-center gap-2.5 border-b px-3 py-2.5">
                  <Glyph icon={look.icon} accent={look.accent} size="sm" />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{cat}</span><span className="block text-xs text-muted-foreground">{n} of {all.length} on</span></span>
                  <Button size="xs" variant="ghost" onClick={() => setOff(off.filter((id) => !all.some((x) => x.id === id)))} disabled={n === all.length}>All on</Button>
                  <Button size="xs" variant="ghost" onClick={() => setOff([...new Set([...off, ...all.map((x) => x.id)])])} disabled={n === 0}>All off</Button>
                </div>
                <ul className="divide-y">
                  {list.map((x) => {
                    const isOn = !off.includes(x.id);
                    return (
                      <li key={x.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/40" title={`${x.actions.join(", ")}`}>
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-sm", !isOn && "text-muted-foreground")}>{x.title}</span>
                            <span className="block truncate text-[11px] text-muted-foreground">{x.scope === "global" ? "Global" : "Each Region"} · every {x.intervalMin} min</span>
                          </span>
                          <input type="checkbox" role="switch" aria-label={x.title} checked={isOn} onChange={() => setOff(toggle(off, x.id))}
                            className="peer sr-only" />
                          <span aria-hidden className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors duration-(--dur-1) peer-focus-visible:ring-2 peer-focus-visible:ring-ring", isOn ? "bg-primary" : "bg-muted")}>
                            <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform duration-(--dur-1)", isOn && "translate-x-4")} />
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
        </div>
      </section>
      <div className="fixed right-0 bottom-0 flex w-full items-center gap-3 border-t bg-sidebar px-5 py-3 sm:max-w-5xl">
        <ErrorBlock error={err} what="the scope" />
        <span className="mr-auto text-xs text-muted-foreground">{changed ? "Unsaved changes" : "No changes"}</span>
        <Button size="sm" disabled={busy || !changed} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
      </div>
    </div>
  );
}
