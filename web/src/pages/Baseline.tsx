import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { api, when } from "../api";
import { Badge, Empty, ErrorNote, Loading, useLoad } from "../ui";

// Customer › Baseline. Primary question: "What do we expect for this customer, and is it met?"
// Owner API: GET /api/customers/:id/baseline

interface Kind {
  area: string;
  label: string;
  unit: string;
  evaluated: boolean;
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
}
interface Result {
  baseline_item_id: string;
  condition: string;
  evidence: string;
  expected: string;
  actual: string | null;
  explanation: string;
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
        <span className="muted">
          {EVIDENCE[result.evidence] ?? result.evidence}
        </span>
        <span className="muted">· checked {ago(result.evaluated_at)}</span>
      </span>
      <span className="small">{result.explanation}</span>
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
          Index
          <input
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
  const [manual, setManual] = useState(false);
  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Loading />;
  const { kinds, items, results, customerStatus } = data.data;
  const proposed = items.filter((i) => i.status === "proposed");
  const approved = items.filter((i) => i.status === "approved");
  const label = (i: Item) => kinds[i.kind]?.label ?? i.kind;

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
            <Link className="btn" to="/connections">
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
          <h2>To review ({proposed.length})</h2>
          <p className="muted small">
            Found in the configuration or learned from traffic. A found value is
            a candidate, not proof of what the customer was promised.
          </p>
          {proposed.map((i) => (
            <div
              key={i.id}
              className="step"
              style={{ alignItems: "flex-start" }}
            >
              <span className="stack" style={{ flex: 1, gap: 4 }}>
                <strong>
                  {label(i)} · <span className="mono">{i.subject}</span>
                </strong>
                {i.approved_value !== null ? (
                  <span>
                    <Badge value="changed" /> Approved {fmt(i.approved_value)} →
                    found <strong>{fmt(i.expected_value)}</strong> {i.unit}. The
                    approved value stays in use until you decide.
                  </span>
                ) : (
                  <span>
                    Proposed: <strong>{fmt(i.expected_value)}</strong> {i.unit}
                  </span>
                )}
                <Source item={i} />
              </span>
              {canEdit && (
                <span className="row" style={{ gap: 8 }}>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={busy === i.id}
                    onClick={() => decide(i.id, "approve")}
                  >
                    Approve
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={busy === i.id}
                    onClick={() => decide(i.id, "ignore")}
                  >
                    Ignore
                  </button>
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      {approved.length > 0 && (
        <section className="card stack">
          <h2>Approved expectations</h2>
          {approved.map((i) => (
            <div
              key={i.id}
              className="step"
              style={{ alignItems: "flex-start" }}
            >
              <span className="stack" style={{ flex: 1, gap: 4 }}>
                <strong>
                  {label(i)} · <span className="mono">{i.subject}</span>
                </strong>
                <span>
                  Expected <strong>{fmt(i.expected_value)}</strong> {i.unit}{" "}
                  <span className="muted small">
                    · v{i.version} ·{" "}
                    {i.provenance === "manual" ? "entered" : "approved"} by{" "}
                    {i.decided_by ?? "—"} {when(i.decided_at)}
                  </span>
                </span>
                <ResultLine
                  kind={kinds[i.kind]}
                  result={results.find((r) => r.baseline_item_id === i.id)}
                />
                <details>
                  <summary className="muted small">
                    Where this value comes from
                  </summary>
                  <div className="stack" style={{ gap: 4, marginTop: 6 }}>
                    <Source item={i} />
                  </div>
                </details>
              </span>
            </div>
          ))}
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
