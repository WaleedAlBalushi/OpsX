import { useState } from "react";
import { api } from "../api";
import { useLoad } from "../ui";
import { levelLabel } from "../pages/LevelEditor";
import {
  groupSources,
  sourcePath,
  type SourceGroup,
  type SourceRow,
} from "./SourceTable";
import { Go, StateStrip, Tag, toneOfCondition, type SlotState } from "./deck";
import { sinceAgo } from "./ui";

// Telemetry · Sources as cards: one card per source (host, index or sourcetype), each showing what matters for its
// type, grouped the way the engineer asks. The table stays available for dense work.

const WORD: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late or partial",
  broken: "Not reporting",
  unknown: "Can't evaluate",
};
const TYPE_WORD = {
  host: "Host",
  index: "Index",
  sourcetype: "Sourcetype",
} as const;
const SLOT: Record<string, SlotState> = {
  healthy: "ok",
  degraded: "warn",
  broken: "bad",
  unknown: "unk",
};
const WORSE: SlotState[] = ["bad", "warn", "unk", "ok", "none"];

type GroupBy = "condition" | "customer" | "index" | "type";
interface History {
  buckets: string[];
  rows: Array<{ id: string; cells: Record<string, string> }>;
}

// The word for a host whose host check reports but a log type is missing: partial, never "Reporting".
// The word says what OpsX saw. A source whose own check passes is still receiving data: a failing log type, volume or
// delay check is named as such, never as "Not reporting".
function wordOf(g: SourceGroup): string {
  const failing = g.members.filter((m) => !m.stale && (m.condition === "broken" || m.condition === "degraded"));
  if (g.main && g.main.condition === "healthy" && !g.main.stale && failing.length) {
    if (failing.some((m) => m.kind === "telemetry_logtype")) return "Log type missing";
    if (failing.some((m) => m.kind === "telemetry_quality")) return "Arriving late";
    if (failing.some((m) => m.kind === "telemetry_volume")) return "Unusual volume";
  }
  return WORD[g.state] ?? g.state;
}

