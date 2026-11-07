import {
  CauseForm,
  SeenBefore,
  SIDE_LABEL,
  type CauseOption,
  type CauseSide,
} from "./Known";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import { KeyValues, Section, Topbar, toneOf } from "../kit";
import { Heading, Panel, Pill, since } from "../console/ui";
import { TimeChart } from "../console/TimeChart";
import { CauseMap } from "./IssueWhy";
import { ImpactPanel } from "./Topology";
import { BeforeAfter, EvidenceLanes } from "../console/EvidenceTimeline";
import { Block, Disclosure, Finding, Hint, MoreMenu, Term, useView, ViewTabs, type FindingResult } from "../console/ds";
import { healthMeaningOf, TERMS } from "../meaning";
import { downloadCsv } from "./Reports";
import { firstSentence } from "../facts";
import { ago } from "./Baseline";
import {
  ISSUE_TABS,
  LEVEL_LABEL,
  ref,
  who,
  type ChainLink,
  type Situation,
} from "./Situations";

// Issues · Situation. Primary question: "What is the probable root cause of these alarms, what does it harm,
// and what was ruled out?" Owner API: GET /api/situations/:id. Built by explicit rules (correlate.ts), never
// AI: same path + started within 30 min; the highest broken link is the probable root cause.

interface Detail extends Situation {
  merged_into: string | null;
  others: Array<{ id: string; title: string }>;
  causes: CauseOption[];
}

const clock = (iso: string) =>
  `${new Date(iso).toISOString().slice(11, 16)} UTC`;

function Node({
  n,
  chip,
  to,
  tone,
}: {
  n: { title: string; detail: string };
  chip?: string | null;
  to?: string;
  tone: string;
}) {
  const body = (
    <>
      <span className="row" style={{ gap: 6, alignItems: "center" }}>
        <span className={`dot bg-${tone}`} aria-hidden="true" />
        <strong className="small">{n.title}</strong>
        {chip && <span className={`chip tone-${tone}`}>{chip}</span>}
      </span>
      <span className="small muted cm-detail">{n.detail}</span>
    </>
  );
  return to ? (
    <Link to={to} className="cm-node">
      {body}
    </Link>
  ) : (
    <div className="cm-node">{body}</div>
  );
}

// Left to right in the direction harm flows: the probable root cause → the alarms it explains → the checks it can
// reach next. Each effect carries the link type OpsX has evidence for.
function Chain({ s }: { s: Detail }) {
  const chain = s.analysis.chain ?? [];
  const [root, ...effects] = chain;
  const potential = s.analysis.potential;
  const node = (c: ChainLink) => ({
    title: c.title,
    detail: `${c.levelLabel} · ${c.condition} since ${clock(c.openedAt)}`,
  });
  return (
    <Section
      title="Causal chain"
      sub="Left to right, the way harm travels. Only links OpsX has evidence for."
    >
      <div className="causemap three">
        <div className="cm-col">
          <span className="cm-head">Probable root cause</span>
          {root ? (
            <Node
              n={node(root)}
              chip={LEVEL_LABEL[s.analysis.level ?? root.level]}
              to={`/issues/${root.issueId}`}
              tone={toneOf(root.condition)}
            />
          ) : (
            <span className="muted small">Not worked out yet</span>
          )}
        </div>
        <div className="cm-col">
          <span className="cm-head">Effects ({effects.length})</span>
          {effects.length === 0 && (
            <span className="muted small">
              No other alarm on this path — a single alarm.
            </span>
          )}
          {effects.slice(0, 8).map((c) => (
            <Node
              key={c.issueId}
              n={node(c)}
              chip={c.link}
              to={`/issues/${c.issueId}`}
              tone={toneOf(c.condition)}
            />
          ))}
          {effects.length > 8 && (
            <span className="muted small">
              +{effects.length - 8} more in “Alarms” below
            </span>
          )}
        </div>
        <div className="cm-col">
          <span className="cm-head">
            Potentially affected ({potential?.total ?? 0})
          </span>
          {!potential?.total && (
            <span className="muted small">
              {s.analysis.level === "access" || s.analysis.level === "opsx"
                ? "Not known: OpsX cannot read this Splunk."
                : "No other check on this path."}
            </span>
          )}
          {potential?.top.map((p) => (
            <Node
              key={p.itemId}
              n={{ title: p.what, detail: p.note }}
              chip="no alarm yet"
              tone="muted"
            />
          ))}
          {potential && potential.total > potential.top.length && (
            <span className="muted small">
              +{potential.total - potential.top.length} more
            </span>
          )}
        </div>
      </div>
      <span className="muted small">
        Link types: on this Splunk server · same host · same index · stopped
        together on the same Splunk · same Splunk, same time. {potential?.why}
      </span>
    </Section>
  );
}

