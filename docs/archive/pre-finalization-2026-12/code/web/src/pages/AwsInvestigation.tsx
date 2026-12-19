import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Chip,
  Fold,
  PathDiagram,
  type PathData,
  type QueueItem,
} from "../console/ops";
import { usePageControls } from "../scope";
import { AWS_TABS } from "./AwsOperations";
import { NextSteps, type NextStep } from "./AwsControl";
import "./aws.css";

// One investigation per problem (redesign §11, concept C's case view). Owner API: GET /api/aws/command-center.
// Finding → impact → evidence → act → verify on one page; every affected resource and each piece of evidence stays
// accessible. What AWS proves and what OpsX can't confirm are always separate.

type Item = QueueItem & { path?: PathData; next?: NextStep[] };
interface CC {
  account: { id: string; name: string };
  queue: Item[];
  notAttributed?: boolean;
}
const CERT: Record<string, [string, string]> = {
  fact: ["Fact reported by AWS", "Read directly from AWS."],
  configured: [
    "Configured exposure, confirmed path",
    "AWS configuration allows it along a path OpsX could follow (rule, address, route). Nothing proves it is used or exploited.",
  ],
  potential: [
    "Potential exposure",
    "A rule allows it, but OpsX couldn't confirm a path to it (address or route not read).",
  ],
  unknown: [
    "Unknown",
    "OpsX can't see this part. It is neither good nor bad until it can be read.",
  ],
};
const SEV: Record<string, string> = {
  bad: "High",
  warn: "Medium",
  unk: "To check",
};

export function AwsInvestigationPage() {
  usePageControls({
    time: false,
    customer: false,
    note: "an investigation covers the whole AWS account",
  });
  const { id } = useParams();
  const [sp] = useSearchParams();
  const account = sp.get("account");
  const accounts = useLoad(
    () => api.get<Array<{ id: string; name: string }>>("/aws/accounts"),
    [],
  );
  const acc = account ?? accounts.data?.[0]?.id ?? null;
  const d = useLoad(
    () =>
      acc
        ? api.get<CC>(`/aws/command-center?accountId=${acc}&hours=168`)
        : Promise.resolve(null),
    [acc],
  );
  const q = d.data?.queue.find((x) => x.id === decodeURIComponent(id ?? ""));
  return (
    <>
      <Topbar
        crumbs={["AWS Operations", "Investigation", q?.title ?? ""]}
        tabs={AWS_TABS}
      />
      <ErrorNote error={d.error ?? accounts.error} />
      {!d.data && !d.error && <Loading />}
      {d.data && !q && (
        <div className="inv">
          <h1>This problem is no longer open</h1>
          <p className="ox-muted">
            OpsX doesn't see it in the latest read: it was fixed, or the
            resource changed. Its history is in the Activity Log.
          </p>
          <Link to="/aws">Back to the Command Center</Link>
        </div>
      )}
      {q && (
        <Investigation q={q} account={d.data!.account} onRecheck={d.reload} />
      )}
    </>
  );
}

