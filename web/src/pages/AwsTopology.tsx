import "@xyflow/react/dist/style.css";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { ChevronDown, ChevronRight, CircleHelp } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { Drawer, EmptyState, useView } from "../console/ds";
import { Tag } from "../console/deck";
import { ResourceDrawer, typeLabel, type AccountLite } from "./AwsDiscovery";
import {
  GROUP_ICON,
  iconFor,
  layoutTopology,
  sides,
  type LNode,
  type TEdge,
  type TopologyData,
  type View,
} from "./awsLayout";

// Architecture & Topology (A2): the AWS architecture diagram, generated from what OpsX discovered. Nothing here is
// drawn by hand: every box and line is a resource or relationship read from AWS, and clicking it shows the evidence.
// People may move resources inside their box (saved per view); discovery still decides what exists.

const HANDLES = (["top", "bottom", "left", "right"] as const).flatMap(
  (side) => {
    const pos = {
      top: Position.Top,
      bottom: Position.Bottom,
      left: Position.Left,
      right: Position.Right,
    }[side];
    return [
      <Handle
        key={`s-${side}`}
        id={`s-${side}`}
        type="source"
        position={pos}
        className="aws-h"
        isConnectable={false}
      />,
      <Handle
        key={`t-${side}`}
        id={`t-${side}`}
        type="target"
        position={pos}
        className="aws-h"
        isConnectable={false}
      />,
    ];
  },
);

const dark = () => document.documentElement.dataset.theme !== "light";

type Data = {
  l: LNode;
  dim: boolean;
  match: boolean;
  onOpen: (row: string) => void;
  onToggle: (id: string) => void;
};

const GroupNode = memo(function GroupNode({ data }: NodeProps<Node<Data>>) {
  const { l } = data;
  const icon = l.group ? GROUP_ICON[l.group] : undefined;
  const openable = !!l.node?.row;
  return (
    <div
      className={`aws-g aws-g-${l.group}${l.node?.missing ? " aws-g-missing" : ""}${data.dim ? " aws-dim" : ""}${data.match ? " aws-match" : ""}`}
      style={{ width: l.w, height: l.h }}
    >
      {HANDLES}
      <div className="aws-g-head">
        {icon && (
          <img src={`/aws-icons/${icon}.svg`} alt="" width={22} height={22} />
        )}
        {l.group === "vpc" && (
          <button
            type="button"
            className="aws-g-tog nodrag"
            aria-label={l.collapsed ? "Expand VPC" : "Collapse VPC"}
            onClick={() => data.onToggle(l.id)}
          >
            {l.collapsed ? (
              <ChevronRight size={14} />
            ) : (
              <ChevronDown size={14} />
            )}
          </button>
        )}
        {openable ? (
          <button
            type="button"
            className="aws-g-title nodrag"
            onClick={() => data.onOpen(l.node!.row)}
            title={`${l.title}: open configuration and evidence`}
          >
            {l.title}
          </button>
        ) : (
          <span className="aws-g-title" title={l.title}>
            {l.title}
          </span>
        )}
        {l.sub && (
          <span className="aws-g-sub" title={l.sub}>
            {l.sub}
          </span>
        )}
        {l.node?.missing && (
          <span className="aws-chip aws-chip-missing" title={l.node.missing}>
            <CircleHelp size={12} aria-hidden="true" /> not read
          </span>
        )}
        {l.subnet && (
          <span className="aws-g-meta">
            {l.subnet.routeTable && (
              <button
                type="button"
                className="aws-chip nodrag"
                title={l.subnet.tierWhy}
                onClick={() => data.onOpen(l.subnet!.routeTable!.row)}
              >
                <img
                  src="/aws-icons/route_table.svg"
                  alt=""
                  width={14}
                  height={14}
                />
                {l.subnet.routeTable.name}
              </button>
            )}
            {l.subnet.nacl && (
              <button
                type="button"
                className="aws-chip nodrag"
                title="Network ACL"
                onClick={() => data.onOpen(l.subnet!.nacl!.row)}
              >
                <img
                  src="/aws-icons/network_acl.svg"
                  alt=""
                  width={14}
                  height={14}
                />
                {l.subnet.nacl.name}
              </button>
            )}
          </span>
        )}
      </div>
      {l.collapsed && <p className="aws-g-summary">{l.summary}</p>}
    </div>
  );
});

