import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, sinceAgo } from "../console/ui";
import { EmptyState } from "../console/ds";
import { Card, Go, Meter, Tag, type DeckTone } from "../console/deck";
import { COV } from "./AwsDiscovery";
import "./aws.css";

// AWS Overview: is this account OK, what does it cost, what needs attention? Owner API: GET /api/aws/overview.
// Every number states whether the reads behind it are complete; a part OpsX couldn't read says "unknown", never 0.

interface Overview {
  account: {
    id: string;
    name: string;
    awsAccount: string | null;
    identity: string | null;
    regions: string[];
    regionMode: string;
  };
  coverage: {
    counts: Record<string, number>;
    total: number;
    lastSuccess: string | null;
    collectorAlive: boolean;
  };
  inventory: Array<{
    category: string;
    label: string;
    count: number;
    complete: boolean;
    readable: number;
    reads: number;
    missing: string[];
  }>;
  health: {
    instances: {
      total: number;
      ok: number;
      bad: number;
      other: number;
      readable: boolean;
    };
    alarms: {
      readable: boolean;
      total: number;
      inAlarm: Array<{
        row: string;
        name: string;
        region: string;
        reason: string | null;
        since: string | null;
      }>;
      insufficient: number;
    };
    volumesLoose: number;
  };
  security: {
    indicators: {
      high: number;
      medium: number;
      readable: number;
      inputs: number;
    };
    findings: {
      total: number;
      highCritical: number;
      readable: number;
      inputs: number;
    };
  };
  changes: {
    recent: Array<{
      id: string;
      type: string;
      resource_id: string;
      name: string | null;
      kind: string;
      at: string;
      region: string;
      row_id: string | null;
    }>;
    changes: number;
    events: number;
    failed: number;
    trailReadable: boolean;
  };
  cost: null | {
    unit: string;
    mtd: number;
    prevSame: number;
    forecast: { amount: number; unit: string; from: string; to: string } | null;
    budgets: Array<{
      name: string;
      limit: number | null;
      actual: number | null;
      forecast: number | null;
      unit: string | null;
    }>;
    top: Array<{ service: string; mtd: number; prevSame: number }>;
    lastRefresh: string | null;
    window: { thisMonth: string; today: string };
  };
  attention: Array<{
    tone: "bad" | "warn" | "unk";
    title: string;
    detail: string;
    source: string;
    link: string;
    linkLabel?: string;
  }>;
}

const money = (v: number, unit: string) => `${v.toFixed(2)} ${unit}`;

