import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, CircleHelp, OctagonX, TriangleAlert } from "lucide-react";

// Dashboard building blocks (design "Signal Deck", 2026-11-07). Built on the OpsX colour and font tokens only.
// Every visual shows measured values; estimates are drawn dashed and say so. Missing values are gaps, never zero.

export type DeckTone = "ok" | "warn" | "bad" | "unk" | "info";

export const toneOfCondition = (c: string | null | undefined): DeckTone =>
  c === "healthy"
    ? "ok"
    : c === "degraded"
      ? "warn"
      : c === "broken"
        ? "bad"
        : "unk";

const ICON = {
  ok: CircleCheck,
  warn: TriangleAlert,
  bad: OctagonX,
  unk: CircleHelp,
  info: CircleHelp,
};

// Size of data, from MiB. Split so the number and the unit can be styled apart.
export function sizeParts(mib: number | null | undefined): [string, string] {
  if (mib === null || mib === undefined) return ["—", ""];
  if (mib >= 1024 * 1024) return [(mib / 1024 / 1024).toFixed(2), "TiB"];
  if (mib >= 1024) return [(mib / 1024).toFixed(mib >= 10240 ? 1 : 2), "GiB"];
  if (mib > 0 && mib < 1) return [String(Math.max(1, Math.round(mib * 1024))), "KiB"];
  return [mib < 10 ? mib.toFixed(1).replace(/\.0$/, "") : String(Math.round(mib)), "MiB"];
}
export const size = (mib: number | null | undefined) =>
  sizeParts(mib).join(" ").trim();
// The same from bytes (Splunk's licenser answers in bytes), so a small value never shows as "0.0 GiB".
export const sizeOfBytes = (b: number | null | undefined) =>
  size(b === null || b === undefined ? b : b / 1024 / 1024);
// Share of a licence, with a decimal below 10% so a small use isn't rounded to 0%.
export const licencePercent = (used: number, quota: number) => {
  const p = (used / quota) * 100;
  return p > 0 && p < 0.1 ? "<0.1%" : `${p < 10 ? p.toFixed(1).replace(/\.0$/, "") : Math.round(p)}%`;
};

// What each state means, shown on hover of every tag: the first level is the word, this is the next.
const MEANS: Record<DeckTone, string> = {
  ok: "Healthy: fresh evidence shows it works as expected.",
  warn: "Degraded or at risk: part of it is late, partial or near a limit. No full failure.",
  bad: "Broken: evidence shows it is failing now.",
  unk: "Unknown or not checked: OpsX has no current evidence, so it can't say. Never counted as healthy.",
  info: "Information: a state without a verdict, such as recovering, proposed or an estimate.",
};

export function Tag({
  tone,
  children,
}: {
  tone: DeckTone;
  children: ReactNode;
}) {
  const Icon = ICON[tone];
  // Old pages use the same status shapes as the rebuilt ones (docs/design/DESIGN_LANGUAGE.md §5); info keeps its icon.
  const shape = tone === "ok" ? "healthy" : tone === "warn" ? "degraded" : tone === "bad" ? "broken" : tone === "unk" ? "unknown" : null;
  return (
    <span className={`dk-tag t-${tone}`} title={MEANS[tone]}>
      {shape ? <span className="ox-pip" data-s={shape} aria-hidden="true" style={{ transform: shape === "broken" ? "rotate(45deg) scale(.85)" : "scale(.85)" }} /> : <Icon size={13} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Value({ value, unit }: { value: ReactNode; unit?: ReactNode }) {
  return (
    <span className="dk-value">
      {value}
      {unit ? <small>{unit}</small> : null}
    </span>
  );
}

// One card. `tone` tints it only when it is the thing to look at (warn/bad).
export function Card({
  title,
  label,
  tag,
  action,
  tone,
  wide,
  children,
  className = "",
}: {
  title?: ReactNode;
  label?: ReactNode;
  tag?: ReactNode;
  action?: ReactNode;
  tone?: DeckTone;
  wide?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`dk-card${tone === "warn" || tone === "bad" ? ` t-${tone}` : ""}${wide ? " dk-wide" : ""} ${className}`}
    >
      {(title || label || tag || action) && (
        <header className="dk-head">
          {title ? <h2>{title}</h2> : <span className="dk-label">{label}</span>}
          <span className="dk-head-end">
            {tag}
            {action}
          </span>
        </header>
      )}
      {children}
    </section>
  );
}

// A row of parts that add up to a whole (reporting / late / no evidence).
export function Segments({
  parts,
  label,
}: {
  parts: Array<{ value: number; tone: DeckTone; name: string }>;
  label: string;
}) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <span
      className="dk-seg"
      role="img"
      aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.name}`).join(", ")}`}
    >
      {shown.length === 0 ? (
        <i className="t-unk" style={{ flex: 1 }} />
      ) : (
        shown.map((p) => (
          <i key={p.name} className={`t-${p.tone}`} style={{ flex: p.value }} />
        ))
      )}
    </span>
  );
}