export function SourceCards({ rows }: { rows: SourceRow[] }) {
  const groups = groupSources(rows);
  const [by, setBy] = useState<GroupBy>("condition");
  const customers = [...new Set(groups.map((g) => g.customerId))].slice(0, 8);
  // Hourly reporting history, one read per customer (the same API as Reporting history).
  const { data: hist } = useLoad(
    () =>
      Promise.all(
        customers.map((c) =>
          api
            .get<History>(`/telemetry/history?customerId=${c}&hours=24`)
            .catch(() => null),
        ),
      ),
    [customers.join(",")],
  );
  const cells = new Map<string, Record<string, string>>();
  hist?.forEach((h) => h?.rows.forEach((r) => cells.set(r.id, r.cells)));
  const buckets = hist?.find((h) => h)?.buckets ?? [];
  const sections = new Map<string, SourceGroup[]>();
  for (const g of groups) {
    const k =
      by === "condition"
        ? wordOf(g)
        : by === "customer"
          ? g.customerName
          : by === "index"
            ? g.indexes.join(", ") || "No index"
            : TYPE_WORD[g.type];
    sections.set(k, [...(sections.get(k) ?? []), g]);
  }
  return (
    <div className="dk-page">
      <div className="dk-head">
        <span className="dk-note">
          {groups.length} sources · one card per host, index or sourcetype with
          all its checks
        </span>
        <label
          className="dk-note"
          style={{ display: "inline-flex", gap: 8, alignItems: "center" }}
        >
          Group by
          <select value={by} onChange={(e) => setBy(e.target.value as GroupBy)}>
            <option value="condition">Condition</option>
            <option value="customer">Customer</option>
            <option value="index">Index</option>
            <option value="type">Source type</option>
          </select>
        </label>
      </div>
      {[...sections.entries()].map(([title, list]) => (
        <section key={title} className="dk-section">
          <h2 className="dk-section-title">
            {title} <span className="dk-note">{list.length}</span>
          </h2>
          <div className="dk-srcs">
            {list.map((g) => (
              <SourceCard key={g.key} g={g} buckets={buckets} cells={cells} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function SourceCard({
  g,
  buckets,
  cells,
}: {
  g: SourceGroup;
  buckets: string[];
  cells: Map<string, Record<string, string>>;
}) {
  const tone =
    g.type === "host" && g.logTypes.missing > 0 && g.state !== "broken"
      ? "warn"
      : toneOfCondition(g.state === "unknown" ? null : g.state);
  const slots = buckets.slice(-12).map((b) => {
    const states = g.members.map(
      (m) => SLOT[cells.get(m.id)?.[b] ?? ""] ?? "none",
    );
    const worst = WORSE.find((w) => states.includes(w)) ?? "none";
    return {
      key: b,
      state: worst,
      title: `${new Date(b).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: ${worst === "none" ? "no check result" : worst === "ok" ? "reporting" : worst === "unk" ? "couldn't evaluate" : "not reporting"}`,
    };
  });
  const level = g.main
    ? levelLabel(
        (g.main as SourceRow & { sensitivity?: string | null }).sensitivity ??
          null,
      )
    : null;
  return (
    <article
      className={`dk-src${tone === "bad" || tone === "warn" ? ` t-${tone}` : ""}`}
      aria-label={`${TYPE_WORD[g.type]} ${g.name}`}
    >
      <span className="dk-cust-top">
        <span className="dk-src-id">
          <strong title={g.name}>{g.name}</strong>
          <span className="dk-note">
            {TYPE_WORD[g.type]} · {g.customerName}
            {g.indexes.length ? ` · ${g.indexes.join(", ")}` : ""}
          </span>
        </span>
        <Tag tone={tone}>{wordOf(g)}</Tag>
      </span>
      <span className="dk-cust-line">
        {g.main?.actual
          ? `${g.main.actual}`
          : (g.members.find((m) => m.actual)?.actual ?? "No result yet")}
      </span>
      <span className="dk-facts">
        {g.type === "host" ? (
          <>
            <span>
              <b>{g.logTypes.expected}</b>Expected log types
            </span>
            <span>
              <b className={g.logTypes.reporting ? "t-ok" : undefined}>
                {g.logTypes.reporting}
              </b>
              Arriving
            </span>
            <span>
              <b className={g.logTypes.missing ? "t-bad" : undefined}>
                {g.logTypes.missing}
              </b>
              Not arriving
            </span>
          </>
        ) : (
          <>
            <span>
              <b>{g.members.length}</b>Checks
            </span>
            <span>
              <b className="t-ok">
                {
                  g.members.filter((m) => m.condition === "healthy" && !m.stale)
                    .length
                }
              </b>
              Passing
            </span>
            <span>
              <b
                className={
                  g.members.some(
                    (m) =>
                      m.condition === "broken" || m.condition === "degraded",
                  )
                    ? "t-bad"
                    : undefined
                }
              >
                {
                  g.members.filter(
                    (m) =>
                      !m.stale &&
                      (m.condition === "broken" || m.condition === "degraded"),
                  ).length
                }
              </b>
              Failing
            </span>
          </>
        )}
      </span>
      {slots.length > 0 && g.members.some((m) => cells.has(m.id)) && (
        <span className="dk-cust-checks">
          <StateStrip slots={slots} label="Last 12 hours" />
          <span className="dk-axis">
            <span>12 h ago</span>
            <span>hourly</span>
            <span>now</span>
          </span>
        </span>
      )}
      <span className="dk-cust-foot">
        <span className="dk-note">
          {level ? `Level ${level} · ` : ""}
          {g.main?.evaluated_at
            ? `checked ${sinceAgo(g.main.evaluated_at)}`
            : "not checked yet"}
        </span>
        <Go to={sourcePath(g.customerId, g.type, g.name)}>
          View source details
        </Go>
      </span>
    </article>
  );
}
