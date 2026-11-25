import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useInScope } from "../../scope";
import { useLoad } from "../../ui";
import { PolicyControl } from "../../pages/ServersAccess";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { allowed, WORKSPACES } from "../nav";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, PageHeader, Section, V3Page, ZeroOr } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, type Tone } from "../status";

// Automation Studio (V3). Workflows, runs and approvals, playbooks, servers and access, allowed commands, API
// integrations. Nothing here runs by itself: every run on a server or API goes through an approved rule and, where the
// policy says so, an approval by someone other than the requester. All writes are audited by the API.

export function AutomationFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { pathname } = useLocation();
  const role = useAuth().me?.user.role;
  const items = (WORKSPACES.find((w) => w.id === "automation")?.items ?? []).filter((i) => role && allowed(i, role));
  return (
    <V3Page>
      <PageHeader eyebrow="Automation Studio" title={title} tone={tone} sub={sub} actions={actions} />
      <LinkTabs label="Automation views" tabs={items.map((i) => ({ label: i.label, to: i.to, active: pathname === i.to }))} />
      {children}
    </V3Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Allowed commands: "Which commands may workflows run on servers?" GET /api/command-rules.

interface RuleRow {
  id: string;
  name: string;
  pattern: string;
  description: string;
  os: "linux" | "windows";
  status: "draft" | "approved" | "disabled";
  min_role: string;
  needs_approval: boolean;
  created_by: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
}
const RULE_STATUS: Record<RuleRow["status"], { tone: Tone; word: string }> = {
  approved: { tone: "ok", word: "Approved" },
  draft: { tone: "warn", word: "Waiting for approval" },
  disabled: { tone: "unk", word: "Disabled" },
};

export function AllowedCommandsPage() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const canPropose = lead || me?.role === "engineer";
  const rules = useLoad(() => api.get<RuleRow[]>("/command-rules"));
  const [state, setState] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      rules.reload();
    } catch (e) {
      setError(e);
    }
  };
  const list = rules.data ?? [];
  const shown = state ? list.filter((r) => r.status === state) : list;
  const count = (s: string) => list.filter((r) => r.status === s).length;
  return (
    <AutomationFrame
      title="Allowed commands"
      sub="Which commands may workflows run on servers? A command runs only when it matches an approved rule, without a shell: pipes, redirects, ;, &&, $( ), quotes and wildcards are always refused. A SOC lead or admin who didn't write a rule approves it."
    >
      <ErrorBlock error={rules.error ?? error} what="command rules" />
      {!rules.data && !rules.error && <LoadingBlock rows={5} />}
      {rules.data && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {([["", "Rules", list.length, undefined], ["approved", "Approved", count("approved"), "ok"], ["draft", "Waiting for approval", count("draft"), count("draft") ? "warn" : undefined], ["disabled", "Disabled", count("disabled"), undefined]] as Array<[string, string, number, Tone | undefined]>).map(([k, l, n, t]) => (
              <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)} className={cn("rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", state === k && "ring-2 ring-primary/60")}>
                <Kpi label={l} value={n} tone={t} note={k ? "select to filter" : "select to show all"} />
              </button>
            ))}
          </div>
          <TryCommand />
          {list.length === 0 ? (
            <EmptyNote title="No rule yet">
              Nothing can run on a server until a rule is approved. Start with read-only commands such as <code className="font-mono">uptime</code>, <code className="font-mono">df -h</code> or <code className="font-mono">{"systemctl status <unit>"}</code>.
            </EmptyNote>
          ) : (
            <Section title={state ? RULE_STATUS[state as RuleRow["status"]].word : "All rules"} description={`${shown.length} of ${list.length}`} flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Rule</TableHead>
                    <TableHead>Pattern</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Who may use it</TableHead>
                    <TableHead>Proposed · approved by</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-72 pl-5 whitespace-normal">
                        <span className="font-medium">{r.name}</span>
                        {r.description && <div className="text-xs text-muted-foreground">{r.description}</div>}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <code className="font-mono text-xs break-all">{r.pattern}</code>
                        <span className="text-xs text-muted-foreground"> · {r.os === "linux" ? "Linux" : "Windows"}</span>
                      </TableCell>
                      <TableCell><StatusBadge tone={RULE_STATUS[r.status].tone} label={RULE_STATUS[r.status].word} /></TableCell>
                      <TableCell><div className="legacy"><PolicyControl minRole={r.min_role} needsApproval={r.needs_approval} canEdit={lead} path={`/command-rules/${r.id}/policy`} onDone={rules.reload} /></div></TableCell>
                      <TableCell className="text-sm">{r.created_by_name ?? "—"}{r.approved_by_name ? ` · ${r.approved_by_name}` : ""}</TableCell>
                      <TableCell className="pr-5 text-right">
                        <span className="inline-flex gap-1.5">
                          {lead && r.status === "draft" && (
                            <Button size="sm" variant="outline" disabled={r.created_by === me?.id} title={r.created_by === me?.id ? "Another SOC lead or admin approves your rule" : undefined} onClick={() => act(() => api.post(`/command-rules/${r.id}/approve`))}>
                              Approve
                            </Button>
                          )}
                          {lead && r.status === "approved" && <Button size="sm" variant="outline" onClick={() => act(() => api.post(`/command-rules/${r.id}/disable`))}>Disable</Button>}
                          {canPropose && r.status === "draft" && <Button size="sm" variant="ghost" onClick={() => act(() => api.del(`/command-rules/${r.id}`))}>Delete</Button>}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          )}
          {canPropose && <ProposeRule onDone={rules.reload} />}
        </>
      )}
    </AutomationFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Playbooks: "When something breaks, what does OpsX check, and what did it find?" GET /api/playbooks; dry run
