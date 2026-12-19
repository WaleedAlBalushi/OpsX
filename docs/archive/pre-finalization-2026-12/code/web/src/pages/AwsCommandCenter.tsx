import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { EmptyState } from "../console/ds";
import {
  Chip,
  Fold,
  Meter,
  PathDiagram,
  SpendBars,
  StateText,
  Timeline,
  fmtMoney,
  type PathData,
  type QueueItem,
} from "../console/ops";
import { usePageControls, useScope } from "../scope";
import { NextSteps, type NextStep } from "./AwsControl";
import "./aws.css";

// AWS Command Center — "Situation Room" (redesign benchmark A, docs/REDESIGN_PLAN.md §11). Owner API:
// GET /api/aws/command-center. The most important situation dominates: what it is, the infrastructure it touches,
// and the next actions. Other situations follow; spend, availability, recovery and changes give context.
// Uses the global time window (changes) and customer filter (account attribution); nothing is invented.

type Item = QueueItem & { path?: PathData; next?: NextStep[] };
interface CC {
  account: {
    id: string;
    name: string;
    awsAccount: string | null;
    regions: string[];
  };
  notAttributed?: boolean;
  scope: {
    customerId: string | null;
    owners: Array<{ id: string; name: string }>;
    shared: boolean;
  };
  freshness: { lastSuccess: string | null; collectorAlive: boolean };
  figures: Array<{ key: string; value: string; of?: string; sub: string }>;
  queue: Item[];
  instances: Array<{
    row: string;
    name: string;
    state: string | null;
    checks: string;
    type: string | null;
    zone: string | null;
  }>;
  backup: {
    readable: boolean;
    volumes: number;
    none: number;
    untested: number;
    verified: number;
  };
  alarms: { readable: boolean; total: number; insufficient: number };
  cost: null | {
    unit: string;
    mtd: number;
    prevSame: number;
    budget: {
      name: string;
      limit: number | null;
      actual: number | null;
      forecast: number | null;
    } | null;
    top: Array<{ service: string; mtd: number }>;
    increases: Array<{ service: string }>;
    lastRefresh: string | null;
    days: Array<{ day: string; amount: number; estimated: boolean }>;
  };
  timeline: Array<{
    at: string;
    title: string;
    row: string | null;
    who: string | null;
    call: string | null;
    failed: boolean;
    source: string;
  }>;
  trailReadable: boolean;
  hours: number;
}

const KIND_WORD: Record<string, string> = {
  health: "Health",
  exposure: "Exposure",
  backup: "Backups",
  visibility: "Visibility",
  finding: "AWS findings",
  cost: "Cost",
  hygiene: "Hygiene",
};
const CERT: Record<string, string> = {
  fact: "AWS reports it",
  configured: "Configured exposure",
  potential: "Potential exposure",
  unknown: "Unknown, not safe",
};
const SERVICE: Record<string, string> = {
  "Amazon Elastic Compute Cloud - Compute": "EC2 compute",
  "EC2 - Other": "EC2 other (EBS, transfer)",
  "Amazon Virtual Private Cloud": "VPC (public IPv4)",
};

