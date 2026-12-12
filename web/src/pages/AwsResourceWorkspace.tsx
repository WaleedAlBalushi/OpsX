import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { TimeChart } from "../console/TimeChart";
import {
  Fold,
  RelationCanvas,
  StateText,
  Timeline,
  fmtMoney,
  type CanvasNode,
  type Tone,
} from "../console/ops";
import { useScope } from "../scope";
import {
  NextSteps,
  OperationDrawer,
  RequestDrawer,
  type NextStep,
} from "./AwsControl";
import { typeLabel } from "./AwsDiscovery";
import type { R360, Rule } from "./AwsResource360";

// Resource 360° workspace (redesign §11, concept A + B's canvas). The resource in the middle of what it depends on
// and what is attached to it, all from AWS relationships (dashed = an OpsX link). Selecting a component shows it in
// the inspector with its own actions. Health is drawn as real charts over the global time window. Actions follow the
// resource's state, the catalog and the policy. The old detailed views are the Evidence mode.

interface CatalogAction {
  id: string;
  label: string;
  tier: string;
  risk: string;
  fields: Array<{
    key: string;
    label: string;
    type: "text" | "number" | "select" | "bool" | "tags";
    options?: string[];
    required?: boolean;
    placeholder?: string;
  }>;
  connection: "ready" | "disabled" | "missing";
  policy: {
    decision: "deny" | "allow" | "approve";
    approvals: number;
    reason: string;
  };
}
interface Catalog {
  paused: boolean;
  busy: { number: number; status: string } | null;
  actions: CatalogAction[];
}
interface Op {
  id: string;
  number: number;
  action: string;
  status: string;
  requested_at: string;
  requester: string;
  error: string | null;
}

const TONE: Record<string, Tone> = {
  ok: "ok",
  warn: "warn",
  bad: "bad",
  unk: "unk",
  info: "info",
};
const WORLD = (r: Rule) =>
  (r.cidrs ?? []).includes("0.0.0.0/0") || (r.ipv6 ?? []).includes("::/0");
