import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { FactStrip, Progress, Section, StateBadge, } from "../kit";
import { ago } from "./Baseline";
import { firstSentence, siemVerdict } from "../facts";

// Telemetry area: Sources · Ingestion & licence · SIEM health (one tab bar, as in the design canvas).

// --- Expected log types: "Is each host still sending all the security data it should?" ----------------

// --- Sources: "Is every expected source sending?" ----------------------------------------------

// --- Ingestion & licence: "Is each customer inside their approved daily volume?" --------------

// --- SIEM health: "Can our SIEMs receive, index and search — apart from any one customer?" -------

interface Siem {
  id: string;
  name: string;
  host: string;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  last_test_at: string | null;
  health: {
    condition: string;
    explanation: string;
    notGreen?: Array<{ name: string; health: string; reasons: string[] }>;
  } | null;
  health_at: string | null;
  resources: {
    hosts: Array<{
      host: string;
      cpuPercent: number | null;
      memUsedMb: number | null;
      memTotalMb: number | null;
      partitions: Array<{
        mount: string;
        availableMb: number | null;
        capacityMb: number | null;
      }>;
    }>;
    error?: string;
    queueFillPercent?: number | null;
    forwarders?: Array<{ name: string; last: string }>;
    pipelineError?: string;
  } | null;
  problems: Array<{
    id: string;
    opened_at: string;
    closed_at: string | null;
    condition: string;
    evidence: string;
    explanation: string;
  }> | null;
}

const fresh = (iso: string | null, min = 15) =>
  !!iso && Date.now() - new Date(iso).getTime() < min * 60_000;

function Meter2({
  label,
  value,
  text,
  warnAt = 80,
  badAt = 90,
}: {
  label: string;
  value: number | null;
  text: string;
  warnAt?: number;
  badAt?: number;
}) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="row small" style={{ justifyContent: "space-between" }}>
        <span className="muted">{label}</span>
        <span>{text}</span>
      </span>
      {value !== null && (
        <Progress
          percent={value}
          tone={value >= badAt ? "bad" : value >= warnAt ? "warn" : "ok"}
        />
      )}
    </div>
  );
}

// --- SIEM health · Scheduled searches: "Did the approved searches run as approved?" -----------------
// Execution only: on time, not skipped, without errors. It never says whether the detection logic is right.

