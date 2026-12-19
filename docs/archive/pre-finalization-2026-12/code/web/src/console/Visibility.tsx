import { Link } from "react-router-dom";
import { api } from "../api";
import { useScope } from "../scope";
import { useLoad } from "../ui";
import { Block } from "./ds";
import { Panel } from "./ui";

// What OpsX can and can't judge. Six answers, never merged: a gap in monitoring isn't a failure, and all-green checks
// aren't proof of complete coverage. Owner API: GET /api/monitoring-states.

interface States {
  counts: Record<
    | "not_reporting"
    | "cannot_evaluate"
    | "no_check"
    | "proposed"
    | "undecided"
    | "reporting",
    number
  >;
  notScheduled: number;
  undecided: {
    learning: number;
    eventDriven: number;
    searches: number;
    patterned: number;
  };
}

export function Visibility({
  customerId,
  compact,
}: {
  customerId?: string;
  compact?: boolean;
}) {
  const { scope, tick } = useScope();
  const only = customerId ?? scope;
  const { data } = useLoad(
    () =>
      api.get<States>(`/monitoring-states${only ? `?customerId=${only}` : ""}`),
    [only, tick],
  );
  if (!data)
    return (
      <Panel title="Monitoring visibility">
        <p className="small muted">Reading…</p>
      </Panel>
    );
  const c = data.counts;
  const u = data.undecided;
  const rows: Array<[string, number, string, string, string?]> = [
    ["Reporting with fresh evidence", c.reporting, "var(--ok)", "/telemetry"],
    ["Degraded or broken", c.not_reporting, "var(--bad)", "/issues"],
    [
      "Can't be evaluated now",
      c.cannot_evaluate,
      "var(--dim)",
      "/telemetry/blindspots",
    ],
    [
      "Approved, no working check",
      c.no_check,
      "var(--warn)",
      "/telemetry/blindspots",
    ],
    [
      "Waiting for approval",
      c.proposed,
      "var(--info)",
      "/connections/baselines",
    ],
    [
      "Discovered, no decision",
      c.undecided,
      "var(--muted-fg)",
      "/telemetry/blindspots",
      [
        u.patterned && `${u.patterned} with a pattern`,
        u.eventDriven && `${u.eventDriven} event-driven`,
        u.learning && `${u.learning} learning`,
        u.searches && `${u.searches} searches`,
      ]
        .filter(Boolean)
        .join(" · "),
    ],
  ];
  const total = rows.reduce((n, r) => n + r[1], 0);
  if (compact)
    return (
      <Block
        title="Monitoring visibility"
        actions={<Link to="/telemetry/blindspots">Blind spots</Link>}
      >
        {total > 0 && (
          <div
            className="cx-visbar"
            role="img"
            aria-label={`${c.reporting} of ${total} reporting with fresh evidence`}
          >
            {rows.map(([label, n, color]) => (
              <i
                key={label}
                style={{ width: `${(n / total) * 100}%`, background: color }}
              />
            ))}
          </div>
        )}
        <div className="cx-vis">
          {rows
            .filter(([, n]) => n > 0)
            .map(([label, n, color, to]) => (
              <Link key={label} className="cx-visrow" to={to}>
                <span className="k">
                  <i style={{ background: color }} />
                  <span>{label}</span>
                </span>
                <b>{n}</b>
              </Link>
            ))}
        </div>
      </Block>
    );
  return (
    <Panel
      title="Monitoring visibility"
      sub="What OpsX can prove, and what it can't"
    >
      <div className="cx-vis">
        {total > 0 && (
          <div
            className="cx-visbar"
            role="img"
            aria-label={`${c.reporting} of ${total} reporting with fresh evidence`}
          >
            {rows.map(([label, n, color]) => (
              <i
                key={label}
                style={{ width: `${(n / total) * 100}%`, background: color }}
              />
            ))}
          </div>
        )}
        {rows.map(([label, n, color, to, note]) => (
          <Link key={label} className="cx-visrow" to={to}>
            <span className="k">
              <i style={{ background: color }} />
              <span>
                {label}
                {note && n > 0 && (
                  <span className="muted small"> · {note}</span>
                )}
              </span>
            </span>
            <b>{n}</b>
          </Link>
        ))}
        {data.notScheduled > 0 && (
          <p className="small muted">
            {data.notScheduled} approved setting
            {data.notScheduled > 1 ? "s are" : " is"} not checked on a schedule.
          </p>
        )}
      </div>
    </Panel>
  );
}
