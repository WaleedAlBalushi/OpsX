import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { FileCheck2 } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useScope } from "../scope";
import { usePortfolio } from "../portfolio";
import {
  Bars,
  KpiCard,
  Section,
  Segmented,
  Topbar,
  type BarPoint,
} from "../kit";
import { Doc, downloadCsv } from "./Reports";
import { TELEMETRY_TABS } from "./Telemetry";

// Telemetry · Delivery check. Primary question: "Did we receive this source's logs between T1 and T2, and what proves
// it?" Owner APIs: GET /api/delivery/sources, POST /api/delivery, GET /api/delivery, GET /api/delivery/:id.
// Read-only searches on the customer's own Splunk; every answer is stored as proof with a SHA-256 fingerprint.

type Kind = "index" | "host" | "sourcetype";
interface Result {
  request: {
    customer: string;
    kind: Kind;
    subject: string;
    from: string;
    to: string;
    timeZone: string;
  };
  server: string;
  queries: string[];
  ranAt: string;
  ranBy: string;
  verdict: string;
  events: number;
  firstEvent: string | null;
  lastEvent: string | null;
  stepMinutes: number;
  buckets: Array<{ start: string; count: number; arrived?: string | null }>;
  // Two times: what Splunk received (indexed) in the window, and events of the window that arrived after it ended.
  received?: number | null;
  arrivedAfter?: number | null;
  countsError?: string | null;
  late?: Array<{
    from: string;
    to: string;
    maxDelayMinutes: number;
    arrivedBy: string;
  }>;
  gaps: Array<{ from: string; to: string; minutes: number }>;
  gapMinutes: number;
  minGapMinutes: number;
  notKeptBefore: string | null;
  delay:
    | { sample: number; p50: number | null; p95: number | null }
    | { error: string };
  opsx: {
    results: Array<{ condition: string; n: number }>;
    issues: Array<{
      id: string;
      title: string;
      condition: string;
      opened_at: string;
      closed_at: string | null;
    }>;
  };
}
interface Proof {
  id: string;
  number: number;
  fingerprint: string;
  intact: boolean;
  // Ed25519 signature over `payload` (the exact bytes fingerprinted), key derived outside the database.
  payload?: string;
  signature?: string | null;
  key_id?: string | null;
  signatureValid?: boolean | null;
  result: Result;
}

// A signed proof as one file a customer or auditor can verify without OpsX (instructions inside).
async function downloadSigned(p: Proof) {
  const key = await api.get<{ pem: string; keyId: string }>(
    "/delivery/public-key",
  );
  const bundle = {
    proof: `DC-${String(p.number).padStart(4, "0")}`,
    payload: p.payload,
    sha256: p.fingerprint,
    signature: p.signature,
    signatureAlgorithm: "Ed25519",
    keyId: p.key_id,
    publicKey: key.pem,
    howToVerify: [
      "Save `payload` exactly (no newline at the end) as payload.json, `publicKey` as opsx-proof.pem,",
      "and the base64-decoded `signature` as proof.sig (e.g. base64 -d > proof.sig). Then, with OpenSSL 3:",
      "openssl pkeyutl -verify -pubin -inkey opsx-proof.pem -rawin -in payload.json -sigfile proof.sig",
      "It prints 'Signature Verified Successfully' only if nothing in the payload was changed.",
    ],
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }),
  );
  a.download = `${bundle.proof}-signed.json`;
  a.click();
}

const KIND_LABEL: Record<Kind, string> = {
  index: "Index",
  host: "Host",
  sourcetype: "Log type",
};
const ref = (n: number) => `DC-${String(n).padStart(4, "0")}`;

// datetime-local values are the customer's local time; the API takes UTC.
function partsIn(ms: number, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(ms);
  const g = (k: string) => p.find((x) => x.type === k)!.value;
  return {
    y: g("year"),
    m: g("month"),
    d: g("day"),
    h: g("hour"),
    mi: g("minute"),
  };
}
const toLocalInput = (ms: number, tz: string) => {
  const p = partsIn(ms, tz);
  return `${p.y}-${p.m}-${p.d}T${p.h}:${p.mi}`;
};
function fromLocalInput(local: string, tz: string): string {
  const [d, t] = local.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, day, h, mi);
  const offset = (ms: number) => {
    const p = partsIn(ms, tz);
    return Date.UTC(+p.y, +p.m - 1, +p.d, +p.h, +p.mi) - ms;
  };
  const guess = wall - offset(wall);
  return new Date(wall - offset(guess)).toISOString();
}
const local = (iso: string | null, tz: string) =>
  iso
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso))
    : "—";

