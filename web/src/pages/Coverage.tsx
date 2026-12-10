import { api } from "../api";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { Visibility } from "../console/Visibility";
import { TELEMETRY_TABS } from "./Telemetry";
import { LimitBar, Progress, StateBadge, Topbar, Verdict } from "../kit";
import { Explain } from "../app/explain";

// Monitoring coverage. Primary question: "What can we verify right now?"
// Condition and evidence are two separate answers. Owner API: GET /api/coverage.

interface Cell {
  condition: string;
  evidence: string;
  detail: string;
}
interface Data {
  customers: Array<{ id: string; name: string; status: string }>;
  rows: Array<{
    key: string;
    label: string;
    area: string;
    cells: Record<string, Cell>;
  }>;
  totals: {
    cells: number;
    fresh: number;
    notConfigured: number;
    failed: number;
  };
}

const EVIDENCE: Record<string, { label: string; tone: string }> = {
  fresh: { label: "Fresh", tone: "fg" },
  stale: { label: "Stale", tone: "warn" },
  empty: { label: "Empty result", tone: "warn" },
  integration_failed: { label: "Integration failed", tone: "bad" },
  not_configured: { label: "Not configured", tone: "muted" },
  never_observed: { label: "Never observed", tone: "info" },
};

export function Coverage() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Data>("/coverage"));
  const error = all.error;
  const customers = all.data?.customers.filter((c) => inScope(c.id, true));
  // Totals follow the customers shown (same rules as the server's totals).
  const cells = (all.data?.rows ?? []).flatMap((r) =>
    (customers ?? []).map((c) => r.cells[c.id]).filter(Boolean),
  );
  const data = all.data && {
    ...all.data,
    customers: customers ?? [],
    totals: {
      cells: cells.length,
      fresh: cells.filter((c) => c.evidence === "fresh").length,
      notConfigured: cells.filter((c) => c.evidence === "not_configured")
        .length,
      failed: cells.filter((c) =>
        ["stale", "empty", "integration_failed", "never_observed"].includes(
          c.evidence,
        ),
      ).length,
    },
  };
  const pct = (n: number) =>
    data?.totals.cells ? Math.round((n / data.totals.cells) * 100) : 0;
  return (
    <>
      <Topbar crumbs={["Telemetry", "Coverage"]} tabs={TELEMETRY_TABS} />
      <Visibility />
      <PageHead
        title="Technical monitoring coverage"
        sub="What can we verify right now? Condition and evidence are two separate answers."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <Verdict
            state={
              !data.totals.cells
                ? "unknown"
                : data.totals.failed
                  ? "degraded"
                  : data.totals.fresh === data.totals.cells
                    ? "healthy"
                    : "unknown"
            }
            meta={[`${data.totals.cells} promise × customer cells`]}
            title={
              data.totals.cells
                ? `${pct(data.totals.fresh)}% of promises can be verified now`
                : "No promises to verify yet"
            }
            facts={[
              {
                label: "Fresh evidence",
                value: `${data.totals.fresh} of ${data.totals.cells}`,
              },
              {
                label: "Not configured",
                value: String(data.totals.notConfigured),
                note: "no evidence source yet",
              },
              {
                label: "Cannot read now",
                value: String(data.totals.failed),
                note: "failed, stale or empty",
              },
            ]}
          >
            <LimitBar
              value={data.totals.fresh}
              limit={data.totals.cells}
              direction="min"
              scale={Math.max(1, data.totals.cells)}
              label={`${data.totals.fresh} of ${data.totals.cells} verifiable`}
              tone="ok"
            />
          </Verdict>
          <section className="card" style={{ overflowX: "auto" }}>
            <table
              className="matrix"
              style={{ minWidth: 300 + data.customers.length * 260 }}
            >
              <thead>
                <tr>
                  <th>Expectation</th>
                  {data.customers.map((c) => (
                    <th key={c.id}>{c.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      {r.label}
                      <div className="muted small">{r.area}</div>
                    </td>
                    {data.customers.map((c) => {
                      const cell = r.cells[c.id];
                      const ev = EVIDENCE[cell.evidence] ?? {
                        label: cell.evidence,
                        tone: "muted",
                      };
                      return (
                        <td key={c.id}>
                          <div className="cellbox">
                            <span className="row" style={{ gap: 6 }}>
                              <StateBadge value={cell.condition} />
                              <span className={`chip tone-${ev.tone}`}>
                                {ev.label}
                              </span>
                            </span>
                            <span className="small muted">{cell.detail}</span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <p className="muted small"><Explain>{"A last Healthy reading with stale evidence shows \"Unknown \u00b7 Stale\" \u2014 history is never shown as current health."}</Explain></p>
        </>
      )}
    </>
  );
}
