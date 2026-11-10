import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { X } from "lucide-react";
import { api } from "../api";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Tag } from "../console/deck";
import { useAuth } from "../auth";
import { CHANGE_TABS, KIND_WORD, ref, type Target } from "./ChangeShared";
import { ChangeEvidence } from "./ChangeEvidence";
import { ActionBar } from "../console/pane";
import {
  EmailPreview,
  RecipientsEditor,
  recipientsBody,
  useSenders,
  type Preview,
  type Recipients,
} from "./ChangeNotify";

// Change Management › New change request / edit (C2). One job: describe a change well enough for a manager to decide.
// Sections in the order of the process: what and why → where → evidence (current or past) → impact and risk → when
// (and alerts) → how → approval & notifications (who decides, who is told, from which mailbox, preview). Resources
// come from what OpsX knows. Evidence attaches to the saved draft, so a new request is saved as a draft first.
// Submitting checks what is missing, then sends the emails if chosen.
// API: GET /api/changes/assets, /api/changes/targets?kind, POST /api/changes/checks, /api/changes/preview,
// POST /api/changes, PUT /api/changes/:id, PUT /api/changes/:id/recipients, POST /api/changes/:id/submit|resubmit,
// POST /api/changes/:id/send/preview|now, /api/changes/:id/evidence/*.

