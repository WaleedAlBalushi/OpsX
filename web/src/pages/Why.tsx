// "Why?" for a Degraded/Broken allowance: what makes up today's usage, compared with the same time yesterday,
// and when it arrived. All values are measured from Splunk's licence usage log — nothing is projected.

interface Contributor {
  name: string;
  todayMib: number;
  yesterdayMib: number;
  sharePercent: number;
}
export interface UsageWhy {
  todayMib: number;
  yesterdayMib: number;
  sourcetypes: Contributor[];
  hosts: Contributor[];
  hours: Array<{ start: string; mib: number }>;
  summary: string;
}

const HOUR = 3_600_000;

function Top({ title, list }: { title: string; list: Contributor[] }) {
  return (
    <table className="small">
      <thead>
        <tr>
          <th>{title}</th>
          <th>Today</th>
          <th>Share</th>
          <th>Same time yesterday</th>
        </tr>
      </thead>
      <tbody>
        {list.map((c) => (
          <tr key={c.name}>
            <td className="mono">{c.name}</td>
            <td>{c.todayMib} MiB</td>
            <td>{c.sharePercent}%</td>
            <td className="muted">{c.yesterdayMib} MiB</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// MiB per hour of the customer's day, with the even pace that would use exactly the allowance in 24 h.
// Hours without a licence-log entry are shown as gaps, not as zero.
function Hours({
  hours,
  approvedMib,
  timeZone,
}: {
  hours: UsageWhy["hours"];
  approvedMib: number;
  timeZone: string;
}) {
  if (!hours.length) return null;
  const byStart = new Map(
    hours.map((h) => [new Date(h.start).getTime(), h.mib]),
  );
  const first = new Date(hours[0].start).getTime();
  const last = new Date(hours[hours.length - 1].start).getTime();
  const slots: Array<{ t: number; mib: number | null }> = [];
  for (let t = first; t <= last; t += HOUR)
    slots.push({ t, mib: byStart.get(t) ?? null });
  const pace = approvedMib / 24;
  const max = Math.max(pace, ...hours.map((h) => h.mib));
  const label = (t: number) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(t);
  return (
    <figure className="stack" style={{ gap: 6, margin: 0 }}>
      <figcaption className="small muted">
        MiB per hour today ({timeZone}). Dashed line: even pace for{" "}
        {approvedMib} MiB/day ({Math.round(pace * 100) / 100} MiB/h). Orange:
        above that pace. Gap: no licence-log entry in that hour.
      </figcaption>
      <div
        className="hours"
        role="img"
        aria-label={slots
          .map((s) => `${label(s.t)} ${s.mib ?? "no entry"}`)
          .join(", ")}
      >
        <span className="pace" style={{ bottom: `${(pace / max) * 100}%` }} />
        {slots.map((s) => (
          <span
            key={s.t}
            className={`h${s.mib !== null && s.mib > pace ? " over" : ""}`}
            style={{
              height:
                s.mib === null ? 0 : `${Math.max(2, (s.mib / max) * 100)}%`,
            }}
            title={`${label(s.t)} · ${s.mib === null ? "no entry" : `${s.mib} MiB`}`}
          />
        ))}
      </div>
      <div
        className="row small muted"
        style={{ justifyContent: "space-between" }}
      >
        <span>{label(first)}</span>
        <span>{label(last)}</span>
      </div>
    </figure>
  );
}

export function UsageWhyView({
  why,
  approvedMib,
  timeZone,
}: {
  why: UsageWhy;
  approvedMib: number;
  timeZone: string;
}) {
  return (
    <div className="stack" style={{ gap: 12, marginTop: 8 }}>
      <p className="small">{why.summary}</p>
      <Hours hours={why.hours} approvedMib={approvedMib} timeZone={timeZone} />
      <div className="flush-table" style={{ margin: 0 }}>
        <Top title="Sourcetype" list={why.sourcetypes} />
      </div>
      <div className="flush-table" style={{ margin: 0 }}>
        <Top title="Host" list={why.hosts} />
      </div>
      <p className="small muted">
        Source: Splunk's licence usage log on the customer's Splunk. Same window
        both days: local midnight to the check time, and the same hours
        yesterday.
      </p>
    </div>
  );
}

// Detail as stored with a result or issue; shows nothing when there is no investigation.
export function WhyDetails({
  detail,
}: {
  detail?: {
    why?: UsageWhy;
    whyError?: string;
    approvedMib?: number;
    timeZone?: string;
  } | null;
}) {
  if (detail?.whyError)
    return (
      <span className="small muted">
        Could not investigate why ({detail.whyError}).
      </span>
    );
  if (!detail?.why) return null;
  return (
    <details>
      <summary className="small">Why? — what makes up today's usage</summary>
      <UsageWhyView
        why={detail.why}
        approvedMib={detail.approvedMib ?? 0}
        timeZone={detail.timeZone ?? "UTC"}
      />
    </details>
  );
}