export function AwsCommandCenter({
  list,
}: {
  list: Array<{ id: string; name: string }>;
}) {
  usePageControls({ time: true, customer: true });
  const { scope: customerId, customer, hours } = useScope();
  const [sp, setSp] = useSearchParams();
  const account = sp.get("account") ?? list[0]?.id ?? "";
  const d = useLoad(
    () =>
      api.get<CC>(
        `/aws/command-center?accountId=${account}&hours=${hours}${customerId ? `&customerId=${customerId}` : ""}`,
      ),
    [account, hours, customerId],
  );
  const x = d.data;
  if (!list.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Access to see its situation here.
      </EmptyState>
    );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!x) return <Loading />;
  const picker =
    list.length > 1 ? (
      <select
        aria-label="AWS account"
        value={account}
        onChange={(e) => setSp({ account: e.target.value }, { replace: true })}
      >
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    ) : (
      <b>{x.account.name}</b>
    );
  if (x.notAttributed)
    return (
      <div className="sr">
        <p className="sr-context">{picker}</p>
        <EmptyState
          title={`This AWS account isn't attributed to ${customer?.name ?? "the selected customer"}`}
        >
          AWS data here is per account.{" "}
          {x.scope.owners.length
            ? `It belongs to ${x.scope.owners.map((o) => o.name).join(", ")}.`
            : "No customer is linked to it."}{" "}
          Choose All customers in the bar above to see it, or link the account
          to a customer in Accounts & Access.
        </EmptyState>
      </div>
    );
  const main = x.queue.filter((q) => q.kind !== "hygiene");
  const hygiene = x.queue.filter((q) => q.kind === "hygiene");
  const lead = main[0];
  const rest = main.slice(1);
  const visible = x.figures.find((f) => f.key === "visibility");
  const inv = (q: Item) =>
    `/aws/investigate/${encodeURIComponent(q.id)}?account=${x.account.id}`;
  return (
    <div className="sr">
      <p className="sr-context">
        {picker}
        <span>{x.account.awsAccount ?? "account ID not read"}</span>
        <span>{x.account.regions.join(", ")}</span>
        <span>read {sinceAgo(x.freshness.lastSuccess)}</span>
        {visible && (
          <Link to="/aws/accounts?view=accounts">
            {visible.value} of {visible.of} checks visible
          </Link>
        )}
        {!x.freshness.collectorAlive && (
          <b className="ox-stale">collector not running: figures may be old</b>
        )}
        {customerId && x.scope.shared && (
          <b className="ox-stale">
            account shared by{" "}
            {x.scope.owners.map((o) => o.name).join(", ") || "no customer"}:
            figures cover the whole account
          </b>
        )}
      </p>

      {lead ? (
        <section className={`sr-hero t-${lead.tone}`} aria-labelledby="sr-lead">
          <div className="sr-hero-main">
            <p className="sr-flags">
              <span className={`sr-flag t-${lead.tone}`}>
                {lead.tone === "bad"
                  ? "Most urgent"
                  : lead.tone === "warn"
                    ? "Needs attention"
                    : "To check"}
              </span>
              <span className="sr-flag is-quiet">
                {CERT[lead.certainty] ?? lead.certainty}
              </span>
              <span className="ox-muted">
                {KIND_WORD[lead.kind]} · source: {lead.source}
              </span>
            </p>
            <h1 id="sr-lead">{lead.title}</h1>
            <p className="sr-why">{lead.why}</p>
            <LeadVisual q={lead} />
            <p className="sr-proof">
              {lead.limits ? (
                <>
                  <b>What OpsX can't confirm:</b> {lead.limits}
                </>
              ) : (
                <>
                  <b>Verified when:</b> {lead.verify}
                </>
              )}
            </p>
          </div>
          <aside className="sr-rail" aria-label="Next actions">
            <h2>Next actions</h2>
            {lead.next?.length ? (
              <NextSteps steps={lead.next.slice(0, 3)} compact />
            ) : lead.action ? (
              <Link className="btn btn-primary" to={lead.action.link}>
                {lead.action.label}
              </Link>
            ) : (
              <p className="ox-muted">
                No action OpsX can take for this; see the investigation.
              </p>
            )}
            <Link className="sr-inv" to={inv(lead)}>
              Open the investigation →
              <span className="ox-muted ox-small">
                evidence, what's proven, what isn't
              </span>
            </Link>
            <p className="ox-muted ox-small">After any change: {lead.verify}</p>
          </aside>
        </section>
      ) : (
        <section className="sr-hero t-ok">
          <div className="sr-hero-main">
            <h1>Nothing needs attention in what OpsX can see</h1>
            <p className="sr-why">
              {visible
                ? `${visible.value} of ${visible.of} checks are visible; parts OpsX can't read stay unknown.`
                : ""}
            </p>
          </div>
        </section>
      )}

      {(rest.length > 0 || hygiene.length > 0) && (
        <nav className="sr-strip" aria-label="Other situations">
          {rest.map((q, i) => (
            <Link key={q.id} to={inv(q)} className={`sr-tile t-${q.tone}`}>
              <span className="sr-tile-k">
                {i + 2} · {KIND_WORD[q.kind]}
              </span>
              <b>{q.title}</b>
              <span className="ox-muted ox-small">
                {q.affected.length ? `${q.affected.length} affected · ` : ""}
                {CERT[q.certainty]}
              </span>
            </Link>
          ))}
          {hygiene.length > 0 && (
            <Link to="/aws/security" className="sr-tile t-unk">
              <span className="sr-tile-k">Hygiene · lower priority</span>
              <b>
                {hygiene.length} configuration rule
                {hygiene.length === 1 ? "" : "s"} matched
              </b>
              <span className="ox-muted ox-small">
                {hygiene.map((h) => h.title).join(" · ")}
              </span>
            </Link>
          )}
        </nav>
      )}

      <div className="sr-context-grid">
        <section className="sr-panel sr-spend" aria-label="Spend this month">
          <header>
            <h2>Spend this month</h2>
            <Link to="/aws/cost">Cost</Link>
          </header>
          {!x.cost ? (
            <p className="ox-muted">No billing connection: spend is unknown.</p>
          ) : (
            <>
              <p className="sr-num">
                {fmtMoney(x.cost.mtd, x.cost.unit)}
                <small>
                  {" "}
                  used so far, before credits
                  {x.cost.budget?.limit
                    ? ` · ${Math.round((100 * (x.cost.budget.actual ?? 0)) / x.cost.budget.limit)}% of ${x.cost.budget.name}`
                    : ""}
                </small>
              </p>
              <SpendBars days={x.cost.days} unit={x.cost.unit} />
              {x.cost.budget?.limit && (
                <div className="ox-budget">
                  <Meter
                    value={x.cost.budget.actual ?? 0}
                    max={x.cost.budget.limit}
                    marker={
                      x.cost.budget.forecast
                        ? {
                            value: x.cost.budget.forecast,
                            label: `forecast ${fmtMoney(x.cost.budget.forecast, x.cost.unit)}`,
                          }
                        : null
                    }
                    label="Budget used"
                  />
                  <p className="ox-muted ox-small">
                    {fmtMoney(x.cost.budget.actual ?? 0, x.cost.unit)} of{" "}
                    {fmtMoney(x.cost.budget.limit, x.cost.unit)}
                    {x.cost.budget.forecast
                      ? ` · AWS forecasts ${fmtMoney(x.cost.budget.forecast, x.cost.unit)} by month end (marker)`
                      : ""}
                  </p>
                </div>
              )}
              <p className="ox-muted ox-small">
                Biggest:{" "}
                {x.cost.top
                  .slice(0, 2)
                  .map(
                    (s) =>
                      `${SERVICE[s.service] ?? s.service} ${fmtMoney(s.mtd, x.cost!.unit)}`,
                  )
                  .join(" · ")}
                . Account-wide: AWS bills per service, not per resource.
              </p>
            </>
          )}
        </section>

        <section className="sr-panel" aria-label="Availability">
          <header>
            <h2>Availability</h2>
            <Link to="/aws/explore?view=compute">Health</Link>
          </header>
          <p className="sr-num">
            {x.instances.filter((i) => i.state === "running").length}
            <small> of {x.instances.length} instances running</small>
          </p>
          <ul className="sr-list">
            {x.instances.slice(0, 8).map((i) => (
              <li key={i.row}>
                <StateText
                  tone={
                    i.state !== "running"
                      ? "unk"
                      : i.checks === "failing"
                        ? "bad"
                        : i.checks === "passing"
                          ? "ok"
                          : "info"
                  }
                >
                  <Link to={`/aws/resource/${i.row}`}>{i.name}</Link>
                </StateText>
                <span className="ox-muted ox-small">
                  {i.state === "running"
                    ? i.checks === "passing"
                      ? "checks passing"
                      : i.checks === "failing"
                        ? "checks failing"
                        : "checks not read"
                    : (i.state ?? "unknown")}
                </span>
              </li>
            ))}
          </ul>
          {x.instances.length > 8 && (
            <Link to="/aws/explore?category=compute">
              all {x.instances.length} instances
            </Link>
          )}
          <p className="ox-muted ox-small">
            {x.alarms.readable
              ? `${x.alarms.total} CloudWatch alarm${x.alarms.total === 1 ? "" : "s"} defined.`
              : "CloudWatch alarms can't be read."}
          </p>
        </section>

        <section className="sr-panel" aria-label="Recovery">
          <header>
            <h2>Recovery</h2>
            <Link to="/aws/explore?view=storage">Volumes and snapshots</Link>
          </header>
          {!x.backup.readable ? (
            <p className="ox-muted">
              Snapshots can't be read, so recoverability is unknown.
            </p>
          ) : (
            <>
              <p className="sr-num">
                {x.backup.verified}
                <small> of {x.backup.volumes} volumes proven recoverable</small>
              </p>
              <div
                className="ox-stack"
                role="img"
                aria-label={`${x.backup.verified} verified, ${x.backup.untested} untested, ${x.backup.none} without snapshot`}
              >
                {x.backup.verified > 0 && (
                  <span className="ok" style={{ flex: x.backup.verified }} />
                )}
                {x.backup.untested > 0 && (
                  <span className="unk" style={{ flex: x.backup.untested }} />
                )}
                {x.backup.none > 0 && (
                  <span className="bad" style={{ flex: x.backup.none }} />
                )}
              </div>
              <ul className="ox-legend">
                <li>
                  <i className="ok" /> {x.backup.verified} restore-tested
                </li>
                <li>
                  <i className="unk" /> {x.backup.untested} backed up only
                </li>
                <li>
                  <i className="bad" /> {x.backup.none} no snapshot
                </li>
              </ul>
            </>
          )}
        </section>

        <section className="sr-panel sr-changes" aria-label="What changed">
          <header>
            <h2>
              What changed · last {x.hours >= 168 ? "7 days" : `${x.hours} h`}
            </h2>
            <Link
              to={`/activity?platform=aws&days=${Math.max(1, Math.round(x.hours / 24))}`}
            >
              Activity Log
            </Link>
          </header>
          <Timeline
            items={x.timeline.slice(0, 6).map((t) => ({
              at: t.at,
              title: t.title,
              to: t.row ? `/aws/resource/${t.row}` : null,
              tone: t.failed ? "bad" : "info",
              meta: `${t.who ? `by ${t.who}` : "who: not recorded"}${t.call ? ` · ${t.call}` : ""}${t.failed ? " · refused by AWS" : ""}`,
            }))}
            empty={
              x.trailReadable
                ? "No configuration change and no CloudTrail write call in this window."
                : "No configuration change seen. CloudTrail can't be read, so other calls are unknown."
            }
          />
        </section>
      </div>
    </div>
  );
}

