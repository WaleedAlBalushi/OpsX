import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar, KeyValues } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { customerParam } from "../scope-url";
import { sinceAgo } from "../console/ui";
import { Disclosure, Drawer, EmptyState } from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import "./aws.css";

// Unified Activity Log (Cloud Operations Phase 1, docs/CLOUD_OPERATIONS_PLAN.md). One question: what happened, who
// did it, and what can't OpsX see? Owner API: GET /api/activity (+ /facets, /visibility, /verify, /export, /:id).
// Activity without an approved change is labelled as such, never as "unauthorized".

interface Res {
  type: string | null;
  id: string;
  name?: string | null;
}
export interface Ev {
  id: string;
  occurred_at: string;
  observed_at: string;
  source: string;
  source_event_id: string;
  platform: "opsx" | "aws";
  category: string;
  actor: string | null;
  actor_type: string | null;
  aws_account: string | null;
  region: string | null;
  customer: string | null;
  resources: Res[];
  action: string;
  result: string;
  approval_ref: string | null;
  run_id: string | null;
  evidence: Record<string, unknown>;
  hash: string;
  change: { id: string; title: string; status: string } | null;
}
interface Detail extends Ev {
  before: unknown;
  requested: unknown;
  after: unknown;
  prev_hash: string | null;
  related: Ev[];
}
export interface Visibility {
  opsx_since: string | null;
  retention_days: number;
  copied: Array<{ source: string; updated_at: string }>;
  aws: Array<{
    account: string;
    name: string;
    region: string;
    state: string | null;
    missing_action: string | null;
    error: string | null;
    last_success: string | null;
  }>;
  limits: string[];
}
export interface Facets {
  actors: string[];
  accounts: string[];
  regions: string[];
  customers: Array<{ id: string; name: string }>;
}

const SOURCE_WORD: Record<string, string> = {
  opsx: "OpsX",
  aws_cloudtrail: "AWS API call",
  aws_change: "AWS change seen",
  workflow: "Workflow run",
  change_verify: "Change check",
};
const CATEGORY_WORD: Record<string, string> = {
  aws_call: "AWS API calls (CloudTrail)",
  aws_config: "AWS configuration changes",
  opsx: "OpsX actions",
  view: "Resources viewed",
  workflow: "Workflows",
  change: "Change Management",
  access: "Sign-in & users",
};
const RESULT_TONE: Record<string, DeckTone> = {
  succeeded: "ok",
  failed: "bad",
  partial: "warn",
  cancelled: "unk",
  pending: "info",
  unknown: "unk",
};
const PERIODS = [
  { d: 1, label: "Last 24 hours" },
  { d: 7, label: "Last 7 days" },
  { d: 30, label: "Last 30 days" },
  { d: 90, label: "Last 90 days" },
  { d: 365, label: "Last 365 days" },
];
const FILTER_KEYS = [
  "q",
  "days",
  "category",
  "result",
  "actor",
  "account",
  "region",
  "customer",
  "approval",
  "resource",
] as const;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
const stamp = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString() : "—";