const ResNode = memo(function ResNode({ data }: NodeProps<Node<Data>>) {
  const { l } = data;
  const n = l.node!;
  return (
    <div
      className={`aws-r t-${n.tone}${data.dim ? " aws-dim" : ""}${data.match ? " aws-match" : ""}`}
      style={{ width: l.w, height: l.h }}
      title={[
        typeLabel(n.type),
        n.id,
        n.health,
        ...n.badges,
        n.placed ?? "",
        n.missing ?? "",
      ]
        .filter(Boolean)
        .join("\n")}
    >
      {HANDLES}
      <button
        type="button"
        className="aws-r-main nodrag"
        onClick={() => data.onOpen(n.row)}
      >
        <img src={iconFor(n, dark())} alt="" width={36} height={36} />
        <span className="aws-r-name">{n.name}</span>
      </button>
      <span className="aws-r-health">
        <i className={`aws-dot t-${n.tone}`} aria-hidden="true" />
        {n.health}
      </span>
      {(n.badges.length > 0 || n.placed || n.missing) && (
        <span className="aws-r-badges">
          {n.placed && <span title={n.placed}>≈ placed</span>}
          {n.missing && <span title={n.missing}>? incomplete</span>}
          {n.badges.slice(0, 2).map((b) => (
            <span key={b} title={b}>
              {b}
            </span>
          ))}
        </span>
      )}
      {n.children.length > 0 && (
        <span className="aws-r-kids">
          {n.children.slice(0, 4).map((c) => (
            <button
              key={c.key}
              type="button"
              className="aws-kid nodrag"
              title={[typeLabel(c.type), c.name, c.subtype, c.health]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => data.onOpen(c.row)}
            >
              <img src={iconFor(c, dark())} alt="" width={14} height={14} />
              {n.children.length <= 2 && c.subtype ? (
                <span>{c.subtype.split(" · ")[0]}</span>
              ) : (
                <i className={`aws-dot t-${c.tone}`} aria-hidden="true" />
              )}
            </button>
          ))}
          {n.children.length > 4 && (
            <span className="dk-note">+{n.children.length - 4}</span>
          )}
        </span>
      )}
    </div>
  );
});

const InternetNode = memo(function InternetNode({
  data,
}: NodeProps<Node<Data>>) {
  return (
    <div
      className={`aws-r aws-internet${data.dim ? " aws-dim" : ""}`}
      style={{ width: data.l.w, height: data.l.h }}
    >
      {HANDLES}
      <img
        src={`/aws-icons/internet${dark() ? "_dark" : ""}.svg`}
        alt=""
        width={36}
        height={36}
      />
      <span className="aws-r-name">Internet</span>
      <span className="aws-r-health">outside AWS</span>
    </div>
  );
});

const SummaryNode = memo(function SummaryNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div
      className="aws-r"
      style={{ width: data.l.w, height: data.l.h }}
      title={data.l.summary}
    >
      {HANDLES}
      <img
        src={`/aws-icons/aws_other${dark() ? "_dark" : ""}.svg`}
        alt=""
        width={36}
        height={36}
      />
      <Link className="aws-r-name" to="/aws/resources">
        {data.l.title}
      </Link>
      <span className="aws-r-health">seen by Resource Explorer</span>
    </div>
  );
});

const nodeTypes = {
  awsgroup: GroupNode,
  res: ResNode,
  internet: InternetNode,
  summary: SummaryNode,
};

