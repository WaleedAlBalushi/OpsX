import { Fragment, useState, type FormEvent } from "react";
import { LevelEditor, levelLabel } from "./LevelEditor";
import { useAuth } from "../auth";

const SILENCE_KINDS = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
];
import { Link } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { api, when } from "../api";
import { Badge, Empty, ErrorNote, Loading, useLoad } from "../ui";
import { WhyDetails, type UsageWhy } from "./Why";
import { Explain } from "../app/explain";

// Customer › Baseline. Primary question: "What do we expect for this customer, and is it met?"
// Owner API: GET /api/customers/:id/baseline

interface Kind {
  area: string;
  label: string;
  unit: string;
  evaluated: boolean;
  subject: "index" | "source" | "forwarder" | "search";
}
interface Item {
  id: string;
  area: string;
  kind: string;
  subject: string;
  expected_value: number;
  unit: string;
  provenance: "learned" | "manual";
  provenance_note: string;
  status: "proposed" | "approved";
  version: number;
  decided_at: string | null;
  decided_by: string | null;
  observed_at: string | null;
  source_time: string | null;
  connection_name: string | null;
  approved_value: number | null;
  sensitivity: string | null;
  late_minutes: number | null;
}
interface Result {
  baseline_item_id: string;
  condition: string;
  evidence: string;
  expected: string;
  actual: string | null;
  explanation: string;
  detail: {
    usedMib?: number;
    approvedMib?: number;
    percent?: number;
    timeZone?: string;
    why?: UsageWhy;
    whyError?: string;
  };
  source_time: string | null;
  evaluated_at: string;
  evaluation_stale: boolean;
}
interface Data {
  customerStatus: string;
  kinds: Record<string, Kind>;
  items: Item[];
  results: Result[];
}

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh evidence",
  stale: "Stale evidence",
  empty: "Empty result",
  integration_failed: "Integration failed",
  not_configured: "Not configured",
  never_observed: "Never observed",
};

const AREA: Record<string, string> = {
  service: "Service",
  telemetry: "Telemetry",
  infrastructure: "Infrastructure",
};

const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function ago(value: string | null): string {
  if (!value) return "—";
  const min = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 120) return `${min} min ago`;
  if (min < 2880) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

function Source({ item }: { item: Item }) {
  if (item.provenance === "manual")
    return (
      <span className="muted small">
        Entered manually: {item.provenance_note}
      </span>
    );
  return (
    <>
      <span className="muted small">{item.provenance_note}</span>
      <span className="muted small">
        Source: {item.connection_name ?? "connection removed"} · read{" "}
        {ago(item.observed_at)}
        {item.source_time && ` · record time ${when(item.source_time)}`}
      </span>
    </>
  );
}

// Today's usage against the approved allowance, with the 80% line. Measured, never projected.
export function Meter({ percent }: { percent: number }) {
  return (
    <span
      className="meter"
      role="img"
      aria-label={`${percent}% of the allowance used today`}
    >
      <span
        className={`fill ${percent >= 100 ? "bad" : percent >= 80 ? "warn" : "ok"}`}
        style={{ width: `${Math.min(100, percent)}%` }}
      />
      <span className="mark" style={{ left: "80%" }} />
    </span>
  );
}

function ResultLine({ kind, result }: { kind: Kind; result?: Result }) {
  if (!kind.evaluated)
    return (
      <span className="muted small">
        Not checked on a schedule. If the configuration changes, OpsX proposes
        the change here.
      </span>
    );
  if (!result)
    return (
      <span className="muted small">
        Waiting for the first check (runs every 5 min).
      </span>
    );
  if (result.evaluation_stale)
    return (
      <span className="row small" style={{ gap: 8, alignItems: "center" }}>
        <Badge value="unknown" />
        Last check {ago(result.evaluated_at)} — checks are not running, so the
        current state is not known.
      </span>
    );
  return (
    <span className="stack" style={{ gap: 4 }}>
      <span className="row small" style={{ gap: 8, alignItems: "center" }}>
        <Badge value={result.condition} />
        {result.actual && <strong>{result.actual}</strong>}
        <span className="muted">
          {EVIDENCE[result.evidence] ?? result.evidence} · checked{" "}
          {ago(result.evaluated_at)}
        </span>
      </span>
      {typeof result.detail?.percent === "number" && (
        <Meter percent={result.detail.percent} />
      )}
      <span className="small muted">{result.explanation}</span>
      <WhyDetails detail={result.detail} />
    </span>
  );
}