export function AwsOverview({
  list,
}: {
  list: Array<{ id: string; name: string }>;
}) {
  const [account, setAccount] = useState(list[0]?.id ?? "");
  const d = useLoad(
    () => api.get<Overview>(`/aws/overview?accountId=${account}`),
    [account],
  );
  const x = d.data;
  const cov = x?.coverage;
  const complete = cov
    ? (cov.counts.complete ?? 0) + (cov.counts.partial ?? 0)
    : 0;
  const blind = cov
    ? (cov.counts.denied ?? 0) +
      (cov.counts.failed ?? 0) +
      (cov.counts.never ?? 0)
    : 0;
  const headline = !x
    ? "AWS Operations"
    : x.attention.some((a) => a.tone === "bad")
      ? `${x.attention.filter((a) => a.tone === "bad").length} thing(s) failing in ${x.account.name}`
      : blind
        ? `${x.account.name}: partly visible (${complete} of ${cov!.total} reads)`
        : `${x.account.name}: nothing failing in what AWS reports`;
  return (
    <>
      <Heading
        title={headline}
        sub="The account at a glance: what exists, how it's doing, what it costs, its security and what changed. Every figure is read from AWS or names the OpsX rule behind it."
        actions={
          list.length > 1 ? (
            <select
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              aria-label="Account"
            >
              {list.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />
      <ErrorNote error={d.error} />
      {!x && !d.error && <Loading />}
      {x && (
        <div className="dk-page">
          <div className="dk-kpis">
            <Link to="/aws/accounts?view=accounts">
              <span className="dk-label">Visibility</span>
              <span className={`dk-value${blind ? " t-warn" : ""}`}>
                {complete} / {cov!.total}
              </span>
              <span className="dk-note">
                reads complete
                {blind ? ` · ${cov!.counts.denied ?? 0} refused` : ""} ·{" "}
                {cov!.lastSuccess ? sinceAgo(cov!.lastSuccess) : "never"}
              </span>
            </Link>
            <Link to="/aws/resources?view=compute">
              <span className="dk-label">EC2 instances</span>
              <span
                className={`dk-value${x.health.instances.bad ? " t-bad" : ""}`}
              >
                {x.health.instances.readable ? x.health.instances.total : "?"}
              </span>
              <span className="dk-note">
                {x.health.instances.readable
                  ? `${x.health.instances.ok} checks passed · ${x.health.instances.bad} failing`
                  : "instances not read"}
              </span>
            </Link>
            <Link to="/aws/resources?view=alarms">
              <span className="dk-label">CloudWatch alarms</span>
              <span
                className={`dk-value${x.health.alarms.inAlarm.length ? " t-bad" : ""}`}
              >
                {x.health.alarms.readable
                  ? x.health.alarms.inAlarm.length
                  : "?"}
              </span>
              <span className="dk-note">
                {x.health.alarms.readable
                  ? `in ALARM of ${x.health.alarms.total}`
                  : "alarms not read"}
              </span>
            </Link>
            <Link to="/aws/security">
              <span className="dk-label">Exposure (OpsX rules)</span>
              <span
                className={`dk-value${x.security.indicators.high ? " t-warn" : ""}`}
              >
                {x.security.indicators.readable
                  ? x.security.indicators.high
                  : "?"}
              </span>
              <span className="dk-note">
                {x.security.indicators.readable
                  ? `high · ${x.security.indicators.readable} of ${x.security.indicators.inputs} inputs read`
                  : "configuration not read"}
              </span>
            </Link>
            <Link to="/aws/cost">
              <span className="dk-label">Month to date</span>
              <span className="dk-value">
                {x.cost ? money(x.cost.mtd, x.cost.unit) : "—"}
              </span>
              <span className="dk-note">
                {x.cost
                  ? `same days last month ${money(x.cost.prevSame, x.cost.unit)}`
                  : "no billing connection"}
              </span>
            </Link>
          </div>

          <div className="dk-row">
            <Card
              title="Needs attention"
              tag={
                <span className="dk-note">
                  AWS facts and OpsX rules, each labelled
                </span>
              }
            >
              {x.attention.length === 0 ? (
                <p className="dk-note">
                  Nothing in what OpsX could read.
                  {blind
                    ? " Some reads are missing, so this isn't a clean bill of health."
                    : ""}
                </p>
              ) : (
                <ul className="dk-lines aws-timeline">
                  {x.attention.slice(0, 10).map((a, i) => (
                    <li key={i}>
                      <Tag tone={a.tone}>
                        {a.tone === "bad"
                          ? "Failing"
                          : a.tone === "warn"
                            ? "Check"
                            : "Unknown"}
                      </Tag>
                      <span>
                        {a.linkLabel ? (
                          <strong>{a.title}</strong>
                        ) : (
                          <Link to={a.link}>{a.title}</Link>
                        )}
                        <span className="dk-note" style={{ display: "block" }}>
                          {a.detail ? `${a.detail} · ` : ""}
                          {a.source}
                        </span>
                        {a.linkLabel && <Go to={a.link}>{a.linkLabel}</Go>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card
              title="What exists"
              action={<Go to="/aws/resources">Resources</Go>}
            >
              <ul className="dk-lines aws-timeline">
                {x.inventory.map((c) => (
                  <li key={c.category}>
                    <Tag tone={c.complete ? "ok" : c.readable ? "warn" : "unk"}>
                      {c.complete
                        ? "Complete"
                        : c.readable
                          ? "Partial"
                          : "Unknown"}
                    </Tag>
                    <span>
                      <Link to={`/aws/resources?category=${c.category}`}>
                        {c.label}
                      </Link>
                      <span className="dk-note" style={{ display: "block" }}>
                        {c.readable ? `${c.count} read` : "not read"}
                        {c.missing.length
                          ? ` · missing: ${c.missing.slice(0, 3).join(", ")}${c.missing.length > 3 ? "…" : ""}`
                          : ""}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="dk-row even">
            <Card
              title="Cost"
              action={<Go to="/aws/cost">Cost & Optimization</Go>}
            >
              {!x.cost ? (
                <EmptyState title="No billing connection">
                  Connect billing on Cost & Optimization. No amount is shown
                  until AWS reports it.
                </EmptyState>
              ) : (
                <>
                  {x.cost.budgets.map((b) => {
                    const pct =
                      b.limit && b.actual !== null
                        ? (100 * b.actual) / b.limit
                        : null;
                    const tone: DeckTone =
                      pct === null
                        ? "unk"
                        : pct >= 100
                          ? "bad"
                          : pct >= 80
                            ? "warn"
                            : "ok";
                    return (
                      <div key={b.name} className="dk-meter-row">
                        <span>{b.name}</span>
                        <Meter
                          percent={pct}
                          tone={tone}
                          label={`Budget ${b.name}`}
                        />
                        <span className="dk-note">
                          {b.actual ?? "?"} / {b.limit ?? "?"} {b.unit ?? ""}
                        </span>
                      </div>
                    );
                  })}
                  <ul className="dk-lines aws-timeline">
                    {x.cost.top.map((s) => (
                      <li key={s.service}>
                        <span>{s.service}</span>
                        <span className="mono">
                          {money(s.mtd, x.cost!.unit)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="dk-note">
                    AWS Cost Explorer, unblended, {x.cost.window.thisMonth} to
                    today
                    {x.cost.forecast
                      ? ` · AWS forecast from today to month end ${money(x.cost.forecast.amount, x.cost.forecast.unit)}`
                      : ""}
                    {x.cost.lastRefresh
                      ? ` · read ${sinceAgo(x.cost.lastRefresh)}`
                      : ""}
                  </p>
                </>
              )}
            </Card>
            <Card
              title="Changes in the last 24 hours"
              action={<Go to="/aws/activity">Activity</Go>}
            >
              <p className="dk-note">
                {x.changes.changes} configuration change(s) observed ·{" "}
                {x.changes.trailReadable
                  ? `${x.changes.events} CloudTrail write event(s), ${x.changes.failed} refused`
                  : "CloudTrail not read"}
              </p>
              <ul className="dk-lines aws-timeline">
                {x.changes.recent.map((c) => (
                  <li key={c.id}>
                    <Tag
                      tone={
                        c.kind === "deleted"
                          ? "bad"
                          : c.kind === "created"
                            ? "ok"
                            : "info"
                      }
                    >
                      {c.kind}
                    </Tag>
                    <span>
                      {c.row_id ? (
                        <Link to={`/aws/resource/${c.row_id}`}>
                          {c.name || c.resource_id}
                        </Link>
                      ) : (
                        c.name || c.resource_id
                      )}
                    </span>
                    <span>{sinceAgo(c.at)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <p className="dk-note">
            Account {x.account.awsAccount ?? "not confirmed"} · Regions{" "}
            {x.account.regions.join(", ")} ·{" "}
            {Object.entries(cov!.counts)
              .map(
                ([k, n]) =>
                  `${n} ${COV[k as keyof typeof COV]?.word.toLowerCase() ?? k}`,
              )
              .join(" · ")}
            {!cov!.collectorAlive &&
              " · the aws-collector isn't running: nothing new is read"}
          </p>
        </div>
      )}
    </>
  );
}