function Investigation({
  q,
  account,
  onRecheck,
}: {
  q: Item;
  account: { id: string; name: string };
  onRecheck: () => void;
}) {
  const [cw, cwhy] = CERT[q.certainty] ?? [q.certainty, ""];
  const bySource = new Map<string, string[]>();
  for (const e of q.evidence)
    bySource.set(e.source, [...(bySource.get(e.source) ?? []), e.detail]);
  return (
    <div className="inv">
      <nav className="inv-steps" aria-label="Investigation steps">
        {[
          ["finding", "Finding"],
          ["impact", "Impact"],
          ["evidence", "Evidence"],
          ["act", "Act"],
          ["verify", "Verify"],
        ].map(([k, l], i) => (
          <a key={k} href={`#inv-${k}`}>
            <span>{i + 1}</span>
            {l}
          </a>
        ))}
      </nav>

      <section id="inv-finding" className={`inv-head t-${q.tone}`}>
        <p className="sr-flags">
          <span className={`sr-flag t-${q.tone}`}>Severity: {SEV[q.tone]}</span>
          <span className="sr-flag is-quiet">{cw}</span>
          <span className="ox-muted">
            {account.name} · source: {q.source}
          </span>
        </p>
        <h1>{q.title}</h1>
        <p className="sr-why">{q.why}</p>
      </section>

      <div className="inv-grid">
        <div className="inv-main">
          <section id="inv-impact" className="inv-sec">
            <h2>Impact</h2>
            {q.path && q.path.instances.length > 0 && (
              <PathDiagram path={q.path} max={12} />
            )}
            {q.affected.length > 0 && (
              <>
                <h3>Affected ({q.affected.length})</h3>
                <ul className="inv-list">
                  {q.affected.map((a, i) => (
                    <li key={i}>
                      {a.row ? (
                        <Link to={`/aws/resource/${a.row}`}>{a.name}</Link>
                      ) : (
                        a.name
                      )}
                      <span className="ox-muted">{a.detail}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {q.causes.length > 0 && (
              <>
                <h3>
                  {q.kind === "exposure"
                    ? "Caused by"
                    : q.kind === "visibility"
                      ? "Refused checks"
                      : "Details"}{" "}
                  ({q.causes.length})
                </h3>
                <ul className="inv-list">
                  {q.causes.map((c, i) => (
                    <li key={i}>
                      {c.row ? (
                        <Link to={`/aws/resource/${c.row}`}>{c.name}</Link>
                      ) : (
                        <b>{c.name}</b>
                      )}
                      <span
                        className={
                          /SCP|explicit|boundary|session/i.test(c.detail ?? "")
                            ? "ws-blocked"
                            : "ox-muted"
                        }
                      >
                        {c.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section id="inv-evidence" className="inv-sec">
            <h2>Evidence</h2>
            <div className="inv-proof">
              <div>
                <h3>What AWS proves</h3>
                {bySource.size ? (
                  <ul className="inv-facts">
                    {[...bySource.entries()].map(([src, ds]) => (
                      <li key={src}>
                        <b>
                          {ds.length} record{ds.length === 1 ? "" : "s"} from{" "}
                          {src}
                        </b>
                        <span className="ox-muted">
                          {ds[0]}
                          {ds.length > 1
                            ? ` (+${ds.length - 1} more below)`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="ox-muted">{q.source}.</p>
                )}
              </div>
              <div>
                <h3>What OpsX can't confirm</h3>
                <p>{cwhy}</p>
                {q.limits && <p className="ox-muted">{q.limits}</p>}
              </div>
            </div>
            {q.evidence.length > 0 && (
              <Fold
                label={`All ${q.evidence.length} evidence records, as read`}
              >
                <ul className="ox-evidence">
                  {q.evidence.map((e, i) => (
                    <li key={i}>
                      <code>{e.source}</code> {e.detail}
                    </li>
                  ))}
                </ul>
              </Fold>
            )}
          </section>
        </div>

        <aside className="inv-side">
          <section id="inv-act" className="inv-sec">
            <h2>Act</h2>
            {q.next?.length ? (
              <NextSteps steps={q.next} />
            ) : q.action ? (
              <Link className="btn btn-primary" to={q.action.link}>
                {q.action.label}
              </Link>
            ) : (
              <p className="ox-muted">No operation OpsX can run for this.</p>
            )}
            <p className="ox-muted ox-small">
              Every step opens a preview first: current state, impact, approval.
              The read-only role never changes anything; changes run with the
              operator role.
            </p>
          </section>
          <section id="inv-verify" className="inv-sec">
            <h2>Verify</h2>
            <p>{q.verify}</p>
            <button type="button" className="btn btn-sm" onClick={onRecheck}>
              Re-check with the latest read
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}

// Security › Investigations: the security-related problems, one per cause, each opening its investigation.
export function SecurityInvestigations({ account }: { account: string }) {
  const d = useLoad(
    () => api.get<CC>(`/aws/command-center?accountId=${account}&hours=168`),
    [account],
  );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return <Loading />;
  const items = (d.data.queue ?? []).filter((q) =>
    ["exposure", "finding", "visibility", "hygiene"].includes(q.kind),
  );
  if (!items.length)
    return (
      <p className="ox-muted">No open security problem in what OpsX can see.</p>
    );
  return (
    <ul className="inv-index">
      {items.map((q) => (
        <li key={q.id} className={`t-${q.tone}`}>
          <Link
            to={`/aws/investigate/${encodeURIComponent(q.id)}?account=${account}`}
          >
            <b>{q.title}</b>
            <span className="ox-muted">{q.why}</span>
          </Link>
          <span className="inv-index-meta">
            <span className="sr-flag is-quiet">
              {(CERT[q.certainty] ?? [q.certainty])[0]}
            </span>
            {q.affected.length > 0 && (
              <span className="ox-muted ox-small">
                {q.affected.length} affected
              </span>
            )}
            <span className="ox-chips">
              {q.affected.slice(0, 3).map((a, i) => (
                <Chip key={i} to={a.row ? `/aws/resource/${a.row}` : null}>
                  {a.name}
                </Chip>
              ))}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
