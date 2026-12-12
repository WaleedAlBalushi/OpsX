import { useState } from "react";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";

// Change Management (docs/automation/change-management.md). Three list sections, one question each:
//  Pending approvals    — what waits for a decision (and my drafts / returned requests)?
//  Approved & scheduled — what is approved, when is it done, what waits to be implemented or verified?
//  Change history       — what was changed, by whom, decided by whom, with what result? (searchable)
// Owner API: GET /api/changes (?q, ?status). One change: /changes/:id.

// Retention (C6) and OpsX's address for email links (C5). Everyone sees them; admins change them.
export function Retention({ admin }: { admin: boolean }) {
  const st = useLoad(() =>
    api.get<{
      keep_change_days: number;
      keep_log_days: number;
      public_url: string | null;
    }>("/changes/settings"),
  );
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ c: 365, l: 90, url: "" });
  const [error, setError] = useState<unknown>(null);
  if (!st.data) return null;
  const d = st.data;
  return (
    <span className="small muted cm-retention">
      Kept {d.keep_change_days} days after a change ends; execution logs{" "}
      {d.keep_log_days} days. Open changes are never removed. Email links open{" "}
      {d.public_url ?? "no OpsX address yet (emails say to open OpsX)"}.{" "}
      {admin && !edit && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setV({
              c: d.keep_change_days,
              l: d.keep_log_days,
              url: d.public_url ?? "",
            });
            setEdit(true);
          }}
        >
          Change
        </button>
      )}
      {edit && (
        <span
          className="row"
          style={{
            gap: 6,
            alignItems: "center",
            display: "inline-flex",
            flexWrap: "wrap",
          }}
        >
          <input
            type="number"
            className="cm-num"
            min={90}
            max={3650}
            value={v.c}
            onChange={(e) => setV({ ...v, c: Number(e.target.value) })}
          />{" "}
          days · logs{" "}
          <input
            type="number"
            className="cm-num"
            min={30}
            max={365}
            value={v.l}
            onChange={(e) => setV({ ...v, l: Number(e.target.value) })}
          />{" "}
          days · OpsX address{" "}
          <input
            value={v.url}
            placeholder="https://opsx.example.internal"
            onChange={(e) => setV({ ...v, url: e.target.value })}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              setError(null);
              try {
                await api.put("/changes/settings", {
                  keepChangeDays: v.c,
                  keepLogDays: v.l,
                  publicUrl: v.url,
                });
                setEdit(false);
                st.reload();
              } catch (e) {
                setError(e);
              }
            }}
          >
            Save
          </button>
        </span>
      )}
      <ErrorNote error={error} />
    </span>
  );
}
