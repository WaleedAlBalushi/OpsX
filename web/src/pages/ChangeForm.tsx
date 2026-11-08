import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { X } from "lucide-react";
import { api } from "../api";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Tag } from "../console/deck";
import { CHANGE_TABS, KIND_WORD, ref, type Target } from "./ChangeShared";

// Change Management › New change request / edit (C2). One job: describe a change well enough for a manager to decide.
// Sections in the order an engineer thinks: what and why → where → impact and risk → when (and alerts) → how →
// who decides. Resources come from what OpsX knows. Save as a draft any time; submitting checks what is missing.
// API: GET /api/changes/assets, /api/changes/targets?kind, POST /api/changes/checks, /api/changes/preview,
// POST /api/changes, PUT /api/changes/:id, POST /api/changes/:id/submit|resubmit.

interface Assets {
  types: string[];
  approvers: Array<{ id: string; name: string; role: string }>;
  targetKinds: Array<{ kind: string; label: string }>;
}
interface Report {
  why: string[];
  impact: string[];
  during: string[];
  proof: string[];
}
interface Check {
  id: string;
  customer: string;
  kind: string;
  subject: string;
  condition: string | null;
}
interface Existing {
  id: string;
  number: number;
  status: string;
  title: string;
  reason: string;
  what_changes: string | null;
  impact: string | null;
  verification_plan: string | null;
  steps: string | null;
  rollback: string | null;
  environment: string;
  change_type: string | null;
  risk: string | null;
  window_start: string | null;
  window_end: string | null;
  suppress_alerts: boolean;
  suppress_items: string[];
  approver_id: string | null;
  customer_id: string | null;
  issue_id: string | null;
  issue_title: string | null;
  targets: Target[];
}

const local = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);

export function ChangeForm() {
  const { id } = useParams();
  const existing = useLoad(
    () => (id ? api.get<Existing>(`/changes/${id}`) : Promise.resolve(null)),
    [id],
  );
  const assets = useLoad(() => api.get<Assets>("/changes/assets"));
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  if (existing.error || assets.error || customers.error)
    return (
      <ErrorNote error={existing.error ?? assets.error ?? customers.error} />
    );
  if ((id && !existing.data) || !assets.data || !customers.data)
    return <Loading />;
  return (
    <Form
      existing={existing.data}
      assets={assets.data}
      customers={customers.data}
    />
  );
}