function ManualForm({
  customerId,
  kinds,
  onDone,
}: {
  customerId: string;
  kinds: Record<string, Kind>;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    kind: "ingestion_allowance",
    subject: "",
    value: "",
    note: "",
  });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/customers/${customerId}/baseline`, {
        ...f,
        value: Number(f.value),
      });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="form">
        <label className="field">
          Expectation
          <select
            value={f.kind}
            onChange={(e) => setF({ ...f, kind: e.target.value })}
          >
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          {f.kind === "telemetry_logtype"
            ? "Index/host|log type"
            : kinds[f.kind]?.subject === "search"
              ? "App/search name"
              : kinds[f.kind]?.subject === "forwarder"
                ? "Forwarder host"
                : kinds[f.kind]?.subject === "source"
                  ? "Index/host or sourcetype"
                  : "Index"}
          <input
            placeholder={
              f.kind === "telemetry_logtype"
                ? "opsx_aster/FYODOR-L|WinEventLog:Security"
                : kinds[f.kind]?.subject === "search"
                  ? "search/Brute force detection"
                  : kinds[f.kind]?.subject === "forwarder"
                    ? "fw-collector-01"
                    : kinds[f.kind]?.subject === "source"
                      ? "opsx_aster/PCERF-L"
                      : "opsx_aster"
            }
            value={f.subject}
            onChange={(e) => setF({ ...f, subject: e.target.value })}
            required
          />
        </label>
        <label className="field">
          Value <span className="hint">{kinds[f.kind]?.unit}</span>
          <input
            type="number"
            min="0"
            step="any"
            value={f.value}
            onChange={(e) => setF({ ...f, value: e.target.value })}
            required
          />
        </label>
        <label className="field">
          Where does this value come from?{" "}
          <span className="hint">e.g. contract section, ticket</span>
          <input
            value={f.note}
            onChange={(e) => setF({ ...f, note: e.target.value })}
            required
          />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary">Save as approved</button>
      </div>
    </form>
  );
}

export function Baseline({
  customerId,
  canEdit,
}: {
  customerId: string;
  canEdit: boolean;
}) {
  const data = useLoad(
    () => api.get<Data>(`/customers/${customerId}/baseline`),
    [customerId],
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const role = useAuth().me?.user.role;
  // Any engineer may change a reporting level (reason required, versioned, audited).
  const canLevel =
    role === "admin" || role === "soc_lead" || role === "engineer";
  const [manual, setManual] = useState(false);
  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Loading />;
  const { kinds, items, results, customerStatus } = data.data;
  const proposed = items.filter((i) => i.status === "proposed");
  const approved = items.filter((i) => i.status === "approved");
  const label = (i: Item) => kinds[i.kind]?.label ?? i.kind;

  // One request per item, so every approval is audited on its own.
  const approveAll = async () => {
    setBusy("all");
    setError(null);
    try {
      for (const i of proposed) await api.post(`/baseline/${i.id}/approve`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
      data.reload();
    }
  };

  const decide = async (id: string, to: "approve" | "ignore") => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/baseline/${id}/${to}`);
      data.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      {customerStatus !== "live" && (
        <div className="alert alert-warn small">
          Customer status is <strong>{customerStatus}</strong>: checks run and
          results are recorded, but nobody is alerted until the customer is
          live.
        </div>
      )}
      <ErrorNote error={error} />
      {items.length === 0 && (
        <Empty
          icon={<ListChecks size={22} />}
          title="Nothing to review yet"
          action={
            <Link className="btn" to="/connections/manage">
              Run discovery
            </Link>
          }
        >
          Run discovery on this customer's connections. OpsX proposes what it
          finds; nothing is expected until someone approves it.
        </Empty>
      )}

      {proposed.length > 0 && (
        <section className="card stack">
          <div className="page-head">
            <div>
              <h2>To review ({proposed.length})</h2>
              <p className="muted small"><Explain>{"Found in the configuration or learned from 24 h of traffic. A found value is a candidate, not proof of what the customer was promised."}</Explain></p>
            </div>
            {canEdit && (
              <button
                className="btn btn-primary btn-sm"
                disabled={busy !== null}
                onClick={approveAll}
              >
                {busy === "all"
                  ? "Approving…"
                  : `Approve all ${proposed.length}`}
              </button>
            )}
          </div>
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Expectation</th>
                  <th>Proposed</th>
                  <th>Where it comes from</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {proposed.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {label(i)}
                      <div className="mono">{i.subject}</div>
                    </td>
                    <td>
                      {i.approved_value !== null && (
                        <>
                          <Badge value="changed" /> {fmt(i.approved_value)}{" "}
                          →{" "}
                        </>
                      )}
                      <strong>{fmt(i.expected_value)}</strong>{" "}
                      <span className="muted small">{i.unit}</span>
                    </td>
                    <td className="stack" style={{ gap: 2 }}>
                      <Source item={i} />
                    </td>
                    {canEdit && (
                      <td>
                        <span
                          className="row"
                          style={{ gap: 6, flexWrap: "nowrap" }}
                        >
                          <button
                            className="btn btn-sm"
                            disabled={busy !== null}
                            onClick={() => decide(i.id, "approve")}
                          >
                            Approve
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={busy !== null}
                            onClick={() => decide(i.id, "ignore")}
                          >
                            Ignore
                          </button>
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && (
        <LevelEditor
          item={{
            id: editing.id,
            name: editing.subject,
            customer: "this customer",
            sensitivity: editing.sensitivity,
            value: editing.expected_value,
          }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            data.reload();
          }}
        />
      )}
      {approved.length > 0 && (
        <section className="card stack">
          <h2>Approved expectations ({approved.length})</h2>
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Expectation</th>
                  <th>Expected</th>
                  <th>Latest result</th>
                </tr>
              </thead>
              <tbody>
                {approved.map((i, n) => (
                  <Fragment key={i.id}>
                    {i.area !== approved[n - 1]?.area && (
                      <tr className="group">
                        <th colSpan={3}>{AREA[i.area] ?? i.area}</th>
                      </tr>
                    )}
                    <tr>
                      <td>
                        {label(i)}
                        <div className="mono">{i.subject}</div>
                      </td>
                      <td>
                        {SILENCE_KINDS.includes(i.kind) ? (
                          <span
                            className="row"
                            style={{ gap: 6, alignItems: "center" }}
                          >
                            <strong>
                              {i.sensitivity === "not_watched"
                                ? "Not watched"
                                : `${fmt(i.expected_value)} min`}
                            </strong>
                            <span className="muted small">
                              {levelLabel(i.sensitivity)}
                              {i.late_minutes
                                ? ` · Late after ${i.late_minutes} min`
                                : ""}
                            </span>
                            {canLevel && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setEditing(i)}
                              >
                                Edit level
                              </button>
                            )}
                          </span>
                        ) : (
                          <>
                            <strong>{fmt(i.expected_value)}</strong>{" "}
                            <span className="muted small">{i.unit}</span>
                          </>
                        )}
                        <details>
                          <summary className="muted small">
                            v{i.version} ·{" "}
                            {i.provenance === "manual" ? "entered" : "approved"}{" "}
                            by {i.decided_by ?? "—"}
                          </summary>
                          <div
                            className="stack"
                            style={{ gap: 4, marginTop: 6 }}
                          >
                            <span className="muted small">
                              {when(i.decided_at)}
                            </span>
                            <Source item={i} />
                          </div>
                        </details>
                      </td>
                      <td>
                        <ResultLine
                          kind={kinds[i.kind]}
                          result={results.find(
                            (r) => r.baseline_item_id === i.id,
                          )}
                        />
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canEdit && (
        <section className="card stack">
          <div className="page-head">
            <div>
              <h2>Add an expectation manually</h2>
              <p className="muted small">
                For values that cannot be discovered, such as a contract term.
              </p>
            </div>
            <button className="btn btn-sm" onClick={() => setManual(!manual)}>
              {manual ? "Close" : "Add"}
            </button>
          </div>
          {manual && (
            <ManualForm
              customerId={customerId}
              kinds={kinds}
              onDone={() => {
                setManual(false);
                data.reload();
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}
