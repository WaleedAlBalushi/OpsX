import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { EmptyState } from "../console/ds";
import {
  Breakdown,
  Figures,
  Fold,
  Meter,
  Queue,
  Section,
  SpendBars,
  StateText,
  Summary,
  Timeline,
  fmtMoney,
  type FigureItem,
  type Phrase,
  type QueueItem,
} from "../console/ops";
import "./aws.css";

// AWS Command Center (redesign benchmark A, docs/REDESIGN_PLAN.md §5.1). Owner API: GET /api/aws/command-center.
// What is working, what needs attention (one item per cause), what changed, what it costs, what to do next.
// Every figure and phrase opens its evidence; charts draw only days AWS reported.

interface CC {
  account: {
    id: string;
    name: string;
    awsAccount: string | null;
    regions: string[];
  };
  freshness: { lastSuccess: string | null; collectorAlive: boolean };
  summary: Phrase[];
  figures: FigureItem[];
  queue: QueueItem[];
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
    forecast: { amount: number; low?: number; high?: number } | null;
    budget: {
      name: string;
      limit: number | null;
      actual: number | null;
      forecast: number | null;
    } | null;
    top: Array<{ service: string; mtd: number }>;
    increases: Array<{ service: string; last7: number; prev7: number }>;
    lastRefresh: string | null;
    days: Array<{ day: string; amount: number; estimated: boolean }>;
  };
  timeline: Array<{
    at: string;
    title: string;
    type: string;
    row: string | null;
    who: string | null;
    call: string | null;
    failed: boolean;
    source: string;
  }>;
  trailReadable: boolean;
  inventory: Array<{
    category: string;
    label: string;
    count: number;
    complete: boolean;
    readable: number;
    reads: number;
  }>;
}

const SERVICE_SHORT: Record<string, string> = {
  "Amazon Elastic Compute Cloud - Compute": "EC2 compute",
  "EC2 - Other": "EC2 other (EBS, data transfer)",
  "Amazon Virtual Private Cloud": "VPC (public IPv4)",
  "Amazon Simple Storage Service": "S3",
};

