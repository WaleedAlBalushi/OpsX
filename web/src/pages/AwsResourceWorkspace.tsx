import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import {
  Chip,
  Fold,
  Section,
  Spark,
  StateText,
  Timeline,
  fmtMoney,
  type Tone,
} from "../console/ops";
import { OperationDrawer, RequestDrawer } from "./AwsControl";
import { typeLabel } from "./AwsDiscovery";
import type { R360, Rule } from "./AwsResource360";

// Resource 360° workspace (redesign benchmark B, docs/REDESIGN_PLAN.md §5.2). One page answers: what is it and who
// owns it, is it healthy, how is it exposed, is it backed up, what does it cost, what depends on it, what changed —
// and what am I allowed to do with it. Every answer names its source; unknowns are stated, never filled in.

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
  return name
    ? `${name} (${r.protocol.toUpperCase()} ${p})`
    : `${r.protocol.toUpperCase()} ${p}`;
}
const fromText = (r: Rule) => {
  const src = [...(r.cidrs ?? []), ...(r.ipv6 ?? [])].map((c) =>
    c === "0.0.0.0/0" || c === "::/0" ? "anywhere on the internet" : c,
  );
  const groups = (r.groups ?? []).map((g) => `group ${g.id}`);
  return (
    [
      ...src,
      ...groups,
      ...(r.prefixLists ?? []).map((p) => `prefix list ${p}`),
    ].join(", ") || "—"
  );
};
const publicText = (p: string | null | undefined) =>
  !p || p === "none" || p === "no" ? "no public address" : /^yes/.test(p) ? "has a public address (OpsX doesn't store it)" : `${p} public`;
const REL: Record<string, string> = { attached_to: "attached", in_subnet: "runs in", uses: "uses", in_vpc: "in", routes_to: "routes to", member_of: "member of", targets: "targets" };
const rel = (v: string) => REL[v] ?? v.replace(/_/g, " ");
// Preferred order of quick actions on the header (the rest are under Operate).
const QUICK = [
  "ec2.start",
  "ec2.stop",
  "ec2.reboot",
  "ec2.create_image",
  "ebs.snapshot",
  "snapshot.restore_test",
  "sg.ingress_remove",
  "ec2.tags",
];