type Layers = {
  route: boolean;
  lb: boolean;
  connectivity: boolean;
  security: boolean;
  inferred: boolean;
};

export function AwsTopologyView({ accounts }: { accounts: AccountLite[] }) {
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [region, setRegion] = useState(
    () => new URLSearchParams(window.location.search).get("region") ?? "",
  );
  // History: mark what changed in the last day, week or month (from the changes OpsX observed).
  const [changed, setChanged] = useState(
    () => new URLSearchParams(window.location.search).get("changed") ?? "24",
  );
  const t = useLoad(
    () =>
      account
        ? api.get<TopologyData>(
            `/aws/topology?${new URLSearchParams({ accountId: account, changed, ...(region ? { region } : {}) })}`,
          )
        : Promise.resolve(null),
    [account, region, changed],
  );
  if (!accounts.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Regions. The diagram is drawn only from
        what OpsX reads there.
      </EmptyState>
    );
  const acc = accounts.find((a) => a.id === account);
  return (
    <>
      <div className="aws-filters">
        <select
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          aria-label="Account"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          aria-label="Region"
        >
          <option value="">All Regions in scope</option>
          {(t.data?.regionsInScope ?? acc?.regions ?? []).map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <select
          value={changed}
          onChange={(e) => setChanged(e.target.value)}
          aria-label="Mark changes"
        >
          <option value="24">Mark changes of the last day</option>
          <option value="168">Mark changes of the last 7 days</option>
          <option value="720">Mark changes of the last 30 days</option>
        </select>
        <Link to="/aws/activity?view=compare">What's different since…</Link>
      </div>
      <ErrorNote error={t.error} />
      {!t.data && !t.error && <Loading />}
      {t.data && acc && (
        <ReactFlowProvider>
          <Diagram
            key={`${account}|${region}`}
            data={t.data}
            account={acc}
            region={region}
            reload={t.reload}
          />
        </ReactFlowProvider>
      )}
    </>
  );
}

function Diagram({
  data,
  account,
  region,
  reload,
}: {
  data: TopologyData;
  account: AccountLite;
  region: string;
  reload: () => void;
}) {
  const role = useAuth().me?.user.role;
  const canArrange =
    role === "admin" || role === "soc_lead" || role === "engineer";
  const [view, setView] = useView<View>(["architecture", "security"] as const);
  const [layers, setLayers] = useState<Layers>({
    route: true,
    lb: true,
    connectivity: true,
    security: true,
    inferred: false,
  });
  // "Show in diagram" from Resource 360° opens the diagram with that resource searched (highlighted).
  const [q, setQ] = useState(() => {
    const f = new URLSearchParams(window.location.search).get("focus");
    return f ? f.slice(f.indexOf(":") + 1) : "";
  });
  const [open, setOpen] = useState<string | null>(null);
  const [edge, setEdge] = useState<TEdge | null>(null);
  // Hover a resource: its discovered relationships stay lit (and flow), everything else fades back.
  const [hot, setHot] = useState<string | null>(null);
  const viewKey = `${view}:${region || "all"}`;
  const [saved, setSaved] = useState<Record<string, [number, number]>>(
    data.layouts[viewKey] ?? {},
  );
  useEffect(() => setSaved(data.layouts[viewKey] ?? {}), [data, viewKey]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(
        JSON.parse(
          localStorage.getItem(`aws-collapsed:${account.id}`) ?? "[]",
        ) as string[],
      );
    } catch {
      return new Set();
    }
  });
  const toggle = useCallback(
    (id: string) =>
      setCollapsed((c) => {
        const n = new Set(c);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        try {
          localStorage.setItem(
            `aws-collapsed:${account.id}`,
            JSON.stringify([...n]),
          );
        } catch {
          /* per-viewer convenience only */
        }
        return n;
      }),
    [account.id],
  );
  const layout = useMemo(
    () =>
      layoutTopology(data, {
        view,
        collapsed,
        accountLabel: account.name,
        overrides: saved,
      }),
    [data, view, collapsed, account.name, saved],
  );
  const needle = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!needle) return new Set<string>();
    return new Set(
      layout.nodes
        .filter(
          (n) =>
            n.kind !== "awsgroup" ||
            n.group === "vpc" ||
            n.group?.startsWith("subnet"),
        )
        .filter((n) =>
          `${n.title} ${n.node?.id ?? ""} ${n.node ? typeLabel(n.node.type) : ""} ${n.node?.badges.join(" ") ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
        .map((n) => n.id),
    );
  }, [layout, needle]);
  const baseNodes: Array<Node<Data>> = useMemo(
    () =>
      layout.nodes.map((l) => ({
        id: l.id,
        type: l.kind,
        position: { x: l.x, y: l.y },
        ...(l.parent ? { parentId: l.parent, extent: "parent" as const } : {}),
        data: {
          l,
          dim: !!needle && !matches.has(l.id) && l.kind !== "awsgroup",
          match: matches.has(l.id),
          onOpen: setOpen,
          onToggle: toggle,
        },
        draggable: canArrange && l.kind !== "awsgroup",
        selectable: l.kind !== "awsgroup",
        style: { width: l.w, height: l.h },
        zIndex: l.kind === "awsgroup" ? 0 : 1,
      })),
    [layout, matches, needle, toggle, canArrange],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<Data>>(baseNodes);
  useEffect(() => setNodes(baseNodes), [baseNodes, setNodes]);
  const edges: Edge[] = useMemo(() => {
    const show = (e: TEdge) =>
      view === "security"
        ? e.kind === "security" || (e.kind === "inferred" && layers.inferred)
        : e.kind !== "security" && layers[e.kind];
    return data.edges
      .filter((e) => show(e) && layout.abs.has(e.from) && layout.abs.has(e.to))
      .map((e) => {
        const [sh, th] = sides(layout.abs.get(e.from)!, layout.abs.get(e.to)!);
        return {
          id: e.id,
          source: e.from,
          target: e.to,
          sourceHandle: sh,
          targetHandle: th,
          type: "smoothstep",
          // Labels only where they add meaning on the canvas; every edge opens its evidence on click.
          label:
            e.kind === "route" && e.label !== "default route"
              ? e.label
              : e.kind === "connectivity" || e.kind === "security"
                ? e.label
                : undefined,
          className: `aws-e aws-e-${e.kind} aws-l-${e.layer}`,
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
          data: { e },
          zIndex: 2,
        };
      });
  }, [data.edges, layout, layers, view]);
  const near = useMemo(() => {
    if (!hot) return null;
    const ids = new Set([hot]);
    for (const e of edges) if (e.source === hot || e.target === hot) ids.add(e.source).add(e.target);
    return ids.size > 1 ? ids : null;
  }, [hot, edges]);
  const shownNodes = near
    ? nodes.map((n) => (n.type === "awsgroup" ? n : { ...n, className: near.has(n.id) ? "aws-n-on" : "aws-n-off" }))
    : nodes;
  const shownEdges = near
    ? edges.map((e) =>
        e.source === hot || e.target === hot
          ? // Lit, not animated: these are configuration relationships, not measured traffic.
            { ...e, className: `${e.className ?? ""} aws-e-on`, zIndex: 3 }
          : { ...e, className: `${e.className ?? ""} aws-e-off` },
      )
    : edges;
  const { fitView } = useReactFlow();
  const saveTimer = useMemo(() => ({ t: 0 as number | undefined }), []);
  const persist = (next: Record<string, [number, number]>) => {
    window.clearTimeout(saveTimer.t);
    saveTimer.t = window.setTimeout(() => {
      void api
        .post("/aws/topology/layout", {
          accountId: account.id,
          view: viewKey,
          positions: next,
        })
        .catch(() => undefined);
    }, 600);
  };
  const fresh = data.freshness.filter((f) => !region || f.region === region);
  const oldest =
    fresh
      .map((f) => f.oldest)
      .filter(Boolean)
      .sort()[0] ?? null;
  const gaps = fresh.flatMap((f) =>
    f.gaps.map((g) => ({ ...g, region: f.region })),
  );
  const nothing = !data.regions.some(
    (r) =>
      r.vpcs.length ||
      r.services.length ||
      r.connectivity.length ||
      r.other.count,
  );
  return (
    <>
      <div className="aws-topo-bar">
        <div className="seg" role="tablist" aria-label="Diagram view">
          {(["architecture", "security"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={view === v ? "active" : undefined}
              onClick={() => setView(v)}
            >
              {v === "architecture"
                ? "Architecture & network"
                : "Security relationships"}
            </button>
          ))}
        </div>
        <form
          className="aws-topo-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (matches.size)
              void fitView({
                nodes: [...matches].map((id) => ({ id })),
                duration: 300,
                padding: 0.3,
              });
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a resource, ID or tag"
            aria-label="Find in diagram"
          />
          <button className="btn btn-sm" disabled={!matches.size}>
            {needle ? `Zoom to ${matches.size}` : "Zoom"}
          </button>
        </form>
        {view === "architecture" ? (
          // One "Layers" menu instead of a row of checkboxes (redesign: the map starts higher).
          <details className="aws-layer-menu">
            <summary className="btn btn-sm">
              Layers · {(["route", "lb", "connectivity", "inferred"] as const).filter((k) => layers[k]).length} on
            </summary>
          <span className="aws-layers">
            {(
              [
                ["route", "Routes"],
                ["lb", "Load balancing"],
                ["connectivity", "Peering, transit, VPN"],
                ["inferred", "Suggestions"],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={layers[k]}
                  onChange={(e) =>
                    setLayers({ ...layers, [k]: e.target.checked })
                  }
                />{" "}
                {label}
              </label>
            ))}
            <label title={data.measured.why} className="dk-note">
              <input type="checkbox" disabled /> Measured traffic (not
              collected)
            </label>
          </span>
          </details>
        ) : (
          <span className="aws-layers">
            <label>
              <input
                type="checkbox"
                checked={layers.inferred}
                onChange={(e) =>
                  setLayers({ ...layers, inferred: e.target.checked })
                }
              />{" "}
              Suggested instance pairs
            </label>
          </span>
        )}
        {canArrange && Object.keys(saved).length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSaved({});
              persist({});
            }}
          >
            Reset layout
          </button>
        )}
      </div>
      <p className="aws-topo-fresh">
        <Tag
          tone={
            !data.collectorAlive
              ? "bad"
              : gaps.length
                ? "warn"
                : oldest
                  ? "ok"
                  : "unk"
          }
        >
          {!data.collectorAlive
            ? "Collector not running"
            : gaps.length
              ? "Partly read"
              : oldest
                ? "Read in full"
                : "Not read yet"}
        </Tag>
        <span title="Updates by itself: network and compute are re-read every 15 minutes. AWS changes can take a few minutes to appear; this isn't real time.">
          {oldest ? `As of ${sinceAgo(oldest)} (oldest part)` : "Some parts never read"}
          {gaps.length > 0 && (
            <>
              {" "}
              <Link to="/aws/accounts?view=accounts">
                {gaps.length} read{gaps.length === 1 ? "" : "s"} incomplete
              </Link>
              : the diagram may be missing{" "}
              {[...new Set(gaps.map((g) => g.collector))]
                .slice(0, 4)
                .join(", ")}
              {gaps.some((g) => g.state === "denied")
                ? " (no permission: unknown, not empty)"
                : ""}
              .
            </>
          )}
        </span>
      </p>
      {nothing ? (
        <EmptyState title="Nothing to draw yet">
          OpsX hasn't read any network resource for this scope. Check coverage
          in <Link to="/aws/accounts?view=accounts">Accounts & Regions</Link>: a
          Region or service without permission shows there. The diagram never
          shows sample resources.
        </EmptyState>
      ) : (
        <div
          className="aws-canvas"
          role="region"
          aria-label="AWS architecture diagram"
        >
          <ReactFlow
            nodes={shownNodes}
            edges={shownEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeMouseEnter={(_, n) => n.type !== "awsgroup" && setHot(n.id)}
            onNodeMouseLeave={() => setHot(null)}
            onNodeDragStart={() => setHot(null)}
            onNodeDragStop={(_, n) => {
              const next = {
                ...saved,
                [n.id]: [
                  Math.round(n.position.x),
                  Math.round(n.position.y),
                ] as [number, number],
              };
              setSaved(next);
              persist(next);
            }}
            onEdgeClick={(_, e) => setEdge((e.data as { e: TEdge }).e)}
            fitView
            fitViewOptions={{ padding: 0.08 }}
            minZoom={0.05}
            maxZoom={2}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              className="aws-minimap"
              nodeColor={(n) =>
                n.type === "awsgroup" ? "transparent" : "var(--primary)"
              }
              nodeStrokeColor={(n) =>
                n.type === "awsgroup" ? "var(--border-strong)" : "transparent"
              }
            />
          </ReactFlow>
        </div>
      )}
      <Legend />
      {open && (
        <ResourceDrawer
          id={open}
          onClose={() => setOpen(null)}
          onOpen={setOpen}
        />
      )}
      {edge && (
        <Drawer
          title={edge.label || edge.relation.replace(/_/g, " ")}
          sub={`${edge.layer === "configured" ? "Configured in AWS" : edge.layer === "inferred" ? "Suggestion (inferred)" : "Measured"} · ${edge.from} → ${edge.to}`}
          onClose={() => setEdge(null)}
        >
          <p className="dk-note">
            {edge.layer === "configured"
              ? "Read from AWS configuration. A configured path or permission is not proof that traffic flows."
              : edge.layer === "inferred"
                ? "A suggestion OpsX derived from configuration. Not a verified connection."
                : "Seen in traffic evidence."}
          </p>
          <ul className="dk-lines">
            {edge.evidence.map((ev, i) => (
              <li key={i}>
                <span className="mono">{ev.call}</span>
                <span>
                  {ev.field}
                  {ev.detail ? ` · ${ev.detail}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Drawer>
      )}
      <button
        type="button"
        className="btn btn-sm"
        onClick={reload}
        style={{ marginTop: 8 }}
      >
        Reload diagram
      </button>
    </>
  );
}

function Legend() {
  return (
    <div className="aws-legend" aria-label="Legend">
      <span>
        <i className="aws-lg aws-g-vpc" /> VPC
      </span>
      <span>
        <i className="aws-lg aws-g-az" /> Availability Zone
      </span>
      <span>
        <i className="aws-lg aws-g-subnet-public" /> Public subnet (default
        route to an internet gateway)
      </span>
      <span>
        <i className="aws-lg aws-g-subnet-private" /> Private subnet (default
        route elsewhere)
      </span>
      <span>
        <i className="aws-lg aws-g-subnet-isolated" /> Isolated (no default
        route)
      </span>
      <span>
        <i className="aws-lg aws-g-subnet-unknown" /> Not read: named by another
        read, details unknown
      </span>
      <span>
        <i className="aws-ll aws-l-configured" /> Configured in AWS
      </span>
      <span>
        <i className="aws-ll aws-l-inferred" /> Suggestion, not verified
      </span>
      <span className="dk-note">
        Measured traffic: not collected (VPC Flow Logs need a separate approval)
      </span>
      <span className="dk-note">Icons: AWS Architecture Icons</span>
    </div>
  );
}