export function Meter({
  percent,
  tone = "info",
  label,
}: {
  percent: number | null;
  tone?: DeckTone;
  label: string;
}) {
  return (
    <span
      className="dk-meter"
      role="img"
      aria-label={
        percent === null
          ? `${label}: not measured`
          : `${label}: ${Math.round(percent)}%`
      }
    >
      {percent !== null && (
        <i
          className={`t-${tone}`}
          style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
        />
      )}
    </span>
  );
}

export function Legend({
  items,
}: {
  items: Array<{ tone: DeckTone | "est" | "limit"; name: string }>;
}) {
  return (
    <span className="dk-legend">
      {items.map((i) => (
        <span key={i.name}>
          <i className={`k-${i.tone}`} aria-hidden="true" />
          {i.name}
        </span>
      ))}
    </span>
  );
}

// Used today, estimated end of day, allowance and (when Splunk reports it) the licence pool on one scale.
export function Runway({
  used,
  estimate,
  allowance,
  licence,
}: {
  used: number | null;
  estimate: number | null;
  allowance: number;
  licence?: number | null;
}) {
  const top =
    Math.max(allowance, used ?? 0, estimate ?? 0, licence ?? 0) * 1.06 || 1;
  const at = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const tone = (estimate ?? used ?? 0) > allowance ? "warn" : "info";
  return (
    <div className="dk-runway">
      <div
        className="dk-runway-track"
        role="img"
        aria-label={`Used ${size(used)}${estimate !== null ? `, estimated ${size(estimate)} by end of day` : ""}, allowance ${size(allowance)}${licence ? `, Splunk licence ${size(licence)}` : ""}`}
      >
        {estimate !== null && (
          <i
            className={`dk-runway-est t-${tone}`}
            style={{ width: at(estimate) }}
          />
        )}
        {used !== null && (
          <i
            className={`dk-runway-used t-${(used ?? 0) > allowance ? "bad" : tone}`}
            style={{ width: at(used) }}
          />
        )}
        <b className="dk-runway-mark" style={{ left: at(allowance) }} />
        {licence ? (
          <b className="dk-runway-mark dim" style={{ left: at(licence) }} />
        ) : null}
      </div>
      <div className="dk-runway-scale">
        <span style={{ left: 0 }}>0</span>
        <span style={{ left: at(allowance) }} className={allowance / top > 0.8 ? "mid end" : "mid"}>
          allowance {size(allowance)}
        </span>
        {licence ? (
          <span style={{ left: at(licence) }} className={licence / top > 0.8 ? "mid dim end" : "mid dim"}>
            licence {size(licence)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// Daily volume, last 30 days, against the allowance. Today: solid = measured, dashed outline = estimate.
export function DailyBars({
  days,
  allowance,
  today,
  height = 170,
}: {
  days: Array<{ day: string; mib: number | null }>;
  allowance: number;
  today?: { used: number | null; estimate: number | null; day?: string };
  height?: number;
}) {
  const last = days.slice(-30);
  const todayKey = today?.day ?? last[last.length - 1]?.day;
  const top =
    Math.max(allowance, today?.estimate ?? 0, ...last.map((d) => d.mib ?? 0)) *
      1.12 || 1;
  const h = (v: number) => Math.max(2, (v / top) * height);
  const over = last.filter(
    (d) => d.day !== todayKey && (d.mib ?? 0) > allowance,
  ).length;
  return (
    <figure
      className="dk-bars-fig"
      aria-label={`Daily volume for ${last.length} days; ${over} over the allowance`}
    >
      <div className="dk-bars" style={{ height }}>
        <b className="dk-bars-limit" style={{ bottom: h(allowance) }} />
        <span
          className="dk-bars-limit-label"
          style={{ bottom: h(allowance) + 4 }}
        >
          allowance {size(allowance)}
        </span>
        {last.map((d) => {
          const isToday = d.day === todayKey && today;
          if (isToday) {
            const used = today.used ?? d.mib;
            return (
              <span
                key={d.day}
                className="dk-bar today"
                style={{ height: h(Math.max(today.estimate ?? 0, used ?? 0)) }}
                title={`Today: ${size(used)} so far${today.estimate !== null ? `, estimate ${size(today.estimate)}` : ""}`}
              >
                {used !== null && (
                  <i
                    className={
                      used > allowance
                        ? "t-bad"
                        : (today.estimate ?? 0) > allowance
                          ? "t-warn"
                          : "t-info"
                    }
                    style={{ height: h(used) }}
                  />
                )}
              </span>
            );
          }
          if (d.mib === null)
            return (
              <span
                key={d.day}
                className="dk-bar gap"
                title={`${d.day}: no measurement`}
              />
            );
          return (
            <span
              key={d.day}
              className="dk-bar"
              title={`${d.day}: ${size(d.mib)}`}
            >
              <i
                className={d.mib > allowance ? "t-warn" : "t-info"}
                style={{ height: h(d.mib) }}
              />
            </span>
          );
        })}
      </div>
      <figcaption className="dk-axis">
        <span>{last[0]?.day.slice(5) ?? ""}</span>
        <span>today</span>
      </figcaption>
    </figure>
  );
}

// Today's running total by hour of the customer's day, the estimate to midnight (dashed) and the allowance.
export function DayCurve({
  hours,
  allowance,
  estimate,
  hoursElapsed: elapsed,
  timeZone,
}: {
  hours: Array<{ start: string; mib: number }>;
  allowance: number;
  estimate: number | null;
  hoursElapsed: number | string;
  timeZone: string;
}) {
  const hoursElapsed = Number(elapsed);
  const W = 640;
  const H = 220;
  const L = 44;
  const R = 12;
  const T = 16;
  const B = 28;
  const hourOf = (iso: string) =>
    Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "numeric",
        hourCycle: "h23",
      }).format(new Date(iso)),
    );
  const pts: Array<[number, number]> = [[0, 0]];
  let sum = 0;
  for (const p of [...hours].sort((a, b) => a.start.localeCompare(b.start))) {
    sum += p.mib;
    pts.push([Math.min(hourOf(p.start) + 1, hoursElapsed), sum]);
  }
  const top = Math.max(allowance, estimate ?? 0, sum) * 1.12 || 1;
  const x = (hr: number) => L + (hr / 24) * (W - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const line = pts
    .map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)} ${y(b).toFixed(1)}`)
    .join(" ");
  const lastPt = pts[pts.length - 1];
  const area = `${line} L${x(lastPt[0]).toFixed(1)} ${y(0)} L${x(0)} ${y(0)} Z`;
  const risk = estimate !== null && estimate > allowance;
  let cross: number | null = null;
  if (risk && lastPt[1] < allowance && estimate !== null)
    cross =
      lastPt[0] +
      ((allowance - lastPt[1]) / (estimate - lastPt[1])) * (24 - lastPt[0]);
  const clock = (hr: number) =>
    `${String(Math.floor(hr)).padStart(2, "0")}:${String(Math.floor((hr % 1) * 60)).padStart(2, "0")}`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  return (
    <svg
      className={`dk-curve${risk ? " risk" : ""}`}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Running total today ${size(sum)}${estimate !== null ? `, estimated ${size(estimate)} by midnight` : ""}, allowance ${size(allowance)}`}
    >
      {ticks.map((v) => (
        <g key={v}>
          <line className="dk-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
          <text className="dk-tick" x={L - 6} y={y(v) + 4} textAnchor="end">
            {size(v).replace(" ", " ")}
          </text>
        </g>
      ))}
      {[0, 6, 12, 18, 24].map((hr) => (
        <text
          key={hr}
          className="dk-tick"
          x={x(hr)}
          y={H - 8}
          textAnchor={hr === 0 ? "start" : hr === 24 ? "end" : "middle"}
        >
          {clock(hr)}
        </text>
      ))}
      <line
        className="dk-limit"
        x1={L}
        x2={W - R}
        y1={y(allowance)}
        y2={y(allowance)}
      />
      <text className="dk-limit-label" x={L + 4} y={y(allowance) - 6}>
        Allowance {size(allowance)}
      </text>
      <path className="dk-area" d={area} />
      <path className="dk-line" d={line} />
      {estimate !== null && (
        <path
          className="dk-est"
          d={`M${x(lastPt[0]).toFixed(1)} ${y(lastPt[1]).toFixed(1)} L${x(24)} ${y(estimate).toFixed(1)}`}
        />
      )}
      <line
        className="dk-now"
        x1={x(hoursElapsed)}
        x2={x(hoursElapsed)}
        y1={T}
        y2={y(0)}
      />
      <text className="dk-tick" x={x(hoursElapsed) + 4} y={y(0) - 6}>
        now
      </text>
      {cross !== null && (
        <g>
          <circle className="dk-cross" cx={x(cross)} cy={y(allowance)} r={5} />
          <text
            className="dk-cross-label"
            x={x(cross) - 8}
            y={y(allowance) - 10}
            textAnchor="end"
          >
            ≈ {clock(cross)}
          </text>
        </g>
      )}
    </svg>
  );
}