function Workflow({ s, reload }: { s: Detail; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const people = useLoad(() =>
    api.get<Array<{ id: string; name: string; role: string }>>("/people"),
  );
  const [note, setNote] = useState("");
  const [other, setOther] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setError(null);
    try {
      await api.post(path, body);
      reload();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  };
  const open = !s.closed_at;
  return (
    <Section title="Work on it" sub="Acknowledged is not recovered">
      <KeyValues
        rows={[
          [
            "Confirmed cause",
            s.cause
              ? `${s.cause} · ${SIDE_LABEL[(s.cause_side as CauseSide) ?? "undetermined"]}${s.cause_by_name ? ` · ${s.cause_by_name}` : ""}`
              : open
                ? "after recovery"
                : "not recorded",
          ],
        ]}
      />
      <ErrorNote error={error} />
      {canAct && open && (
        <>
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            {!s.acknowledged_at && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => act(`/situations/${s.id}/acknowledge`)}
              >
                Acknowledge
              </button>
            )}
            <select
              aria-label="Assign to"
              value={s.assigned_to ?? ""}
              onChange={(e) =>
                act(`/situations/${s.id}/assign`, {
                  userId: e.target.value || undefined,
                })
              }
              style={{ height: 30 }}
            >
              <option value="">Assign to…</option>
              {people.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          {s.others.length > 0 && (
            <form
              className="row"
              style={{ gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (other) act(`/situations/${s.id}/merge`, { otherId: other });
              }}
            >
              <select
                aria-label="Merge another situation into this one"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                style={{ flex: 1, minWidth: 0, height: 30 }}
              >
                <option value="">Same problem as…</option>
                {s.others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {ref(o.id)} · {o.title}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" disabled={!other}>
                Merge
              </button>
            </form>
          )}
        </>
      )}
      {canAct &&
        !open &&
        !s.merged_into &&
        s.analysis.closedBy === "verified" && (
          <CauseForm
            key={`${s.cause}|${s.cause_side}|${s.cause_note}`}
            situationId={s.id}
            causes={s.causes}
            current={{
              cause: s.cause,
              side: s.cause_side ?? null,
              note: s.cause_note ?? null,
            }}
            onSaved={reload}
          />
        )}
      {canAct && (
        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim())
              act(`/situations/${s.id}/notes`, { text: note }).then(
                (ok) => ok && setNote(""),
              );
          }}
        >
          <input
            aria-label="Note"
            placeholder="Add a note…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            style={{ flex: 1, minWidth: 0, height: 30 }}
          />
          <button className="btn btn-sm">Note</button>
        </form>
      )}
      {s.notes.map((n, i) => (
        <p key={i} className="small">
          <span className="muted">
            {n.author ?? "—"} · {ago(n.created_at)}:
          </span>{" "}
          {n.text}
        </p>
      ))}
    </Section>
  );
}

