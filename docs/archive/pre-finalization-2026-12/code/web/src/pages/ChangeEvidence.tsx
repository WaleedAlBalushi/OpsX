import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Tag, type DeckTone } from "../console/deck";
import { fmt } from "./ChangeShared";
import { Explain } from "../app/explain";

// Evidence on a change (Change Management C3). Optional. Each item is frozen when attached and says when it was
// collected, which period it covers and what OpsX observed then. API: /api/changes/:id/evidence[...].

interface Evidence {
  id: string;
  kind: "issue" | "range" | "state" | "report" | "file" | "link";
  title: string;
  summary: string;
  condition: string | null;
  period_from: string | null;
  period_to: string | null;
  collected_at: string;
  snapshot: Record<string, unknown>;
  issue_id: string | null;
  url: string | null;
  added_by: string | null;
  added_by_name: string | null;
  added_at: string;
  removed_at: string | null;
  removed_by_name: string | null;
  remove_note: string | null;
  file_id: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
}
interface Candidate {
  id: string;
  title: string;
  condition: string;
  opened_at: string;
  last_seen_at: string;
  closed_at: string | null;
  customer: string | null;
  check_kind: string | null;
  check_subject: string | null;
  connection: string | null;
  investigated: boolean;
  notes: number;
}
// What attaching would store (issue or period), shown before attaching.
interface Draft {
  kind: string;
  title: string;
  summary: string;
  condition: string | null;
  from?: string | null;
  to?: string | null;
  snapshot: Record<string, unknown>;
}

const KIND: Record<Evidence["kind"], string> = {
  issue: "Issue",
  range: "Period",
  state: "State now",
  report: "OpsX report",
  file: "File",
  link: "Link",
};
const TONE: Record<string, DeckTone> = {
  healthy: "ok",
  degraded: "warn",
  broken: "bad",
  unknown: "unk",
  no_evidence: "unk",
};
const WORD: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  broken: "Broken",
  unknown: "Unknown",
  no_evidence: "No evidence",
};