export function actionLabel(e: Pick<Ev, "platform" | "action">): string {
  if (e.platform === "aws" && e.action.includes(":")) {
    const [svc, name] = e.action.split(":");
    return `${name} · ${svc}`;
  }
  if (e.action.startsWith("resource.")) return `Resource ${e.action.slice(9)}`;
  const s = e.action.replace(/[._]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const who = (a: string | null) =>
  a
    ? (a
        .match(/assumed-role\/([^/]+)\/(.+)$/)
        ?.slice(1)
        .join(" / ") ??
      (a.startsWith("arn:") ? a.split(":").pop() : a) ??
      a)
    : "Not recorded by this source";
// OpsX records name their target when the audit entry has a name; otherwise the type says more than an internal id.
const resLabel = (r: Res) =>
  r.name || (r.type && /^[0-9a-f-]{36}$/i.test(r.id) ? r.type.replace(/_/g, " ") : r.id);

function params(sp: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    // The customer is the app-wide one from the address: only a real id goes to the API ("all" means no filter).
    const v = k === "customer" ? customerParam(sp) : sp.get(k);
    if (v && k !== "days") p.set(k, v);
  }
  const days = Number(sp.get("days") ?? 7);
  p.set("from", new Date(Date.now() - days * 86_400_000).toISOString());
  return p;
}

export function Activity() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [open, setOpen] = useState<string | null>(sp.get("event"));
  const [more, setMore] = useState<Ev[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = FILTER_KEYS.map((k) => sp.get(k) ?? "").join("|");
  const p = useMemo(() => params(sp), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useLoad(
    () => api.get<{ rows: Ev[]; next: string | null }>(`/activity?${p}`),
    [p],
  );
  const vis = useLoad(() => api.get<Visibility>("/activity/visibility"), []);
  const facets = useLoad(() => api.get<Facets>("/activity/facets"), []);
  useEffect(() => {
    setMore([]);
    setNext(d.data?.next ?? null);
  }, [d.data]);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    // The customer filter is the app-wide customer (scope-url.ts): "All" is written out, or the address would refill it.
    else if (k === "customer") n.set(k, "all");
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const rows = [...(d.data?.rows ?? []), ...more];
  const days = useMemo(() => {
    const m = new Map<string, Ev[]>();
    for (const e of rows)
      m.set(day(e.occurred_at), [...(m.get(day(e.occurred_at)) ?? []), e]);
    return [...m];
  }, [rows]);
  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await api.get<{ rows: Ev[]; next: string | null }>(
        `/activity?${p}&before=${encodeURIComponent(next)}`,
      );
      setMore((m) => [...m, ...r.rows]);
      setNext(r.next);
    } finally {
      setLoadingMore(false);
    }
  };
  const f = facets.data;
  const active = FILTER_KEYS.some((k) => k !== "days" && sp.get(k));
  return (
    <>
      <Topbar crumbs={["Activity"]} />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>What happened, who did it, and what can't OpsX see?</h1>
            <p className="muted small">
              Every action through OpsX, AWS API calls from CloudTrail, the
              configuration changes OpsX confirmed, workflow runs and change
              checks, in one timeline. A record only says what its source can
              prove.
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <a
              className="btn btn-sm"
              href={`/api/activity/export?${p}&format=csv`}
            >
              Export CSV
            </a>
            <a
              className="btn btn-sm"
              href={`/api/activity/export?${p}&format=json`}
            >
              Export JSON
            </a>
          </div>
        </div>

        <VisibilityStrip v={vis.data} error={vis.error} lead={lead} />

        <form
          className="aws-filters"
          onSubmit={(e) => {
            e.preventDefault();
            set("q", q.trim());
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Action, person, resource or customer"
            aria-label="Search activity"
          />
          <button className="btn btn-sm">Search</button>
          <select
            aria-label="Period"
            value={sp.get("days") ?? "7"}
            onChange={(e) => set("days", e.target.value)}
          >
            {PERIODS.map((x) => (
              <option key={x.d} value={x.d}>
                {x.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Kind"
            value={sp.get("category") ?? ""}
            onChange={(e) => set("category", e.target.value)}
          >
            <option value="">All kinds</option>
            {Object.entries(CATEGORY_WORD)
              .filter(([k]) => lead || k !== "access")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
          <select
            aria-label="Result"
            value={sp.get("result") ?? ""}
            onChange={(e) => set("result", e.target.value)}
          >
            <option value="">Any result</option>
            {Object.keys(RESULT_TONE).map((k) => (
              <option key={k} value={k}>
                {k.charAt(0).toUpperCase() + k.slice(1)}
              </option>
            ))}
          </select>
          <select
            aria-label="Approval"
            value={sp.get("approval") ?? ""}
            onChange={(e) => set("approval", e.target.value)}
          >
            <option value="">Any approval</option>
            <option value="linked">Covered by an approved change</option>
            <option value="none">AWS calls with no approved change</option>
          </select>
          {f && f.actors.length > 0 && (
            <select
              aria-label="Who"
              value={sp.get("actor") ?? ""}
              onChange={(e) => set("actor", e.target.value)}
            >
              <option value="">Anyone</option>
              {f.actors.map((a) => (
                <option key={a} value={a}>
                  {who(a)}
                </option>
              ))}
            </select>
          )}
          {f && f.accounts.length > 0 && (
            <select
              aria-label="AWS account"
              value={sp.get("account") ?? ""}
              onChange={(e) => set("account", e.target.value)}
            >
              <option value="">All accounts</option>
              {f.accounts.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          )}
          {f && f.regions.length > 0 && (
            <select
              aria-label="Region"
              value={sp.get("region") ?? ""}
              onChange={(e) => set("region", e.target.value)}
            >
              <option value="">All Regions</option>
              {f.regions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          )}
          {f && f.customers.length > 0 && (
            <select
              aria-label="Customer"
              value={customerParam(sp) ?? ""}
              onChange={(e) => set("customer", e.target.value)}
            >
              <option value="">All customers</option>
              {f.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {sp.get("resource") && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => set("resource", "")}
              title="Clear the resource filter"
            >
              Resource {sp.get("resource")} ✕
            </button>
          )}
          {active && (
            <button
              type="button"
              className="aws-link"
              onClick={() => {
                setQ("");
                setSp(
                  new URLSearchParams(
                    sp.get("days") ? { days: sp.get("days")! } : {},
                  ),
                  { replace: true },
                );
              }}
            >
              Clear filters
            </button>
          )}
        </form>

        <ErrorNote error={d.error} />
        {!d.data && !d.error && <Loading />}
        {d.data && !rows.length && (
          <EmptyState
            title={
              active
                ? "No activity matches these filters"
                : "No activity in this period"
            }
          >
            {vis.data && !vis.data.copied.length
              ? "OpsX hasn't copied any activity yet; the worker does it every minute."
              : "Try a longer period. Activity a source didn't record can't appear here: see what this log can see above."}
          </EmptyState>
        )}
        {days.map(([label, items]) => (
          <Card
            key={label}
            title={label}
            tag={<span className="dk-note">{items.length}</span>}
          >
            <ul className="dk-lines aws-timeline">
              {items.map((e) => (
                <Row key={e.id} e={e} onOpen={setOpen} />
              ))}
            </ul>
          </Card>
        ))}
        {next && (
          <button
            className="btn btn-sm"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Loading…" : "Show older activity"}
          </button>
        )}
      </div>
      {open && (
        <EventDrawer id={open} onClose={() => setOpen(null)} onOpen={setOpen} />
      )}
    </>
  );
}

function Row({ e, onOpen }: { e: Ev; onOpen: (id: string) => void }) {
  return (
    <li>
      <span className="mono dk-note">{time(e.occurred_at)}</span>
      <Tag tone={RESULT_TONE[e.result] ?? "unk"}>{e.result}</Tag>
      <span>
        <button type="button" className="aws-link" onClick={() => onOpen(e.id)}>
          <b>{actionLabel(e)}</b>
        </button>{" "}
        {e.resources.length > 0 && (
          <span className="mono">
            {e.resources.slice(0, 2).map(resLabel).join(", ")}
          </span>
        )}
        <br />
        <span className="dk-note">
          {SOURCE_WORD[e.source] ?? e.source} · {who(e.actor)}
          {e.aws_account && ` · ${e.aws_account}`}
          {e.region && ` · ${e.region}`}
          {e.customer && ` · ${e.customer}`}
          {e.change && ` · change: ${e.change.title}`}
        </span>
      </span>
    </li>
  );
}

export function VisibilityStrip({
  v,
  error,
  lead,
}: {
  v: Visibility | null | undefined;
  error: unknown;
  lead: boolean;
}) {
  const [verify, setVerify] = useState<string | null>(null);
  if (error) return <ErrorNote error={error} />;
  if (!v) return null;
  const regions = v.aws;
  const read = regions.filter(
    (r) => r.state === "complete" || r.state === "partial",
  );
  const gaps = regions.filter(
    (r) => !(r.state === "complete" || r.state === "partial"),
  );
  const last =
    v.copied
      .map((c) => c.updated_at)
      .sort()
      .at(-1) ?? null;
  const stale = !last || Date.now() - new Date(last).getTime() > 10 * 60_000;
  return (
    <>
      <div className="dk-tiles">
        <span className="dk-tile">
          OpsX actions
          <b>
            <Tag tone="ok">Recorded</Tag>
          </b>
          <span>since {v.opsx_since ? day(v.opsx_since) : "install"}</span>
        </span>
        <span className="dk-tile">
          AWS CloudTrail
          <b>
            <Tag tone={!regions.length ? "unk" : gaps.length ? "warn" : "ok"}>
              {!regions.length
                ? "Not connected"
                : `${read.length} of ${regions.length} Regions`}
            </Tag>
          </b>
          <span>
            {!regions.length
              ? "no AWS account connected: only OpsX activity is shown"
              : gaps.length
                ? `not read: ${gaps.map((g) => `${g.region}${g.state === "denied" ? " (no permission)" : ""}`).join(", ")}`
                : "write management events, every 5 min"}
          </span>
        </span>
        <span className="dk-tile">
          Log up to date
          <b>
            <Tag tone={stale ? "warn" : "ok"}>
              {stale ? "Stale" : "Current"}
            </Tag>
          </b>
          <span>
            {last ? `copied ${sinceAgo(last)}` : "nothing copied yet"} · kept{" "}
            {v.retention_days} days
          </span>
        </span>
      </div>
      <Disclosure title="What this log can and can't see">
        <ul className="aws-steps">
          {v.limits.map((l) => (
            <li key={l}>{l}</li>
          ))}
          {gaps
            .filter((g) => g.missing_action)
            .map((g) => (
              <li key={`${g.account}${g.region}`}>
                {g.name} {g.region}: add{" "}
                <span className="mono">{g.missing_action}</span> to read its
                CloudTrail.
              </li>
            ))}
        </ul>
        {lead && (
          <p className="dk-note">
            <button
              type="button"
              className="aws-link"
              onClick={async () => {
                setVerify("Checking…");
                try {
                  const r = await api.get<{
                    ok: boolean;
                    checked: number;
                    bad_id: string | null;
                  }>("/activity/verify");
                  setVerify(
                    r.ok
                      ? `Intact: ${r.checked} records, none changed or removed.`
                      : `Broken at record ${r.bad_id}: a record was changed or removed after it was written.`,
                  );
                } catch (e) {
                  setVerify(e instanceof Error ? e.message : "Check failed.");
                }
              }}
            >
              Check that no record was changed
            </button>
            {verify && ` ${verify}`}
          </p>
        )}
      </Disclosure>
    </>
  );
}

// A run opens in its workflow: the id is the resource of a run result, or in the detail of the "run started" record.
const runLink = (e: Ev) => {
  const wf =
    e.resources.find((r) => r.type === "workflow")?.id ??
    ((e.evidence.detail as { workflow?: string } | undefined)?.workflow ?? "");
  return wf ? `/workflows/${wf}?run=${e.run_id}` : "/workflows/activity";
};
const json = (v: unknown) => JSON.stringify(v, null, 2);

export function EventDrawer({
  id,
  onClose,
  onOpen,
}: {
  id: string;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const d = useLoad(() => api.get<Detail>(`/activity/${id}`), [id]);
  const e = d.data;
  return (
    <Drawer
      title={e ? actionLabel(e) : "Activity"}
      sub={
        e
          ? `${SOURCE_WORD[e.source] ?? e.source} · ${stamp(e.occurred_at)}`
          : undefined
      }
      onClose={onClose}
    >
      <ErrorNote error={d.error} />
      {!e && !d.error && <Loading />}
      {e && (
        <div className="stack">
          <KeyValues
            rows={[
              [
                "Result",
                <Tag key="r" tone={RESULT_TONE[e.result] ?? "unk"}>
                  {e.result}
                </Tag>,
              ],
              [
                "Who",
                <span key="w" className="mono">
                  {e.actor ?? "Not recorded by this source"}
                </span>,
              ],
              ...(e.actor_type
                ? ([["Identity type", e.actor_type]] as Array<[string, string]>)
                : []),
              [
                e.category === "aws_config" ? "Observed by OpsX" : "When",
                stamp(e.occurred_at),
              ],
              ["Recorded in the log", stamp(e.observed_at)],
              ...(e.aws_account
                ? ([["AWS account", e.aws_account]] as Array<[string, string]>)
                : []),
              ...(e.region
                ? ([["Region", e.region]] as Array<[string, string]>)
                : []),
              ...(e.customer
                ? ([["Customer", e.customer]] as Array<[string, string]>)
                : []),
              [
                "Resources",
                e.resources.length ? (
                  <span key="res" className="mono">
                    {e.resources
                      .map((r) => `${r.type ? `${r.type} ` : ""}${resLabel(r)}`)
                      .join(", ")}
                  </span>
                ) : (
                  "—"
                ),
              ],
              [
                "Approval",
                e.change ? (
                  <Link key="c" to={`/changes/${e.change.id}`}>
                    Change: {e.change.title} ({e.change.status})
                  </Link>
                ) : e.approval_ref ? (
                  <span key="a" className="mono">
                    {e.approval_ref}
                  </span>
                ) : e.category === "aws_call" ? (
                  "No approved OpsX change covers this resource at this time (not necessarily unauthorized)."
                ) : (
                  "—"
                ),
              ],
              ...(e.run_id
                ? ([
                    [
                      "Workflow run",
                      <Link key="run" to={runLink(e)}>
                        Open run
                      </Link>,
                    ],
                  ] as Array<[string, ReactNode]>)
                : []),
            ]}
          />
          {(e.before != null || e.after != null) && (
            <Card title="Before and after">
              <div className="aws-diff">
                <pre className="mono small">{json(e.before)}</pre>
                <pre className="mono small">{json(e.after)}</pre>
              </div>
            </Card>
          )}
          {e.requested != null && (
            <Card title="Requested">
              <pre className="mono small">{json(e.requested)}</pre>
            </Card>
          )}
          <Card
            title="Related activity"
            tag={<span className="dk-note">same resource, ±2 h</span>}
          >
            {e.related.length ? (
              <ul className="dk-lines aws-timeline">
                {e.related.map((r) => (
                  <Row key={r.id} e={r} onOpen={onOpen} />
                ))}
              </ul>
            ) : (
              <p className="dk-note">
                Nothing else recorded on these resources within 2 hours.
              </p>
            )}
          </Card>
          <Disclosure title="Evidence">
            <pre className="mono small">{json(e.evidence)}</pre>
            <p className="dk-note">
              Source record <span className="mono">{e.source_event_id}</span>.
              Hash <span className="mono">{e.hash.slice(0, 16)}…</span>, chained
              to{" "}
              <span className="mono">
                {e.prev_hash ? `${e.prev_hash.slice(0, 16)}…` : "the start"}
              </span>
              .
            </p>
          </Disclosure>
        </div>
      )}
    </Drawer>
  );
}