function ProofView({ p }: { p: Proof }) {
  const r = p.result;
  const tz = r.request.timeZone;
  const step = r.stepMinutes * 60_000;
  const from = Date.parse(r.request.from);
  const to = Date.parse(r.request.to);
  const counts = new Map(
    r.buckets.map((b) => [
      Math.floor(Date.parse(b.start) / step) * step,
      b.count,
    ]),
  );
  const inGap = (t: number) =>
    r.gaps.some((g) => t >= Date.parse(g.from) && t < Date.parse(g.to));
  const late = r.late ?? [];
  const lateAt = (t: number) =>
    late.find((l) => t >= Date.parse(l.from) && t < Date.parse(l.to));
  const kept = r.notKeptBefore ? Date.parse(r.notKeptBefore) : null;
  // At most 96 bars: each bar sums its buckets; a bar touching a gap is marked, a bar the index no longer keeps is a gap.
  const all: number[] = [];
  for (let t = Math.floor(from / step) * step; t < to; t += step) all.push(t);
  const per = Math.max(1, Math.ceil(all.length / 96));
  const points: BarPoint[] = [];
  for (let i = 0; i < all.length; i += per) {
    const slice = all.slice(i, i + per);
    const unknown = kept !== null && slice.every((t) => t < kept);
    const sum = slice.reduce((n, t) => n + (counts.get(t) ?? 0), 0);
    const gap = slice.some(inGap);
    const lateHere = slice.map(lateAt).find(Boolean);
    points.push({
      label: `${local(new Date(slice[0]).toISOString(), tz)} – ${local(new Date(slice.at(-1)! + step).toISOString(), tz)}`,
      value: unknown ? null : sum,
      tone: unknown ? undefined : gap ? "bad" : lateHere ? "warn" : "info",
      tip: unknown
        ? "no longer kept by the index"
        : gap
          ? "missing: no data even now"
          : lateHere
            ? `arrived late: up to ${lateHere.maxDelayMinutes} min after the event`
            : undefined,
    });
  }
  const delay = "error" in r.delay ? null : r.delay;
  return (
    <Doc
      kicker={`DELIVERY PROOF · ${ref(p.number)}`}
      title={`${KIND_LABEL[r.request.kind]} ${r.request.subject} · ${r.request.customer}`}
      sub={`${local(r.request.from, tz)} → ${local(r.request.to, tz)} (${tz}) · ${r.server}`}
      csv={() => downloadCsv(`delivery-${ref(p.number)}.csv`, r.buckets)}
      footer="Every number comes from read-only searches on the customer's own Splunk, shown above. Time the index no longer keeps is reported as not verifiable, never as zero."
    >
      <p style={{ fontSize: 16 }}>
        <strong>{r.verdict}</strong>
      </p>
      <div className="grid-kpi">
        <KpiCard
          label="Happened in the window"
          value={r.events.toLocaleString("en-US")}
          tone={r.events ? "ok" : "bad"}
          note={`by event time · first ${local(r.firstEvent, tz)}, last ${local(r.lastEvent, tz)}`}
        />
        <KpiCard
          label="Received in the window"
          value={
            r.received === undefined || r.received === null
              ? "—"
              : r.received.toLocaleString("en-US")
          }
          note={
            r.countsError
              ? `could not be read: ${r.countsError}`
              : "by the time Splunk indexed them"
          }
        />
        <KpiCard
          label="Arrived late"
          value={
            late.length
              ? `${late.length} period(s) · up to ${Math.max(...late.map((l) => l.maxDelayMinutes))} min`
              : "none"
          }
          tone={late.length ? "warn" : "ok"}
          note={
            r.arrivedAfter
              ? `${r.arrivedAfter.toLocaleString("en-US")} events arrived after the window ended`
              : `later than ${r.minGapMinutes} min (its usual rhythm)`
          }
        />
        <KpiCard
          label="Missing (no data even now)"
          value={
            r.gaps.length ? `${r.gaps.length} · ${r.gapMinutes} min` : "none"
          }
          tone={r.gaps.length ? "bad" : "ok"}
          note={`gaps longer than ${r.minGapMinutes} min`}
        />
        <KpiCard
          label="Indexing delay"
          value={
            delay?.p95 !== null && delay?.p95 !== undefined
              ? `${Math.round(delay.p95)} s`
              : "—"
          }
          note={
            delay ? `95% of ${delay.sample} newest events` : "could not be read"
          }
        />
      </div>
      <h3 className="small">
        Events per {r.stepMinutes === 1 ? "minute" : `${r.stepMinutes} min`}{" "}
        (grouped to fit)
      </h3>
      <Bars
        points={points}
        unit="events"
        height={140}
        ariaLabel="Events received per time bucket"
        axis={[local(r.request.from, tz), local(r.request.to, tz)]}
      />
      <span className="muted small">
        Red = missing (no data even now) · amber = arrived late · hatched =
        older than the index keeps (not verifiable, not zero)
      </span>
      {late.length > 0 && (
        <>
          <h3 className="small">
            Arrived late — the data exists, but detections were blind until it
            arrived
          </h3>
          {late.slice(0, 20).map((l) => (
            <span key={l.from} className="small">
              • {local(l.from, tz)} → {local(l.to, tz)} · up to{" "}
              {l.maxDelayMinutes} min late · all in by {local(l.arrivedBy, tz)}
            </span>
          ))}
        </>
      )}
      {r.gaps.length > 0 && (
        <>
          <h3 className="small">
            Missing — gaps longer than its usual rhythm, still without data
          </h3>
          {r.gaps.slice(0, 20).map((g) => (
            <span key={g.from} className="small">
              • {local(g.from, tz)} → {local(g.to, tz)} · {g.minutes} min
              without events
            </span>
          ))}
          {r.gaps.length > 20 && (
            <span className="muted small">
              +{r.gaps.length - 20} more (in the CSV)
            </span>
          )}
        </>
      )}
      <h3 className="small">What OpsX recorded at the time</h3>
      <span className="small">
        {r.opsx.results.length
          ? `Checks: ${r.opsx.results.map((x) => `${x.n} ${x.condition}`).join(" · ")}`
          : "No OpsX check of this source in the window."}
      </span>
      {r.opsx.issues.map((i) => (
        <span key={i.id} className="small">
          • <Link to={`/issues/${i.id}`}>{i.title}</Link> · {i.condition} ·{" "}
          {local(i.opened_at, tz)} →{" "}
          {i.closed_at ? local(i.closed_at, tz) : "still open"}
        </span>
      ))}
      <h3 className="small">Proof</h3>
      <span className="small">
        Splunk server <strong>{r.server}</strong> · run {when(r.ranAt)} by{" "}
        {r.ranBy}
      </span>
      {r.queries.map((q) => (
        <code
          key={q}
          className="mono small"
          style={{ overflowWrap: "anywhere" }}
        >
          {q}
        </code>
      ))}
      <span className="small">
        SHA-256 fingerprint:{" "}
        <span className="mono" style={{ overflowWrap: "anywhere" }}>
          {p.fingerprint}
        </span>{" "}
        <span className={p.intact ? "tone-ok" : "tone-bad"}>
          {p.intact
            ? "· intact (matches the stored answer)"
            : "· CHANGED since it was stored"}
        </span>
      </span>
      <span className="small">
        Digital signature:{" "}
        {p.signature ? (
          <>
            Ed25519, key <span className="mono">{p.key_id}</span>{" "}
            <span className={p.signatureValid ? "tone-ok" : "tone-bad"}>
              {p.signatureValid
                ? "· valid (signed by this OpsX; the key is not in the database)"
                : "· NOT VALID — the proof or its fingerprint was changed"}
            </span>
          </>
        ) : (
          <span className="muted">
            not signed (created before signing existed)
          </span>
        )}
      </span>
      {p.signature && (
        <span className="no-print">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => downloadSigned(p)}
          >
            Download signed proof (.json)
          </button>{" "}
          <span className="muted small">
            for a customer or auditor to verify with OpenSSL
          </span>
        </span>
      )}
    </Doc>
  );
}

