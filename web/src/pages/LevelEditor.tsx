import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { api, when } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";

// Telemetry · Sources · Edit level. Any engineer changes how long a source may be silent (its reporting level),
// with a reason; every change is a new version kept with who, when and why.
// Owner APIs: POST /api/baseline/:id/level, GET /api/baseline/:id/history.

export const LEVELS: Array<{
  key: string;
  label: string;
  max: number | null;
  hint: string;
}> = [
  {
    key: "critical",
    label: "Critical",
    max: 10,
    hint: "firewall, EDR, domain controller, proxy",
  },
  {
    key: "high",
    label: "High",
    max: 30,
    hint: "servers, VPN, identity, email",
  },
  { key: "standard", label: "Standard", max: 120, hint: "most other logs" },
  { key: "low", label: "Low", max: 1440, hint: "batch jobs, daily exports" },
  {
    key: "not_watched",
    label: "Not watched",
    max: null,
    hint: "testing only, or the customer asked us not to watch it",
  },
];
export const levelLabel = (k: string | null) =>
  LEVELS.find((l) => l.key === k)?.label ?? "Learned (no level yet)";

interface Version {
  id: string;
  version: number;
  status: string;
  value: number;
  sensitivity: string | null;
  late_minutes: number | null;
  provenance: string;
  note: string | null;
  decided_at: string | null;
  decided_by: string | null;
}

export function LevelEditor({
  item,
  onClose,
  onSaved,
}: {
  item: {
    id: string;
    name: string;
    customer: string;
    sensitivity: string | null;
    value: number;
    // Expected log types only: security data or health (the device is alive).
    role?: "security" | "health" | null;
  };
  onClose: () => void;
  onSaved: () => void;
}) {
  const history = useLoad(
    () => api.get<Version[]>(`/baseline/${item.id}/history`),
    [item.id],
  );
  const [level, setLevel] = useState("");
  const [role, setRole] = useState(item.role ?? null);
  const roleChanged = !!item.role && role !== item.role;
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/baseline/${item.id}/level`, {
        level: level || item.sensitivity,
        reason,
        ...(item.role ? { role } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="drawer-back"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Reporting level of ${item.name}`}
      >
        <div className="section-head" style={{ flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>Reporting level</h2>
            <p className="muted small">
              <span className="mono">{item.name}</span> · {item.customer} · now{" "}
              <strong>{levelLabel(item.sensitivity)}</strong>
              {item.sensitivity !== "not_watched" &&
                ` (Not reporting after ${item.value} min)`}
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
        <form className="stack" onSubmit={save}>
          <fieldset
            className="stack"
            style={{ gap: 6, border: 0, padding: 0, margin: 0 }}
          >
            <legend className="small" style={{ fontWeight: 600 }}>
              New level
            </legend>
            {LEVELS.filter((l) => l.key !== item.sensitivity).map((l) => (
              <label key={l.key} className="check small">
                <input
                  type="radio"
                  name="level"
                  value={l.key}
                  checked={level === l.key}
                  onChange={() => setLevel(l.key)}
                />{" "}
                <strong>{l.label}</strong> —{" "}
                {l.max
                  ? `Not reporting after ${l.max >= 120 ? `${l.max / 60} h` : `${l.max} min`}`
                  : "the check stops; stays listed as Not watched"}
                <span className="muted"> · {l.hint}</span>
              </label>
            ))}
          </fieldset>
          {item.role && (
            <fieldset
              className="stack"
              style={{ gap: 6, border: 0, padding: 0, margin: 0 }}
            >
              <legend className="small" style={{ fontWeight: 600 }}>
                What this log type is
              </legend>
              {(
                [
                  [
                    "security",
                    "Security data",
                    "traffic, threats, logons — its loss weakens detections",
                  ],
                  [
                    "health",
                    "Health",
                    "system, status, heartbeat — the device is alive, nothing more",
                  ],
                ] as const
              ).map(([key, label, hint]) => (
                <label key={key} className="check small">
                  <input
                    type="radio"
                    name="role"
                    checked={role === key}
                    onChange={() => setRole(key)}
                  />{" "}
                  <strong>{label}</strong>
                  <span className="muted"> · {hint}</span>
                </label>
              ))}
              <span className="muted small">
                When every security log type of a host is missing, its security
                visibility is Broken, even if health logs still arrive.
              </span>
            </fieldset>
          )}
          <label className="field">
            Reason{" "}
            <span className="hint">
              required, e.g. "Customer: test firewall only — email from Ahmed, 2
              Nov"
            </span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              required
              minLength={5}
            />
          </label>
          {level === "not_watched" && (
            <div className="alert alert-warn small">
              OpsX stops checking this source. It stays on the page and in
              reports as <strong>Not watched (customer request)</strong> and is
              never counted as covered. An open alarm closes as "not a verified
              recovery".
            </div>
          )}
          <ErrorNote error={error} />
          <div>
            <button
              className="btn btn-primary"
              disabled={
                (!level && !roleChanged) || reason.trim().length < 5 || busy
              }
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
        <h3 className="small" style={{ marginTop: 16 }}>
          History
        </h3>
        <ErrorNote error={history.error} />
        {!history.data && !history.error && <Loading />}
        {history.data?.map((v) => (
          <div
            key={v.id}
            className="small"
            style={{ borderTop: "1px solid var(--border)", padding: "6px 0" }}
          >
            <strong>v{v.version}</strong> · {levelLabel(v.sensitivity)}
            {v.sensitivity !== "not_watched" && ` · ${v.value} min`}
            {v.late_minutes ? ` · Late after ${v.late_minutes} min` : ""} ·{" "}
            <span className="muted">
              {v.status === "approved" ? "current" : "earlier"} ·{" "}
              {v.decided_by ??
                (v.provenance === "learned" ? "learned by discovery" : "—")}
              {v.decided_at ? ` · ${when(v.decided_at)}` : ""}
            </span>
            {v.note && <div className="muted">{v.note}</div>}
          </div>
        ))}
      </aside>
    </div>
  );
}