// POST /api/playbooks/:id/dry-run (engineers and up; nothing is saved or changed).

interface PlaybookDef {
  code: string;
  title: string;
  when: string;
  description: string;
  steps: Array<{ guide: string; tool: string; target: string }>;
}
interface PbStep {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  query?: string;
}
interface PbResult {
  title: string;
  steps: PbStep[];
  conclusion: string;
  next?: string[];
  ranAt: string;
}
interface PbData {
  playbooks: Record<string, PlaybookDef>;
  library: Array<{ name: string; locked: boolean }>;
  runs: Array<{ playbook: string; open: number; last_run: string | null }>;
  total: Array<{ playbook: string; n: number }>;
  cases: Array<{ id: string; title: string; playbook: string; customer_id: string | null; customer_name: string | null; closed_at: string | null }>;
  recent: Array<{ id: string; title: string; condition: string; closed_at: string | null; customer_id: string | null; customer_name: string | null; connection_name: string | null; playbook: string; conclusion: string; ran_at: string }>;
}
const STEP_TONE: Record<PbStep["state"], Tone> = { ok: "ok", warn: "warn", fail: "bad", skip: "unk" };

export function PlaybooksPage() {
  const role = useAuth().me?.user.role;
  const canRun = role === "admin" || role === "soc_lead" || role === "engineer";
  const inScope = useInScope();
  const all = useLoad(() => api.get<PbData>("/playbooks"));
  const data = all.data && { ...all.data, cases: all.data.cases.filter((c) => inScope(c.customer_id)), recent: all.data.recent.filter((r) => inScope(r.customer_id)) };
  const [sel, setSel] = useState<string | null>(null);
  const [run, setRun] = useState<{ id: string; issueId: string; result: PbResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<unknown>(null);
  const ids = Object.keys(data?.playbooks ?? {});
  const id = sel ?? ids[0] ?? "";
  const pb = data?.playbooks[id];
  const testCase = data?.cases.find((c) => c.playbook === id);
  const result = run?.id === id ? run.result : null;
  const dryRun = async () => {
    setBusy(true);
    setRunError(null);
    try {
      const r = await api.post<{ issueId: string; result: PbResult }>(`/playbooks/${id}/dry-run`, {});
      setRun({ id, ...r });
    } catch (e) {
      setRunError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AutomationFrame
      title="Playbooks"
      sub="Your troubleshooting guides. OpsX runs each step for you, read-only, and saves the evidence: finding → read-only steps → evidence → hypothesis → you confirm."
    >
      <ErrorBlock error={all.error} what="playbooks" />
      {!data && !all.error && <LoadingBlock rows={6} />}
      {data && ids.length === 0 && <EmptyNote title="No playbook">No playbook is defined in this OpsX.</EmptyNote>}
      {data && pb && (
        <>
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
            <div className="flex flex-col gap-3">
              {ids.map((k) => {
                const p = data.playbooks[k]!;
                const n = data.total.find((t) => t.playbook === k)?.n ?? 0;
                const open = data.runs.find((r) => r.playbook === k)?.open ?? 0;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={k === id}
                    onClick={() => setSel(k)}
                    className={cn("flex flex-col gap-1 rounded-xl border bg-card p-3 text-left transition-[border-color,box-shadow,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md", k === id && "border-primary bg-primary/5")}
                  >
                    <span className="flex items-start justify-between gap-2"><span className="font-medium">{p.title}</span><StatusBadge tone="ok" label="Read-only" /></span>
                    <code className="font-mono text-xs text-muted-foreground">{p.code}</code>
                    <span className="text-xs text-muted-foreground">{p.steps.length} auto-checks · {n} run{n === 1 ? "" : "s"}{open ? ` · ${open} open` : ""}</span>
                  </button>
                );
              })}
              <div className="flex flex-col gap-1 rounded-xl border border-dashed p-3 opacity-70">
                <span className="flex items-start justify-between gap-2"><span className="font-medium">Restart a service</span><StatusBadge tone="unk" label="Action" /></span>
                <code className="font-mono text-xs text-muted-foreground">ACTION · via AWS SSM</code>
                <span className="text-xs text-muted-foreground">later phase · needs an approved change and a security design</span>
              </div>
              <div className="space-y-2 rounded-xl border border-dashed p-3">
                <span className="text-sm font-medium">Approved step library</span>
                <div className="flex flex-wrap gap-1.5">
                  {data.library.map((l) => (
                    <span key={l.name} title={l.locked ? "Locked · needs an approved change" : "Read-only"} className={cn("rounded-md border px-2 py-0.5 text-xs", l.locked && "text-muted-foreground")}>
                      {l.locked ? "🔒 " : ""}{l.name}
                    </span>
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">Read-only building blocks. No free scripts.</span>
              </div>
            </div>
            <Section
              title={pb.title}
              description={pb.description}
              action={canRun && <Button disabled={busy || !testCase} onClick={dryRun} title={testCase ? undefined : "No issue to test on yet"}>{busy ? "Running…" : "Dry run on test case"}</Button>}
            >
              <div className="space-y-4">
                <p className="text-sm">
                  Trigger <code className="font-mono text-xs">{pb.code}</code> · {pb.when.toLowerCase()} · test case:{" "}
                  {testCase ? <Link to={`/issues/${testCase.id}`} className="text-primary hover:underline">{testCase.customer_name ? `${testCase.customer_name} · ` : ""}{testCase.title}</Link> : <span className="text-muted-foreground">none yet; it runs by itself when such an issue opens</span>}
                </p>
                <ErrorBlock error={runError} what="the dry run" />
                <ol className="relative space-y-3 border-l pl-5">
                  {pb.steps.map((st, n) => {
                    const r = result?.steps[n] ?? null;
                    return (
                      <li key={n} className="relative">
                        <span aria-hidden className={cn("absolute top-0.5 -left-[29px] flex size-4 items-center justify-center rounded-full border-2 border-card text-[9px] font-semibold", r ? (STEP_TONE[r.state] === "ok" ? "bg-status-ok" : STEP_TONE[r.state] === "warn" ? "bg-status-warn" : STEP_TONE[r.state] === "bad" ? "bg-status-bad" : "bg-muted-foreground/60") : "bg-muted text-muted-foreground")}>
                          {r ? "" : n + 1}
                        </span>
                        <span className="block text-sm font-medium">{st.guide}</span>
                        <span className="block text-xs text-muted-foreground"><span className="mr-1.5 rounded border px-1.5">{st.tool}</span>{st.target}</span>
                        {r ? (
                          <span className="v3-fade mt-1 block text-sm">
                            {r.detail}
                            {r.query && <code className="mt-1 block font-mono text-xs break-all text-muted-foreground">{r.query}</code>}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">not run yet</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {result && result.steps.length > pb.steps.length && <p className="text-xs text-muted-foreground">Also checked: {result.steps.slice(pb.steps.length).map((s) => s.name).join(", ")}</p>}
                {result && run && (
                  <div className="v3-fade space-y-2 rounded-lg border border-status-info/40 bg-status-info/8 p-3 text-sm">
                    <div className="text-xs font-semibold tracking-wide uppercase">Conclusion · a hypothesis, not a fact</div>
                    <p>{result.conclusion}</p>
                    {result.next?.length ? <p><strong>Next:</strong> {result.next.join(" · ")}</p> : null}
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" asChild><Link to={`/changes/new?issueId=${run.issueId}&title=${encodeURIComponent(pb.title)}`}>Request a change</Link></Button>
                      <Button size="sm" variant="outline" asChild><Link to={`/issues/${run.issueId}`}>Open full evidence</Link></Button>
                    </div>
                    <p className="text-xs text-muted-foreground">Dry run at {when(result.ranAt)}: nothing was saved or changed.</p>
                  </div>
                )}
              </div>
            </Section>
          </div>
          <Section title="Latest investigations" description="Started by OpsX when an issue opened or got worse." flush>
            {data.recent.length === 0 ? (
              <p className="px-5 text-sm text-muted-foreground">None yet; the first one runs when an issue opens.</p>
            ) : (
              <ul className="divide-y border-t">
                {data.recent.map((i) => (
                  <li key={i.id}>
                    <Link to={`/issues/${i.id}`} className="grid grid-cols-1 gap-1 px-5 py-2.5 text-sm transition-colors hover:bg-accent md:grid-cols-[120px_minmax(0,1fr)_minmax(0,1.5fr)_120px] md:items-start md:gap-3">
                      <StatusBadge condition={i.closed_at ? "healthy" : i.condition} label={i.closed_at ? "Recovered" : undefined} />
                      <span className="min-w-0"><span className="font-medium">{i.title}</span><span className="block text-xs text-muted-foreground">{i.customer_name ?? `Shared · ${i.connection_name ?? ""}`}</span></span>
                      <span className="text-muted-foreground">{i.conclusion}</span>
                      <span className="font-mono text-xs text-muted-foreground">{when(i.ran_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </AutomationFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// API integrations: "Which systems can workflows read through an integration package, and what can each operation
// do?" GET /api/integration-packages. Only reads are accepted (ADR-0009).

interface Op {
  key: string;
  title: string;
  description?: string;
  method: string;
  path: string;
  readOnly?: boolean;
  params?: Array<{ name: string; in: string; type: string; required?: boolean }>;
}
interface Pkg {
  id: string;
  key: string;
  version: string;
  name: string;
  status: "draft" | "approved" | "disabled";
  min_role: string;
  needs_approval: boolean;
  manifest: { description?: string; auth: string; basePath?: string; operations: Op[] };
  created_by: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
  created_at: string;
}
const EXAMPLE = `{
  "key": "acme-fw",
  "name": "Acme Firewall",
  "version": "1.0.0",
  "auth": "header",
  "authHeader": "X-API-Key",
  "basePath": "/api/v2",
  "healthPath": "/system/status",
  "operations": [
    { "key": "status", "title": "System status", "method": "GET", "path": "/system/status" },
    { "key": "policy", "title": "One policy", "method": "GET", "path": "/policy/{id}",
      "params": [{ "name": "id", "in": "path", "type": "number", "required": true, "min": 1 }] },
    { "key": "search", "title": "Search logs", "method": "POST", "readOnly": true, "path": "/logs/search",
      "params": [{ "name": "q", "in": "body", "type": "string", "required": true }],
      "body": { "query": "{{q}}", "limit": 100 }, "output": "results" }
  ]
}`;

export function ApiIntegrationsPage() {
  const me = useAuth().me?.user;
  const admin = me?.role === "admin";
  const lead = admin || me?.role === "soc_lead";
  const pkgs = useLoad(() => api.get<Pkg[]>("/integration-packages"));
  const [state, setState] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      pkgs.reload();
    } catch (e) {
      setError(e);
    }
  };
  const list = pkgs.data ?? [];
  const shown = state ? list.filter((p) => p.status === state) : list;
  const count = (s: string) => list.filter((p) => p.status === s).length;
  return (
    <AutomationFrame
      title="API integrations"
      sub="Which systems can workflows read through an integration? A package describes a system's API as data. When a SOC lead or admin who didn't import it approves it, each operation becomes a node. Only reads are accepted."
    >
      <ErrorBlock error={pkgs.error ?? error} what="integration packages" />
      {!pkgs.data && !pkgs.error && <LoadingBlock rows={5} />}
      {pkgs.data && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {([["", "Packages", list.length, undefined], ["approved", "Approved", count("approved"), "ok"], ["draft", "Waiting for approval", count("draft"), count("draft") ? "warn" : undefined], ["disabled", "Disabled", count("disabled"), undefined]] as Array<[string, string, number, Tone | undefined]>).map(([k, l, n, t]) => (
              <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)} className={cn("rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", state === k && "ring-2 ring-primary/60")}>
                <Kpi label={l} value={n} tone={t} note={k ? "select to filter" : "select to show all"} />
              </button>
            ))}
          </div>
          {list.length === 0 && <EmptyNote title="No integration package yet">An admin imports a package (JSON) below. To read an API without a package, use the HTTP request node (GET and HEAD only).</EmptyNote>}
          {shown.map((p) => (
            <Section
              key={p.id}
              title={<span>{p.name} <span className="font-mono text-xs font-normal text-muted-foreground">{p.key} {p.version}</span></span>}
              description={`${p.manifest.description ? `${p.manifest.description} · ` : ""}sign-in ${p.manifest.auth}${p.manifest.basePath ? ` · base ${p.manifest.basePath}` : ""} · imported by ${p.created_by_name ?? "—"}${p.approved_by_name ? ` · approved by ${p.approved_by_name}` : ""}`}
              action={
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={RULE_STATUS[p.status].tone} label={RULE_STATUS[p.status].word} />
                  {lead && p.status !== "approved" && (
                    <Button size="sm" variant="outline" disabled={p.created_by === me?.id} title={p.created_by === me?.id ? "Another SOC lead or admin approves a package you imported" : undefined} onClick={() => act(() => api.post(`/integration-packages/${p.id}/approve`))}>Approve</Button>
                  )}
                  {lead && p.status === "approved" && <Button size="sm" variant="outline" onClick={() => act(() => api.post(`/integration-packages/${p.id}/disable`))}>Disable</Button>}
                  {admin && p.status === "draft" && <Button size="sm" variant="ghost" onClick={() => act(() => api.del(`/integration-packages/${p.id}`))}>Delete</Button>}
                </span>
              }
              flush
            >
              <div className="flex flex-wrap items-center gap-2 px-5 pb-3 text-sm">
                <span className="text-muted-foreground">Who may use it</span>
                <div className="legacy"><PolicyControl minRole={p.min_role} needsApproval={p.needs_approval} canEdit={lead} path={`/integration-packages/${p.id}/policy`} onDone={pkgs.reload} /></div>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Operation</TableHead>
                    <TableHead>Request</TableHead>
                    <TableHead className="pr-5">Parameters</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.manifest.operations.map((o) => (
                    <TableRow key={o.key}>
                      <TableCell className="pl-5 whitespace-normal"><span className="font-medium">{o.title}</span>{o.description && <div className="text-xs text-muted-foreground">{o.description}</div>}</TableCell>
                      <TableCell>
                        <code className="font-mono text-xs">{o.method} {o.path}</code>
                        {o.readOnly && o.method !== "GET" && o.method !== "HEAD" && <div className="text-xs text-muted-foreground">declared read-only by the author</div>}
                      </TableCell>
                      <TableCell className="pr-5 text-sm whitespace-normal">{(o.params ?? []).map((x) => `${x.name}${x.required ? "*" : ""} (${x.type}, ${x.in})`).join(" · ") || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          ))}
          {admin && <ImportPackage onDone={pkgs.reload} />}
        </>
      )}
    </AutomationFrame>
  );
}

function ImportPackage({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [check, setCheck] = useState<{ ok: boolean; problems?: string[]; operations?: Array<{ key: string; method: string; path: string }> } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (save: boolean) => {
    setError(null);
    try {
      if (save) {
        await api.post("/integration-packages", { manifest: text });
        setText("");
        setCheck(null);
        onDone();
      } else setCheck(await api.post("/integration-packages/check", { manifest: text }));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Section
      title="Import a package"
      description="Paste the package JSON and check it first: every problem is listed. Importing saves a draft; another SOC lead or admin approves it."
      action={<Button size="sm" variant="outline" onClick={() => setText(EXAMPLE)}>Show an example</Button>}
    >
      <div className="space-y-3">
        <textarea className="w-full rounded-md border bg-transparent p-3 font-mono text-xs" rows={12} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Package JSON" />
        <div className="flex gap-2">
          <Button variant="outline" disabled={!text.trim()} onClick={() => run(false)}>Check</Button>
          <Button disabled={!check?.ok} onClick={() => run(true)}>Import as draft</Button>
        </div>
        {check && !check.ok && (
          <ul className="space-y-1 text-sm">
            {check.problems!.map((p, i) => <li key={i} className="flex items-start gap-2"><StatusIcon tone="bad" className="mt-0.5" />{p}</li>)}
          </ul>
        )}
        {check?.ok && <p className="flex items-start gap-2 text-sm"><StatusIcon tone="ok" className="mt-0.5" />{check.operations!.length} operation(s), all reads: {check.operations!.map((o) => `${o.method} ${o.path}`).join(" · ")}</p>}
        <ErrorBlock error={error} what="the package" />
      </div>
    </Section>
  );
}

function TryCommand() {
  const [command, setCommand] = useState("");
  const [r, setR] = useState<{ ok: boolean; why?: string; rule?: { name: string; pattern: string } } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setR(await api.post("/command-rules/try", { command }));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Section title="Would this command be allowed?" description="Checks a command against the approved rules. Nothing is run.">
      <form className="flex flex-wrap gap-2" onSubmit={run}>
        <Input className="h-9 min-w-64 flex-1 font-mono" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="journalctl -u nginx -n 200 --no-pager" spellCheck={false} aria-label="Command to check" />
        <Button type="submit" variant="outline" disabled={!command.trim()}>Check</Button>
      </form>
      {r && (
        <p className="v3-fade mt-3 flex items-start gap-2 text-sm">
          <StatusIcon tone={r.ok ? "ok" : "warn"} className="mt-0.5" />
          {r.ok ? <span>Allowed by <strong>{r.rule!.name}</strong> (<code className="font-mono text-xs">{r.rule!.pattern}</code>). Nothing was run.</span> : <span>Not allowed: {r.why}</span>}
        </p>
      )}
      <div className="mt-2"><ErrorBlock error={error} what="the check" /></div>
    </Section>
  );
}

function ProposeRule({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: "", pattern: "", description: "" });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post("/command-rules", { ...f, os: "linux" });
      setF({ name: "", pattern: "", description: "" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Section
      title="Propose a rule"
      description="Plain words match exactly. Placeholders: <unit> one safe word (never starting with -), <lines:1-500> a whole number in a range, <file:/var/log/> a path under a folder. Linux only for now."
    >
      <form className="space-y-3" onSubmit={submit}>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1.5 text-sm"><span className="font-medium">Name</span><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Recent service log" required /></label>
          <label className="grid gap-1.5 text-sm"><span className="font-medium">Pattern</span><Input className="font-mono" value={f.pattern} onChange={(e) => setF({ ...f, pattern: e.target.value })} placeholder="journalctl -u <unit> -n <lines:1-500> --no-pager" spellCheck={false} required /></label>
          <label className="grid gap-1.5 text-sm md:col-span-2"><span className="font-medium">Why it is safe <span className="font-normal text-muted-foreground">· what it reads, that it changes nothing</span></span><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        </div>
        <ErrorBlock error={error} what="the rule" />
        <Button type="submit">Propose</Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Runs & approvals: "What waits for my decision, and what did workflows do outside OpsX?" GET /api/workflow-approvals,
// GET /api/workflow-activity?days=7 (from the audit log). A run pauses at a step that needs approval; a SOC lead or
// admin who didn't start it decides. Undecided requests expire.

interface WfApproval {
  id: string;
  run_id: string;
  run_number: number;
  mode: string;
  workflow_id: string;
  workflow_name: string;
  node_id: string;
  item_label: string | null;
  reason: string;
  request: Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "expired";
  note: string;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  decided_by_name: string | null;
}
interface WfActivity {
  id: number;
  at: string;
  action: "exec.command" | "http.request";
  detail: Record<string, unknown>;
  workflow_name: string | null;
  run_number: number | null;
  mode: string | null;
  started_by_name: string | null;
}
const DECIDED: Record<WfApproval["status"], { tone: Tone; word: string }> = {
  approved: { tone: "ok", word: "Approved" },
  rejected: { tone: "bad", word: "Rejected" },
  expired: { tone: "unk", word: "Expired" },
  pending: { tone: "warn", word: "Waiting" },
};
const leftOf = (iso: string) => {
  const m = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
};

function RequestText({ r }: { r: Record<string, unknown> }) {
  if (r.kind === "command")
    return (
      <span>
        <code className="font-mono text-xs">{String(r.command)}</code> on <strong>{String(r.server)}</strong>
        <span className="text-xs text-muted-foreground"> · rule {String(r.rule)} · {String(r.via)}</span>
      </span>
    );
  if (r.kind === "integration")
    return (
      <span>
        <code className="font-mono text-xs">{String(r.method)} {String(r.path)}</code>
        <span className="text-xs text-muted-foreground"> · {String(r.operation)} ({String(r.package)}) · {String(r.connection)}</span>
        {r.body ? <pre className="mt-1.5 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{JSON.stringify(r.body, null, 2)}</pre> : null}
      </span>
    );
  return <span>{String(r.message ?? "")}</span>;
}

export function RunsApprovalsPage() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const approvals = useLoad(() => api.get<WfApproval[]>("/workflow-approvals"));
  const activity = useLoad(() => api.get<WfActivity[]>("/workflow-activity?days=7"));
  const [note, setNote] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const decide = async (path: string, decision: "approve" | "reject", key: string) => {
    setError(null);
    try {
      await api.post(path, { decision, note: note[key] || undefined });
      approvals.reload();
    } catch (e) {
      setError(e);
    }
  };
  const all = approvals.data ?? [];
  const pending = all.filter((a) => a.status === "pending");
  const byRun = new Map<string, WfApproval[]>();
  for (const a of pending) byRun.set(a.run_id, [...(byRun.get(a.run_id) ?? []), a]);
  const decided = all.filter((a) => a.status !== "pending").slice(0, 30);
  const needle = q.trim().toLowerCase();
  const acts = (activity.data ?? []).filter((a) => (!kind || a.action === kind) && (!needle || `${a.workflow_name ?? ""} ${JSON.stringify(a.detail)}`.toLowerCase().includes(needle)));
  return (
    <AutomationFrame
      title={pending.length ? `${pending.length} step${pending.length === 1 ? "" : "s"} waiting for a decision` : "Runs & approvals"}
      tone={pending.length ? "warn" : undefined}
      sub="What waits for a decision, and what did workflows do outside OpsX? A run pauses where a step needs approval and continues once a SOC lead or admin who didn't start it decides. Undecided requests expire."
    >
      <ErrorBlock error={approvals.error ?? activity.error ?? error} what="approvals and activity" />
      {(!approvals.data || !activity.data) && !approvals.error && !activity.error && <LoadingBlock rows={5} />}
      {approvals.data && (
        <>
          <ZeroOr
            values={[pending.length, decided.length, activity.data ? activity.data.length : null]}
            summary="No approvals waiting or decided recently, and no calls or commands in 7 days (from the audit log)."
          >
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Waiting for a decision" value={pending.length} tone={pending.length ? "warn" : undefined} note={`${byRun.size} run${byRun.size === 1 ? "" : "s"}`} />
            <Kpi label="Approved (recent)" value={decided.filter((a) => a.status === "approved").length} note="the last 30 decisions" />
            <Kpi label="Rejected or expired" value={decided.filter((a) => a.status !== "approved").length} note="the last 30 decisions" />
            <Kpi label="Calls and commands" value={activity.data ? activity.data.length : "—"} note="7 days, from the audit log" />
          </div>
          </ZeroOr>
          <Section title="Waiting for a decision" description={byRun.size ? `${pending.length} step${pending.length === 1 ? "" : "s"} in ${byRun.size} run${byRun.size === 1 ? "" : "s"}` : undefined}>
            {byRun.size === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing waits. Runs that need a person show up here.</p>
            ) : (
              <ul className="space-y-4">
                {[...byRun.entries()].map(([runId, list]) => {
                  const first = list[0]!;
                  const mine = first.requested_by === me?.id;
                  return (
                    <li key={runId} className="rounded-lg border p-4">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <Link to={`/workflows/${first.workflow_id}?run=${runId}`} className="font-medium text-primary hover:underline">
                          {first.workflow_name} · run #{first.run_number}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {first.mode === "test" ? "Test run" : "Run"} started by {first.requested_by_name ?? "—"} · asked {agoText(first.created_at)} · expires in {leftOf(first.expires_at)}
                        </span>
                      </div>
                      <ul className="mt-3 divide-y">
                        {list.map((a) => (
                          <li key={a.id} className="flex items-start gap-3 py-2.5">
                            <StatusBadge tone="warn" label="Waiting" />
                            <div className="min-w-0 flex-1 space-y-1 text-sm">
                              <RequestText r={a.request} />
                              <div className="text-xs text-muted-foreground">step {a.node_id}{a.item_label ? ` · ${a.item_label}` : ""}</div>
                            </div>
                            {lead && !mine && list.length > 1 && (
                              <Button size="sm" variant="outline" onClick={() => decide(`/workflow-approvals/${a.id}/decide`, "approve", a.id)}>Approve</Button>
                            )}
                          </li>
                        ))}
                      </ul>
                      {lead && !mine && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Input className="min-w-60 flex-1" aria-label="Decision note" placeholder="Note (required to reject)" value={note[runId] ?? ""} onChange={(e) => setNote({ ...note, [runId]: e.target.value })} />
                          <Button size="sm" onClick={() => decide(`/workflow-approvals/run/${runId}/decide`, "approve", runId)}>{list.length > 1 ? `Approve all ${list.length}` : "Approve"}</Button>
                          <Button size="sm" variant="outline" onClick={() => decide(`/workflow-approvals/run/${runId}/decide`, "reject", runId)}>{list.length > 1 ? `Reject all ${list.length}` : "Reject"}</Button>
                        </div>
                      )}
                      {mine && <p className="mt-3 text-xs text-muted-foreground">You started this run; another SOC lead or admin decides.</p>}
                      {!lead && !mine && <p className="mt-3 text-xs text-muted-foreground">A SOC lead or admin decides.</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
          {decided.length > 0 && (
            <Section title="Recently decided" description="The last 30 decisions">
              <ul className="divide-y">
                {decided.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 py-2.5">
                    <StatusBadge tone={DECIDED[a.status].tone} label={DECIDED[a.status].word} />
                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                      <RequestText r={a.request} />
                      <div className="text-xs text-muted-foreground">
                        {a.workflow_name} · run #{a.run_number} · {a.decided_by_name ?? (a.status === "expired" ? "nobody decided" : "—")}
                        {a.note ? ` · "${a.note}"` : ""}
                        {a.decided_at ? ` · ${agoText(a.decided_at)}` : ""}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      {activity.data && (
        <Section
          title="What workflows did outside OpsX"
          description="Every command on a server and every API call in the last 7 days, from the audit log"
          action={
            activity.data.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                  <option value="">All kinds</option>
                  <option value="exec.command">Commands</option>
                  <option value="http.request">API calls</option>
                </select>
                <Input className="h-8 w-56" aria-label="Search calls and commands" placeholder="Search calls and commands" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            )
          }
          flush
        >
          {activity.data.length === 0 ? (
            <div className="px-5"><EmptyNote title="No command or API call yet" /></div>
          ) : acts.length === 0 ? (
            <p className="px-5 text-sm text-muted-foreground">Nothing matches this filter.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Through</TableHead>
                  <TableHead className="pr-5">Workflow · run · started by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {acts.map((a) => {
                  const cmd = a.action === "exec.command";
                  const ok = cmd ? Number(a.detail.exitCode) === 0 : Number(a.detail.status) < 400;
                  return (
                    <TableRow key={a.id}>
                      <TableCell className="pl-5 text-sm whitespace-nowrap" title={new Date(a.at).toLocaleString()}>{agoText(a.at)}</TableCell>
                      <TableCell className="max-w-96 whitespace-normal">
                        {cmd ? (
                          <span className="text-sm"><code className="font-mono text-xs break-all">{String(a.detail.command)}</code> on <strong>{String(a.detail.server)}</strong></span>
                        ) : (
                          <code className="font-mono text-xs break-all">{String(a.detail.method)} {String(a.detail.path)}{a.detail.operation ? ` · ${String(a.detail.operation)}` : ""}</code>
                        )}
                      </TableCell>
                      <TableCell><StatusBadge tone={ok ? "ok" : "warn"} label={cmd ? `exit ${String(a.detail.exitCode)}` : `HTTP ${String(a.detail.status)}`} /></TableCell>
                      <TableCell className="text-sm">{String(a.detail.connection ?? "—")}</TableCell>
                      <TableCell className="pr-5 text-sm">{a.workflow_name ? `${a.workflow_name} · #${a.run_number} · ${a.started_by_name ?? "—"}` : "—"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>
      )}
    </AutomationFrame>
  );
}