export function Delivery() {
  const role = useAuth().me?.user.role;
  const canRun = role === "admin" || role === "soc_lead" || role === "engineer";
  const { scope } = useScope();
  const customers = usePortfolio().rows ?? [];
  const [customerId, setCustomerId] = useState<string>(scope ?? "");
  useEffect(() => {
    if (scope) setCustomerId(scope);
  }, [scope]);
  const sources = useLoad(
    () =>
      customerId
        ? api.get<{
            customer: { name: string; timezone: string };
            sources: Array<{ kind: Kind; subject: string; connection: string }>;
          }>(`/delivery/sources?customerId=${customerId}`)
        : Promise.resolve(null),
    [customerId],
  );
  const recent = useLoad(
    () =>
      api.get<
        Array<{
          id: string;
          number: number;
          kind: Kind;
          subject: string;
          verdict: string;
          created_at: string;
          created_by: string | null;
          customer_name: string;
        }>
      >(`/delivery${customerId ? `?customerId=${customerId}` : ""}`),
    [customerId],
  );
  const tz = sources.data?.customer.timezone ?? "UTC";
  const [kind, setKind] = useState<Kind>("host");
  const [subject, setSubject] = useState("");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => {
    const now = Date.now();
    setRange({
      from: toLocalInput(now - 4 * 3_600_000, tz),
      to: toLocalInput(now, tz),
    });
  }, [tz]);
  const [proof, setProof] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const list = (sources.data?.sources ?? []).filter((s) => s.kind === kind);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!range) return;
    setBusy(true);
    setError(null);
    try {
      setProof(
        await api.post<Proof>("/delivery", {
          customerId,
          kind,
          subject,
          from: fromLocalInput(range.from, tz),
          to: fromLocalInput(range.to, tz),
        }),
      );
      recent.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const open = async (id: string) => {
    setError(null);
    try {
      setProof(await api.get<Proof>(`/delivery/${id}`));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <>
      <Topbar crumbs={["Telemetry", "Delivery check"]} tabs={TELEMETRY_TABS} />
      <PageHead
        title="Delivery check"
        sub="Did we receive a source's logs in a time window? Answered from the customer's Splunk, with proof to hand over."
      />
      <Section
        title="What to check"
        sub={`Times are the customer's (${tz}). A check covers at most 31 days. Read-only; every check is kept and audited.`}
      >
        <form className="stack" onSubmit={run}>
          <div className="form">
            {!scope && (
              <label className="field">
                Customer
                <select
                  value={customerId}
                  onChange={(e) => {
                    setCustomerId(e.target.value);
                    setSubject("");
                  }}
                  required
                >
                  <option value="">Choose…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="field">
              Source type
              <Segmented
                label="Source type"
                value={kind}
                onChange={(k) => {
                  setKind(k);
                  setSubject("");
                }}
                options={(["host", "sourcetype", "index"] as Kind[]).map(
                  (k) => ({
                    key: k,
                    label: KIND_LABEL[k],
                    count: (sources.data?.sources ?? []).filter(
                      (s) => s.kind === k,
                    ).length,
                  }),
                )}
              />
            </div>
            <label className="field">
              Source
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
                disabled={!list.length}
              >
                <option value="">
                  {customerId
                    ? list.length
                      ? "Choose…"
                      : "None reported yet"
                    : "Choose a customer first"}
                </option>
                {list.map((s) => (
                  <option key={s.subject} value={s.subject}>
                    {s.subject} · {s.connection}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              From
              <input
                type="datetime-local"
                value={range?.from ?? ""}
                onChange={(e) =>
                  setRange((r) => r && { ...r, from: e.target.value })
                }
                required
              />
            </label>
            <label className="field">
              To
              <input
                type="datetime-local"
                value={range?.to ?? ""}
                onChange={(e) =>
                  setRange((r) => r && { ...r, to: e.target.value })
                }
                required
              />
            </label>
          </div>
          <ErrorNote error={sources.error ?? error} />
          <div>
            {canRun ? (
              <button
                className="btn btn-primary"
                disabled={busy || !subject || !customerId}
              >
                {busy ? "Searching the customer's Splunk…" : "Check delivery"}
              </button>
            ) : (
              <span className="muted small">
                An engineer, SOC lead or admin runs delivery checks.
              </span>
            )}
          </div>
        </form>
      </Section>
      {proof && <ProofView p={proof} />}
      <Section
        title="Recent checks"
        sub="Every answer is kept as proof; open one to see it again and re-check its fingerprint."
      >
        {!recent.data && !recent.error && <Loading />}
        <ErrorNote error={recent.error} />
        {recent.data?.length === 0 && (
          <Empty icon={<FileCheck2 size={22} />} title="No delivery checks yet">
            Choose a source and a time window above.
          </Empty>
        )}
        {recent.data?.map((d) => (
          <div key={d.id} className="qrow">
            <span className="what">
              <button
                type="button"
                className="linkbtn"
                onClick={() => open(d.id)}
              >
                {ref(d.number)} · {KIND_LABEL[d.kind]} {d.subject}
              </button>
              <span className="muted small">
                {d.customer_name} · {when(d.created_at)} · {d.created_by ?? "—"}{" "}
                — {d.verdict}
              </span>
            </span>
          </div>
        ))}
      </Section>
    </>
  );
}