function Form({
  existing,
  assets,
  customers,
}: {
  existing: Existing | null;
  assets: Assets;
  customers: Array<{ id: string; name: string }>;
}) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const e = existing;
  const [f, setF] = useState({
    title: e?.title ?? params.get("title") ?? "",
    changeType: e?.change_type ?? "",
    whatChanges: e?.what_changes ?? "",
    reason: e?.reason && e.reason !== "See OpsX report" ? e.reason : "",
    customerId: e?.customer_id ?? params.get("customerId") ?? "",
    environment: e?.environment ?? "",
    impact: e?.impact ?? "",
    risk: e?.risk ?? "",
    windowStart: local(e?.window_start ?? null),
    windowEnd: local(e?.window_end ?? null),
    steps: e?.steps ?? "",
    verificationPlan: e?.verification_plan ?? "",
    rollback: e?.rollback ?? "",
    approverId: e?.approver_id ?? "",
    suppress: e?.suppress_alerts ?? false,
  });
  const issueId = e?.issue_id ?? params.get("issueId");
  const [targets, setTargets] = useState<Target[]>(e?.targets ?? []);
  const [items, setItems] = useState<Set<string>>(
    new Set(e?.suppress_items ?? []),
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (ev: { target: { value: string } }) =>
    setF({ ...f, [k]: ev.target.value });
  const returned = e?.status === "changes_requested";

  // Checks of the chosen resources, for alert muting.
  const [checks, setChecks] = useState<Check[] | null>(null);
  const targetKey = targets.map((t) => `${t.kind}:${t.ref}`).join(",");
  useEffect(() => {
    if (!f.suppress || !targets.length) return setChecks(null);
    let live = true;
    api
      .post<Check[]>("/changes/checks", {
        targets: targets.map((t) => ({
          ...t,
          customerId: t.customer_id ?? null,
        })),
      })
      .then((c) => {
        if (!live) return;
        setChecks(c);
        if (!e?.suppress_items?.length && items.size === 0)
          setItems(new Set(c.map((x) => x.id)));
      })
      .catch(setError);
    return () => {
      live = false;
    };
  }, [f.suppress, targetKey]);

  const [report, setReport] = useState<Report | null | undefined>(undefined);
  const preview = async () => {
    setError(null);
    try {
      setReport(
        await api.post<Report | null>("/changes/preview", {
          targets: targets.map((t) => ({
            ...t,
            customerId: t.customer_id ?? null,
          })),
          issueId: issueId ?? undefined,
        }),
      );
    } catch (err) {
      setError(err);
    }
  };

  const body = (draft: boolean) => ({
    title: f.title || undefined,
    changeType: f.changeType || undefined,
    whatChanges: f.whatChanges || undefined,
    reason: f.reason || undefined,
    customerId: f.customerId || undefined,
    environment: f.environment || undefined,
    impact: f.impact || undefined,
    risk: f.risk || undefined,
    windowStart: iso(f.windowStart),
    windowEnd: iso(f.windowEnd),
    steps: f.steps || undefined,
    verificationPlan: f.verificationPlan || undefined,
    rollback: f.rollback || undefined,
    approverId: f.approverId || undefined,
    suppressAlerts: f.suppress,
    suppressItems: f.suppress ? [...items] : [],
    issueId: issueId ?? undefined,
    targets: targets.map((t) => ({
      kind: t.kind,
      ref: t.ref,
      name: t.name,
      customerId: t.customer_id ?? null,
      customerName: t.customer_name ?? null,
      state: t.state ?? null,
      detail: t.detail ?? {},
    })),
    draft,
  });
  const save = async (submit: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (!e) {
        const r = await api.post<{ id: string }>("/changes", body(!submit));
        navigate(`/changes/${r.id}`);
      } else {
        await api.put(`/changes/${e.id}`, body(true));
        if (submit)
          await api.post(
            `/changes/${e.id}/${returned ? "resubmit" : "submit"}`,
            {},
          );
        navigate(`/changes/${e.id}`);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    void save(true);
  };

  return (
    <>
      <Topbar
        crumbs={[
          "Change Management",
          e ? `${ref(e.number)} · edit` : "New change request",
        ]}
        tabs={CHANGE_TABS(e ? null : "new")}
      />
      <form className="page stack cm-form" onSubmit={onSubmit}>
        <div className="page-head">
          <div>
            <h1>{e ? `Edit ${ref(e.number)}` : "New change request"}</h1>
            <p className="muted small">
              Explain the work so your manager can decide without asking.
              Evidence is optional; a clear justification is enough. OpsX never
              carries out the change.
            </p>
          </div>
        </div>
        {returned && (
          <p className="cm-note">
            <Tag tone="warn">Returned for changes</Tag> Update the request, then
            resubmit it. Your manager sees the new version.
          </p>
        )}

        <section className="card stack">
          <h2>1 · What and why</h2>
          <div className="form">
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Title
              <input
                value={f.title}
                onChange={set("title")}
                placeholder="e.g. Replace the failing disk on lab-fw01"
                required
              />
            </label>
            <label className="field">
              Type
              <select
                value={f.changeType}
                onChange={set("changeType")}
                required
              >
                <option value="">Choose…</option>
                {assets.types.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            {issueId && (
              <p className="field small">
                Linked issue
                <Link to={`/issues/${issueId}`}>
                  {e?.issue_title ?? params.get("title") ?? "open the issue"}
                </Link>
              </p>
            )}
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              What will change
              <textarea
                rows={3}
                value={f.whatChanges}
                onChange={set("whatChanges")}
                placeholder="The exact configuration, component or setting, before → after."
                required
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Why it is needed
              <textarea
                rows={3}
                value={f.reason}
                onChange={set("reason")}
                placeholder="The problem (now or in the past), the risk of not doing it, or the maintenance requirement."
                required
              />
            </label>
          </div>
        </section>

        <section className="card stack">
          <h2>2 · Where</h2>
          <div className="form">
            <label className="field">
              Customer
              <select value={f.customerId} onChange={set("customerId")}>
                <option value="">No single customer (shared / internal)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Environment <span className="hint">e.g. production, lab</span>
              <input value={f.environment} onChange={set("environment")} />
            </label>
          </div>
          <TargetPicker
            kinds={assets.targetKinds}
            customerId={f.customerId}
            targets={targets}
            onChange={setTargets}
          />
        </section>

        <section className="card stack">
          <h2>3 · Impact and risk</h2>
          <div className="form">
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Expected impact
              <textarea
                rows={3}
                value={f.impact}
                onChange={set("impact")}
                placeholder="Who or what is affected during and after the work: users, data, alerts, other services."
              />
            </label>
            <div className="field">
              Risk
              <div className="cm-risk" role="radiogroup" aria-label="Risk">
                {["low", "medium", "high"].map((r) => (
                  <label key={r}>
                    <input
                      type="radio"
                      name="risk"
                      value={r}
                      checked={f.risk === r}
                      onChange={set("risk")}
                    />{" "}
                    {r[0]!.toUpperCase() + r.slice(1)}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={preview}
              disabled={!targets.length && !issueId}
            >
              What OpsX finds now
            </button>
          </div>
          {report === null && (
            <p className="muted small">
              OpsX has no report for these resources (no customer or Splunk
              environment among them).
            </p>
          )}
          {report && (
            <div className="cm-report">
              {(
                [
                  ["Why · open problems", report.why],
                  ["Impact OpsX sees", report.impact],
                  ["During the window", report.during],
                  ["How OpsX can prove it worked", report.proof],
                ] as const
              ).map(([h, lines]) => (
                <div key={h}>
                  <span className="dk-label">{h}</span>
                  <ul>
                    {lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card stack">
          <h2>4 · When, and alerts during the window</h2>
          <div className="form">
            <label className="field">
              Window start
              <input
                type="datetime-local"
                value={f.windowStart}
                onChange={set("windowStart")}
              />
            </label>
            <label className="field">
              Window end
              <input
                type="datetime-local"
                value={f.windowEnd}
                onChange={set("windowEnd")}
              />
            </label>
          </div>
          <p className="muted small">
            Optional now: an approved change can be scheduled later.
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={f.suppress}
              onChange={(ev) => setF({ ...f, suppress: ev.target.checked })}
            />{" "}
            Mute alerts for chosen checks during the window
          </label>
          {f.suppress && (
            <div className="stack" style={{ gap: 6 }}>
              <p className="muted small">
                Only these checks, only inside the approved window. Slack stays
                quiet for problems that come only from them; every other alert
                still goes out. OpsX keeps checking and recording evidence the
                whole time.
              </p>
              {!targets.length && (
                <p className="small">Add the affected resources first.</p>
              )}
              {checks && checks.length === 0 && (
                <p className="small">
                  These resources have no approved checks to mute.
                </p>
              )}
              {checks && checks.length > 0 && (
                <ul className="cm-checks">
                  {checks.map((c) => (
                    <li key={c.id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={items.has(c.id)}
                          onChange={(ev) => {
                            const n = new Set(items);
                            if (ev.target.checked) n.add(c.id);
                            else n.delete(c.id);
                            setItems(n);
                          }}
                        />{" "}
                        <span className="mono small">{c.subject}</span>{" "}
                        <span className="muted small">
                          {c.kind.replace("telemetry_", "")} · {c.customer}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        <section className="card stack">
          <h2>5 · How</h2>
          <div className="form">
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Execution plan
              <textarea
                rows={4}
                value={f.steps}
                onChange={set("steps")}
                placeholder="1. … 2. … 3. …"
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Verification plan
              <textarea
                rows={3}
                value={f.verificationPlan}
                onChange={set("verificationPlan")}
                placeholder="How you and OpsX will know it worked, e.g. host reporting again, checks healthy for 30 min."
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Rollback{" "}
              <span className="hint">leave empty if not applicable</span>
              <textarea
                rows={2}
                value={f.rollback}
                onChange={set("rollback")}
              />
            </label>
          </div>
        </section>

        <section className="card stack">
          <h2>6 · Who decides</h2>
          <div className="form">
            <label className="field">
              Approver{" "}
              <span className="hint">
                optional; any SOC lead or admin can decide
              </span>
              <select value={f.approverId} onChange={set("approverId")}>
                <option value="">Any SOC lead or admin</option>
                {assets.approvers.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.role === "admin" ? "admin" : "SOC lead"})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <ErrorNote error={error} />
        <div className="row cm-actions" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => save(false)}
          >
            Save as draft
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {returned ? "Resubmit for approval" : "Submit for approval"}
          </button>
          <Link className="btn" to={e ? `/changes/${e.id}` : "/changes"}>
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}

// Picks resources OpsX knows: kind → search → add. Each keeps its name and state when picked.
function TargetPicker({
  kinds,
  customerId,
  targets,
  onChange,
}: {
  kinds: Array<{ kind: string; label: string }>;
  customerId: string;
  targets: Target[];
  onChange: (t: Target[]) => void;
}) {
  const [kind, setKind] = useState("host");
  const [q, setQ] = useState("");
  const list = useLoad(
    () =>
      api.get<
        Array<{
          kind: string;
          ref: string;
          name: string;
          customerId: string | null;
          customerName: string | null;
          state: string | null;
          detail: Record<string, unknown>;
        }>
      >(`/changes/targets?kind=${kind}`),
    [kind],
  );
  const picked = new Set(targets.map((t) => `${t.kind}:${t.ref}`));
  const shown = useMemo(
    () =>
      (list.data ?? [])
        .filter(
          (t) =>
            kind === "service" ||
            !customerId ||
            t.customerId === customerId ||
            (kind === "customer" && t.ref === customerId),
        )
        .filter(
          (t) =>
            !q ||
            `${t.name} ${t.customerName ?? ""}`
              .toLowerCase()
              .includes(q.toLowerCase()),
        )
        .slice(0, 30),
    [list.data, customerId, q, kind],
  );
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="dk-label">Affected resources</span>
      {targets.length === 0 ? (
        <p className="muted small">
          None yet. Add at least one before submitting.
        </p>
      ) : (
        <ul className="cm-chips">
          {targets.map((t) => (
            <li key={`${t.kind}:${t.ref}`}>
              <span className="muted small">{KIND_WORD[t.kind] ?? t.kind}</span>{" "}
              <strong>{t.name}</strong>
              {t.customer_name && (
                <span className="muted small"> · {t.customer_name}</span>
              )}
              {t.state && (
                <Tag
                  tone={
                    t.state === "healthy" ||
                    t.state === "running" ||
                    t.state === "ok"
                      ? "ok"
                      : t.state === "broken"
                        ? "bad"
                        : "unk"
                  }
                >
                  {t.state}
                </Tag>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${t.name}`}
                onClick={() =>
                  onChange(
                    targets.filter(
                      (x) => !(x.kind === t.kind && x.ref === t.ref),
                    ),
                  )
                }
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <select
          aria-label="Kind of resource"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {kinds.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </select>
        <input
          style={{ flex: "1 1 220px" }}
          placeholder="Search by name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <ErrorNote error={list.error} />
      {list.data && shown.length === 0 && (
        <p className="muted small">
          OpsX knows no{" "}
          {kinds.find((k) => k.kind === kind)?.label.toLowerCase()}{" "}
          {customerId ? "for this customer" : ""} matching this.
        </p>
      )}
      {shown.length > 0 && (
        <ul className="cm-pick">
          {shown.map((t) => {
            const key = `${t.kind}:${t.ref}`;
            return (
              <li key={key}>
                <span>
                  <strong>{t.name}</strong>{" "}
                  <span className="muted small">{t.customerName ?? ""}</span>
                </span>
                {t.state && <span className="muted small">{t.state}</span>}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={picked.has(key)}
                  onClick={() =>
                    onChange([
                      ...targets,
                      {
                        kind: t.kind,
                        ref: t.ref,
                        name: t.name,
                        customer_id: t.customerId,
                        customer_name: t.customerName,
                        state: t.state,
                        detail: t.detail,
                      },
                    ])
                  }
                >
                  {picked.has(key) ? "Added" : "Add"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