const PORT: Record<number, string> = {
  22: "SSH",
  3389: "RDP",
  8089: "Splunk management",
  8000: "Splunk Web",
  9997: "Splunk forwarding",
  443: "HTTPS",
  80: "HTTP",
  8088: "Splunk HEC",
};
function ruleText(r: Rule): string {
  if (r.protocol === "all" || r.protocol === "-1") return "all traffic";
  const p = r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`;
  const name = r.from === r.to && r.from !== null ? PORT[r.from] : null;
  return name ? `${name} (${p})` : `${r.protocol.toUpperCase()} ${p}`;
}
const fromText = (r: Rule) =>
  [...(r.cidrs ?? []), ...(r.ipv6 ?? [])]
    .map((c) => (c === "0.0.0.0/0" || c === "::/0" ? "anywhere" : c))
    .concat((r.groups ?? []).map((g) => `group ${g.id}`))
    .join(", ") || "—";
const publicText = (p: string | null | undefined) =>
  !p || p === "none" || p === "no"
    ? "no public address"
    : /^yes/.test(p)
      ? "has a public address"
      : p;

// Quick actions by state: a running instance offers stop/reboot/image, a stopped one start/resize/image.
const BY_STATE: Record<string, string[]> = {
  running: ["ec2.stop", "ec2.reboot", "ec2.create_image"],
  stopped: ["ec2.start", "ec2.resize", "ec2.create_image"],
  "in-use": ["ebs.snapshot", "ebs.modify"],
  available: ["ebs.snapshot", "ebs.attach"],
  completed: ["snapshot.restore_test", "snapshot.copy_region"],
};

export function ResourceWorkspace({
  x,
  evidenceLink,
  bare,
}: {
  x: R360;
  evidenceLink: string;
  /** Inside the V3 page, which shows the title, status and view switch itself: only the quick actions here. */
  bare?: boolean;
}) {
  const { hours, scope, customer } = useScope();
  const r = x.resource;
  const row = r.row!;
  const cat = useLoad(
    () => api.get<Catalog>(`/aws/operations/catalog?resourceRow=${row}`),
    [row],
  );
  const ops = useLoad(
    () => api.get<Op[]>(`/aws/operations?resourceRow=${row}`),
    [row],
  );
  const [sel, setSel] = useState("self");
  const [request, setRequest] = useState<CatalogAction | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const isInstance = r.type === "ec2_instance";
  const vols = x.storage?.volumes ?? [];
  const backup = new Map((x.backup?.volumes ?? []).map((v) => [v.volume, v]));
  const groups = x.network?.securityGroups ?? [];
  const open = groups.flatMap((g) =>
    (g.ingress ?? []).filter(WORLD).map((rule) => ({ g, rule })),
  );
  const usable = (a: CatalogAction) =>
    !cat.data?.paused &&
    a.connection === "ready" &&
    a.policy.decision !== "deny";
  const quick = (cat.data?.actions ?? [])
    .filter((a) => (BY_STATE[String(r.state)] ?? []).includes(a.id))
    .sort(
      (a, b) =>
        (BY_STATE[String(r.state)] ?? []).indexOf(a.id) -
        (BY_STATE[String(r.state)] ?? []).indexOf(b.id),
    );
  const blockedWhy = (a: CatalogAction) =>
    cat.data?.paused
      ? "All operations are paused."
      : a.connection !== "ready"
        ? `Needs a ${a.tier}-tier change connection.`
        : a.policy.decision === "deny"
          ? a.policy.reason
          : "";

  // Relationship canvas nodes (AWS relationships; OpsX links tone "opsx").
  const igw = x.network?.routes?.routes.find(
    (t) =>
      t.targetType === "internet_gateway" &&
      (t.destination === "0.0.0.0/0" || t.destination === "::/0"),
  );
  const left: CanvasNode[] =
    isInstance && x.network
      ? [
          ...(igw
            ? [
                {
                  id: "igw",
                  label: "Internet gateway",
                  sub: igw.target ?? "",
                  tone: open.length ? ("bad" as const) : ("muted" as const),
                },
              ]
            : []),
          ...(x.network.routes
            ? [
                {
                  id: "route",
                  label: `Route table`,
                  sub: igw
                    ? `${igw.destination} → internet`
                    : "no route to the internet",
                },
              ]
            : []),
          ...(x.network.subnet
            ? [
                {
                  id: "subnet",
                  label: x.network.subnet.name,
                  sub: `${x.network.tier.tier} subnet · ${x.network.zone ?? ""}`,
                },
              ]
            : []),
          ...(x.network.vpc
            ? [
                {
                  id: "vpc",
                  label: x.network.vpc.name,
                  sub: `VPC · ${x.network.vpc.cidr ?? ""}`,
                },
              ]
            : []),
        ]
      : x.relations.dependsOn
          .filter((d) => d.depth === 1)
          .slice(0, 6)
          .map((d) => ({
            id: `dep:${d.type}:${d.id}`,
            label: d.name,
            sub: `${typeLabel(d.type)} · ${d.via.replace(/_/g, " ")}`,
          }));
  const right: CanvasNode[] = isInstance
    ? [
        ...groups.map((g) => ({
          id: `sg:${g.id}`,
          label: g.name,
          sub: (g.ingress ?? []).some(WORLD)
            ? `${(g.ingress ?? []).filter(WORLD).map(ruleText).join(", ")} open to the internet`
            : `${(g.ingress ?? []).length} inbound rules, none public`,
          tone: (g.ingress ?? []).some(WORLD)
            ? ("bad" as const)
            : ("muted" as const),
        })),
        ...vols.map((v) => {
          const b = backup.get(v.id);
          return {
            id: `vol:${v.id}`,
            label: v.name || v.id,
            sub: `${v.sizeGiB ?? "?"} GiB · ${!x.backup?.readable ? "backups unknown" : !b?.last ? "no snapshot" : b.tested_ok ? "restore verified" : "snapshot, untested"}`,
            tone:
              x.backup?.readable && !b?.last
                ? ("warn" as const)
                : ("muted" as const),
          };
        }),
        {
          id: "iam",
          label:
            x.iam?.role && "name" in x.iam.role
              ? x.iam.role.name
              : "No IAM role",
          sub:
            x.iam?.role && "attached" in x.iam.role
              ? `${x.iam.role.attached.length} policies`
              : "instance profile",
          tone: "muted" as const,
        },
        ...(x.opsx?.connections ?? []).map((c) => ({
          id: `opsx:${c.connection.id}`,
          label: c.connection.name,
          sub: `OpsX ${c.connection.kind} connection`,
          tone: "opsx" as const,
        })),
      ].slice(0, 9)
    : [
        ...x.relations.impacted
          .filter((d) => d.depth === 1)
          .slice(0, 6)
          .map((d) => ({
            id: `imp:${d.type}:${d.id}`,
            label: d.name,
            sub: `${typeLabel(d.type)} · ${d.via.replace(/_/g, " ")}`,
          })),
        ...(x.opsx?.connections ?? []).map((c) => ({
          id: `opsx:${c.connection.id}`,
          label: c.connection.name,
          sub: `OpsX ${c.connection.kind} connection`,
          tone: "opsx" as const,
        })),
      ];
  const center: CanvasNode = {
    id: "self",
    label: r.name,
    sub: isInstance
      ? `${x.network?.privateIp ?? ""} · ${publicText(x.network?.publicIp)}`
      : typeLabel(r.type),
    tone: x.goneAt ? "muted" : x.health.tone === "bad" ? "bad" : "ok",
  };

  return (
    <div className="ws2">
      <header className="ws2-head">
        {!bare && <div className="ws2-title">
          <p className="ox-muted ws2-kind">
            {typeLabel(r.type)}
            {r.config.instanceType ? ` · ${r.config.instanceType}` : ""} ·{" "}
            {x.network?.zone ?? r.region} · {x.account.name}
            {x.account.awsAccount ? ` (${x.account.awsAccount})` : ""}
          </p>
          <h1>{r.name}</h1>
          <p className="ws2-status">
            <StateText
              tone={x.goneAt ? "unk" : (TONE[x.health.tone] ?? "info")}
            >
              {x.goneAt ? "Deleted" : x.health.word}
            </StateText>
            <span className="ox-muted">read {sinceAgo(r.observedAt)}</span>
            <span className="ox-muted">
              {x.customer.name
                ? `customer ${x.customer.name}`
                : "no customer attributed"}
            </span>
            <span className="ox-muted">
              {x.opsx?.connections.length
                ? `monitored by OpsX (${x.opsx.connections.map((c) => c.connection.name).join(", ")})`
                : "not monitored by OpsX"}
            </span>
          </p>
        </div>}
        <div className="ws2-actions">
          {quick.map((a, i) => (
            <button
              key={a.id}
              type="button"
              className={`btn${i === quick.length - 1 && usable(a) ? " btn-primary" : ""}`}
              disabled={!usable(a)}
              title={usable(a) ? a.policy.reason : blockedWhy(a)}
              onClick={() => setRequest(a)}
            >
              {a.label
                .replace(" instance", "")
                .replace("Create machine image (AMI)", "Create image")
                .replace("Change instance type", "Resize")}
            </button>
          ))}
          {!bare && <span className="ws2-mode" role="group" aria-label="View">
            <span className="on">Workspace</span>
            <Link to={evidenceLink}>Evidence</Link>
          </span>}
        </div>
      </header>
      {quick.length > 0 && quick.every((a) => !usable(a)) && (
        <p className="ws2-note ws-blocked">
          Actions are unavailable: {blockedWhy(quick[0]!)}
        </p>
      )}
      {scope && x.customer.id !== scope && (
        <p className="ws2-note ox-stale">
          You filtered on {customer?.name ?? "a customer"}, but this resource is{" "}
          {x.customer.name
            ? `attributed to ${x.customer.name}`
            : "not attributed to any customer"}
          .
        </p>
      )}
      {x.gaps.length > 0 && (
        <p className="ws2-note ws-gaps">
          Not read for this resource: {x.gaps.map((g) => g.part).join(", ")}{" "}
          (unknown, never filled in).{" "}
          <Link to="/aws/accounts?view=accounts">What access is missing</Link>
        </p>
      )}

      <section className="ws2-stage" aria-label="How it fits">
        <div className="ws2-canvas">
          <div className="ws2-canvas-head">
            <h2>How it fits</h2>
            <span className="ox-muted ox-small">
              from AWS relationships · dashed: OpsX · select a part to inspect
              it
            </span>
          </div>
          <RelationCanvas
            center={center}
            left={left}
            right={right}
            selected={sel}
            onSelect={setSel}
          />
        </div>
        <Inspector
          x={x}
          sel={sel}
          onSelect={setSel}
          groups={groups}
          // Actions in place (redesign): what you can do to this resource sits beside the map, not at the page end.
          operate={
            <section className="ws2-operate" aria-label="Operate">
              <h3>Operate {r.name}</h3>
              {!cat.data ? (
                <p className="ox-muted">Loading…</p>
              ) : (
                <OperateGroups actions={cat.data.actions} usable={usable} blockedWhy={blockedWhy} onPick={setRequest} state={r.type === "ec2_instance" ? r.state : null} />
              )}
              {(ops.data ?? []).length > 0 && (
                <Fold label={`Recent operations (${ops.data!.length})`}>
                  <ul className="ox-evidence">
                    {ops.data!.slice(0, 6).map((o) => (
                      <li key={o.id}>
                        <button type="button" className="aws-link" onClick={() => setOp(o.id)}>
                          #{o.number} {o.action}
                        </button>{" "}
                        {o.status} · {sinceAgo(o.requested_at)}
                      </li>
                    ))}
                  </ul>
                </Fold>
              )}
            </section>
          }
        />
      </section>

      {isInstance && <HealthCharts x={x} hours={hours} />}

      <div className="ws2-lower">
        <section className="ws2-panel" aria-label="Changes and operations">
          <h2>Changes and operations</h2>
          <Timeline
            items={[
              ...x.activity.changes.map((c) => ({
                at: c.at,
                title: `${c.kind === "changed" ? `${(c.fields ?? []).join(", ") || "configuration"} changed` : c.kind}`,
                meta:
                  c.source === "config"
                    ? "AWS Config"
                    : "seen by OpsX between two reads",
                tone: "info" as Tone,
              })),
              ...x.activity.events.map((e) => ({
                at: e.event_time,
                title: e.event_name,
                meta: `${e.actor ? `by ${String(e.actor).split("/").pop()}` : "who: not recorded"} · CloudTrail${e.outcome === "failed" ? " · refused by AWS" : ""}`,
                tone: (e.outcome === "failed" ? "bad" : "info") as Tone,
              })),
              ...(ops.data ?? []).map((o) => ({
                at: o.requested_at,
                title: `OpsX operation #${o.number}: ${o.action}`,
                meta: `${o.status} · requested by ${o.requester}`,
                tone: (o.status === "succeeded"
                  ? "ok"
                  : o.status === "failed"
                    ? "bad"
                    : "info") as Tone,
              })),
            ]
              .sort((a, b) => b.at.localeCompare(a.at))
              .slice(0, 10)}
            empty={
              x.activity.trailGap
                ? `No change seen (CloudTrail: ${x.activity.trailGap}).`
                : "No change seen since OpsX started reading this resource."
            }
          />
        </section>
        <section className="ws2-panel" aria-label="Cost">
          <h2>Cost</h2>
          {!x.costConnected ? (
            <p className="ox-muted">No billing connection: cost is unknown.</p>
          ) : x.cost?.services.length ? (
            <>
              <p className="sr-num">
                {fmtMoney(x.cost.services[0]!.mtd, x.cost.unit)}
                <small>
                  {" "}
                  {x.cost.services[0]!.service.replace(
                    "Amazon Elastic Compute Cloud - Compute",
                    "EC2 compute",
                  )}{" "}
                  this month
                </small>
              </p>
              <p className="ox-muted ox-small">
                For the whole account: AWS bills {typeLabel(r.type)}s per
                service. A per-resource figure needs resource-level data (a paid
                Cost Explorer setting), so OpsX doesn't estimate one.
              </p>
            </>
          ) : (
            <p className="ox-muted">
              No cost attributed to this kind of resource.
            </p>
          )}
        </section>
      </div>

      {request && (
        <RequestDrawer
          target={{ resourceRow: row }}
          action={request}
          onClose={() => setRequest(null)}
          onCreated={(id) => {
            setRequest(null);
            setOp(id);
            ops.reload();
            cat.reload();
          }}
        />
      )}
      {op && (
        <OperationDrawer
          id={op}
          onClose={() => (setOp(null), ops.reload(), cat.reload())}
        />
      )}
    </div>
  );
}

