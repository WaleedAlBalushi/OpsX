import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote } from "../ui";
import { duration } from "../facts";

// R3 Known Problem Matching: "Seen before" (past verified situations with a confirmed cause) and the confirmed-cause
// form (whose side, which cause, what was done). SOC engineering owns what reaches us and our side; the customer owns
// its devices. Owner APIs: situation analysis (seenBefore), POST /api/situations/:id/cause.

export type CauseSide = "customer" | "ours" | "undetermined";
export interface CauseOption {
  cause: string;
  side: CauseSide;
}
export interface KnownMatch {
  situationId: string;
  title: string;
  closedAt: string;
  minutes: number;
  cause: string;
  side: CauseSide;
  note: string | null;
  strength: "strong" | "possible";
  why: string;
}
export interface SeenBeforeData {
  matches: KnownMatch[];
  repeats: number;
}

export const SIDE_LABEL: Record<CauseSide, string> = {
  customer: "Customer side",
  ours: "Our side",
  undetermined: "Side not determined",
};
const SIDE_HINT: Record<CauseSide, string> = {
  customer:
    "their device, configuration, network or planned work — tell the customer, with the evidence",
  ours: "our collector, forwarder, network, Splunk, parsing, licence or OpsX — we fix it",
  undetermined: "not clear whose side it was",
};
const ref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function SeenBefore({ data }: { data?: SeenBeforeData | null }) {
  if (!data?.matches.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <strong className="small">
        Seen before{data.repeats > 1 ? ` · ${data.repeats} times` : ""}
      </strong>
      {data.matches.map((m) => (
        <div key={m.situationId} className="small">
          <span
            className={`chip tone-${m.side === "ours" ? "warn" : m.side === "customer" ? "info" : "muted"}`}
          >
            {SIDE_LABEL[m.side]}
          </span>{" "}
          <strong>{m.cause}</strong>
          {m.note ? ` — done: ${m.note}` : ""}
          <div className="muted">
            <Link to={`/issues/situations/${m.situationId}`}>
              {ref(m.situationId)}
            </Link>{" "}
            · {day(m.closedAt)} · fixed in {duration(m.minutes)} ·{" "}
            {m.strength === "strong" ? "" : "possible match, "}
            {m.why}
          </div>
        </div>
      ))}
      <span className="muted small">
        Seen before — not proof it is the same cause.
      </span>
    </div>
  );
}

// After verified recovery: which cause, whose side (from the cause, changeable), what was done.
export function CauseForm({
  situationId,
  causes,
  current,
  onSaved,
}: {
  situationId: string;
  causes: CauseOption[];
  current: { cause: string | null; side: string | null; note: string | null };
  onSaved: () => void;
}) {
  const [cause, setCause] = useState(current.cause ?? "");
  const [side, setSide] = useState<CauseSide>(
    (current.side as CauseSide) ??
      causes.find((c) => c.cause === current.cause)?.side ??
      "undetermined",
  );
  const [note, setNote] = useState(current.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const groups: CauseSide[] = ["customer", "ours", "undetermined"];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/situations/${situationId}/cause`, {
        cause,
        side,
        note: note.trim() || undefined,
      });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="field">
        Confirmed cause
        <select
          value={cause}
          onChange={(e) => {
            setCause(e.target.value);
            const s = causes.find((c) => c.cause === e.target.value)?.side;
            if (s) setSide(s);
          }}
          style={{ height: 30 }}
        >
          <option value="">Select after verified recovery…</option>
          {groups.map((g) => (
            <optgroup key={g} label={SIDE_LABEL[g]}>
              {causes
                .filter((c) => c.side === g)
                .map((c) => (
                  <option key={c.cause}>{c.cause}</option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <fieldset
        className="stack"
        style={{ gap: 4, border: 0, padding: 0, margin: 0 }}
      >
        <legend className="small" style={{ fontWeight: 600 }}>
          Whose side
        </legend>
        {groups.map((g) => (
          <label key={g} className="check small">
            <input
              type="radio"
              name={`side-${situationId}`}
              checked={side === g}
              onChange={() => setSide(g)}
            />{" "}
            <strong>{SIDE_LABEL[g]}</strong>{" "}
            <span className="muted">· {SIDE_HINT[g]}</span>
          </label>
        ))}
      </fieldset>
      <label className="field">
        What was done{" "}
        <span className="hint">
          optional · shown next time, e.g. "sent the customer the gap times"
        </span>
        <input
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <ErrorNote error={error} />
      <div>
        <button
          className="btn btn-sm btn-primary"
          disabled={!cause || busy}
          onClick={save}
        >
          {busy ? "Saving…" : "Save confirmed cause"}
        </button>
      </div>
    </div>
  );
}
