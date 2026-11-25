import "@xyflow/react/dist/style.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import {
  Copy,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  FlaskConical,
  ScanSearch,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { STUDIO_TABS } from "./ServersAccess";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { Tag } from "../console/deck";
import {
  CLASS_WORD,
  MODE_WORD,
  NodeView,
  RunDialog,
  RunsPanel,
  RUN_WORD,
  runTone,
  TargetEditor,
  type Catalog,
  type CatalogNode,
  entryId,
  metaOf,
  type Definition,
  type Param,
  type RFNode,
  type RunDetail,
  type Step,
  type WfNode,
} from "./WorkflowParts";

// Workflow Studio: build a workflow visually, choose its targets, save, test and run it, and read the real results.
// Owner APIs: /api/workflows, /api/workflows/catalog, /api/workflow-runs. Design: docs/WORKFLOW_STUDIO_DESIGN.md.

export interface ListItem {
  id: string;
  name: string;
  description: string;
  folder: string;
  status: "draft" | "active" | "disabled";
  published_version: number | null;
  updated_at: string;
  nodes: number;
  target_mode: string | null;
  target_type: string | null;
  runs: number;
  last_run: {
    id: string;
    number: number;
    status: string;
    mode: string;
    queued_at: string;
  } | null;
}
interface Workflow {
  id: string;
  name: string;
  description: string;
  folder: string;
  status: "draft" | "active" | "disabled";
  draft: Definition;
  published_version: number | null;
  updated_at: string;
  updated_by_name: string | null;
  problems: Array<{ node?: string; message: string }>;
  versions: Array<{
    version: number;
    note: string;
    published_at: string;
    published_by: string | null;
  }>;
}

const STATUS_WORD = {
  draft: "Draft",
  active: "Active",
  disabled: "Disabled",
} as const;
const statusTone = (s: string) =>
  s === "active" ? "ok" : s === "disabled" ? "unk" : "info";
const nodeTypes = { wf: NodeView };

function useRole() {
  const role = useAuth().me?.user.role;
  return {
    canEdit: role === "admin" || role === "soc_lead" || role === "engineer",
    canPublish: role === "admin" || role === "soc_lead",
    admin: role === "admin",
  };
}

export function WorkflowStudio() {
  const { id } = useParams();
  const list = useLoad(() => api.get<ListItem[]>("/workflows"));
  const catalog = useLoad(() => api.get<Catalog>("/workflows/catalog"));
  return (
    <>
      <Topbar
        tabs={STUDIO_TABS("workflows")}
        crumbs={[
          "Workflow Studio",
          ...(id
            ? [list.data?.find((w) => w.id === id)?.name ?? "Workflow"]
            : []),
        ]}
      />
      <ErrorNote error={list.error ?? catalog.error} />
      {(!list.data || !catalog.data) && !list.error && <Loading />}
      {list.data && catalog.data && (
        <div className="wf-studio">
          <Library
            items={list.data}
            reload={list.reload}
            activeId={id ?? null}
          />
          {id ? (
            <ReactFlowProvider>
              <Editor
                key={id}
                id={id}
                catalog={catalog.data}
                onSaved={list.reload}
              />
            </ReactFlowProvider>
          ) : (
            <Welcome count={list.data.length} catalog={catalog.data} />
          )}
        </div>
      )}
    </>
  );
}