// The lead situation drawn as what it touches: the network path for an exposure, the volumes for a backup gap, the
// refused checks with their causes for a visibility gap.
function LeadVisual({ q }: { q: Item }) {
  if (q.path && q.path.instances.length) return <PathDiagram path={q.path} />;
  if (q.kind === "visibility")
    return (
      <ul className="sr-checks">
        {q.causes.map((c, i) => (
          <li key={i}>
            <b>{c.name}</b>
            <span
              className={
                /SCP|explicit|boundary|session/i.test(c.detail ?? "")
                  ? "ws-blocked"
                  : "ox-muted"
              }
            >
              {c.detail}
            </span>
          </li>
        ))}
      </ul>
    );
  if (q.affected.length)
    return (
      <div className="ox-chips sr-affected">
        {q.affected.slice(0, 12).map((a, i) => (
          <Chip
            key={i}
            to={a.row ? `/aws/resource/${a.row}` : null}
            detail={a.detail}
          >
            {a.name}
          </Chip>
        ))}
        {q.affected.length > 12 && (
          <span className="ox-muted">
            +{q.affected.length - 12} more in the investigation
          </span>
        )}
      </div>
    );
  return q.evidence.length ? (
    <Fold label={`Evidence (${q.evidence.length})`}>
      <ul className="ox-evidence">
        {q.evidence.map((e, i) => (
          <li key={i}>
            <code>{e.source}</code> {e.detail}
          </li>
        ))}
      </ul>
    </Fold>
  ) : null;
}