export function AwsCommandCenter({
  list,
}: {
  list: Array<{ id: string; name: string }>;
}) {
  const [sp, setSp] = useSearchParams();
  const account = sp.get("account") ?? list[0]?.id ?? "";
  const d = useLoad(
    () => api.get<CC>(`/aws/command-center?accountId=${account}`),
    [account],
  );
  const [open, setOpen] = useState<string | null>(null);
  const x = d.data;
  // A phrase or figure pointing at a queue item opens it in place.
  const anchor = (id: string) => {
    const q = id.startsWith("q-") ? id.slice(2) : null;
    if (q) setOpen(q);
    document
      .getElementById(q ? `q-${q}` : id)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  useEffect(() => {
    const h = decodeURIComponent(window.location.hash.slice(1));
    if (x && h) anchor(h);
  }, [x]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Access to see its situation here.
      </EmptyState>
    );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!x) return <Loading />;
  const main = x.queue.filter((q) => q.kind !== "hygiene");
  const hygiene = x.queue.filter((q) => q.kind === "hygiene");
  const stale = !x.freshness.collectorAlive;
  return (
    <div className="ox-page">
      <Summary
        phrases={x.summary}
        onAnchor={anchor}
        meta={
          <>
            {list.length > 1 ? (
              <select
                aria-label="AWS account"
                value={account}
                onChange={(e) =>
                  setSp({ account: e.target.value }, { replace: true })
                }
              >
                {list.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <b>{x.account.name}</b>
            )}{" "}
            · {x.account.awsAccount ?? "account ID not read"} ·{" "}
            {x.account.regions.join(", ")} · read{" "}
            {sinceAgo(x.freshness.lastSuccess)}
            {stale && (
              <b className="ox-stale">
                {" "}
                · the collector isn't running: figures may be old
              </b>
            )}
          </>
        }
      />
      <Figures items={x.figures} onAnchor={anchor} />

      <div className="ox-grid">
        <div className="ox-col">
          <Section
            id="queue"
            title="Needs attention"
            aside={<span>by priority · one item per cause</span>}
          >
            <Queue
              items={main}
              open={open}
              onToggle={setOpen}
              empty="Nothing needs attention in what OpsX can see. Parts it can't see are listed under Checks visible."
            />
            {hygiene.length > 0 && (
              <Fold
                label={`Configuration hygiene: ${hygiene.length} rule${hygiene.length === 1 ? "" : "s"} matched (lower priority)`}
              >
                <Queue
                  items={hygiene}
                  open={open}
                  onToggle={setOpen}
                  empty=""
                />
              </Fold>
            )}
          </Section>

          <Section
            title="What changed"
            aside={
              <Link to="/activity?platform=aws&days=1">full Activity Log</Link>
            }
          >
            <Timeline
              items={x.timeline.map((t) => ({
                at: t.at,
                title: t.title,
                to: t.row ? `/aws/resource/${t.row}` : null,
                tone: t.failed ? "bad" : "info",
                meta: (
                  <>
                    {t.who ? `by ${t.who}` : "who: not recorded"}
                    {t.call ? ` · ${t.call}` : ""}
                    {t.failed ? " · refused by AWS" : ""} · {t.source}
                  </>
                ),
              }))}
              empty={
                x.trailReadable
                  ? "No configuration change and no CloudTrail write call in the last 24 hours."
                  : "No configuration change seen in the last 24 hours. CloudTrail can't be read, so calls that changed nothing OpsX models are unknown."
              }
            />
          </Section>
        </div>

        <div className="ox-col">
          <Section
            title="Spend this month"
            aside={<Link to="/aws/cost">Cost</Link>}
          >
            {!x.cost ? (
              <p className="ox-empty">
                No billing connection, so spend is unknown.{" "}
                <Link to="/aws/cost">Connect billing</Link> (read-only).
              </p>
            ) : (
              <SpendBlock c={x.cost} />
            )}
          </Section>

          <Section
            title="Availability"
            aside={<Link to="/aws/explore?view=health">Health</Link>}
          >
            {!x.instances.length ? (
              <p className="ox-empty">No EC2 instance discovered.</p>
            ) : (
              <ul className="ox-avail">
                {x.instances.map((i) => (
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
                    <span className="ox-muted">
                      {i.state === "running"
                        ? i.checks === "passing"
                          ? "running · checks passing"
                          : i.checks === "failing"
                            ? "running · checks failing"
                            : "running · checks not read"
                        : (i.state ?? "unknown")}
                    </span>
                    <span className="ox-muted ox-num">
                      {i.type} · {i.zone}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="ox-muted ox-small">
              {x.alarms.readable
                ? `${x.alarms.total} CloudWatch alarm${x.alarms.total === 1 ? "" : "s"} defined${x.alarms.insufficient ? `, ${x.alarms.insufficient} without data` : ""}.`
                : "CloudWatch alarms can't be read."}
            </p>
          </Section>

          <Section
            title="Recovery readiness"
            aside={<Link to="/aws/recovery">Recovery</Link>}
          >
            {!x.backup.readable ? (
              <p className="ox-empty">
                Snapshots can't be read, so backup coverage is unknown.
              </p>
            ) : !x.backup.volumes ? (
              <p className="ox-empty">No attached EBS volume.</p>
            ) : (
              <>
                <div
                  className="ox-stack"
                  role="img"
                  aria-label={`${x.backup.verified} verified, ${x.backup.untested} backed up untested, ${x.backup.none} without backup`}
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
                    <i className="ok" /> {x.backup.verified} recovery verified
                  </li>
                  <li>
                    <i className="unk" /> {x.backup.untested} backed up,
                    untested
                  </li>
                  <li>
                    <i className="bad" /> {x.backup.none} no snapshot
                  </li>
                </ul>
              </>
            )}
          </Section>

          <Section
            title="Checks visible"
            aside={
              <Link to="/aws/accounts?view=accounts">Accounts & Access</Link>
            }
          >
            <ul className="ox-coverage">
              {x.inventory.map((c) => (
                <li
                  key={c.category}
                  title={`${c.readable} of ${c.reads} reads succeeded`}
                >
                  <span>{c.label}</span>
                  <span
                    className={`ox-cov ${c.complete ? "ok" : c.readable ? "part" : "none"}`}
                  >
                    {c.complete
                      ? `${c.count} read`
                      : c.readable
                        ? `partly · ${c.readable}/${c.reads}`
                        : "unknown"}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
}

function SpendBlock({ c }: { c: NonNullable<CC["cost"]> }) {
  const b = c.budget;
  const diff = c.prevSame ? c.mtd - c.prevSame : null;
  return (
    <div className="ox-spend">
      <p className="ox-spend-line">
        <b className="ox-spend-num">{fmtMoney(c.mtd, c.unit)}</b> used so far
        {diff !== null && Math.abs(diff) >= 0.01 && (
          <span className="ox-muted">
            {" "}
            · {diff > 0 ? "▲" : "▼"} {fmtMoney(Math.abs(diff), c.unit)} vs the
            same days last month
          </span>
        )}
        {c.prevSame === 0 && (
          <span className="ox-muted">
            {" "}
            · nothing reported for last month's same days
          </span>
        )}
      </p>
      <SpendBars days={c.days} unit={c.unit} />
      {b?.limit && (
        <div className="ox-budget">
          <div className="ox-budget-line">
            <span>{b.name}</span>
            <span className="ox-num">
              {fmtMoney(b.actual ?? 0, c.unit)} of {fmtMoney(b.limit, c.unit)}
            </span>
          </div>
          <Meter
            value={b.actual ?? 0}
            max={b.limit}
            marker={
              b.forecast
                ? {
                    value: b.forecast,
                    label: `AWS forecast for the month ${fmtMoney(b.forecast, c.unit)}`,
                  }
                : null
            }
            label={`${b.name} used`}
          />
          <p className="ox-muted ox-small">
            {b.forecast
              ? `AWS forecasts ${fmtMoney(b.forecast, c.unit)} by month end (marker). `
              : "No AWS forecast. "}
            Budgets may count credits differently from the figure above.
          </p>
        </div>
      )}
      {c.top.length > 0 && (
        <Breakdown
          parts={c.top
            .slice(0, 5)
            .map((s) => ({
              label: SERVICE_SHORT[s.service] ?? s.service,
              value: s.mtd,
            }))}
          unit={c.unit}
        />
      )}
      <p className="ox-muted ox-small">
        Before credits · Cost Explorer, read {sinceAgo(c.lastRefresh)}. AWS
        bills per service, not per resource.
        {c.increases.length > 0 && (
          <>
            {" "}
            <Link to="/aws/cost">Why is {c.increases[0]!.service} rising?</Link>
          </>
        )}
      </p>
    </div>
  );
}
