import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Explain } from "../app/explain";

// Edit a customer's daily licence allowance (Telemetry · Ingestion & licence).
// Admin and SOC lead save a new version directly (old one kept, audited); engineers request a change.
// Owner APIs: GET /api/customers/:id/allowances, POST /api/customers/:id/baseline (kind ingestion_allowance).

interface Version {
  id: string;
  index: string;
  value: number;
  version: number;
  provenance: string;
  note: string | null;
  decided_at: string | null;
  decided_by: string | null;
}
interface Data {
  customer: { id: string; name: string; timezone: string };
  current: Version[];
  proposed: Version[];
  history: Version[];
  indexes: string[];
}

const mibText = (v: number) =>
  v >= 1024
    ? `${Math.round((v / 1024) * 100) / 100} GB`
    : `${Math.round(v * 100) / 100} MiB`;

export function AllowanceEditor({
  customerId,
  index: startIndex,
  usedTodayMib,
  onClose,
  onSaved,
}: {
  customerId: string;
  index?: string;
  // Measured use today for this index, when the page already knows it (warns about an instant breach).
  usedTodayMib?: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const role = useAuth().me?.user.role;
  const canSave = role === "admin" || role === "soc_lead";
  const { data, error, reload } = useLoad(
    () => api.get<Data>(`/customers/${customerId}/allowances`),
    [customerId],
  );
  const [index, setIndex] = useState(startIndex ?? "");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<"MiB" | "GB">("MiB");
  const [note, setNote] = useState("");
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Default index: the given one, else the only/first allowance, else the first discovered index.
  useEffect(() => {
    if (!data || index) return;
    setIndex(data.current[0]?.index ?? data.indexes[0] ?? "");
  }, [data, index]);
  const current = data?.current.find((v) => v.index === index) ?? null;
  useEffect(() => {
    if (!current) return setAmount("");
    const gb = current.value >= 1024 && current.value % 1024 === 0;
    setUnit(gb ? "GB" : "MiB");
    setAmount(String(gb ? current.value / 1024 : current.value));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const value = Number(amount) * (unit === "GB" ? 1024 : 1);
  const valid = Number.isFinite(value) && value > 0 && value <= 1e9 && !!index;
  const changed = !current || Math.abs(current.value - value) > 1e-9;
  const indexes = [
    ...new Set([
      ...(data?.current.map((v) => v.index) ?? []),
      ...(data?.indexes ?? []),
    ]),
  ];
  const history = (data?.history ?? []).filter((v) => v.index === index);
  const used = index === (startIndex ?? index) ? usedTodayMib : null;
  const overToday = valid && used != null && used >= value;

  const save = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      await api.post(`/customers/${customerId}/baseline`, {
        kind: "ingestion_allowance",
        subject: index,
        value,
        note: note.trim(),
      });
      setSaved(`Saved: ${mibText(value)} per day for ${index}.`);
      setNote("");
      reload();
      onSaved();
    } catch (e) {
      setSaveError(e);
    } finally {
      setBusy(false);
    }
  };
  const request = `/changes/new?${new URLSearchParams({
    title: `Change the daily licence allowance of ${data?.customer.name ?? "customer"} (${index}) to ${valid ? mibText(value) : "…"}`,
  })}`;

  return (
    <div
      className="drawer-back"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Edit licence allowance"
        style={{ width: "min(560px, 100%)" }}
      >
        <div className="section-head" style={{ flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>Daily licence allowance</h2>
            <p className="muted small">
              {data?.customer.name ?? "…"} · the day resets at 00:00{" "}
              {data?.customer.timezone ?? ""}
            </p>
          </div>
          <button
            className="btn btn-sm"
            aria-label="Close"
            onClick={onClose}
            style={{ flex: "none" }}
          >
            <X size={15} />
          </button>
        </div>
        <ErrorNote error={error} />
        {!data && !error && <Loading />}
        {data && (
          <>
            {indexes.length === 0 ? (
              <p className="muted small"><Explain>{"No index found for this customer yet. Connect their Splunk and run discovery first."}</Explain></p>
            ) : (
              <div className="form">
                <label className="field">
                  Index
                  <select
                    value={index}
                    onChange={(e) => setIndex(e.target.value)}
                    disabled={!!startIndex}
                  >
                    {indexes.map((i) => (
                      <option key={i} value={i}>
                        {i}
                        {data.current.some((v) => v.index === i)
                          ? ""
                          : " · no allowance yet"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Daily limit{" "}
                  <span className="hint">
                    {current
                      ? `now ${mibText(current.value)} (v${current.version})`
                      : "none approved yet"}
                  </span>
                  <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      aria-label="Daily limit"
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as "MiB" | "GB")}
                      aria-label="Unit"
                    >
                      <option>MiB</option>
                      <option>GB</option>
                    </select>
                  </span>
                </label>
                <label className="field" style={{ gridColumn: "1 / -1" }}>
                  Source / reason{" "}
                  <span className="hint">
                    required · e.g. contract amendment #3, signed 30 Oct
                  </span>
                  <input
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </div>
            )}
            {overToday && (
              <div className="alert alert-warn small">
                Today's measured use ({mibText(used!)}) is already at or over{" "}
                {mibText(value)}, so this customer will show{" "}
                <strong>Broken</strong> at the next check.
              </div>
            )}
            {data.proposed.some((v) => v.index === index) && (
              <span className="small muted">
                A value proposed by discovery is waiting for approval; saving
                replaces it.
              </span>
            )}
            <ErrorNote error={saveError} />
            {saved && (
              <div className="alert alert-ok small">
                {saved} The next check (within 5 min) uses it. An open "over
                allowance" issue closes after 3 healthy checks in a row.
              </div>
            )}
            {indexes.length > 0 &&
              (canSave ? (
                <div className="row" style={{ gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    disabled={!valid || !changed || !note.trim() || busy}
                    onClick={save}
                  >
                    {busy
                      ? "Saving…"
                      : current
                        ? "Save new limit"
                        : "Add allowance"}
                  </button>
                  <span className="small muted">
                    Saved as a new version; the old one stays in the history and
                    the audit log.
                  </span>
                </div>
              ) : (
                <div className="row" style={{ gap: 8 }}>
                  <Link className="btn btn-primary" to={request}>
                    Request change
                  </Link>
                  <span className="small muted">
                    Only an admin or SOC lead can change an approved allowance.
                  </span>
                </div>
              ))}
            <div className="stack" style={{ gap: 6 }}>
              <h3 style={{ marginTop: 6 }}>History · {index || "—"}</h3>
              {!current && history.length === 0 && (
                <span className="muted small">No allowance yet.</span>
              )}
              {[...(current ? [current] : []), ...history].map((v) => (
                <div
                  key={v.id}
                  className="kvrow small"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "60px 110px 1fr",
                    gap: 8,
                  }}
                >
                  <span className="mono">
                    v{v.version}
                    {v === current ? " ·now" : ""}
                  </span>
                  <span className="mono">{mibText(v.value)}</span>
                  <span>
                    {v.note ??
                      (v.provenance === "learned"
                        ? "learned by discovery"
                        : "—")}
                    <span className="muted">
                      {" "}
                      ·{" "}
                      {v.decided_by ??
                        (v.provenance === "learned" ? "approved" : "—")}{" "}
                      · {when(v.decided_at)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