function Welcome({ count, catalog }: { count: number; catalog: Catalog }) {
  const byCat = catalog.nodes.reduce<Record<string, number>>(
    (a, n) => ({ ...a, [n.category]: (a[n.category] ?? 0) + 1 }),
    {},
  );
  return (
    <section className="wf-welcome">
      <h1>Workflow Studio</h1>
      <p className="dk-sentence">
        Build your own workflows from nodes: pick targets, read Splunk, AWS and
        OpsX evidence, decide with conditions, and record results.
        {count
          ? " Open a workflow on the left, or create a new one."
          : " Create your first workflow on the left."}
      </p>
      <div className="dk-tiles">
        {Object.entries(byCat).map(([c, n]) => (
          <span key={c} className="dk-tile">
            {c}
            <b>
              {n} node{n === 1 ? "" : "s"}
            </b>
          </span>
        ))}
      </div>
      <ul className="dk-lines">
        <li>
          <Tag tone="ok">Diagnostic</Tag>
          <span>
            Reads systems through their existing OpsX connection: Splunk
            searches (checked by Splunk's own parser), AWS, health reports.
          </span>
        </li>
        <li>
          <Tag tone="info">Internal</Tag>
          <span>
            Acts only inside OpsX: findings, results, notifications on
            configured channels.
          </span>
        </li>
        <li>
          <Tag tone="unk">Change</Tag>
          <span>Changing customer systems is switched off (ADR-0009).</span>
        </li>
      </ul>
      {!catalog.enabled && (
        <p className="dk-note" style={{ color: "var(--bad)" }}>
          Custom workflows are switched off by an admin.
        </p>
      )}
    </section>
  );
}

function Library({
  items,
  reload,
  activeId,
}: {
  items: ListItem[];
  reload: () => void;
  activeId: string | null;
}) {
  const nav = useNavigate();
  const { canEdit, canPublish } = useRole();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("all");
  const [err, setErr] = useState<unknown>(null);
  const shown = items
    .filter((w) => status === "all" || w.status === status)
    .filter(
      (w) =>
        !text ||
        `${w.name} ${w.description} ${w.folder}`
          .toLowerCase()
          .includes(text.toLowerCase()),
    );
  const folders = [...new Set(shown.map((w) => w.folder || "No folder"))];
  const create = async () => {
    try {
      const r = await api.post<{ id: string }>("/workflows", {
        name: "Untitled workflow",
      });
      reload();
      nav(`/workflows/${r.id}`);
    } catch (e) {
      setErr(e);
    }
  };
  const act = async (w: ListItem, what: "duplicate" | "delete") => {
    setErr(null);
    try {
      if (what === "delete") {
        if (
          !window.confirm(
            `Delete "${w.name}"? Its runs stay in the history until retention removes them.`,
          )
        )
          return;
        await api.del(`/workflows/${w.id}`);
        if (activeId === w.id) nav("/workflows");
      } else {
        const r = await api.post<{ id: string }>(
          `/workflows/${w.id}/duplicate`,
        );
        nav(`/workflows/${r.id}`);
      }
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <aside className="wf-lib">
      <div className="wf-lib-head">
        <strong>Workflows</strong>
        {canEdit && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={create}
          >
            <Plus size={14} /> Create
          </button>
        )}
      </div>
      <label className="wf-search">
        <Search size={14} aria-hidden="true" />
        <input
          aria-label="Search workflows"
          placeholder="Search"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <span className="dk-toggle" role="group" aria-label="Status">
        {(["all", "active", "draft", "disabled"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            onClick={() => setStatus(s)}
          >
            {s === "all" ? "All" : STATUS_WORD[s]}
          </button>
        ))}
      </span>
      <ErrorNote error={err} />
      {folders.map((f) => (
        <div key={f} className="wf-folder">
          <span className="dk-label">{f}</span>
          {shown
            .filter((w) => (w.folder || "No folder") === f)
            .map((w) => (
              <div
                key={w.id}
                className={`wf-item${activeId === w.id ? " on" : ""}`}
              >
                <button
                  type="button"
                  className="wf-item-main"
                  onClick={() => nav(`/workflows/${w.id}`)}
                >
                  <span className="wf-item-top">
                    <strong>{w.name}</strong>
                    <Tag tone={statusTone(w.status)}>
                      {STATUS_WORD[w.status]}
                    </Tag>
                  </span>
                  {w.description && (
                    <span className="dk-note wf-clamp">{w.description}</span>
                  )}
                  <span className="dk-note">
                    {w.published_version
                      ? `v${w.published_version}`
                      : "not published"}{" "}
                    · {w.nodes} nodes · {w.runs} run{w.runs === 1 ? "" : "s"}
                  </span>
                  {w.last_run && (
                    <span className="wf-item-last">
                      <Tag tone={runTone(w.last_run.status)}>
                        {RUN_WORD[w.last_run.status] ?? w.last_run.status}
                      </Tag>
                      <span className="dk-note">
                        {MODE_WORD[w.last_run.mode]}{" "}
                        {sinceAgo(w.last_run.queued_at)}
                      </span>
                    </span>
                  )}
                </button>
                <span className="wf-item-act">
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Duplicate"
                      aria-label={`Duplicate ${w.name}`}
                      onClick={() => act(w, "duplicate")}
                    >
                      <Copy size={13} />
                    </button>
                  )}
                  {canPublish && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Delete"
                      aria-label={`Delete ${w.name}`}
                      onClick={() => act(w, "delete")}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </span>
              </div>
            ))}
        </div>
      ))}
      {items.length === 0 && <p className="dk-note">No workflow yet.</p>}
    </aside>
  );
}

// Layered layout: column = longest path from the trigger, row = order within the column. Used for nodes without a
// saved position and by "Tidy layout".
function layered(
  def: Pick<Definition, "nodes" | "edges">,
): Record<string, [number, number]> {
  const level = new Map<string, number>(def.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < def.nodes.length; pass++)
    for (const e of def.edges)
      if ((level.get(e.to) ?? 0) < (level.get(e.from) ?? 0) + 1)
        level.set(e.to, (level.get(e.from) ?? 0) + 1);
  const cols = new Map<number, string[]>();
  for (const n of def.nodes)
    cols.set(level.get(n.id) ?? 0, [
      ...(cols.get(level.get(n.id) ?? 0) ?? []),
      n.id,
    ]);
  const out: Record<string, [number, number]> = {};
  for (const [c, ids] of cols)
    ids.forEach(
      (id, i) =>
        (out[id] = [80 + c * 280, 260 + (i - (ids.length - 1) / 2) * 150]),
    );
  return out;
}