interface RootIssue {
  issue: {
    id: string;
    title: string;
    explanation: string;
    evidence: string;
    expected_value: number | null;
    unit: string | null;
    kind: string | null;
    subject: string | null;
    late_minutes: number | null;
    healthy_streak: number;
    recovery_needed: number;
    notified_at: string | null;
    closed_at: string | null;
    investigation: {
      title: string;
      ranAt?: string;
      conclusion?: string;
      next?: string[];
      steps: Array<{
        name: string;
        state: "ok" | "warn" | "fail" | "skip";
        detail: string;
        query?: string;
        offPath?: boolean;
      }>;
    } | null;
  };
  lastEvent: string | null;
  firstFailed: string | null;
  map: Parameters<typeof CauseMap>[0]["m"];
  changes: Array<{
    id: string;
    title: string;
    status: string;
    requested_at: string;
  }>;
}
interface VolumeData {
  points: Array<{ start: string; count: number }> | null;
  band?: { low: number; high: number };
  source?: string;
}

// A check that found nothing proves only that nothing was found in the period it read.
const RESULT: Record<string, FindingResult> = {
  fail: "supports",
  warn: "warning",
  ok: "not_observed",
  skip: "cannot",
};
const at = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const VIEWS = ["understand", "evidence", "investigate", "impact", "recovery"] as const;