export function TelemetrySiem({ only }: { only?: string } = {}) {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Siem[]>("/infrastructure"));
  const error = all.error;
  const data = all.data?.filter((s) => (only ? s.id === only : inScope(s.customer_id)));
  const cond = (s: Siem) =>
    fresh(s.health_at) ? (s.health?.condition ?? "unknown") : "unknown";
  const reachable = (s: Siem) =>
    fresh(s.health_at) && s.health?.condition !== "unknown";
  const fwd = (s: Siem) => {
    const all = s.resources?.forwarders ?? [];
    return { all, up: all.filter((f) => fresh(f.last)) };
  };
  const totals = (data ?? []).reduce(
    (t, s) => ({ up: t.up + fwd(s).up.length, all: t.all + fwd(s).all.length }),
    { up: 0, all: 0 },
  );
  // Only a problem on the data path (receive, parse, queue, index, disk) can stop data arriving.
  const onPathBad = (data ?? []).filter(
    (x) =>
      ["broken", "degraded"].includes(cond(x)) &&
      siemVerdict(cond(x), x.health?.notGreen).startsWith("On the data path"),
  );
  const problems = (data ?? [])
    .flatMap((s) => (s.problems ?? []).map((p) => ({ ...p, siem: s })))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
  return (
    <>
      {!only && (
        <PageHead
          title="SIEM health"
          sub="Are our SIEMs able to receive, index and search, separately from any one customer?"
        />
      )}
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <section className="card stack verdict">
            <div className="meta">
              <StateBadge
                value={
                  !data.length
                    ? "unknown"
                    : data.some((x) => cond(x) === "unknown")
                      ? "unknown"
                      : onPathBad.length
                        ? "broken"
                        : "healthy"
                }
              />
              <span>{data.length} Splunk servers OpsX reads</span>
            </div>
            <h1>
              {!data.length
                ? "No Splunk connected yet"
                : onPathBad.length
                  ? `${onPathBad.length} Splunk${onPathBad.length > 1 ? "s" : ""} with a problem on the data path`
                  : data.some((x) => !reachable(x))
                    ? `${data.filter((x) => !reachable(x)).length} Splunk${data.filter((x) => !reachable(x)).length > 1 ? "s" : ""} cannot be read`
                    : "Every Splunk can receive, index and search"}
            </h1>
            <FactStrip
              facts={[
                {
                  label: "Readable by OpsX",
                  value: `${data.filter(reachable).length} of ${data.length}`,
                  note: "read in the last 15 min",
                },
                {
                  label: "Problem on the data path",
                  value: String(onPathBad.length),
                  note: "can stop data arriving",
                },
                {
                  label: "Other warnings",
                  value: String(
                    data.filter(
                      (x) =>
                        ["broken", "degraded"].includes(cond(x)) &&
                        !onPathBad.includes(x),
                    ).length,
                  ),
                  note: "e.g. IOWait · no effect on data shown",
                },
                {
                  label: "Forwarders connected",
                  value: totals.all ? `${totals.up} of ${totals.all}` : "—",
                  note: totals.all
                    ? "seen in the last 15 min"
                    : "none seen · data may arrive by HEC",
                },
              ]}
            />
          </section>
          <div
            className="grid2"
            style={{
              gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            }}
          >
            {data.map((s) => {
              const h = s.resources?.hosts[0];
              const mem =
                h?.memUsedMb != null && h.memTotalMb
                  ? (h.memUsedMb / h.memTotalMb) * 100
                  : null;
              const disk =
                h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
              const diskUsed =
                disk?.capacityMb && disk.availableMb !== null
                  ? ((disk.capacityMb - disk.availableMb) / disk.capacityMb) *
                    100
                  : null;
              const f = fwd(s);
              const down = f.all.filter((x) => !fresh(x.last));
              return (
                <section key={s.id} className="card stack">
                  <div className="section-head">
                    <div>
                      <h2>{s.name} (Splunk)</h2>
                      <p className="muted small">
                        {s.customer_name ?? "shared"} · {s.host}
                      </p>
                    </div>
                    <StateBadge value={cond(s)} />
                  </div>
                  <p style={{ fontWeight: 500 }}>
                    {siemVerdict(cond(s), s.health?.notGreen)}
                  </p>
                  <Meter2
                    label={`Disk ${disk?.mount ?? ""}`}
                    value={diskUsed}
                    text={
                      disk?.availableMb != null
                        ? `${Math.round(diskUsed ?? 0)}% used · ${(disk.availableMb / 1024).toFixed(1)} GB free`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Indexing queue"
                    value={s.resources?.queueFillPercent ?? null}
                    text={
                      s.resources?.queueFillPercent != null
                        ? `${s.resources.queueFillPercent}% full`
                        : s.resources?.pipelineError
                          ? "not readable"
                          : "not reported"
                    }
                    warnAt={60}
                    badAt={90}
                  />
                  <Meter2
                    label="CPU"
                    value={h?.cpuPercent ?? null}
                    text={
                      h?.cpuPercent != null
                        ? `${h.cpuPercent}%`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Memory"
                    value={mem}
                    text={mem !== null ? `${Math.round(mem)}%` : "not reported"}
                  />
                  <div className="kvrows">
                    <span>Forwarders</span>
                    <span>
                      {f.all.length
                        ? `${f.up.length} / ${f.all.length}${down.length ? ` · ${down.map((d) => d.name).join(", ")} down` : ""}`
                        : "none seen · HEC or local input"}
                    </span>
                    <span>OpsX link</span>
                    <span className={reachable(s) ? "" : "tone-warn"}>
                      {reachable(s)
                        ? `REST ok · ${ago(s.health_at)}`
                        : s.health_at
                          ? `last read ${ago(s.health_at)}`
                          : "not read yet"}
                    </span>
                  </div>
                  <Link
                    className="why-link"
                    to={`/infrastructure/${s.id}`}
                    style={{ width: "fit-content" }}
                  >
                    Why? CPU · RAM · disk →
                  </Link>
                </section>
              );
            })}
          </div>
          <Section
            title="SIEM problems · last 24 h"
            sub="Shared SIEM problems stay at SIEM level. If OpsX cannot reach a SIEM, its customers show Unknown — not Broken."
          >
            {problems.length === 0 ? (
              <p className="muted small">None in the last 24 h.</p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Problem</th>
                      <th>Splunk</th>
                      <th>Started</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {problems.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link to={`/issues/${p.id}`}>
                            {firstSentence(p.explanation)}
                          </Link>
                        </td>
                        <td>{p.siem.name}</td>
                        <td className="mono">
                          {new Date(p.opened_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>
                          <StateBadge
                            value={
                              p.closed_at
                                ? "healthy"
                                : p.evidence === "integration_failed"
                                  ? "unknown"
                                  : p.condition
                            }
                            label={
                              p.closed_at
                                ? "Recovered"
                                : p.evidence === "integration_failed"
                                  ? "Integration failed"
                                  : undefined
                            }
                          />
                        </td>
                        <td className="small muted">
                          {p.siem.customer_name
                            ? `customer impact: ${p.siem.customer_name}`
                            : "shared — customers show Unknown, not Broken"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