// The time an estimate passes the allowance, on the same straight line DayCurve draws. Null if it doesn't.
export function crossingTime(
  used: number | null,
  estimate: number | null,
  allowance: number,
  elapsed: number | string,
): string | null {
  const hoursElapsed = Number(elapsed); // Postgres numeric arrives as a string.
  if (
    used === null ||
    estimate === null ||
    estimate <= allowance ||
    used >= allowance
  )
    return null;
  const hr =
    hoursElapsed +
    ((allowance - used) / (estimate - used)) * (24 - hoursElapsed);
  return `${String(Math.floor(hr)).padStart(2, "0")}:${String(Math.floor((hr % 1) * 60)).padStart(2, "0")}`;
}

// A 30-cell strip, one cell per day, coloured by the share of healthy checks. Days without checks are hatched.
export function HealthStrip({
  days,
  label,
}: {
  days: Array<{ day: string; value: number | null }>;
  label: string;
}) {
  return (
    <span
      className="dk-strip30"
      role="img"
      aria-label={`${label}: ${days.filter((d) => d.value !== null && d.value < 100).length} days with failed checks`}
    >
      {days.map((d) => (
        <i
          key={d.day}
          title={`${d.day}: ${d.value === null ? "no checks" : `${d.value}% healthy`}`}
          className={
            d.value === null
              ? "h-none"
              : d.value >= 99.9
                ? "h-ok"
                : d.value >= 90
                  ? "h-warn"
                  : "h-bad"
          }
        />
      ))}
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span className="dk-avatar" aria-hidden="true">
      {letters || "?"}
    </span>
  );
}