export function SituationDetail() {
  const { id = "" } = useParams();
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const {
    data: s,
    error,
    reload,
  } = useLoad(() => api.get<Detail>(`/situations/${id}`), [id]);
  const rootId = s?.root_issue_id ?? s?.members[0]?.id ?? null;
  const root = useLoad(
    () =>
      rootId ? api.get<RootIssue>(`/issues/${rootId}`) : Promise.resolve(null),
    [rootId],
  );
  const volume = useLoad(
    () =>
      rootId
        ? api.get<VolumeData>(`/issues/${rootId}/volume?hours=24`)
        : Promise.resolve({ points: null } as VolumeData),
    [rootId],
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [splitError, setSplitError] = useState<unknown>(null);
  const [view, setView] = useView(VIEWS);
  // Printing shows every step, so a printout loses nothing. ?print=1 opens the page ready to print.
  const [printing, setPrinting] = useState(() => new URLSearchParams(location.search).get("print") === "1");
  // Waits for the problem and its evidence, so the printout isn't a loading screen.
  const ready = !!s && !!root.data;
  useEffect(() => {
    if (!printing || !ready) return;
    const t = setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 600);
    return () => clearTimeout(t);
  }, [printing, ready]);
  if (!s)
    return (
      <>
        <Topbar crumbs={["Issues & Investigations"]} tabs={ISSUE_TABS} />
        <ErrorNote error={error} />
        {!error && <Loading />}
      </>
    );
  const a = s.analysis;
  const open = s.members.filter((m) => !m.closed_at);
  const r = root.data;
  const inv = r?.issue.investigation ?? null;
  const split = async () => {
    setSplitError(null);
    try {
      const x = await api.post<{ id: string }>(`/situations/${s.id}/split`, {
        issueIds: picked,
      });
      setPicked([]);
      reload();
      return x;
    } catch (err) {
      setSplitError(err);
    }
  };
  const needed = r?.issue.recovery_needed ?? 3;
  const streak = r?.issue.healthy_streak ?? 0;
  const stage = s.closed_at ? 3 : streak > 0 ? 2 : inv ? 1 : 0;
  const timeline = [
    { t: r?.lastEvent, what: "Last event received", tone: "cx-bad" },
    { t: r?.firstFailed, what: "First failed check", tone: "cx-warn" },
    { t: s.opened_at, what: "Problem opened and grouped", tone: "cx-bad" },
    {
      t: inv?.ranAt,
      what: `Playbook finished: ${inv?.title ?? ""}`,
      tone: "cx-info",
    },
    { t: r?.issue.notified_at, what: "Team notified", tone: "" },
    {
      t: s.acknowledged_at,
      what: `Acknowledged by ${s.acknowledged_by_name ?? "an engineer"}`,
      tone: "cx-info",
    },
    ...(r?.changes ?? []).map((c) => ({
      t: c.requested_at,
      what: `Change requested: ${c.title}`,
      tone: "cx-info",
    })),
    ...s.notes.map((n) => ({
      t: n.created_at,
      what: `${n.author ?? "Note"}: ${n.text}`,
      tone: "",
    })),
    { t: s.closed_at, what: "Recovery verified", tone: "cx-ok" },
  ]
    .filter((e): e is { t: string; what: string; tone: string } => !!e.t)
    .sort((x, y) => new Date(x.t).getTime() - new Date(y.t).getTime());
  const start = new Date(r?.lastEvent ?? s.opened_at).getTime();
  const points = volume.data?.points ?? null;
  const exportCsv = () =>
    downloadCsv(`investigation-${ref(s.id)}.csv`, [
      ...s.members.map((m) => ({
        type: "alarm",
        name: m.title,
        state: m.condition,
        at: m.opened_at,
        detail: m.closed_at ? `closed ${m.closed_at}` : "open",
      })),
      ...(inv?.steps ?? []).map((st) => ({
        type: "finding",
        name: st.name,
        state: st.state,
        at: inv?.ranAt ?? "",
        detail: st.detail,
      })),
      ...timeline.map((e) => ({
        type: "timeline",
        name: e.what,
        state: "",
        at: e.t,
        detail: "",
      })),
    ]);
  const topologyLink = s.customer_id
    ? `/topology/impact?customer=${s.customer_id}${rootId ? `&issue=${rootId}` : ""}`
    : "/topology";
  const changeLink = `/changes/new?${new URLSearchParams({ issueId: rootId ?? "", title: s.title, ...(s.customer_id ? { customerId: s.customer_id } : {}) })}`;
  const steps = [
    { key: "understand", label: "Understand", q: "What happened?" },
    { key: "evidence", label: "Evidence", q: "What proves the problem exists?" },
    { key: "investigate", label: "Investigate", q: "What might be causing it?" },
    { key: "impact", label: "Impact", q: "What is affected?" },
    {
      key: "recovery",
      label: "Recovery",
      q: "Has the failed condition recovered?",
      note: s.closed_at ? "verified" : `${streak} of ${needed}`,
    },
  ];
  const show = (k: string) => printing || view === k;
  const resource = r?.issue.subject?.replace("|", " · ") ?? s.title;
  // What supports it never repeats what happened: the explanation is already shown above.
  const confirms = (a.evidence ?? [])
    .filter((e) => !e.startsWith("Checked, nothing found") && e !== r?.issue.explanation)
    .slice(0, 3);
  const next = inv?.next?.slice(0, 3) ?? [];
  // A Splunk health problem is said in plain words first. The Splunk wording stays below it.
  const plain = !r?.issue.kind ? healthMeaningOf(r?.issue.explanation ?? s.title) : null;
  const meaning = plain ? `${plain}. No effect on data arriving has been shown unless the evidence below says so.` : null;
  return (
    <>
      <Topbar
        crumbs={["Issues & Investigations", ref(s.id)]}
        tabs={ISSUE_TABS.map((t) => ({ ...t, active: t.to === "/issues" }))}
      />
      <ErrorNote error={error ?? root.error} />
      <Heading
        title={s.title}
        sub={`${s.customer_name ?? s.connection_name ?? "Shared Splunk"} · ${resource} · ${s.closed_at ? `started ${at(s.opened_at)}` : `open for ${since(s.opened_at)}`}`}
        state={
          <Pill
            state={s.closed_at ? "healthy" : s.condition}
            label={s.closed_at ? "Recovery verified" : undefined}
          />
        }
        actions={
          <MoreMenu>
            {!s.closed_at && rootId && <Link role="menuitem" to={changeLink}>Request a change</Link>}
            <Link role="menuitem" to={topologyLink}>Open in Topology</Link>
            <button role="menuitem" onClick={exportCsv}>Export CSV</button>
            <button role="menuitem" onClick={() => setPrinting(true)}>Print everything</button>
          </MoreMenu>
        }
      />
      {s.merged_into && (
        <div className="alert small">
          Merged into{" "}
          <Link to={`/issues/situations/${s.merged_into}`}>
            {ref(s.merged_into)}
          </Link>
          .
        </div>
      )}
      {s.closed_at && !s.merged_into && a.closedBy !== "verified" && (
        <div className="alert alert-warn small">
          Closed, <strong>not a verified recovery</strong>:{" "}
          {a.closedBy === "removed"
            ? "its alarms were removed with their connection."
            : "its checks are no longer watched."}
        </div>
      )}
      <div className="no-print">
        <ViewTabs label="Investigation views" value={view} onChange={setView} options={steps as never} />
      </div>
      {!printing && (
        <p className="ds-viewnote no-print">
          {steps.find((x) => x.key === view)?.q} These are views of one problem. Open them in any order.
        </p>
      )}
      {show("understand") && (
        <div className="ds-work">
          <div className="ds-main">
            <Hint id="investigation">
              Start with what happened. Open Evidence, Investigate, Impact or Recovery when you need more. A cause stays a hypothesis until evidence or an engineer confirms it.
            </Hint>
            <div className="ds-quad">
              <section>
                <h2>What happened?</h2>
                {meaning && <p className="inv-cause">{meaning}</p>}
                <p>{r?.issue.explanation ?? s.title}</p>
                <dl className="inv-facts">
                  {(
                    [
                      ["Customer", s.customer_id ? <Link to={`/customers/${s.customer_id}`}>{s.customer_name}</Link> : (s.connection_name ?? "Shared Splunk")],
                      ["Affected", resource],
                      ["Started", at(r?.firstFailed ?? s.opened_at)],
                      ["Last event received", r?.lastEvent ? at(r.lastEvent) : null],
                      ["Approved limit", r?.issue.expected_value != null ? `${r.issue.expected_value} ${r.issue.unit ?? ""}` : null],
                      [<Term key="t" means={TERMS.evidence}>Evidence</Term>, r?.issue.evidence?.replace("_", " ") ?? null],
                    ] as Array<[React.ReactNode, React.ReactNode]>
                  )
                    .filter(([, v]) => v != null)
                    .map(([k, v], i) => (
                      <div key={i}><dt>{k}</dt><dd>{v}</dd></div>
                    ))}
                </dl>
              </section>
              <section>
                <h2>What supports it?</h2>
                {confirms.length ? (
                  <ul>{confirms.map((e) => <li key={e}>{firstSentence(e)}</li>)}</ul>
                ) : (
                  <p className="small muted">The failed check itself. No further supporting observation recorded.</p>
                )}
                <p className="small">
                  <span className="muted">Suspected cause, not proven: </span>
                  {s.cause ? <><strong>{s.cause}</strong> <span className="muted">(confirmed by an engineer)</span></> : (a.cause ?? "not worked out yet")}
                </p>
              </section>
              <section>
                <h2>What remains unknown?</h2>
                {(a.unknown ?? []).length ? (
                  <ul>{(a.unknown ?? []).map((u) => <li key={u}>{u}</li>)}</ul>
                ) : (
                  <p className="small muted">Nothing flagged. That doesn't mean everything is known.</p>
                )}
              </section>
              <section>
                <h2>What should I check next?</h2>
                {next.length ? (
                  <ol>{next.map((n) => <li key={n}>{n}</li>)}</ol>
                ) : (
                  <p className="small muted">No suggested check yet. Start with the findings.</p>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setView("investigate")}>See the findings</button>
                  <button type="button" className="btn btn-sm" onClick={() => setView("evidence")}>See the evidence</button>
                </div>
              </section>
            </div>
          </div>
          <div className="ds-rail no-print">
            <Workflow s={s} reload={reload} />
          </div>
        </div>
      )}
      {show("evidence") && (
        <div className="ds-main">
      {(points?.length ?? 0) > 0 && (
        <Panel
          title="Events received around the start"
          sub={`Events per 5 minutes · ${volume.data?.source ?? "Splunk"}`}
        >
          <TimeChart
            label="Events received over 24 hours, with the problem start marked"
            unit="events"
            height={200}
            series={[
              {
                name: "Events",
                points: (points ?? []).map((p) => ({
                  t: new Date(p.start).getTime(),
                  v: p.count,
                })),
              },
            ]}
            marker={{ t: start, label: "Stopped" }}
            limits={
              volume.data?.band
                ? [
                    {
                      value: volume.data.band.low,
                      label: "Normal low",
                      tone: "muted",
                    },
                  ]
                : []
            }
          />
        </Panel>
      )}
          {rootId && <EvidenceLanes issueId={rootId} />}
      <Panel
        title={`Alarms (${s.members.length})`}
        sub="Each alarm keeps its own full evidence"
        actions={
          canAct &&
          open.length > 1 &&
          !s.closed_at && (
            <button
              className="btn btn-sm"
              disabled={!picked.length || picked.length === open.length}
              onClick={split}
            >
              Split {picked.length || ""} into a new situation
            </button>
          )
        }
        flush
      >
        <ErrorNote error={splitError} />
        <table>
          <thead>
            <tr>
              {canAct && open.length > 1 && !s.closed_at && (
                <th aria-label="Pick" />
              )}
              <th>Alarm</th>
              <th>Role</th>
              <th>Condition</th>
              <th>Opened</th>
            </tr>
          </thead>
          <tbody>
            {s.members.map((m) => {
              const link = a.chain?.find((c) => c.issueId === m.id);
              return (
                <tr key={m.id}>
                  {canAct && open.length > 1 && !s.closed_at && (
                    <td>
                      {!m.closed_at && (
                        <input
                          type="checkbox"
                          aria-label={`Pick ${m.title}`}
                          checked={picked.includes(m.id)}
                          onChange={(e) =>
                            setPicked(
                              e.target.checked
                                ? [...picked, m.id]
                                : picked.filter((x) => x !== m.id),
                            )
                          }
                        />
                      )}
                    </td>
                  )}
                  <td>
                    <Link to={`/issues/${m.id}`}>{m.title}</Link>
                    {m.pinned && (
                      <span className="muted small"> · placed by a person</span>
                    )}
                  </td>
                  <td className="small">
                    {m.id === s.root_issue_id
                      ? "Probable root cause"
                      : (link?.levelLabel ?? "Effect")}
                  </td>
                  <td>
                    <Pill state={m.closed_at ? "healthy" : m.condition} />
                  </td>
                  <td className="mono small">{at(m.opened_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
        </div>
      )}
      {show("investigate") && (
        <div className="ds-main">
          <div className="ds-work">
            <Block
              title="Automated findings"
              note={inv ? `Playbook "${inv.title}", read-only, ran ${at(inv.ranAt)}` : "Not investigated yet"}
            >
              {(inv?.steps ?? []).map((st) => (
                <Finding
                  key={st.name}
                  result={RESULT[st.state]}
                  title={st.name}
                  meta={`${st.offPath ? "Not on the data path · " : ""}Read-only check${inv?.ranAt ? ` · ${at(inv.ranAt)}` : ""}`}
                  detail={st.query ? <code>{st.query}</code> : undefined}
                >
                  {st.detail}
                </Finding>
              ))}
              {!inv?.steps?.length && <p className="small muted">No automated checks ran for this problem.</p>}
              <p className="small muted" style={{ margin: 0 }}>
                Not observed means the check didn't find it in the queried period. It doesn't prove it can't happen.
              </p>
            </Block>
            <div className="ds-rail">
              <Block title="Hypothesis" note={s.cause ? "Confirmed by an engineer" : "From explicit rules, never AI. Not proven"}>
                <p className="inv-cause">{s.cause ?? a.cause ?? "Not worked out yet"}</p>
                {s.cause && a.cause && <p className="small muted" style={{ margin: 0 }}>OpsX's view: {a.cause}</p>}
                {confirms.length > 0 && <ul className="inv-list">{confirms.map((e) => <li key={e}>{firstSentence(e)}</li>)}</ul>}
              </Block>
              {(a.unknown ?? []).length > 0 && (
                <Block title="Can't be seen from here">
                  <ul className="inv-list">{(a.unknown ?? []).map((u) => <li key={u}>{u}</li>)}</ul>
                </Block>
              )}
            </div>
          </div>
          <Disclosure title="Known problems" note={a.seenBefore ? "Context, not proof of this cause" : "None matched"}>
          {a.seenBefore ? <SeenBefore data={a.seenBefore} /> : <p className="small muted">OpsX has not seen this problem before.</p>}
          </Disclosure>
          <Disclosure title="Changes" note="Linked, or within 2 hours of the start">
          {a.changes?.length || r?.changes.length ? (
            <Panel title="Changes" sub="Linked, or within 2 h of the start">
              {(r?.changes ?? []).map((c) => (
                <div
                  className="row small"
                  key={c.id}
                  style={{ justifyContent: "space-between" }}
                >
                  <Link to="/changes">{c.title}</Link>
                  <span className="muted">{c.status}</span>
                </div>
              ))}
              {(a.changes ?? []).map((c) => (
                <div
                  className="row small"
                  key={c.title + c.when}
                  style={{ justifyContent: "space-between" }}
                >
                  <strong>{c.title}</strong>
                  <span className="muted">{c.note}</span>
                </div>
              ))}
            </Panel>
          ) : null}
            {!a.changes?.length && !r?.changes.length && <p className="small muted">No change recorded near this problem.</p>}
          </Disclosure>
          <Disclosure title="Timeline" note={`${timeline.length} events, including notes`}>
            <ul className="cx-tl">
              {timeline.map((e, i) => (
                <li key={i} className={e.tone}>
                  <time>{at(e.t)}</time>
                  {e.what}
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
      {show("impact") && (
        <div className="ds-main">
          {r?.map ? <CauseMap m={r.map} /> : <Chain s={s} />}
          {s.customer_id && rootId && !s.closed_at && (
            <ImpactPanel customerId={s.customer_id} issue={rootId} compact />
          )}
          {a.potential?.total ? (
            <p className="small muted">
              {a.potential.total} more possibly affected: {a.potential.why}
            </p>
          ) : null}
        </div>
      )}
      {show("recovery") && (
        <div className="ds-main">
          <Block title={s.closed_at ? "Monitoring recovery verified" : stage === 2 ? "Recovering" : "Not recovering yet"}>
            <p style={{ margin: 0 }}>
              {s.closed_at
                ? `Verified ${at(s.closed_at)}: ${needed} consecutive healthy checks passed.`
                : `${streak} of ${needed} consecutive healthy checks completed. ${needed - streak} more ${needed - streak === 1 ? "is" : "are"} needed to verify recovery.`}
            </p>
            <div className="ds-progress" role="img" aria-label={`${s.closed_at ? needed : streak} of ${needed} healthy checks`}>
              <i style={{ width: `${((s.closed_at ? needed : streak) / needed) * 100}%` }} />
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Verified means the monitoring condition recovered. It doesn't mean the cause was found or removed for good.
            </p>
          </Block>
          <ol className="ds-stages">
            {[
              ["Detected", "OpsX observed a failed monitoring condition."],
              ["Investigating", "The condition needs attention or is being examined."],
              ["Recovering", "Healthy checks are adding up, but not enough yet."],
              ["Verified", "The required healthy checks passed. Monitoring recovered."],
            ].map(([x, d], i) => (
              <li key={x} className={i < stage ? "done" : i === stage ? "now" : undefined}>
                <strong>{x}</strong>
                <small>{i < stage ? "Done" : i === stage ? "Current stage" : "Not reached"}</small>
                {d}
              </li>
            ))}
          </ol>
          {rootId && <BeforeAfter issueId={rootId} needed={needed} />}
        </div>
      )}
    </>
  );
}
