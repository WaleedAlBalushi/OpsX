import { Fragment, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ReactFlowProvider } from "@xyflow/react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { TopbarOff } from "../../kit";
import { useLoad } from "../../ui";
import { Editor, type ListItem } from "../../pages/WorkflowStudio";
import { MODE_WORD, RUN_WORD, runTone, type Catalog } from "../../pages/WorkflowParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { allowed, WORKSPACES } from "../nav";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, Section, V3Page } from "../page";
import { ago, agoText, StatusBadge, type Tone } from "../status";
import { AutomationFrame } from "./Automation";

// Automation Studio · Workflows (V3). "Which workflows do we have, are they live, and how did they last run?"
// Owner APIs: GET /api/workflows, GET /api/workflows/catalog; create / duplicate (engineer and up), delete (SOC lead,
// admin). The visual editor at /workflows/:id is the existing canvas inside the V3 frame (it holds the build, test,
// publish and run flows); old pages at /classic/workflows and /classic/workflows/:id.

const STATE: Record<ListItem["status"], { tone: Tone; word: string }> = {
  active: { tone: "ok", word: "Active" },
  draft: { tone: "info", word: "Draft" },
  disabled: { tone: "unk", word: "Disabled" },
};

function useRole() {
  const role = useAuth().me?.user.role;
  return { canEdit: role === "admin" || role === "soc_lead" || role === "engineer", canPublish: role === "admin" || role === "soc_lead" };
}

export function WorkflowsPage() {
  const nav = useNavigate();
  const { canEdit, canPublish } = useRole();
  const list = useLoad(() => api.get<ListItem[]>("/workflows"));
  const catalog = useLoad(() => api.get<Catalog>("/workflows/catalog"));
  const [state, setState] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<unknown>(null);
  const items = list.data ?? [];
  const needle = q.trim().toLowerCase();
  const shown = items.filter((w) => (!state || w.status === state) && (!needle || `${w.name} ${w.description} ${w.folder}`.toLowerCase().includes(needle)));
  const folders = [...new Set(shown.map((w) => w.folder || "No folder"))];
  const count = (s: string) => items.filter((w) => w.status === s).length;
  const create = async () => {
    setError(null);
    try {
      const r = await api.post<{ id: string }>("/workflows", { name: "Untitled workflow" });
      nav(`/workflows/${r.id}`);
    } catch (e) {
      setError(e);
    }
  };
  const act = async (w: ListItem, what: "duplicate" | "delete") => {
    setError(null);
    try {
      if (what === "delete") {
        if (!window.confirm(`Delete "${w.name}"? Its runs stay in the history until retention removes them.`)) return;
        await api.del(`/workflows/${w.id}`);
        list.reload();
      } else {
        const r = await api.post<{ id: string }>(`/workflows/${w.id}/duplicate`);
        nav(`/workflows/${r.id}`);
      }
    } catch (e) {
      setError(e);
    }
  };
  const cards: Array<[string, string, number, Tone | undefined]> = [
    ["", "Workflows", items.length, undefined],
    ["active", "Active", count("active"), count("active") ? "ok" : undefined],
    ["draft", "Drafts", count("draft"), undefined],
    ["disabled", "Disabled", count("disabled"), undefined],
  ];
  const byCat = (catalog.data?.nodes ?? []).reduce<Record<string, number>>((a, n) => ({ ...a, [n.category]: (a[n.category] ?? 0) + 1 }), {});
  return (
    <AutomationFrame
      title="Workflows"
      sub="Which workflows do we have, are they live, and how did they last run? A workflow is built from nodes: pick targets, read Splunk, AWS and OpsX evidence, decide with conditions, and record results."
      actions={canEdit && catalog.data?.enabled !== false && <Button size="sm" onClick={create}><Plus /> New workflow</Button>}
    >
      <ErrorBlock error={list.error ?? catalog.error ?? error} what="workflows" />
      {catalog.data && !catalog.data.enabled && (
        <div className="rounded-lg border border-status-bad/40 bg-status-bad/8 px-4 py-3 text-sm">Custom workflows are switched off by an admin. Existing workflows stay listed; none of them runs.</div>
      )}
      {!list.data && !list.error && <LoadingBlock rows={6} />}
      {list.data && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {cards.map(([k, l, n, t]) => (
              <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)} className={cn("rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", state === k && "ring-2 ring-primary/60")}>
                <Kpi label={l} value={n} tone={t} note={k ? "select to filter" : "select to show all"} />
              </button>
            ))}
          </div>
          {items.length === 0 ? (
            <EmptyNote title="No workflow yet" action={canEdit && <Button size="sm" variant="outline" onClick={create}><Plus /> New workflow</Button>}>
              Create one, add nodes on the canvas, then dry run and test it before you publish a version.
            </EmptyNote>
          ) : (
            <Section
              title={state ? STATE[state as ListItem["status"]].word : "All workflows"}
              description={`${shown.length} of ${items.length}`}
              action={<Input className="h-8 w-56" aria-label="Search workflows" placeholder="Search workflows" value={q} onChange={(e) => setQ(e.target.value)} />}
              flush
            >
              {shown.length === 0 ? (
                <p className="px-5 text-sm text-muted-foreground">Nothing matches this filter.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Workflow</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Version · nodes</TableHead>
                      <TableHead>Last run</TableHead>
                      <TableHead className="pr-5 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {folders.map((f) => (
                      <Fragment key={f}>
                        {folders.length > 1 && (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={5} className="bg-muted/40 pl-5 text-xs font-medium tracking-wide text-muted-foreground uppercase">{f}</TableCell>
                          </TableRow>
                        )}
                        {shown
                          .filter((w) => (w.folder || "No folder") === f)
                          .map((w) => (
                            <TableRow key={w.id}>
                              <TableCell className="max-w-96 pl-5 whitespace-normal">
                                <Link to={`/workflows/${w.id}`} className="font-medium text-primary hover:underline">{w.name}</Link>
                                {w.description && <div className="line-clamp-2 text-xs text-muted-foreground">{w.description}</div>}
                              </TableCell>
                              <TableCell><StatusBadge tone={STATE[w.status].tone} label={STATE[w.status].word} /></TableCell>
                              <TableCell className="text-sm">{w.published_version ? `v${w.published_version}` : "not published"} · {w.nodes} node{w.nodes === 1 ? "" : "s"}</TableCell>
                              <TableCell className="text-sm">
                                {w.last_run ? (
                                  <span className="flex flex-wrap items-center gap-2">
                                    <StatusBadge tone={runTone(w.last_run.status)} label={RUN_WORD[w.last_run.status] ?? w.last_run.status} />
                                    <span className="text-xs text-muted-foreground">{MODE_WORD[w.last_run.mode] ?? w.last_run.mode} · {agoText(w.last_run.queued_at)} · {w.runs} run{w.runs === 1 ? "" : "s"}</span>
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">never run</span>
                                )}
                              </TableCell>
                              <TableCell className="pr-5 text-right">
                                <span className="inline-flex gap-1">
                                  {canEdit && <Button size="icon" variant="ghost" className="size-8" title="Duplicate" aria-label={`Duplicate ${w.name}`} onClick={() => act(w, "duplicate")}><Copy /></Button>}
                                  {canPublish && <Button size="icon" variant="ghost" className="size-8" title="Delete" aria-label={`Delete ${w.name}`} onClick={() => act(w, "delete")}><Trash2 /></Button>}
                                </span>
                              </TableCell>
                            </TableRow>
                          ))}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          )}
          {catalog.data && (
            <Section title="What a workflow can do" description={`${catalog.data.nodes.length} node types`}>
              <div className="space-y-4">
                <ul className="flex flex-wrap gap-2">
                  {Object.entries(byCat).map(([c, n]) => (
                    <li key={c} className="rounded-md border px-2.5 py-1 text-sm">{c} <span className="text-muted-foreground">· {n}</span></li>
                  ))}
                </ul>
                <ul className="grid gap-3 text-sm md:grid-cols-3">
                  <li className="space-y-1"><StatusBadge tone="ok" label="Diagnostic" /><p className="text-muted-foreground">Reads systems through their existing OpsX connection: Splunk searches (checked by Splunk's own parser), AWS, health reports.</p></li>
                  <li className="space-y-1"><StatusBadge tone="info" label="Internal" /><p className="text-muted-foreground">Acts only inside OpsX: findings, results, notifications on configured channels.</p></li>
                  <li className="space-y-1"><StatusBadge tone="unk" label="Change" /><p className="text-muted-foreground">Changing customer systems is switched off (ADR-0009).</p></li>
                </ul>
              </div>
            </Section>
          )}
        </>
      )}
    </AutomationFrame>
  );
}