function toFlow(def: Definition, catalog: Catalog) {
  const auto = layered(def);
  const nodes: RFNode[] = def.nodes.map((n, i) => ({
    id: n.id,
    type: "wf",
    position: def.layout?.[n.id]
      ? { x: def.layout[n.id]![0], y: def.layout[n.id]![1] }
      : { x: auto[n.id]?.[0] ?? 60 + i * 250, y: auto[n.id]?.[1] ?? 160 },
    data: { node: n, meta: metaOf(catalog, n) },
  }));
  const edges: Edge[] = def.edges.map((e, i) => ({
    id: `e${i}-${e.from}-${e.port ?? "out"}-${e.to}`,
    source: e.from,
    target: e.to,
    sourceHandle: e.port ?? "out",
    label: e.port && e.port !== "out" ? e.port : undefined,
    markerEnd: { type: MarkerType.ArrowClosed },
    className: e.port ? `p-${e.port}` : undefined,
  }));
  return { nodes, edges };
}

export function Editor({
  id,
  catalog,
  onSaved,
}: {
  id: string;
  catalog: Catalog;
  onSaved: () => void;
}) {
  const { canEdit, canPublish } = useRole();
  const [params, setParams] = useSearchParams();
  const {
    data: wf,
    error,
    reload,
  } = useLoad(() => api.get<Workflow>(`/workflows/${id}`), [id]);
  const [nodes, setNodes, onNodesChange] = useNodesState<RFNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [meta, setMeta] = useState({ name: "", description: "", folder: "" });
  const [wfParams, setWfParams] = useState<Param[]>([]);
  const [targets, setTargets] = useState<Definition["targets"]>({
    mode: "none",
  });
  const [dirty, setDirty] = useState(false);
  const [problems, setProblems] = useState<Workflow["problems"]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [dialog, setDialog] = useState<"dry_run" | "test" | "run" | null>(null);
  const [runId, setRunId] = useState<string | null>(params.get("run"));
  const [runTarget, setRunTarget] = useState<string | null>(null);
  const [runsOpen, setRunsOpen] = useState(!!params.get("run"));
  const [reloadKey, setReloadKey] = useState(0);
  const [paletteText, setPaletteText] = useState("");
  const [palette, setPalette] = useState(false);
  const rf = useReactFlow();
  const wrap = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (!wf) return;
    const f = toFlow(wf.draft, catalog);
    setNodes(f.nodes);
    setEdges(f.edges);
    setMeta({ name: wf.name, description: wf.description, folder: wf.folder });
    setWfParams(wf.draft.params ?? []);
    setTargets(wf.draft.targets ?? { mode: "none" });
    setProblems(wf.problems);
    setDirty(false);
    loaded.current = true;
    setTimeout(() => rf.fitView({ padding: 0.15, maxZoom: 1 }), 50);
  }, [wf]);

  // The selected run's steps for one target, drawn on the nodes.
  const run = useLoad(
    () =>
      runId
        ? api.get<RunDetail>(`/workflow-runs/${runId}`)
        : Promise.resolve(null),
    [runId, reloadKey],
  );
  useEffect(() => {
    if (!run.data || !["queued", "running"].includes(run.data.status)) return;
    const t = setInterval(() => run.reload(), 2000);
    return () => clearInterval(t);
  }, [run.data?.status]);
  const overlay = useMemo(() => {
    const d = run.data;
    if (!d) return null;
    const key = runTarget ?? d.steps[0]?.target_key ?? "";
    const mine = d.steps.filter((s) => s.target_key === key);
    const m = new Map<string, NonNullable<RFNode["data"]["run"]>>(
      mine
        .filter((s) => !s.item_key)
        .map((s) => [
          s.node_id,
          { status: s.status, port: s.port, error: s.error },
        ]),
    );
    // A step inside a For each ran once per item: show how many items failed, and every port that was used.
    const byNode = new Map<string, Step[]>();
    for (const s of mine.filter((x) => x.item_key))
      byNode.set(s.node_id, [...(byNode.get(s.node_id) ?? []), s]);
    for (const [id, list] of byNode) {
      const failed = list.filter((s) => s.status === "failed").length;
      const ran = list.filter((s) => s.status === "ok").length;
      m.set(id, {
        status: list.some((s) => s.status === "running")
          ? "running"
          : failed
            ? "failed"
            : ran
              ? "ok"
              : "skipped",
        port:
          new Set(list.map((s) => s.port ?? "out")).size > 1
            ? "*"
            : (list[0]?.port ?? null),
        error: failed ? `${failed} of ${list.length} items failed` : null,
        note: `${list.length} item${list.length === 1 ? "" : "s"}`,
      });
    }
    return m;
  }, [run.data, runTarget]);
  const problemByNode = useMemo(
    () =>
      new Map(problems.filter((p) => p.node).map((p) => [p.node!, p.message])),
    [problems],
  );
  const shownNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: {
          ...n.data,
          run: overlay?.get(n.id) ?? null,
          problem: problemByNode.get(n.id) ?? null,
        },
      })),
    [nodes, overlay, problemByNode],
  );
  const shownEdges = useMemo(
    () =>
      edges.map((e) => {
        const s = overlay?.get(e.source);
        const live =
          s &&
          s.status === "ok" &&
          (s.port === "*" || (e.sourceHandle ?? "out") === (s.port ?? "out"));
        return {
          ...e,
          animated: !!live && run.data?.status === "running",
          className: `${e.className ?? ""}${overlay ? (live ? " live" : " idle") : ""}`,
        };
      }),
    [edges, overlay, run.data?.status],
  );

  const definition = (): Definition => ({
    schema: 1,
    params: wfParams,
    targets,
    nodes: nodes.map((n) => ({ ...n.data.node, id: n.id })),
    edges: edges.map((e) => ({
      from: e.source,
      to: e.target,
      ...(e.sourceHandle && e.sourceHandle !== "out"
        ? { port: e.sourceHandle }
        : {}),
    })),
    layout: Object.fromEntries(
      nodes.map((n) => [
        n.id,
        [Math.round(n.position.x), Math.round(n.position.y)] as [
          number,
          number,
        ],
      ]),
    ),
  });

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.put<{ problems: Workflow["problems"] }>(
        `/workflows/${id}`,
        { ...meta, definition: definition() },
      );
      setProblems(r.problems);
      setDirty(false);
      onSaved();
      return true;
    } catch (e) {
      setErr(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const publish = async () => {
    if (dirty && !(await save())) return;
    const note =
      window.prompt("Publish a new version. Note (optional):", "") ?? null;
    if (note === null) return;
    setErr(null);
    try {
      await api.post(`/workflows/${id}/publish`, { note });
      reload();
      onSaved();
    } catch (e) {
      setErr(e);
    }
  };
  const openRun = async (mode: "dry_run" | "test" | "run") => {
    if (dirty && mode !== "run" && !(await save())) return;
    setDialog(mode);
  };

  const markDirty = () => loaded.current && setDirty(true);
  const onConnect = useCallback((c: Connection) => {
    setEdges((es) =>
      addEdge(
        {
          ...c,
          markerEnd: { type: MarkerType.ArrowClosed },
          label:
            c.sourceHandle && c.sourceHandle !== "out"
              ? c.sourceHandle
              : undefined,
          className: c.sourceHandle ? `p-${c.sourceHandle}` : undefined,
        },
        es,
      ),
    );
    markDirty();
  }, []);
  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (c.source === c.target) return false;
      const t = nodes.find((n) => n.id === c.target);
      return t?.data.meta?.class !== "trigger";
    },
    [nodes],
  );

  const add = (m: CatalogNode, at?: { x: number; y: number }) => {
    const base =
      (m.preset?.operation ?? m.type.split(".").pop()!).replace(
        /[^A-Za-z0-9]/g,
        "",
      ) || "node";
    let nid = base;
    for (let i = 2; nodes.some((n) => n.id === nid); i++) nid = `${base}${i}`;
    const box = wrap.current?.getBoundingClientRect();
    // Next to the selected node, else right of the rightmost one, else the middle of the view.
    const anchor =
      nodes.find((n) => n.id === sel) ??
      [...nodes].sort((a, b) => b.position.x - a.position.x)[0];
    const pos =
      at ??
      (anchor
        ? {
            x: anchor.position.x + 280,
            y:
              anchor.position.y +
              (nodes.some(
                (n) =>
                  Math.abs(n.position.x - anchor.position.x - 280) < 40 &&
                  Math.abs(n.position.y - anchor.position.y) < 60,
              )
                ? 150
                : 0),
          }
        : rf.screenToFlowPosition({
            x: (box?.left ?? 0) + (box?.width ?? 800) / 2,
            y: (box?.top ?? 0) + (box?.height ?? 500) / 2,
          }));
    const config = {
      ...Object.fromEntries(
        m.fields
          .filter((f) => f.default !== undefined)
          .map((f) => [f.key, f.default]),
      ),
      ...(m.preset ?? {}),
    };
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      {
        id: nid,
        type: "wf",
        position: pos,
        selected: true,
        data: { node: { id: nid, type: m.key, config }, meta: m },
      },
    ]);
    setSel(nid);
    setPalette(false);
    markDirty();
  };
  const tidy = () => {
    const pos = layered({
      nodes: nodes.map((n) => n.data.node),
      edges: edges.map((e) => ({ from: e.source, to: e.target })),
    });
    setNodes((ns) =>
      ns.map((n) =>
        pos[n.id]
          ? { ...n, position: { x: pos[n.id]![0], y: pos[n.id]![1] } }
          : n,
      ),
    );
    markDirty();
    setTimeout(() => rf.fitView({ padding: 0.15, maxZoom: 1 }), 50);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const key = e.dataTransfer.getData("application/opsx-node");
    const m = catalog.nodes.find((n) => entryId(n) === key);
    if (m) add(m, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };
  const updateNode = (nid: string, patch: Partial<WfNode>) => {
    setNodes((ns) =>
      ns.map((n) =>
        n.id === nid
          ? { ...n, data: { ...n.data, node: { ...n.data.node, ...patch } } }
          : n,
      ),
    );
    markDirty();
  };

  if (error) return <ErrorNote error={error} />;
  if (!wf) return <Loading />;
  const selected = nodes.find((n) => n.id === sel) ?? null;
  const categories = [...new Set(catalog.nodes.map((n) => n.category))];
  return (
    <>
      <div className="wf-main">
        <div className="wf-bar">
          <span className="wf-bar-title">
            <strong>{meta.name}</strong>
            <Tag tone={statusTone(wf.status)}>{STATUS_WORD[wf.status]}</Tag>
            <span className="dk-note">
              {wf.published_version
                ? `published v${wf.published_version}`
                : "never published"}
              {dirty
                ? " · unsaved changes"
                : ` · saved ${sinceAgo(wf.updated_at)}`}
            </span>
            {problems.length > 0 && (
              <Tag tone="warn">
                {problems.length} problem{problems.length === 1 ? "" : "s"}
              </Tag>
            )}
          </span>
          <span className="wf-bar-act">
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || !dirty}
                onClick={save}
              >
                <Save size={14} /> Save
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openRun("dry_run")}
              >
                <ScanSearch size={14} /> Dry run
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openRun("test")}
              >
                <FlaskConical size={14} /> Test run
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!wf.published_version || wf.status !== "active"}
                title={
                  wf.published_version ? undefined : "Publish a version first"
                }
                onClick={() => openRun("run")}
              >
                <Play size={14} /> Run now
              </button>
            )}
            {canPublish && (
              <button type="button" className="btn btn-sm" onClick={publish}>
                <Upload size={14} /> Publish
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={runsOpen}
              onClick={() => setRunsOpen(!runsOpen)}
            >
              Runs
            </button>
          </span>
        </div>
        <ErrorNote error={err} />
        <div
          className="wf-canvas"
          ref={wrap}
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={shownNodes}
            edges={shownEdges}
            nodeTypes={nodeTypes}
            onNodesChange={(c) => {
              onNodesChange(c);
              if (c.some((x) => x.type === "position" || x.type === "remove"))
                markDirty();
              const s = c.find((x) => x.type === "select" && x.selected);
              if (s && "id" in s) setSel(s.id);
            }}
            onEdgesChange={(c) => {
              onEdgesChange(c);
              if (c.some((x) => x.type === "remove")) markDirty();
            }}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onPaneClick={() => setSel(null)}
            nodesDraggable={canEdit}
            nodesConnectable={canEdit}
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            fitView
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeStrokeWidth={2}
              style={{ width: 150, height: 96 }}
            />
          </ReactFlow>
          {canEdit && (
            <div className="wf-canvas-tools">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                aria-expanded={palette}
                onClick={() => setPalette(!palette)}
              >
                <Plus size={14} /> Add node
              </button>
              <button type="button" className="btn btn-sm" onClick={tidy}>
                Tidy layout
              </button>
            </div>
          )}
          {canEdit && palette && (
            <div className="wf-palette">
              <label className="wf-search">
                <Search size={13} aria-hidden="true" />
                <input
                  aria-label="Find a node"
                  placeholder="Add a node…"
                  value={paletteText}
                  onChange={(e) => setPaletteText(e.target.value)}
                />
              </label>
              {categories.map((c) => {
                const list = catalog.nodes.filter(
                  (n) =>
                    n.category === c &&
                    n.class !== "trigger" &&
                    (!paletteText ||
                      `${n.title} ${n.description}`
                        .toLowerCase()
                        .includes(paletteText.toLowerCase())),
                );
                if (!list.length) return null;
                return (
                  <div key={c}>
                    <span className="dk-label">{c}</span>
                    {list.map((n) => (
                      <button
                        key={entryId(n)}
                        type="button"
                        draggable
                        className={`wf-pal c-${n.class}`}
                        title={n.description}
                        onDragStart={(e) =>
                          e.dataTransfer.setData(
                            "application/opsx-node",
                            entryId(n),
                          )
                        }
                        onClick={() => add(n)}
                      >
                        <span>{n.title}</span>
                        <span className={`wf-class c-${n.class}`}>
                          {CLASS_WORD[n.class]}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {runsOpen && (
          <RunsPanel
            workflowId={id}
            runId={runId}
            onRun={(r) => {
              setRunId(r);
              setParams(r ? { run: r } : {}, { replace: true });
            }}
            target={runTarget}
            onTarget={setRunTarget}
            reloadKey={reloadKey}
          />
        )}
      </div>
      <aside className="wf-inspector">
        {selected ? (
          <NodeInspector
            key={selected.id}
            node={selected.data.node}
            meta={selected.data.meta}
            catalog={catalog}
            canEdit={canEdit}
            targetType={targets.mode === "none" ? null : targets.type}
            onChange={(p) => updateNode(selected.id, p)}
            onDelete={() => {
              setNodes((ns) => ns.filter((n) => n.id !== selected.id));
              setEdges((es) =>
                es.filter(
                  (e) => e.source !== selected.id && e.target !== selected.id,
                ),
              );
              setSel(null);
              markDirty();
            }}
            problem={problemByNode.get(selected.id) ?? null}
            step={
              run.data?.steps.find(
                (s) =>
                  s.node_id === selected.id &&
                  !s.item_key &&
                  s.target_key ===
                    (runTarget ?? run.data?.steps[0]?.target_key ?? ""),
              ) ?? null
            }
          />
        ) : (
          <WorkflowInspector
            wf={wf}
            meta={meta}
            onMeta={(m) => {
              setMeta(m);
              markDirty();
            }}
            params={wfParams}
            onParams={(p) => {
              setWfParams(p);
              markDirty();
            }}
            targets={targets}
            onTargets={(t) => {
              setTargets(t);
              markDirty();
            }}
            catalog={catalog}
            canEdit={canEdit}
            canPublish={canPublish}
            problems={problems.filter((p) => !p.node)}
            allProblems={problems}
            reload={() => {
              reload();
              onSaved();
            }}
          />
        )}
      </aside>
      {dialog && (
        <RunDialog
          mode={dialog}
          def={definition()}
          catalog={catalog}
          workflowId={id}
          onClose={() => setDialog(null)}
          onStarted={(rid) => {
            setDialog(null);
            setRunId(rid);
            setRunTarget(null);
            setRunsOpen(true);
            setReloadKey((k) => k + 1);
            setParams({ run: rid }, { replace: true });
            onSaved();
          }}
        />
      )}
    </>
  );
}

function FieldInput({
  f,
  value,
  onChange,
  catalog,
  disabled,
}: {
  f: CatalogNode["fields"][number];
  value: unknown;
  onChange: (v: unknown) => void;
  catalog: Catalog;
  disabled: boolean;
}) {
  const v = value ?? "";
  if (f.kind === "select")
    return (
      <select
        disabled={disabled}
        value={String(v)}
        onChange={(e) => onChange(e.target.value)}
      >
        {(f.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  if (f.kind === "connection") {
    const list = catalog.connections.filter((c) =>
      f.connectionKind === "exec"
        ? c.kind === "ssh" || c.kind === "aws_ssm"
        : c.kind === f.connectionKind,
    );
    return (
      <select
        disabled={disabled}
        value={String(v || (f.default ?? ""))}
        onChange={(e) => onChange(e.target.value)}
      >
        {f.default === "auto" && (
          <option value="auto">Auto: the target's own</option>
        )}
        {f.default !== "auto" && <option value="">Choose…</option>}
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.status && c.status !== "ok" ? ` (${c.status})` : ""}
          </option>
        ))}
      </select>
    );
  }
  if (
    f.kind === "textarea" ||
    f.kind === "spl" ||
    f.kind === "jsonata" ||
    f.kind === "code"
  )
    return (
      <textarea
        disabled={disabled}
        className={f.kind === "textarea" ? undefined : "mono"}
        rows={f.kind === "textarea" ? 4 : f.kind === "code" ? 12 : 6}
        spellCheck={false}
        value={String(v)}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  if (f.kind === "number")
    return (
      <input
        disabled={disabled}
        type="number"
        min={f.min}
        max={f.max}
        value={String(v)}
        onChange={(e) =>
          onChange(e.target.value === "" ? "" : Number(e.target.value))
        }
      />
    );
  if (f.kind === "boolean")
    return (
      <input
        disabled={disabled}
        type="checkbox"
        checked={v === true}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  return (
    <input
      disabled={disabled}
      className={f.kind === "expression" ? "mono" : undefined}
      value={String(v)}
      onChange={(e) => onChange(e.target.value)}
      spellCheck={false}
    />
  );
}

function NodeInspector({
  node,
  meta,
  catalog,
  canEdit,
  targetType,
  onChange,
  onDelete,
  problem,
  step,
}: {
  node: WfNode;
  meta?: CatalogNode;
  catalog: Catalog;
  canEdit: boolean;
  targetType: string | null;
  onChange: (p: Partial<WfNode>) => void;
  onDelete: () => void;
  problem: string | null;
  step: RunDetail["steps"][number] | null;
}) {
  if (!meta)
    return (
      <p className="dk-note">
        Unknown node type {node.type}. It may have been removed; delete this
        node.
      </p>
    );
  const fits =
    !meta.targets.length || !targetType || meta.targets.includes(targetType);
  const label =
    catalog.targetTypes.find((t) => t.type === targetType)?.label ?? targetType;
  return (
    <div className="wf-insp">
      <span className="wf-insp-top">
        <span className="dk-label">{meta.category}</span>
        <span className={`wf-class c-${meta.class}`}>
          {CLASS_WORD[meta.class]}
        </span>
      </span>
      <h2>{meta.title}</h2>
      <p className="dk-note" style={{ margin: 0 }}>
        {meta.description}
      </p>
      {!fits && (
        <p className="wf-warn">
          This node works on {meta.targets.join(", ")}; the workflow targets{" "}
          {label}. It will fail on those targets.
        </p>
      )}
      {problem && <p className="wf-warn">{problem}</p>}
      <label>
        Name
        <input
          disabled={!canEdit}
          value={node.name ?? ""}
          placeholder={meta.title}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </label>
      <label>
        ID
        <input value={node.id} disabled className="mono" />
      </label>
      {meta.fields.some((f) => f.expressions) && (
        <p className="dk-note wf-help">
          In fields marked ƒ:{" "}
          <span className="mono">{"{{ nodes.id.output.x }}"}</span> reads a
          value,{" "}
          <span className="mono">{"{{= $count(nodes.id.output.items) }}"}</span>{" "}
          computes one (JSONata).
        </p>
      )}
      {meta.fields.map((f) => (
        <label key={f.key}>
          {f.label}
          {f.required ? " *" : ""}
          {f.expressions && (
            <span
              className="wf-fx"
              title="Accepts {{ references }} and {{= expressions }}"
            >
              {" "}
              ƒ
            </span>
          )}
          <FieldInput
            f={f}
            catalog={catalog}
            disabled={!canEdit}
            value={node.config?.[f.key]}
            onChange={(v) =>
              onChange({ config: { ...(node.config ?? {}), [f.key]: v } })
            }
          />
          {f.help && <span className="dk-note wf-help">{f.help}</span>}
        </label>
      ))}
      {meta.class !== "trigger" && (
        <details className="wf-adv">
          <summary>Errors, retries and timeout</summary>
          <label>
            When it fails
            <select
              disabled={!canEdit}
              value={node.onError ?? "stop"}
              onChange={(e) =>
                onChange({ onError: e.target.value as "stop" | "continue" })
              }
            >
              <option value="stop">Stop this target</option>
              <option value="continue">
                Continue with the error as output
              </option>
            </select>
          </label>
          {meta.retrySafe && (
            <label>
              Retries
              <input
                disabled={!canEdit}
                type="number"
                min={0}
                max={3}
                value={node.retries ?? 0}
                onChange={(e) => onChange({ retries: Number(e.target.value) })}
              />
            </label>
          )}
          <label>
            Timeout (s)
            <input
              disabled={!canEdit}
              type="number"
              min={1}
              max={600}
              value={node.timeoutSec ?? ""}
              placeholder={String(catalog.limits.nodeTimeoutSec ?? 60)}
              onChange={(e) =>
                onChange({
                  timeoutSec: e.target.value
                    ? Number(e.target.value)
                    : undefined,
                })
              }
            />
          </label>
        </details>
      )}
      <p className="dk-note">
        References: <span className="mono">{"{{ params.name }}"}</span>,{" "}
        <span className="mono">{"{{ target.name }}"}</span>,{" "}
        <span className="mono">{"{{ nodes.ID.output.field }}"}</span>.
      </p>
      {step && (
        <div className="wf-insp-step">
          <span className="dk-label">Last run, this target</span>
          <Tag
            tone={
              step.status === "ok"
                ? "ok"
                : step.status === "failed"
                  ? "bad"
                  : "unk"
            }
          >
            {step.status}
          </Tag>
          {step.error && <p className="wf-warn">{step.error}</p>}
          {step.output !== null && (
            <pre className="wf-pre">
              {JSON.stringify(step.output, null, 2).slice(0, 4000)}
            </pre>
          )}
        </div>
      )}
      {canEdit && meta.class !== "trigger" && (
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={onDelete}
        >
          <Trash2 size={13} /> Remove node
        </button>
      )}
    </div>
  );
}

function WorkflowInspector({
  wf,
  meta,
  onMeta,
  params,
  onParams,
  targets,
  onTargets,
  catalog,
  canEdit,
  canPublish,
  problems,
  allProblems,
  reload,
}: {
  wf: Workflow;
  meta: { name: string; description: string; folder: string };
  onMeta: (m: { name: string; description: string; folder: string }) => void;
  params: Param[];
  onParams: (p: Param[]) => void;
  targets: Definition["targets"];
  onTargets: (t: Definition["targets"]) => void;
  catalog: Catalog;
  canEdit: boolean;
  canPublish: boolean;
  problems: Workflow["problems"];
  allProblems: Workflow["problems"];
  reload: () => void;
}) {
  const [err, setErr] = useState<unknown>(null);
  const status = async (s: "active" | "disabled") => {
    setErr(null);
    try {
      await api.post(`/workflows/${wf.id}/status`, { status: s });
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const restore = async (v: number) => {
    if (
      !window.confirm(
        `Replace the draft with version ${v}? Publish afterwards to make it the running version.`,
      )
    )
      return;
    try {
      await api.post(`/workflows/${wf.id}/restore/${v}`);
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <div className="wf-insp">
      <span className="dk-label">Workflow</span>
      <label>
        Name
        <input
          disabled={!canEdit}
          value={meta.name}
          onChange={(e) => onMeta({ ...meta, name: e.target.value })}
        />
      </label>
      <label>
        Description
        <textarea
          disabled={!canEdit}
          rows={2}
          value={meta.description}
          onChange={(e) => onMeta({ ...meta, description: e.target.value })}
        />
      </label>
      <label>
        Folder
        <input
          disabled={!canEdit}
          value={meta.folder}
          placeholder="e.g. Splunk, Servers"
          onChange={(e) => onMeta({ ...meta, folder: e.target.value })}
        />
      </label>
      <span className="dk-label">Targets</span>
      <TargetEditor spec={targets} onChange={onTargets} catalog={catalog} />
      <span className="dk-label">Parameters</span>
      {params.map((p, i) => (
        <div key={i} className="wf-param">
          <input
            disabled={!canEdit}
            aria-label="Parameter name"
            value={p.name}
            placeholder="name"
            onChange={(e) =>
              onParams(
                params.map((x, j) =>
                  j === i ? { ...x, name: e.target.value } : x,
                ),
              )
            }
          />
          <select
            disabled={!canEdit}
            aria-label="Type"
            value={p.type}
            onChange={(e) =>
              onParams(
                params.map((x, j) =>
                  j === i ? { ...x, type: e.target.value as Param["type"] } : x,
                ),
              )
            }
          >
            <option value="number">number</option>
            <option value="string">text</option>
            <option value="boolean">yes/no</option>
          </select>
          <input
            disabled={!canEdit}
            aria-label="Default"
            value={String(p.default ?? "")}
            placeholder="default"
            onChange={(e) =>
              onParams(
                params.map((x, j) =>
                  j === i
                    ? {
                        ...x,
                        default:
                          p.type === "number"
                            ? Number(e.target.value)
                            : e.target.value,
                      }
                    : x,
                ),
              )
            }
          />
          {canEdit && (
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Remove parameter"
              onClick={() => onParams(params.filter((_, j) => j !== i))}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {canEdit && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            onParams([
              ...params,
              { name: `param${params.length + 1}`, type: "number", default: 0 },
            ])
          }
        >
          <Plus size={13} /> Parameter
        </button>
      )}
      {allProblems.length > 0 && (
        <>
          <span className="dk-label">Problems (fix before publishing)</span>
          <ul className="wf-problems">
            {allProblems.map((p, i) => (
              <li key={i}>
                {p.node ? <span className="mono">{p.node}: </span> : null}
                {p.message}
              </li>
            ))}
          </ul>
        </>
      )}
      {problems.length === 0 && allProblems.length === 0 && (
        <p className="dk-note">No problems found in the saved draft.</p>
      )}
      <span className="dk-label">Versions</span>
      {wf.versions.length === 0 && (
        <p className="dk-note">
          Not published. Engineers test the draft; a SOC lead or admin publishes
          it.
        </p>
      )}
      <ul className="dk-lines">
        {wf.versions.map((v) => (
          <li key={v.version}>
            <Tag tone={v.version === wf.published_version ? "ok" : "unk"}>
              v{v.version}
            </Tag>
            <span>
              {v.note || "no note"} · {v.published_by ?? "—"}
            </span>
            <span>
              {sinceAgo(v.published_at)}
              {canPublish && v.version !== wf.published_version ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginLeft: 6 }}
                  onClick={() => restore(v.version)}
                >
                  Restore
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {canPublish &&
        wf.published_version &&
        (wf.status === "active" ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => status("disabled")}
          >
            Disable workflow
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => status("active")}
          >
            Enable workflow
          </button>
        ))}
      <ErrorNote error={err} />
    </div>
  );
}