// The selected part: its facts and, where OpsX can act on it, its next steps (previewed first).
function Inspector({
  x,
  sel,
  onSelect,
  groups,
  operate,
}: {
  x: R360;
  sel: string;
  onSelect: (id: string) => void;
  groups: NonNullable<R360["network"]>["securityGroups"];
  /** The resource's own actions, always shown under the selected part. */
  operate?: ReactNode;
}) {
  const r = x.resource;
  const backup = new Map((x.backup?.volumes ?? []).map((v) => [v.volume, v]));
  let body: ReactNode;
  let title = "";
  if (sel.startsWith("sg:")) {
    const g = groups.find((y) => `sg:${y.id}` === sel)!;
    title = g.name;
    const next: NextStep[] = (g.ingress ?? [])
      .filter(WORLD)
      .flatMap((rule) =>
        [...(rule.cidrs ?? []), ...(rule.ipv6 ?? [])]
          .filter((c) => c === "0.0.0.0/0" || c === "::/0")
          .map((cidr) => ({
            label: `Remove ${ruleText(rule)} from anywhere`,
            detail:
              "Other instances using this group lose it too · keep another way in (SSM, VPN) first",
            action: "sg.ingress_remove",
            row: g.row ?? "",
            input:
              rule.protocol === "all" || rule.protocol === "-1"
                ? { protocol: "all", cidr }
                : {
                    protocol: rule.protocol,
                    from_port: rule.from,
                    to_port: rule.to,
                    cidr,
                  },
          })),
      )
      .filter((s) => s.row);
    body = (
      <>
        <p className="ox-muted">
          Security group · {(g.ingress ?? []).length} inbound rules
        </p>
        <ul className="ws2-rules">
          {(g.ingress ?? []).map((rule, i) => (
            <li key={i} className={WORLD(rule) ? "is-open" : ""}>
              <b>{ruleText(rule)}</b>
              <span>from {fromText(rule)}</span>
            </li>
          ))}
        </ul>
        {next.length > 0 && <NextSteps steps={next} compact />}
        {g.row && (
          <Link to={`/aws/resource/${g.row}`}>Open the security group</Link>
        )}
      </>
    );
  } else if (sel.startsWith("vol:")) {
    const v = (x.storage?.volumes ?? []).find((y) => `vol:${y.id}` === sel)!;
    const b = backup.get(v.id);
    title = v.name || v.id;
    const next: NextStep[] = [
      ...(v.row
        ? [
            {
              label: "Create a snapshot",
              detail: "Crash-consistent while the instance runs",
              action: "ebs.snapshot",
              row: v.row,
            },
          ]
        : []),
      ...(b?.snapshot_row
        ? [
            {
              label: "Restore-test the newest snapshot",
              detail: "Creates a volume from it, checks it, deletes it",
              action: "snapshot.restore_test",
              row: b.snapshot_row,
            },
          ]
        : []),
    ];
    body = (
      <>
        <dl className="ox-facts">
          <dt>Size</dt>
          <dd>
            {v.sizeGiB ?? "?"} GiB {v.volumeType ?? ""}
          </dd>
          <dt>Device</dt>
          <dd>{v.device ?? "—"}</dd>
          <dt>Encrypted</dt>
          <dd>
            {v.encrypted ? "yes" : v.encrypted === false ? "no" : "unknown"}
          </dd>
          <dt>Backup</dt>
          <dd>
            {!x.backup?.readable
              ? "snapshots can't be read"
              : !b?.last
                ? "no snapshot"
                : `${b.snapshots} snapshot(s), newest ${sinceAgo(b.last)}${b.tested_ok ? `, restore verified ${sinceAgo(b.tested_at)}` : ", never restore-tested"}`}
          </dd>
        </dl>
        <NextSteps steps={next} compact />
      </>
    );
  } else if (
    sel === "subnet" ||
    sel === "vpc" ||
    sel === "route" ||
    sel === "igw"
  ) {
    const n = x.network!;
    title =
      sel === "subnet"
        ? (n.subnet?.name ?? "Subnet")
        : sel === "vpc"
          ? (n.vpc?.name ?? "VPC")
          : sel === "route"
            ? "Route table"
            : "Internet gateway";
    body = (
      <dl className="ox-facts">
        {sel === "subnet" && (
          <>
            <dt>Range</dt>
            <dd>{n.subnet?.cidr ?? "—"}</dd>
            <dt>Zone</dt>
            <dd>{n.zone ?? "—"}</dd>
          </>
        )}
        {sel === "vpc" && (
          <>
            <dt>Range</dt>
            <dd>{n.vpc?.cidr ?? "—"}</dd>
          </>
        )}
        <dt>Reachability</dt>
        <dd>
          <b>{n.tier.tier}</b>: {n.tier.why}
        </dd>
        {sel === "route" &&
          n.routes?.routes.map((rt, i) => (
            <span key={i} style={{ display: "contents" }}>
              <dt>{rt.destination}</dt>
              <dd>
                →{" "}
                {rt.targetType === "local"
                  ? "inside the VPC"
                  : `${rt.targetType?.replace(/_/g, " ")} ${rt.target}`}
              </dd>
            </span>
          ))}
        <dt>Network ACL</dt>
        <dd>
          {n.nacl && "entries" in n.nacl
            ? `${n.nacl.entries.length} rules`
            : "not read"}
        </dd>
      </dl>
    );
  } else if (sel === "iam") {
    title = x.iam?.role && "name" in x.iam.role ? x.iam.role.name : "IAM role";
    body = (
      <>
        <dl className="ox-facts">
          <dt>Profile</dt>
          <dd>{x.iam?.profile?.split("/").pop() ?? "none"}</dd>
          {x.iam?.role && "attached" in x.iam.role && (
            <>
              <dt>Policies</dt>
              <dd>
                {x.iam.role.attached.map((p) => p.name).join(", ") || "none"}
              </dd>
              <dt>Last used</dt>
              <dd>
                {x.iam.role.lastUsed
                  ? sinceAgo(x.iam.role.lastUsed)
                  : "unknown"}
              </dd>
            </>
          )}
        </dl>
        <p className="ox-muted ox-small">{x.iam?.note}</p>
      </>
    );
  } else if (sel.startsWith("opsx:")) {
    const c = x.opsx!.connections.find(
      (y) => `opsx:${y.connection.id}` === sel,
    )!;
    title = c.connection.name;
    body = (
      <>
        <dl className="ox-facts">
          <dt>Kind</dt>
          <dd>{c.connection.kind}</dd>
          <dt>Host</dt>
          <dd>{c.connection.host}</dd>
          <dt>Matched</dt>
          <dd>{c.matched}</dd>
          <dt>Customer</dt>
          <dd>{c.connection.customer ?? "none"}</dd>
        </dl>
        <p className="ox-muted ox-small">
          An OpsX link, not an AWS relationship: if this server stops, this
          connection's checks become Unknown.
        </p>
        <Link to="/connections/manage">Open connections</Link>
      </>
    );
  } else if (sel.startsWith("dep:") || sel.startsWith("imp:")) {
    const [, type, id] = sel.split(":");
    const d = [...x.relations.dependsOn, ...x.relations.impacted].find(
      (y) => y.type === type && y.id === id,
    );
    title = d?.name ?? id ?? "";
    body = (
      <>
        <p className="ox-muted">
          {typeLabel(type!)} · {d?.via.replace(/_/g, " ")}
        </p>
        {d?.row && <Link to={`/aws/resource/${d.row}`}>Open it</Link>}
      </>
    );
  } else {
    title = r.name;
    body = (
      <dl className="ox-facts">
        <dt>ID</dt>
        <dd>
          <code>{r.id}</code>
        </dd>
        {x.network && (
          <>
            <dt>Addresses</dt>
            <dd>
              {x.network.privateIp ?? "—"} · {publicText(x.network.publicIp)}
            </dd>
          </>
        )}
        {r.config.imageId && (
          <>
            <dt>Image</dt>
            <dd>
              <code>{r.config.imageId}</code> {r.config.platform ?? ""}
            </dd>
          </>
        )}
        {r.config.launchTime && (
          <>
            <dt>Launched</dt>
            <dd>{new Date(r.config.launchTime).toLocaleString()}</dd>
          </>
        )}
        <dt>First seen</dt>
        <dd>{new Date(x.firstSeen).toLocaleString()}</dd>
        {x.arn && (
          <>
            <dt>ARN</dt>
            <dd>
              <code>{x.arn}</code>
            </dd>
          </>
        )}
      </dl>
    );
  }
  return (
    <aside className="ws2-insp" aria-label="Inspector">
      <p className="ox-muted ox-small">
        Inspector{" "}
        {sel !== "self" && (
          <button
            type="button"
            className="aws-link"
            onClick={() => onSelect("self")}
          >
            · back to {r.name}
          </button>
        )}
      </p>
      <h2>{title}</h2>
      {body}
      {operate}
    </aside>
  );
}