// The visual editor: breadcrumb and Automation tabs in V3, the existing canvas, inspector and run panels inside.
export function WorkflowEditorPage() {
  const { id } = useParams();
  const role = useAuth().me?.user.role;
  const list = useLoad(() => api.get<ListItem[]>("/workflows"));
  const catalog = useLoad(() => api.get<Catalog>("/workflows/catalog"));
  const tabs = (WORKSPACES.find((w) => w.id === "automation")?.items ?? []).filter((i) => role && allowed(i, role));
  const name = list.data?.find((w) => w.id === id)?.name ?? "Workflow";
  return (
    <V3Page>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground">
        <Link to="/workflows" className="hover:text-foreground">Automation Studio</Link>
        <span aria-hidden>›</span>
        <Link to="/workflows" className="hover:text-foreground">Workflows</Link>
        <span aria-hidden>›</span>
        <span className="text-foreground">{name}</span>
      </nav>
      <LinkTabs label="Automation views" tabs={tabs.map((t) => ({ label: t.label, to: t.to, active: t.to === "/workflows" }))} />
      <ErrorBlock error={catalog.error} what="the node catalog" />
      {!catalog.data && !catalog.error && <LoadingBlock rows={8} />}
      {catalog.data && id && (
        <div className="legacy v3-wf">
          <TopbarOff.Provider value={true}>
            <div className="wf-studio">
              <ReactFlowProvider>
                <Editor key={id} id={id} catalog={catalog.data} onSaved={list.reload} />
              </ReactFlowProvider>
            </div>
          </TopbarOff.Provider>
        </div>
      )}
    </V3Page>
  );
}