const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function ChangeEvidence({
  changeId,
  canAdd,
  meId,
  lead,
  title = "Evidence",
}: {
  changeId: string;
  canAdd: boolean;
  meId?: string;
  lead: boolean;
  title?: string;
}) {
  const list = useLoad(
    () => api.get<Evidence[]>(`/changes/${changeId}/evidence`),
    [changeId],
  );
  const [mode, setMode] = useState<"" | "issue" | "range" | "file" | "link">(
    "",
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(
    localInput(new Date(Date.now() - 24 * 3600_000)),
  );
  const [to, setTo] = useState(localInput(new Date()));
  const [link, setLink] = useState({ url: "", title: "", note: "" });
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState({
    q: "",
    scope: "change" as "change" | "all",
    state: "any" as "any" | "open" | "recovered",
  });
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<{ id: string; d: Draft } | null>(null);
  const cands = useLoad(
    () =>
      mode === "issue"
        ? api.get<Candidate[]>(
            `/changes/${changeId}/evidence/candidates?${new URLSearchParams({
              q: find.q,
              scope: find.scope,
              state: find.state,
            }).toString()}`,
          )
        : Promise.resolve(null),
    [mode, find.q, find.scope, find.state],
  );
  const look = async (id: string, f: () => Promise<Draft>) => {
    if (draft?.id === id) return setDraft(null);
    setError(null);
    try {
      setDraft({ id, d: await f() });
    } catch (e) {
      setError(e);
    }
  };
  const add = async (path: string, body: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/changes/${changeId}/evidence/${path}`, body);
      setMode("");
      setDraft(null);
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/changes/${changeId}/evidence/file`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-OpsX-Request": "1",
          "X-File-Name": encodeURIComponent(file.name),
        },
        body: file,
      });
      if (!res.ok) {
        const data = res.headers.get("content-type")?.includes("json")
          ? await res.json()
          : null;
        throw new ApiError(
          res.status,
          typeof data?.message === "string"
            ? data.message
            : res.status === 413
              ? "The file is larger than 10 MB."
              : `Upload failed (${res.status})`,
          data,
        );
      }
      setFile(null);
      setMode("");
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (e: Evidence) => {
    const note = prompt(
      `Why remove "${e.title}"? The record stays in the history.`,
    );
    if (!note) return;
    setError(null);
    try {
      await api.post(`/changes/${changeId}/evidence/${e.id}/remove`, { note });
      list.reload();
    } catch (err) {
      setError(err);
    }
  };
  const items = list.data ?? [];
  const live = items.filter((e) => !e.removed_at);
  const attached = new Set(live.map((e) => e.issue_id).filter(Boolean));
  return (
    <section
      className="card stack"
      id="evidence"
      // Inside the request form, Enter in an evidence field must not submit the request.
      onKeyDown={(ev) => {
        if (
          ev.key === "Enter" &&
          (ev.target as HTMLElement).tagName === "INPUT"
        )
          ev.preventDefault();
      }}
    >
      <div className="section-head">
        <div>
          <h2>
            {title} ({live.length})
          </h2>
          <p className="muted small"><Explain>{"Optional. Each item is frozen when attached: when it was collected, the period it covers and what OpsX saw then."}</Explain></p>
        </div>
      </div>
      <ErrorNote error={list.error ?? error} />
      {items.length === 0 && (
        <p className="muted small">
          No evidence attached. The justification above stands on its own.
        </p>
      )}
      {items.length > 0 && (
        <ul className="cm-ev">
          {items.map((e) => (
            <li key={e.id} className={e.removed_at ? "removed" : undefined}>
              <div className="cm-ev-head">
                <Tag tone="info">{KIND[e.kind]}</Tag>
                {e.condition && (
                  <Tag tone={TONE[e.condition] ?? "unk"}>
                    {WORD[e.condition] ?? e.condition}
                  </Tag>
                )}
                <strong>
                  {e.kind === "file" && e.file_id ? (
                    <a
                      href={`/api/changes/${changeId}/files/${e.file_id}${e.file_mime?.startsWith("image/") ? "?inline=1" : ""}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {e.title}
                    </a>
                  ) : e.kind === "link" && e.url ? (
                    <a href={e.url} target="_blank" rel="noreferrer noopener">
                      {e.title}
                    </a>
                  ) : e.kind === "issue" && e.issue_id ? (
                    <Link to={`/issues/${e.issue_id}`}>{e.title}</Link>
                  ) : (
                    e.title
                  )}
                </strong>
              </div>
              <p className="small">{e.summary}</p>
              <span className="muted small">
                {e.period_from
                  ? `Covers ${fmt(e.period_from)} → ${e.period_to ? fmt(e.period_to) : "still open"} · `
                  : e.period_to
                    ? `Taken at ${fmt(e.period_to)} · `
                    : ""}
                collected {fmt(e.collected_at)} · added by{" "}
                {e.added_by_name ?? "—"}
                {e.removed_at
                  ? ` · removed by ${e.removed_by_name ?? "—"} ${fmt(e.removed_at)}: "${e.remove_note}"`
                  : ""}
              </span>
              {(e.kind === "range" ||
                e.kind === "state" ||
                e.kind === "report" ||
                e.kind === "issue") && (
                <button
                  type="button"
                  className="btn btn-sm cm-ev-more"
                  onClick={() => setOpen(open === e.id ? null : e.id)}
                >
                  {open === e.id
                    ? "Hide what OpsX recorded"
                    : "Show what OpsX recorded"}
                </button>
              )}
              {open === e.id && <Snapshot e={e} />}
              {!e.removed_at && canAdd && (e.added_by === meId || lead) && (
                <button
                  type="button"
                  className="btn btn-sm cm-ev-remove"
                  onClick={() => remove(e)}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <span className="dk-label">Add evidence</span>
            <button
              type="button"
              className={`btn btn-sm${mode === "issue" ? " btn-primary" : ""}`}
              onClick={() => setMode(mode === "issue" ? "" : "issue")}
            >
              An issue (now or past)
            </button>
            <button
              type="button"
              className={`btn btn-sm${mode === "range" ? " btn-primary" : ""}`}
              onClick={() => setMode(mode === "range" ? "" : "range")}
            >
              A past period
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => add("state")}
            >
              The state now
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => add("report")}
            >
              OpsX report
            </button>
            <button
              type="button"
              className={`btn btn-sm${mode === "file" ? " btn-primary" : ""}`}
              onClick={() => setMode(mode === "file" ? "" : "file")}
            >
              A file
            </button>
            <button
              type="button"
              className={`btn btn-sm${mode === "link" ? " btn-primary" : ""}`}
              onClick={() => setMode(mode === "link" ? "" : "link")}
            >
              A link
            </button>
          </div>
          {mode === "issue" && (
            <div className="stack" style={{ gap: 6 }}>
              <div
                className="row"
                style={{ gap: 8, flexWrap: "wrap" }}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    setFind({ ...find, q });
                  }
                }}
              >
                <input
                  style={{ flex: "1 1 220px" }}
                  placeholder="Search issues: title, host, index, customer…"
                  aria-label="Search issues"
                  value={q}
                  onChange={(ev) => setQ(ev.target.value)}
                />
                <select
                  aria-label="Which issues"
                  value={find.scope}
                  onChange={(ev) =>
                    setFind({
                      ...find,
                      scope: ev.target.value as "change" | "all",
                    })
                  }
                >
                  <option value="change">Of this change's resources</option>
                  <option value="all">Everything OpsX recorded</option>
                </select>
                <select
                  aria-label="Open or recovered"
                  value={find.state}
                  onChange={(ev) =>
                    setFind({
                      ...find,
                      state: ev.target.value as "any" | "open" | "recovered",
                    })
                  }
                >
                  <option value="any">Open and recovered</option>
                  <option value="open">Open only</option>
                  <option value="recovered">Recovered only</option>
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setFind({ ...find, q })}
                >
                  Search
                </button>
              </div>
              {!cands.data && !cands.error && (
                <p className="muted small">Loading issues…</p>
              )}
              {cands.data?.length === 0 && (
                <p className="muted small">
                  No issue matches in the last 365 days
                  {find.scope === "change"
                    ? " for this change's customer and resources. Try “Everything OpsX recorded”."
                    : "."}
                </p>
              )}
              <ul className="cm-pick cm-pick-tall">
                {(cands.data ?? []).map((c) => (
                  <li key={c.id} className="cm-pick-item">
                    <div className="cm-pick-row">
                      <span>
                        <strong>{c.title}</strong>{" "}
                        <span className="muted small">
                          {[
                            c.customer,
                            c.connection,
                            c.check_subject &&
                              `${(c.check_kind ?? "").replace("telemetry_", "")} ${c.check_subject}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}{" "}
                          · opened {fmt(c.opened_at)} ·{" "}
                          {c.closed_at
                            ? `recovered ${fmt(c.closed_at)}`
                            : `open, last seen ${fmt(c.last_seen_at)}`}
                          {c.investigated ? " · investigated" : ""}
                          {c.notes ? ` · ${c.notes} note(s)` : ""}
                        </span>
                      </span>
                      <Tag
                        tone={
                          c.closed_at ? "unk" : (TONE[c.condition] ?? "unk")
                        }
                      >
                        {c.closed_at
                          ? "Recovered"
                          : (WORD[c.condition] ?? c.condition)}
                      </Tag>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-expanded={draft?.id === c.id}
                        onClick={() =>
                          look(c.id, () =>
                            api.get<Draft>(
                              `/changes/${changeId}/evidence/issue/${c.id}`,
                            ),
                          )
                        }
                      >
                        {draft?.id === c.id ? "Hide" : "Preview"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy || attached.has(c.id)}
                        onClick={() => add("issue", { issueId: c.id })}
                      >
                        {attached.has(c.id) ? "Attached" : "Attach"}
                      </button>
                    </div>
                    {draft?.id === c.id && <DraftView d={draft.d} />}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {mode === "range" && (
            <div className="form">
              <label className="field">
                From
                <input
                  type="datetime-local"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="field">
                To
                <input
                  type="datetime-local"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
              <div className="field">
                &nbsp;
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      look("range", () =>
                        api.post<Draft>(`/changes/${changeId}/evidence/range`, {
                          from: new Date(from).toISOString(),
                          to: new Date(to).toISOString(),
                          preview: true,
                        }),
                      )
                    }
                  >
                    {draft?.id === "range" ? "Hide preview" : "Preview"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      add("range", {
                        from: new Date(from).toISOString(),
                        to: new Date(to).toISOString(),
                      })
                    }
                  >
                    Attach what OpsX recorded
                  </button>
                </div>
              </div>
              {draft?.id === "range" && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <DraftView d={draft.d} />
                </div>
              )}
              <p className="muted small" style={{ gridColumn: "1 / -1" }}>
                For each check of the affected resources: how often it was
                healthy or not, the first and last problem, and the issues of
                that period. At most 31 days.
              </p>
            </div>
          )}
          {mode === "file" && (
            <div
              className="row"
              style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
            >
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.log,.csv"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!file || busy}
                onClick={upload}
              >
                Upload
              </button>
              <span className="muted small">
                PDF, images, text, logs, CSV · at most 10 MB
              </span>
            </div>
          )}
          {mode === "link" && (
            <div className="form">
              <label className="field">
                Link
                <input
                  value={link.url}
                  placeholder="https://…"
                  onChange={(e) => setLink({ ...link, url: e.target.value })}
                />
              </label>
              <label className="field">
                Title
                <input
                  value={link.title}
                  onChange={(e) => setLink({ ...link, title: e.target.value })}
                />
              </label>
              <label className="field" style={{ gridColumn: "1 / -1" }}>
                Note
                <input
                  value={link.note}
                  onChange={(e) => setLink({ ...link, note: e.target.value })}
                />
              </label>
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!link.url || busy}
                  onClick={() =>
                    add("link", {
                      url: link.url,
                      title: link.title || undefined,
                      note: link.note || undefined,
                    })
                  }
                >
                  Attach the link
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// What attaching would store, before attaching: same view as the stored snapshot.
function DraftView({ d }: { d: Draft }) {
  return (
    <div className="cm-draft stack" style={{ gap: 6 }}>
      <div className="cm-ev-head">
        {d.condition && (
          <Tag tone={TONE[d.condition] ?? "unk"}>
            {WORD[d.condition] ?? d.condition}
          </Tag>
        )}
        <strong>{d.title}</strong>
      </div>
      <p className="small">{d.summary}</p>
      <Snapshot
        e={{ kind: d.kind as Evidence["kind"], snapshot: d.snapshot }}
      />
      <p className="muted small">
        Attaching freezes this as it is now, with today's date as the moment it
        was collected.
      </p>
    </div>
  );
}

interface IssueSnap {
  resources?: string[];
  opened_at?: string;
  last_seen_at?: string;
  closed_at?: string | null;
  explanation?: string;
  cause?: string | null;
  acknowledged_by?: string | null;
  assigned_to?: string | null;
  situation?: string | null;
  results?: {
    n: number;
    healthy: number;
    degraded: number;
    broken: number;
    unknown: number;
    first_bad: string | null;
    last_bad: string | null;
  } | null;
  investigation?: {
    title?: string;
    conclusion?: string;
    ranAt?: string;
    steps?: Array<{ name: string; state: string; detail: string }>;
    next?: string[];
  } | null;
  notes?: Array<{ at: string; author: string | null; text: string }>;
}

function IssueSnapshot({ s }: { s: IssueSnap }) {
  const r = s.results;
  return (
    <div className="stack small" style={{ gap: 6 }}>
      <p>
        <span className="muted">Affected</span>{" "}
        {s.resources?.length ? s.resources.join(", ") : "—"}
        <br />
        <span className="muted">Opened</span> {fmt(s.opened_at)} ·{" "}
        <span className="muted">last seen</span> {fmt(s.last_seen_at)} ·{" "}
        {s.closed_at ? (
          <>
            <span className="muted">recovered</span> {fmt(s.closed_at)}
          </>
        ) : (
          "still open"
        )}
        {s.situation && (
          <>
            <br />
            <span className="muted">Part of</span> {s.situation}
          </>
        )}
        {(s.acknowledged_by || s.assigned_to) && (
          <>
            <br />
            {s.acknowledged_by && `Acknowledged by ${s.acknowledged_by}. `}
            {s.assigned_to && `Assigned to ${s.assigned_to}.`}
          </>
        )}
      </p>
      {s.explanation && <p>{s.explanation}</p>}
      {s.cause && (
        <p>
          <span className="muted">Cause recorded</span> {s.cause}
        </p>
      )}
      <p>
        <span className="muted">Checks while it was open</span>{" "}
        {r && r.n
          ? `${r.n} results: ${r.healthy} healthy, ${r.degraded} degraded, ${r.broken} broken, ${r.unknown} unknown; first problem ${fmt(r.first_bad)}, last ${fmt(r.last_bad)}`
          : "none kept (OpsX keeps check results 30 days)"}
      </p>
      {s.investigation && (
        <div>
          <span className="dk-label">
            Investigation{" "}
            {s.investigation.ranAt ? `· ${fmt(s.investigation.ranAt)}` : ""}
          </span>
          {s.investigation.conclusion && <p>{s.investigation.conclusion}</p>}
          {s.investigation.steps && s.investigation.steps.length > 0 && (
            <ul>
              {s.investigation.steps.map((x, i) => (
                <li key={i}>
                  {x.name}: {x.state} — {x.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {s.notes && s.notes.length > 0 && (
        <div>
          <span className="dk-label">Engineers' notes ({s.notes.length})</span>
          <ul>
            {s.notes.map((n, i) => (
              <li key={i}>
                {fmt(n.at)} · {n.author ?? "—"}: {n.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Snapshot({ e }: { e: Pick<Evidence, "kind" | "snapshot"> }) {
  if (e.kind === "issue") return <IssueSnapshot s={e.snapshot as IssueSnap} />;
  const s = e.snapshot as {
    checks?: Array<{
      subject: string;
      kind: string;
      condition?: string | null;
      n?: number;
      healthy?: number;
      degraded?: number;
      broken?: number;
      unknown?: number;
      first_bad?: string | null;
      last_bad?: string | null;
      last_bad_text?: string | null;
      explanation?: string | null;
      evaluated_at?: string | null;
    }>;
    issues?: Array<{
      title: string;
      condition: string;
      opened_at: string;
      closed_at: string | null;
    }>;
    why?: string[];
    impact?: string[];
    proof?: string[];
  };
  if (e.kind === "report")
    return (
      <ul className="small">
        {[...(s.why ?? []), ...(s.impact ?? []), ...(s.proof ?? [])].map(
          (l) => (
            <li key={l}>{l}</li>
          ),
        )}
      </ul>
    );
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="flush-table">
        <table>
          <thead>
            <tr>
              <th>Check</th>
              <th>{e.kind === "range" ? "In the period" : "Then"}</th>
              <th>{e.kind === "range" ? "Problems" : "Detail"}</th>
            </tr>
          </thead>
          <tbody>
            {(s.checks ?? []).map((c) => (
              <tr key={`${c.kind}:${c.subject}`}>
                <td>
                  <span className="mono small">{c.subject}</span>{" "}
                  <span className="muted small">
                    {c.kind.replace("telemetry_", "")}
                  </span>
                </td>
                <td>
                  <Tag tone={TONE[c.condition ?? "no_evidence"] ?? "unk"}>
                    {WORD[c.condition ?? "no_evidence"] ?? c.condition}
                  </Tag>{" "}
                  {e.kind === "range" && (
                    <span className="muted small">
                      {c.n
                        ? `${c.healthy} healthy · ${c.degraded} degraded · ${c.broken} broken · ${c.unknown} unknown of ${c.n} checks`
                        : "no recorded checks"}
                    </span>
                  )}
                </td>
                <td className="small">
                  {e.kind === "range"
                    ? c.first_bad
                      ? `${fmt(c.first_bad)} → ${fmt(c.last_bad)}: ${c.last_bad_text ?? ""}`
                      : "—"
                    : `${c.explanation ?? "never checked"}${c.evaluated_at ? ` (${fmt(c.evaluated_at)})` : ""}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.issues && s.issues.length > 0 && (
        <ul className="small">
          {s.issues.map((i, n) => (
            <li key={n}>
              {i.title} · {i.condition} · {fmt(i.opened_at)} →{" "}
              {i.closed_at ? fmt(i.closed_at) : "open"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