export function ResourceWorkspace({ x }: { x: R360 }) {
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
  const [request, setRequest] = useState<{
    row: string;
    action: CatalogAction;
  } | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const isInstance = r.type === "ec2_instance";
  const open = (x.network?.securityGroups ?? []).flatMap((g) =>
    (g.ingress ?? []).filter(WORLD).map((rule) => ({ g, rule })),
  );
  const vols = x.storage?.volumes ?? [];
  const backup = new Map((x.backup?.volumes ?? []).map((v) => [v.volume, v]));
  const noSnap = vols.filter(
    (v) => x.backup?.readable && !backup.get(v.id)?.last,
  );
  const changes7 = x.activity.changes.filter(
    (c) => Date.now() - new Date(c.at).getTime() < 7 * 86_400_000,
  ).length;
  const usable = (a: CatalogAction) =>
    !cat.data?.paused &&
    a.connection === "ready" &&
    a.policy.decision !== "deny";
  const reasonOf = (a: CatalogAction) =>
    cat.data?.paused
      ? "All operations are paused by an admin."
      : a.connection === "missing"
        ? `No ${a.tier}-tier change connection for this account (Accounts & Access › Control Center).`
        : a.connection === "disabled"
          ? "The change connection is switched off."
          : a.policy.decision === "deny"
            ? a.policy.reason
            : a.policy.decision === "approve"
              ? `Needs approval. ${a.policy.reason}`
              : a.policy.reason;
  const quick = (cat.data?.actions ?? [])
    .filter((a) => QUICK.includes(a.id) && usable(a))
    .sort((a, b) => QUICK.indexOf(a.id) - QUICK.indexOf(b.id))
    .slice(0, 4);

  const answers: Array<{
    k: string;
    label: string;
    text: string;
    tone: Tone;
    to: string;
  }> = [
    {
      k: "health",
      label: "Health",
      text: x.goneAt ? "Deleted" : x.health.word,
      tone: x.goneAt ? "unk" : (TONE[x.health.tone] ?? "info"),
      to: "#ws-health",
    },
    {
      k: "exposure",
      label: "Exposure",
      text: !x.network
        ? "No network"
        : open.length
          ? `${[...new Set(open.map((o) => ruleText(o.rule)))].join(", ")} open to the internet`
          : "Nothing open to the internet",
      tone: !x.network ? "unk" : open.length ? "bad" : "ok",
      to: "#ws-exposure",
    },
    {
      k: "backup",
      label: "Backups",
      text: !vols.length
        ? "No volume"
        : !x.backup?.readable
          ? "Snapshots can't be read"
          : noSnap.length
            ? `${noSnap.length} of ${vols.length} volume${vols.length === 1 ? "" : "s"} without a snapshot`
            : vols.every((v) => backup.get(v.id)?.tested_ok)
              ? "Recovery verified"
              : "Backed up, not restore-tested",
      tone:
        !vols.length || !x.backup?.readable
          ? "unk"
          : noSnap.length
            ? "warn"
            : vols.every((v) => backup.get(v.id)?.tested_ok)
              ? "ok"
              : "unk",
      to: "#ws-storage",
    },
    {
      k: "cost",
      label: "Cost",
      text: !x.costConnected
        ? "No billing connection"
        : x.cost?.services.length
          ? `${x.cost.services
              .map((s) =>
                s.service.replace(
                  "Amazon Elastic Compute Cloud - Compute",
                  "EC2 compute",
                ),
              )
              .slice(0, 1)
              .join(
                "",
              )}: ${fmtMoney(x.cost.services[0]!.mtd, x.cost.unit)} (account-wide)`
          : "Not attributed",
      tone: x.costConnected ? "info" : "unk",
      to: "#ws-cost",
    },
    {
      k: "changes",
      label: "Changes (7 days)",
      text: changes7
        ? `${changes7} change${changes7 === 1 ? "" : "s"} seen`
        : "No change seen",
      tone: "info",
      to: "#ws-changes",
    },
  ];

  return (
    <div className="ox-page ws">
      {/* Identity and status */}
      <header className="ws-head">
        <div className="ws-title">
          <h1>{r.name}</h1>
          <p className="ws-sub">
            {typeLabel(r.type)}
            {r.config.instanceType ? ` · ${r.config.instanceType}` : ""}
            {x.network?.zone ? ` · ${x.network.zone}` : ` · ${r.region}`} ·{" "}
            {x.account.name}
            {x.account.awsAccount ? ` (${x.account.awsAccount})` : ""} ·{" "}
            <code>{r.id}</code>
          </p>
          <p className="ws-status">
            <StateText
              tone={x.goneAt ? "unk" : (TONE[x.health.tone] ?? "info")}
            >
              {x.goneAt ? "Deleted" : x.health.word}
            </StateText>
            <span className="ox-muted">read {sinceAgo(r.observedAt)}</span>
            <span className="ox-muted">
              {x.customer.name
                ? `Customer ${x.customer.name} (${x.customer.how === "tag_rule" ? "tag rule" : "account"})`
                : x.customer.how === "conflict"
                  ? "Customer: conflicting tag rules"
                  : "No customer attributed"}
            </span>
            <span className="ox-muted">
              {x.opsx?.connections.length
                ? `Monitored in OpsX as ${x.opsx.connections.map((c) => c.connection.name).join(", ")}`
                : "Not monitored by OpsX"}
            </span>
          </p>
        </div>
        <div className="ws-actions" aria-label="Actions">
          {quick.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`btn btn-sm${a.id === "ec2.stop" || a.id === "ec2.reboot" ? "" : " btn-primary"}`}
              onClick={() => setRequest({ row, action: a })}
              title={reasonOf(a)}
            >
              {a.label
                .replace(" instance", "")
                .replace("Create machine image (AMI)", "Image")}
            </button>
          ))}
          <a className="btn btn-sm" href="#ws-operate">
            {quick.length ? "More…" : "Actions"}
          </a>
        </div>
      </header>

      {/* Five answers at a glance; each opens its section */}
      <nav className="ws-answers" aria-label="At a glance">
        {answers.map((a) => (
          <a key={a.k} href={a.to} className={`ws-answer t-${a.tone}`}>
            <span className="ws-answer-label">{a.label}</span>
            <span className="ws-answer-text">{a.text}</span>
          </a>
        ))}
      </nav>

      {x.gaps.length > 0 && (
        <p className="ws-gaps" role="status">
          Not read for this resource: {x.gaps.map((g) => g.part).join(", ")}.
          Shown as unknown, never filled in.{" "}
          <Link to="/aws/accounts?view=accounts">What access is missing</Link>
        </p>
      )}

      <div className="ox-grid">
        <div className="ox-col">
          <Section
            id="ws-health"
            title={isInstance ? "Health · last 24 hours" : "Health"}
            aside={
              <span>CloudWatch{x.opsx?.splunkHost ? " + Splunk" : ""}</span>
            }
          >
            {isInstance ? (
              <InstanceHealth x={x} />
            ) : (
              <p className="ox-muted">{x.health.word} (AWS state).</p>
            )}
          </Section>

          {x.network && (
            <Section
              id="ws-exposure"
              title="Exposure and access"
              aside={<span>what AWS configuration allows</span>}
            >
              <dl className="ox-facts">
                <dt>Address</dt>
                <dd>
                  {x.network.privateIp ?? "—"} private ·{" "}
                  {publicText(x.network.publicIp)}
                  {x.network.elasticIp ? ` (Elastic IP)` : ""}
                </dd>
                <dt>Network path</dt>
                <dd>
                  {x.network.subnet ? (
                    <>
                      {x.network.subnet.row ? (
                        <Link to={`/aws/resource/${x.network.subnet.row}`}>
                          {x.network.subnet.name}
                        </Link>
                      ) : (
                        x.network.subnet.name
                      )}{" "}
                      in {x.network.vpc ? x.network.vpc.name : "a VPC"}:{" "}
                      <b>{x.network.tier.tier}</b> — {x.network.tier.why}
                    </>
                  ) : (
                    "no subnet read"
                  )}
                </dd>
              </dl>
              <ul className="ws-rules">
                {x.network.securityGroups.map((g) =>
                  (g.ingress ?? []).length ? (
                    (g.ingress ?? []).map((rule, i) => (
                      <li
                        key={`${g.id}${i}`}
                        className={WORLD(rule) ? "is-open" : ""}
                      >
                        <span className="ws-rule-what">{ruleText(rule)}</span>
                        <span className="ws-rule-from">
                          from {fromText(rule)}
                        </span>
                        <span className="ws-rule-by">
                          via{" "}
                          {g.row ? (
                            <Link to={`/aws/resource/${g.row}`}>{g.name}</Link>
                          ) : (
                            g.name
                          )}
                        </span>
                      </li>
                    ))
                  ) : (
                    <li key={g.id}>
                      <span className="ws-rule-what">No inbound rule</span>
                      <span className="ws-rule-from" />
                      <span className="ws-rule-by">{g.name}</span>
                    </li>
                  ),
                )}
              </ul>
              {open.length > 0 && (
                <p className="ox-muted ox-small">
                  A rule allows connections; it doesn't prove a service listens
                  or can be exploited. A network ACL can still block it
                  {x.network.nacl ? "" : " (the ACL wasn't read)"}.
                </p>
              )}
              {(x.security.indicators.length > 0 ||
                x.security.findings.length > 0) && (
                <Fold
                  label={`${x.security.indicators.length} OpsX rule${x.security.indicators.length === 1 ? "" : "s"} and ${x.security.findings.length} AWS finding${x.security.findings.length === 1 ? "" : "s"} name this resource`}
                >
                  <ul className="ox-evidence">
                    {x.security.indicators.map((i) => (
                      <li key={i.id}>
                        <b>{i.title}</b> — {i.limits}
                      </li>
                    ))}
                    {x.security.findings.map((f) => (
                      <li key={f.id}>
                        <code>{f.source}</code> {f.name} ({f.severity})
                      </li>
                    ))}
                  </ul>
                </Fold>
              )}
            </Section>
          )}

          {vols.length > 0 && (
            <Section
              id="ws-storage"
              title="Storage and backups"
              aside={<Link to="/aws/recovery">Recovery</Link>}
            >
              <ul className="ws-vols">
                {vols.map((v) => {
                  const b = backup.get(v.id);
                  const state: [string, Tone] = !x.backup?.readable
                    ? ["snapshots can't be read", "unk"]
                    : !b?.last
                      ? ["no snapshot", "warn"]
                      : b.tested_ok
                        ? [`restore verified ${sinceAgo(b.tested_at)}`, "ok"]
                        : [
                            `last snapshot ${sinceAgo(b.last)} · never restore-tested`,
                            "unk",
                          ];
                  return (
                    <li key={v.id}>
                      <div>
                        {v.row ? (
                          <Link to={`/aws/resource/${v.row}`}>
                            {v.name || v.id}
                          </Link>
                        ) : (
                          v.name || v.id
                        )}
                        <span className="ox-muted">
                          {" "}
                          {v.sizeGiB ?? "?"} GiB {v.volumeType ?? ""} ·{" "}
                          {v.device ?? "no device"} ·{" "}
                          {v.encrypted
                            ? "encrypted"
                            : v.encrypted === false
                              ? "not encrypted"
                              : "encryption unknown"}
                        </span>
                      </div>
                      <StateText tone={state[1]}>{state[0]}</StateText>
                      {v.row && (
                        <VolumeAction
                          volumeRow={v.row}
                          snapshotRow={b?.snapshot_row ?? null}
                          onRequest={(row2, a) =>
                            setRequest({ row: row2, action: a })
                          }
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          <Section
            id="ws-deps"
            title="Dependencies"
            aside={
              x.network ? (
                <Link
                  to={`/aws/explore?view=map&focus=${encodeURIComponent(`${r.type}:${r.id}`)}`}
                >
                  open in the map
                </Link>
              ) : undefined
            }
          >
            <DependencyHub x={x} />
          </Section>

          <Section id="ws-changes" title="Changes and operations">
            <Timeline
              items={[
                ...x.activity.changes.map((c) => ({
                  at: c.at,
                  title: `${c.kind === "changed" ? `${(c.fields ?? []).join(", ") || "configuration"} changed` : c.kind}`,
                  meta:
                    c.source === "cloudtrail"
                      ? "seen after a CloudTrail call"
                      : c.source === "config"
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
                  title: `OpsX operation #${o.number}: ${o.action} — ${o.status}`,
                  meta: `requested by ${o.requester}${o.error ? ` · ${o.error}` : ""}`,
                  tone: (o.status === "succeeded"
                    ? "ok"
                    : o.status === "failed"
                      ? "bad"
                      : "info") as Tone,
                })),
              ]
                .sort((a, b) => b.at.localeCompare(a.at))
                .slice(0, 15)}
              empty={
                x.activity.trailGap
                  ? `No change seen. ${x.activity.trailGap}`
                  : "No change seen since OpsX started reading this resource."
              }
            />
          </Section>
        </div>

        <div className="ox-col">
          <Section
            id="ws-operate"
            title="Operate"
            aside={
              cat.data?.paused ? (
                <b className="ox-stale">paused</b>
              ) : (
                <span>read-only role reads · operator role changes</span>
              )
            }
          >
            {!cat.data ? (
              <p className="ox-muted">Loading what you may do…</p>
            ) : !cat.data.actions.length ? (
              <p className="ox-muted">
                OpsX can't change this kind of resource yet.
              </p>
            ) : (
              <OperateList actions={cat.data.actions} usable={usable} reasonOf={reasonOf} onPick={(a) => setRequest({ row, action: a })} />
            )}
            {cat.data?.busy && (
              <p className="ox-small ox-muted">
                Operation #{cat.data.busy.number} is{" "}
                {cat.data.busy.status.replace("_", " ")}; a new one waits until
                it ends.
              </p>
            )}
            {(ops.data ?? []).length > 0 && (
              <Fold label={`Recent operations (${ops.data!.length})`}>
                <ul className="ox-evidence">
                  {ops.data!.slice(0, 6).map((o) => (
                    <li key={o.id}>
                      <button
                        type="button"
                        className="aws-link"
                        onClick={() => setOp(o.id)}
                      >
                        #{o.number} {o.action}
                      </button>{" "}
                      {o.status} · {sinceAgo(o.requested_at)}
                    </li>
                  ))}
                </ul>
              </Fold>
            )}
          </Section>

          <Section
            id="ws-cost"
            title="Cost"
            aside={<Link to="/aws/cost">Cost</Link>}
          >
            {!x.costConnected ? (
              <p className="ox-muted">
                No billing connection: cost is unknown.
              </p>
            ) : x.cost?.services.length ? (
              <>
                <ul className="ws-cost">
                  {x.cost.services.map((s) => (
                    <li key={s.service}>
                      <span>{s.service}</span>
                      <b className="ox-num">{fmtMoney(s.mtd, x.cost!.unit)}</b>
                    </li>
                  ))}
                </ul>
                <p className="ox-muted ox-small">
                  This month, for the whole account: AWS bills{" "}
                  {typeLabel(r.type)}s per service, not per
                  resource. A per-resource figure needs resource-level data in
                  Cost Explorer (a paid setting), so OpsX doesn't estimate one.
                </p>
              </>
            ) : (
              <p className="ox-muted">
                No cost attributed to this kind of resource.
              </p>
            )}
            {(x.cost?.recommendations.length ?? 0) > 0 && (
              <p className="ox-small">
                {x.cost!.recommendations.length} AWS savings recommendation(s)
                for this resource.
              </p>
            )}
          </Section>

          {x.iam && (
            <Section title="Identity">
              <dl className="ox-facts">
                <dt>Instance role</dt>
                <dd>
                  {x.iam.role && "name" in x.iam.role ? (
                    x.iam.role.row ? (
                      <Link to={`/aws/resource/${x.iam.role.row}`}>
                        {x.iam.role.name}
                      </Link>
                    ) : (
                      x.iam.role.name
                    )
                  ) : x.iam.profile ? (
                    x.iam.profile.split("/").pop()
                  ) : (
                    "none"
                  )}
                </dd>
                {x.iam.role && "attached" in x.iam.role && (
                  <>
                    <dt>Policies</dt>
                    <dd>
                      {x.iam.role.attached.map((p) => p.name).join(", ") ||
                        "none attached"}
                    </dd>
                  </>
                )}
              </dl>
              <p className="ox-muted ox-small">{x.iam.note}</p>
            </Section>
          )}

          <Section title="Facts">
            <dl className="ox-facts">
              <dt>ID</dt>
              <dd>
                <code>{r.id}</code>
              </dd>
              {x.arn && (
                <>
                  <dt>ARN</dt>
                  <dd>
                    <code>{x.arn}</code>
                  </dd>
                </>
              )}
              {r.config.imageId && (
                <>
                  <dt>Image</dt>
                  <dd>
                    <code>{r.config.imageId}</code> ·{" "}
                    {r.config.platform ?? "platform unknown"}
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
              <dd>{new Date(x.firstSeen).toLocaleString()} by OpsX</dd>
              <dt>Read by</dt>
              <dd>
                {x.collector.title} ({x.collector.source})
              </dd>
            </dl>
          </Section>
        </div>
      </div>

      {request && (
        <RequestDrawer
          target={{ resourceRow: request.row }}
          action={request.action}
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

// CPU and network from CloudWatch (5-minute points, last 24 h); memory and disk from Splunk when OpsX monitors it.
function InstanceHealth({ x }: { x: R360 }) {
  const r = x.resource;
  const m = useLoad(
    () =>
      api.get<{ rows: Array<{ metric: string; at: string; value: number }> }>(
        `/aws/metrics/${x.account.id}/${r.region}/${r.id}?hours=24`,
      ),
    [r.id],
  );
  const series = useMemo(() => {
    const by: Record<string, Array<{ t: number; v: number | null }>> = {};
    for (const p of m.data?.rows ?? [])
      (by[p.metric] ??= []).push({ t: new Date(p.at).getTime(), v: p.value });
    return by;
  }, [m.data]);
  const stat = (k: string) => {
    const v = (series[k] ?? []).map((p) => p.v ?? 0);
    return v.length
      ? {
          avg: v.reduce((a, b) => a + b, 0) / v.length,
          max: Math.max(...v),
          last: v.at(-1)!,
          n: v.length,
        }
      : null;
  };
  const cpu = stat("cpu");
  const nin = stat("net_in");
  const nout = stat("net_out");
  const fail = stat("status_failed");
  const mb = (b: number) =>
    b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`;
  const sh = x.opsx?.splunkHost;
  if (m.error) return <p className="ox-muted">Metrics couldn't be loaded.</p>;
  if (!m.data) return <p className="ox-muted">Loading metrics…</p>;
  if (!cpu)
    return (
      <p className="ox-muted">
        No CloudWatch points read for this instance in the last 24 hours.
      </p>
    );
  return (
    <div className="ws-health">
      <div className="ws-metric">
        <span className="ws-metric-name">CPU</span>
        <Spark
          points={series.cpu!}
          max={100}
          label="CPU utilisation, last 24 hours"
        />
        <span className="ws-metric-val">
          <b>{cpu.last.toFixed(0)}%</b> now · avg {cpu.avg.toFixed(0)}% · peak{" "}
          {cpu.max.toFixed(0)}%
        </span>
      </div>
      {nin && (
        <div className="ws-metric">
          <span className="ws-metric-name">Network in</span>
          <Spark points={series.net_in!} label="Network in, last 24 hours" />
          <span className="ws-metric-val">
            <b>{mb(nin.avg * nin.n)}</b> in 24 h
          </span>
        </div>
      )}
      {nout && (
        <div className="ws-metric">
          <span className="ws-metric-name">Network out</span>
          <Spark points={series.net_out!} label="Network out, last 24 hours" />
          <span className="ws-metric-val">
            <b>{mb(nout.avg * nout.n)}</b> in 24 h
          </span>
        </div>
      )}
      <div className="ws-metric">
        <span className="ws-metric-name">Status checks</span>
        <span className="ws-metric-wide">
          {fail
            ? fail.max > 0
              ? `failed at least once in 24 h`
              : "no failure in 24 h"
            : "not read"}
        </span>
      </div>
      <div className="ws-metric">
        <span className="ws-metric-name">Memory, disk</span>
        <span className="ws-metric-wide">
          {sh && (sh.memPercent !== null || sh.partitions.length) ? (
            <>
              memory {sh.memPercent?.toFixed(0) ?? "?"}% used
              {sh.partitions
                .map(
                  (p) =>
                    ` · ${p.mount} ${p.usedPercent?.toFixed(0) ?? "?"}% full`,
                )
                .join("")}{" "}
              <span className="ox-muted">
                (Splunk's own report, {sinceAgo(sh.time)})
              </span>
            </>
          ) : (
            <span className="ox-muted">
              not measured: CloudWatch needs its agent on the instance for these
              {x.opsx?.connections.length
                ? "; Splunk hasn't reported them"
                : ""}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

// Snapshot or restore-test a volume from here (its own catalog decides what is allowed).
function VolumeAction({
  volumeRow,
  snapshotRow,
  onRequest,
}: {
  volumeRow: string;
  snapshotRow: string | null;
  onRequest: (row: string, a: CatalogAction) => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const go = async (row: string, id: string) => {
    setErr(null);
    try {
      const c = await api.get<Catalog>(
        `/aws/operations/catalog?resourceRow=${row}`,
      );
      const a = c.actions.find((x) => x.id === id);
      if (!a) return setErr("Not available for this resource.");
      if (c.paused || a.connection !== "ready" || a.policy.decision === "deny")
        return setErr(
          c.paused
            ? "Operations are paused."
            : a.connection !== "ready"
              ? `No ${a.tier}-tier change connection.`
              : a.policy.reason,
        );
      onRequest(row, a);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't check.");
    }
  };
  return (
    <span className="ws-vol-actions">
      <button
        type="button"
        className="aws-link"
        onClick={() => void go(volumeRow, "ebs.snapshot")}
      >
        Create snapshot
      </button>
      {snapshotRow && (
        <button
          type="button"
          className="aws-link"
          onClick={() => void go(snapshotRow, "snapshot.restore_test")}
        >
          Restore test
        </button>
      )}
      {err && <span className="ws-blocked ox-small">{err}</span>}
    </span>
  );
}

// What this resource depends on (left) and what depends on it (right), plus where OpsX uses it. Only relationships
// read from AWS or recorded in OpsX; dashed = OpsX link, not an AWS relationship.
function DependencyHub({ x }: { x: R360 }) {
  const r = x.resource;
  const left = x.relations.dependsOn.filter((d) => d.depth === 1).slice(0, 7);
  const rightAws = x.relations.impacted
    .filter((d) => d.depth === 1)
    .slice(0, 5);
  const rightOps = (x.opsx?.connections ?? []).map((c) => ({
    name: c.connection.name,
    type: `OpsX ${c.connection.kind} connection`,
    row: null as string | null,
    via: `matched by ${c.matched}`,
  }));
  const right = [
    ...rightAws.map((d) => ({
      name: d.name,
      type: typeLabel(d.type),
      row: d.row,
      via: d.via,
    })),
    ...rightOps,
  ];
  const more =
    x.relations.dependsOn.length -
    left.length +
    (x.relations.impacted.length - rightAws.length);
  const H = Math.max(left.length, right.length, 1) * 44 + 16;
  const y = (i: number, n: number) =>
    8 + (H - 16) * ((i + 0.5) / Math.max(n, 1));
  if (!left.length && !right.length)
    return (
      <p className="ox-muted">
        No relationship read from AWS for this resource
        {x.relations.impactSource.kind === "unknown"
          ? " (some reads are missing)"
          : ""}
        .
      </p>
    );
  return (
    <div className="ws-hub">
      <div className="ws-hub-col">
        <span className="ws-hub-h">Depends on</span>
        {left.map((d) => (
          <Chip
            key={`${d.type}${d.id}`}
            to={d.row ? `/aws/resource/${d.row}` : null}
            detail={`${typeLabel(d.type)} · ${rel(d.via)}`}
          >
            {d.name}
          </Chip>
        ))}
        {!left.length && (
          <span className="ox-muted ox-small">nothing read</span>
        )}
      </div>
      <svg
        className="ws-hub-lines"
        viewBox={`0 0 200 ${H}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {left.map((_, i) => (
          <path
            key={`l${i}`}
            d={`M0,${y(i, left.length)} C60,${y(i, left.length)} 60,${H / 2} 100,${H / 2}`}
          />
        ))}
        {right.map((d, i) => (
          <path
            key={`r${i}`}
            className={d.type.startsWith("OpsX") ? "is-opsx" : ""}
            d={`M100,${H / 2} C140,${H / 2} 140,${y(i, right.length)} 200,${y(i, right.length)}`}
          />
        ))}
        <circle cx="100" cy={H / 2} r="7" />
      </svg>
      <div className="ws-hub-col">
        <span className="ws-hub-h">Depends on it</span>
        {right.map((d, i) => (
          <Chip
            key={`${d.name}${i}`}
            to={d.row ? `/aws/resource/${d.row}` : null}
            detail={`${d.type} · ${d.via}`}
          >
            {d.name}
          </Chip>
        ))}
        {!right.length && (
          <span className="ox-muted ox-small">nothing known</span>
        )}
      </div>
      <p className="ws-hub-note ox-muted ox-small">
        <b>{r.name}</b> in the middle. Solid lines: relationships AWS reports.
        Dashed: where OpsX uses it. Application traffic (for example forwarders
        sending data here) isn't visible in AWS configuration
        {more > 0
          ? `; ${more} more indirect relationship(s) in the details below`
          : ""}
        .
      </p>
    </div>
  );
}

// Actions grouped: what you can do now, then what is blocked, each blocking reason said once.
function OperateList({
  actions,
  usable,
  reasonOf,
  onPick,
}: {
  actions: CatalogAction[];
  usable: (a: CatalogAction) => boolean;
  reasonOf: (a: CatalogAction) => string;
  onPick: (a: CatalogAction) => void;
}) {
  const ok = actions.filter(usable);
  const blocked = new Map<string, CatalogAction[]>();
  for (const a of actions.filter((x) => !usable(x))) blocked.set(reasonOf(a), [...(blocked.get(reasonOf(a)) ?? []), a]);
  return (
    <div className="ws-operate">
      {ok.length > 0 && (
        <ul className="ws-ops">
          {ok.map((a) => (
            <li key={a.id}>
              <button type="button" className="aws-link" onClick={() => onPick(a)}>
                {a.label}
              </button>
              <span className="ox-small ox-muted">
                {a.policy.decision === "approve" ? `needs ${a.policy.approvals === 2 ? "two approvals" : "approval"}` : "allowed now"} · {a.risk} risk
              </span>
            </li>
          ))}
        </ul>
      )}
      {[...blocked.entries()].map(([why, xs]) => (
        <div key={why} className="ws-blockgroup">
          <p className="ox-small ws-blocked">{why}</p>
          <p className="ox-small ox-muted">Not available: {xs.map((a) => a.label.toLowerCase()).join(", ")}.</p>
        </div>
      ))}
    </div>
  );
}