// CPU and network as real charts (axes, units, times, hover) over the global window; memory and disk from Splunk.
function HealthCharts({ x, hours }: { x: R360; hours: number }) {
  const r = x.resource;
  const m = useLoad(
    () =>
      api.get<{ rows: Array<{ metric: string; at: string; value: number }> }>(
        `/aws/metrics/${x.account.id}/${r.region}/${r.id}?hours=${hours}`,
      ),
    [r.id, hours],
  );
  const by = useMemo(() => {
    const o: Record<string, Array<{ t: number; v: number | null }>> = {};
    for (const p of m.data?.rows ?? [])
      (o[p.metric] ??= []).push({ t: new Date(p.at).getTime(), v: p.value });
    return o;
  }, [m.data]);
  const mb = (ps?: Array<{ t: number; v: number | null }>) => (ps ?? []).map((p) => ({ t: p.t, v: p.v === null ? null : p.v / 1e6 }));
  const sh = x.opsx?.splunkHost;
  const window = hours >= 168 ? "7 days" : `${hours} hours`;
  return (
    <section className="ws2-health" aria-label="Health">
      <div className="ws2-canvas-head">
        <h2>Health · last {window}</h2>
        <span className="ox-muted ox-small">
          CloudWatch, 5-minute points · change the window in the bar above
        </span>
      </div>
      {m.error ? (
        <p className="ox-muted">Metrics couldn't be loaded.</p>
      ) : !m.data ? (
        <p className="ox-muted">Loading metrics…</p>
      ) : !by.cpu?.length ? (
        <p className="ox-muted">
          No CloudWatch points read for this instance in the last {window}.
        </p>
      ) : (
        <div className="ws2-charts">
          <figure className="ws2-chart">
            <figcaption>CPU utilisation · % of the instance's vCPUs</figcaption>
            <TimeChart label="CPU utilisation" unit="%" series={[{ name: "CPU", points: by.cpu }]} limits={[{ value: 90, label: "90%", tone: "warn" }]} height={190} W={620} />
          </figure>
          <figure className="ws2-chart">
            <figcaption>Network · MB per 5 minutes (solid in, dashed out)</figcaption>
            <TimeChart
              label="Network"
              unit=" MB"
              series={[
                { name: "In", points: mb(by.net_in), tone: "primary" },
                { name: "Out", points: mb(by.net_out), tone: "info", dashed: true },
              ]}
              height={190}
              W={620}
            />
          </figure>
        </div>
      )}
      <p className="ox-small ws2-mem">
        <b>Memory and disk: </b>
        {sh && (sh.memPercent !== null || sh.partitions.length) ? (
          <>
            memory {sh.memPercent?.toFixed(0) ?? "?"}% used
            {sh.partitions
              .map(
                (p) =>
                  ` · ${p.mount} ${p.usedPercent?.toFixed(0) ?? "?"}% full`,
              )
              .join("")}{" "}
            (Splunk's own report, {sinceAgo(sh.time)})
          </>
        ) : (
          <span className="ox-muted">
            not measured. CloudWatch needs its agent on the instance for these
            {x.opsx?.connections.length ? "; Splunk hasn't reported them" : ""}.
          </span>
        )}
      </p>
    </section>
  );
}

// Allowed actions first; blocked ones grouped by their single reason.
const NEEDS_STATE: Record<string, string> = { "ec2.start": "stopped", "ec2.stop": "running", "ec2.reboot": "running", "ec2.resize": "stopped" };
function OperateGroups({
  actions: all,
  usable,
  blockedWhy,
  onPick,
  state,
}: {
  actions: CatalogAction[];
  usable: (a: CatalogAction) => boolean;
  blockedWhy: (a: CatalogAction) => string;
  onPick: (a: CatalogAction) => void;
  state: string | null;
}) {
  if (!all.length) return <p className="ox-muted">OpsX can't change this kind of resource yet.</p>;
  // Actions that can't apply to the current state (start a running instance) are listed apart, with the reason.
  const off = state ? all.filter((a) => NEEDS_STATE[a.id] && NEEDS_STATE[a.id] !== state) : [];
  const actions = all.filter((a) => !off.includes(a));
  const ok = actions.filter(usable);
  const blocked = new Map<string, CatalogAction[]>();
  for (const a of actions.filter((y) => !usable(y)))
    blocked.set(blockedWhy(a), [...(blocked.get(blockedWhy(a)) ?? []), a]);
  return (
    <div className="ws-operate">
      {ok.length > 0 && (
        <ul className="ws-ops">
          {ok.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className="aws-link"
                onClick={() => onPick(a)}
              >
                {a.label}
              </button>
              <span className="ox-small ox-muted">
                {a.policy.decision === "approve"
                  ? `needs ${a.policy.approvals === 2 ? "two approvals" : "approval"}`
                  : "allowed now"}{" "}
                · {a.risk} risk
              </span>
            </li>
          ))}
        </ul>
      )}
      {[...blocked.entries()].map(([why, xs]) => (
        <div key={why} className="ws-blockgroup">
          <p className="ox-small ws-blocked">{why}</p>
          <p className="ox-small ox-muted">
            Not available: {xs.map((a) => a.label.toLowerCase()).join(", ")}.
          </p>
        </div>
      ))}
      {off.length > 0 && (
        <p className="ox-small ox-muted">
          Not for a {state} instance: {off.map((a) => `${a.label.toLowerCase()} (needs it ${NEEDS_STATE[a.id]})`).join(", ")}.
        </p>
      )}
    </div>
  );
}