interface Assets {
  types: string[];
  approvers: Array<{ id: string; name: string; role: string; email?: string }>;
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
  notify_to: string[];
  notify_cc: string[];
  mail_sender: string | null;
  verification: Array<{ type: string; minutes?: number; hours?: number }>;
  verify_hours: number;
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
  const location = useLocation();
  const me = useAuth().me?.user;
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
    suppress: e?.suppress_alerts ?? false,
  });
  const issueId = e?.issue_id ?? params.get("issueId");
  // Approval & notifications (C7).
  const senders = useSenders();
  const [rcp, setRcp] = useState<Recipients>({
    approverId: e?.approver_id ?? "",
    notifyTo: (e?.notify_to ?? []).join(", "),
    notifyCc: (e?.notify_cc ?? []).join(", "),
    mailSender: e?.mail_sender ?? "",
  });
  const [sendOnSubmit, setSendOnSubmit] = useState(true);
  const [mail, setMail] = useState<Preview | null>(null);
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    // Back from "save as draft" with an anchor: show that section.
    if (location.hash)
      document
        .getElementById(location.hash.slice(1))
        ?.scrollIntoView({ block: "start" });
  }, [location.hash]);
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
    if (!targets.length) return setChecks(null);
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
        if (f.suppress && !e?.suppress_items?.length && items.size === 0)
          setItems(new Set(c.map((x) => x.id)));
      })
      .catch(setError);
    return () => {
      live = false;
    };
  }, [f.suppress, targetKey]);

  // What OpsX checks after the work (C4): only conditions OpsX can evaluate; each uses the checks of the resources.
  const ev0 = (t: string) => (e?.verification ?? []).find((v) => v.type === t);
  const [ver, setVer] = useState({
    checks: e ? !!ev0("checks_healthy") : true,
    minutes: Number(ev0("checks_healthy")?.minutes ?? 30),
    issue: e ? !!ev0("issue_recovered") : !!params.get("issueId"),
    noNew: !!ev0("no_new_issues"),
    hours: Number(ev0("no_new_issues")?.hours ?? 24),
    splunk: !!ev0("splunk_health"),
    deadline: e?.verify_hours ?? 24,
  });
  const splunkTarget = targets.find((t) => t.kind === "splunk_environment");
  const checkIds = (checks ?? []).map((c) => c.id);
  const verification = [
    ...(ver.checks && checkIds.length
      ? [{ type: "checks_healthy", minutes: ver.minutes, items: checkIds }]
      : []),
    ...(ver.issue && issueId ? [{ type: "issue_recovered" }] : []),
    ...(ver.noNew && checkIds.length
      ? [{ type: "no_new_issues", hours: ver.hours, items: checkIds }]
      : []),
    ...(ver.splunk && splunkTarget
      ? [{ type: "splunk_health", connectionId: splunkTarget.ref }]
      : []),
  ];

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
    approverId: rcp.approverId || undefined,
    suppressAlerts: f.suppress,
    suppressItems: f.suppress ? [...items] : [],
    issueId: issueId ?? undefined,
    verification,
    verifyHours: ver.deadline,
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
  const anyone =
    !!rcp.approverId || !!rcp.notifyTo.trim() || !!rcp.notifyCc.trim();
  // Save what is on screen (a draft for a new request, an edit otherwise), then the recipients.
  const store = async (draft: boolean): Promise<string> => {
    let id = e?.id;
    if (!id) id = (await api.post<{ id: string }>("/changes", body(draft))).id;
    else await api.put(`/changes/${id}`, body(true));
    await api.put(`/changes/${id}/recipients`, recipientsBody(rcp));
    return id;
  };
  const save = async (submit: boolean, anchor = "") => {
    setBusy(true);
    setError(null);
    try {
      const id = await store(!submit || !!e);
      if (!submit) {
        navigate(anchor ? `/changes/${id}/edit${anchor}` : `/changes/${id}`, {
          replace: !e && !!anchor,
        });
        return;
      }
      if (e)
        await api.post(
          `/changes/${id}/${returned ? "resubmit" : "submit"}`,
          {},
        );
      let sent = "";
      if (sendOnSubmit && anyone)
        try {
          const out = await api.post<{
            results: Array<{ ok: boolean; error?: string }>;
          }>(`/changes/${id}/send/now`, {});
          const bad = out.results.filter((x) => !x.ok);
          sent = bad.length
            ? `Submitted; ${bad.length} email(s) failed: ${bad.map((x) => x.error).join("; ")}`
            : `Submitted and ${out.results.length} email(s) sent.`;
        } catch (err) {
          sent = `Submitted, but the emails weren't sent: ${(err as Error).message}`;
        }
      navigate(
        `/changes/${id}${sent ? `?notice=${encodeURIComponent(sent)}` : ""}`,
      );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const previewMail = async () => {
    if (!e) return save(false, "#notify");
    setBusy(true);
    setError(null);
    try {
      const id = await store(true);
      setMail(await api.post<Preview>(`/changes/${id}/send/preview`, {}));
      setStamp(Date.now());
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

        {e ? (
          <ChangeEvidence
            changeId={e.id}
            canAdd={me?.role !== "viewer"}
            meId={me?.id}
            lead={me?.role === "admin" || me?.role === "soc_lead"}
            title="3 · Evidence (optional)"
          />
        ) : (
          <section className="card stack" id="evidence">
            <h2>3 · Evidence (optional)</h2>
            <p className="muted small">
              Attach a problem OpsX recorded (open, recovered or long past),
              what OpsX saw in a past period even if everything is healthy now,
              the state now, files or links. Each item is frozen with its dates.
              Evidence is kept on the request, so it is saved as a draft first.
            </p>
            <div>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => save(false, "#evidence")}
              >
                Save as draft and add evidence
              </button>
            </div>
          </section>
        )}

        <section className="card stack">
          <h2>4 · Impact and risk</h2>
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
          <h2>5 · When, and alerts during the window</h2>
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
          <h2>6 · How</h2>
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
            <div className="field cm-verify" style={{ gridColumn: "1 / -1" }}>
              What OpsX checks afterwards
              <span className="hint">
                OpsX marks the change Verified only when every chosen condition
                is met from its own evidence; none chosen = never verified by
                OpsX.
              </span>
              <label className="check">
                <input
                  type="checkbox"
                  checked={ver.checks}
                  onChange={(ev) =>
                    setVer({ ...ver, checks: ev.target.checked })
                  }
                  disabled={!checkIds.length}
                />{" "}
                The checks of the affected resources ({checkIds.length}) stay
                healthy for{" "}
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={ver.minutes}
                  onChange={(ev) =>
                    setVer({ ...ver, minutes: Number(ev.target.value) })
                  }
                  className="cm-num"
                />{" "}
                min
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={ver.issue}
                  onChange={(ev) =>
                    setVer({ ...ver, issue: ev.target.checked })
                  }
                  disabled={!issueId}
                />{" "}
                The linked issue recovers {issueId ? "" : "(no linked issue)"}
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={ver.noNew}
                  onChange={(ev) =>
                    setVer({ ...ver, noNew: ev.target.checked })
                  }
                  disabled={!checkIds.length}
                />{" "}
                No new problem on those checks for{" "}
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={ver.hours}
                  onChange={(ev) =>
                    setVer({ ...ver, hours: Number(ev.target.value) })
                  }
                  className="cm-num"
                />{" "}
                h
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={ver.splunk}
                  onChange={(ev) =>
                    setVer({ ...ver, splunk: ev.target.checked })
                  }
                  disabled={!splunkTarget}
                />{" "}
                Splunk health is healthy again{" "}
                {splunkTarget
                  ? `(${splunkTarget.name})`
                  : "(no Splunk environment among the resources)"}
              </label>
              <label className="check">
                Deadline: verification fails if not met within{" "}
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={ver.deadline}
                  onChange={(ev) =>
                    setVer({ ...ver, deadline: Number(ev.target.value) })
                  }
                  className="cm-num"
                />{" "}
                h after the work
              </label>
            </div>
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

        <section className="card stack" id="notify">
          <h2>7 · Approval & notifications</h2>
          <p className="muted small">
            Only an OpsX SOC lead or admin, signed in with MFA, can approve.
            People you notify receive the request to read; they get no decision
            buttons and no approval rights.
          </p>
          <RecipientsEditor
            value={rcp}
            onChange={setRcp}
            approvers={assets.approvers}
            senders={senders.data ?? null}
          />
          <ErrorNote error={senders.error} />
          <label className="check">
            <input
              type="checkbox"
              checked={sendOnSubmit}
              onChange={(ev) => setSendOnSubmit(ev.target.checked)}
              disabled={!anyone}
            />{" "}
            Send the emails when I submit{" "}
            {!anyone && (
              <span className="muted small">
                (choose an approver or add recipients)
              </span>
            )}
          </label>
          <div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={previewMail}
            >
              {e ? "Preview the emails" : "Save as draft and preview"}
            </button>
          </div>
          {mail && e && <EmailPreview p={mail} changeId={e.id} stamp={stamp} />}
        </section>

        <ErrorNote error={error} />
        <ActionBar
          note={
            e
              ? `${ref(e.number)} · ${e.status === "draft" ? "draft" : "returned for changes"}`
              : "Not saved yet"
          }
        >
          <Link className="btn" to={e ? `/changes/${e.id}` : "/changes"}>
            Cancel
          </Link>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => save(false)}
          >
            Save as draft
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {returned ? "Resubmit" : "Submit"}
            {sendOnSubmit && anyone ? " and send" : " for approval"}
          </button>
        </ActionBar>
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