export function More({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="btn btn-sm dk-go" to={to}>
      {children} <span aria-hidden="true">→</span>
    </Link>
  );
}

// A clear action to the full view: a styled button, not a text link.
export function Go({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="btn btn-sm dk-go" to={to}>
      {children}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

// A row of time slots, each with a state. Hatched = OpsX has no result for that slot (not "nothing happened").
export type SlotState = "ok" | "warn" | "bad" | "unk" | "none";
export function StateStrip({
  slots,
  label,
}: {
  slots: Array<{ key: string; state: SlotState; title: string }>;
  label: string;
}) {
  return (
    <span
      className="dk-slots"
      role="img"
      aria-label={`${label}: ${slots.filter((s) => s.state === "bad" || s.state === "warn").length} of ${slots.length} slots with a problem, ${slots.filter((s) => s.state === "none" || s.state === "unk").length} without evidence`}
      style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}
    >
      {slots.map((s) => (
        <i key={s.key} className={`s-${s.state}`} title={s.title} />
      ))}
    </span>
  );
}

// Small measured bars with the source's own normal as a dashed line. A missing measurement is a gap, never zero.
export function MiniBars({
  points,
  label,
  height = 44,
}: {
  points: Array<{ key: string; value: number | null; normal: number | null; title: string }>;
  label: string;
  height?: number;
}) {
  const max = Math.max(1, ...points.flatMap((p) => [p.value ?? 0, p.normal ?? 0]));
  const w = 100 / Math.max(1, points.length);
  const y = (v: number) => height - (v / max) * (height - 2);
  const normal = points
    .map((p, i) => (p.normal === null ? null : `${(i + 0.5) * w},${y(p.normal)}`))
    .filter(Boolean);
  return (
    <svg className="dk-mini" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={label} style={{ height }}>
      {points.map((p, i) =>
        p.value === null ? null : (
          <rect key={p.key} x={i * w + w * 0.15} width={w * 0.7} y={y(p.value)} height={height - y(p.value)} rx={0.6}>
            <title>{p.title}</title>
          </rect>
        ),
      )}
      {normal.length > 1 && <polyline points={normal.join(" ")} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}
