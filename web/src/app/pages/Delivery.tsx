import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, FileCheck2, Printer, ShieldCheck, ShieldX } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { downloadCsv } from "../../pages/Reports";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BandBars } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock, Section } from "../page";
import { StatusBadge, StatusIcon, type Tone } from "../status";
import { TelemetryFrame } from "./Telemetry";
import { Explain } from "../explain";

// Delivery check (V3). "Did we receive this source's logs between T1 and T2, and what proves it?" Owner APIs:
// GET /api/delivery/sources, POST /api/delivery (engineers and up), GET /api/delivery, GET /api/delivery/:id,
// GET /api/delivery/public-key. Read-only searches on the customer's own Splunk; every answer is stored as proof
// with a SHA-256 fingerprint and an Ed25519 signature. Time the index no longer keeps is "not verifiable", never 0.

type Kind = "index" | "host" | "sourcetype";
interface Result {
  request: { customer: string; kind: Kind; subject: string; from: string; to: string; timeZone: string };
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
  late?: Array<{ from: string; to: string; maxDelayMinutes: number; arrivedBy: string }>;
  gaps: Array<{ from: string; to: string; minutes: number }>;
  gapMinutes: number;
  minGapMinutes: number;
  notKeptBefore: string | null;
  delay: { sample: number; p50: number | null; p95: number | null } | { error: string };
  opsx: {
    results: Array<{ condition: string; n: number }>;
    issues: Array<{ id: string; title: string; condition: string; opened_at: string; closed_at: string | null }>;
  };
}
interface Proof {
  id: string;
  number: number;
  fingerprint: string;
  intact: boolean;
  payload?: string;
  signature?: string | null;
  key_id?: string | null;
  signatureValid?: boolean | null;
  result: Result;
}
interface Recent {
  id: string;
  number: number;
  kind: Kind;
  subject: string;
  verdict: string;
  created_at: string;
  created_by: string | null;
  customer_name: string;
}

const KIND_LABEL: Record<Kind, string> = { index: "Index", host: "Host", sourcetype: "Log type" };
const ref = (n: number) => `DC-${String(n).padStart(4, "0")}`;
const num = (n: number) => n.toLocaleString("en-US");

// A signed proof as one file a customer or auditor can verify without OpsX (instructions inside).
async function downloadSigned(p: Proof) {
  const key = await api.get<{ pem: string; keyId: string }>("/delivery/public-key");
  const bundle = {
    proof: ref(p.number),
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
  a.href = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
  a.download = `${bundle.proof}-signed.json`;
  a.click();
}

// datetime-local values are the customer's local time; the API takes UTC.
function partsIn(ms: number, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(ms);
  const g = (k: string) => p.find((x) => x.type === k)!.value;
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour"), mi: g("minute") };
}
const toLocalInput = (ms: number, tz: string) => {
  const p = partsIn(ms, tz);
  return `${p.y}-${p.m}-${p.d}T${p.h}:${p.mi}`;
};
function fromLocalInput(value: string, tz: string): string {
  const [d, t] = value.split("T");
  const [y, m, day] = d!.split("-").map(Number);
  const [h, mi] = t!.split(":").map(Number);
  const wall = Date.UTC(y!, m! - 1, day!, h!, mi!);
  const offset = (ms: number) => {
    const p = partsIn(ms, tz);
    return Date.UTC(+p.y, +p.m - 1, +p.d, +p.h, +p.mi) - ms;
  };
  const guess = wall - offset(wall);
  return new Date(wall - offset(guess)).toISOString();
}
const local = (iso: string | null, tz: string) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "—";

export function DeliveryPage() {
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
        ? api.get<{ customer: { name: string; timezone: string }; sources: Array<{ kind: Kind; subject: string; connection: string }> }>(`/delivery/sources?customerId=${customerId}`)
        : Promise.resolve(null),
    [customerId],
  );
  const recent = useLoad(() => api.get<Recent[]>(`/delivery${customerId ? `?customerId=${customerId}` : ""}`), [customerId]);
  const tz = sources.data?.customer.timezone ?? "UTC";
  // A source page can open this pre-filled: ?kind=host&subject=web01 (the check itself is still a button press).
  const [params] = useSearchParams();
  const askedKind = params.get("kind");
  const [kind, setKind] = useState<Kind>(askedKind === "index" || askedKind === "sourcetype" ? askedKind : "host");
  const [subject, setSubject] = useState(params.get("subject")?.slice(0, 300) ?? "");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => {
    const now = Date.now();
    setRange({ from: toLocalInput(now - 4 * 3_600_000, tz), to: toLocalInput(now, tz) });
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
      setProof(await api.post<Proof>("/delivery", { customerId, kind, subject, from: fromLocalInput(range.from, tz), to: fromLocalInput(range.to, tz) }));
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
    <TelemetryFrame
      title="Delivery check"
      sub="Did we receive a source's logs in a time window? Answered from the customer's own Splunk, with proof to hand over."
    >
      <div className="print:hidden">
        <Section title="What to check" description={`Times are the customer's (${tz}). A check covers at most 31 days. Read-only; every check is kept and audited.`}>
          <form className="space-y-4" onSubmit={run}>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {!scope && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium text-foreground">Customer</span>
                  <select className="h-9 rounded-md border bg-transparent px-2 text-sm" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setSubject(""); }} required>
                    <option value="">Choose…</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              )}
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">Source type</span>
                <div role="group" aria-label="Source type" className="flex h-9 rounded-md border p-0.5">
                  {(["host", "sourcetype", "index"] as Kind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kind === k}
                      onClick={() => { setKind(k); setSubject(""); }}
                      className={cn("flex-1 rounded px-2 text-xs text-muted-foreground transition-colors duration-(--dur-1) hover:text-foreground", kind === k && "bg-accent text-foreground")}
                    >
                      {KIND_LABEL[k]} <span className="tabular-nums">{(sources.data?.sources ?? []).filter((s) => s.kind === k).length}</span>
                    </button>
                  ))}
                </div>
              </div>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">Source</span>
                <select className="h-9 min-w-0 rounded-md border bg-transparent px-2 text-sm disabled:opacity-60" value={subject} onChange={(e) => setSubject(e.target.value)} required disabled={!list.length}>
                  <option value="">{customerId ? (list.length ? "Choose…" : sources.data ? "None reported yet" : "Reading…") : "Choose a customer first"}</option>
                  {list.map((s) => <option key={s.subject} value={s.subject}>{s.subject} · {s.connection}</option>)}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">From</span>
                <Input type="datetime-local" value={range?.from ?? ""} onChange={(e) => setRange((r) => r && { ...r, from: e.target.value })} required />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">To</span>
                <Input type="datetime-local" value={range?.to ?? ""} onChange={(e) => setRange((r) => r && { ...r, to: e.target.value })} required />
              </label>
            </div>
            <ErrorBlock error={sources.error ?? error} what={sources.error ? "the customer's sources" : "the delivery check"} />
            {canRun ? (
              <Button type="submit" disabled={busy || !subject || !customerId}>
                <FileCheck2 className={cn(busy && "animate-pulse")} />
                {busy ? "Searching the customer's Splunk…" : "Check delivery"}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">An engineer, SOC lead or admin runs delivery checks.</p>
            )}
          </form>
        </Section>
      </div>
      {proof && <ProofView key={proof.id} p={proof} />}
      <div className="print:hidden">
        <Section title="Recent checks" description="Every answer is kept as proof; open one to see it again and re-check its fingerprint." flush>
          <div className="px-5"><ErrorBlock error={recent.error} what="recent checks" /></div>
          {!recent.data && !recent.error && <div className="px-5"><LoadingBlock rows={3} /></div>}
          {recent.data?.length === 0 && <div className="px-5"><EmptyNote title="No delivery checks yet">Choose a source and a time window above.</EmptyNote></div>}
          {!!recent.data?.length && (
            <ul className="divide-y border-t">
              {recent.data.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => open(d.id)}
                    aria-pressed={proof?.id === d.id}
                    className={cn("flex w-full flex-col gap-0.5 px-5 py-2.5 text-left transition-colors hover:bg-accent", proof?.id === d.id && "bg-accent")}
                  >
                    <span className="text-sm font-medium text-foreground">
                      <span className="font-mono">{ref(d.number)}</span> · {KIND_LABEL[d.kind]} {d.subject}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {d.customer_name} · {when(d.created_at)} · {d.created_by ?? "—"} · {d.verdict}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </TelemetryFrame>
  );
}

function ProofView({ p }: { p: Proof }) {
  const r = p.result;
  const tz = r.request.timeZone;
  const step = r.stepMinutes * 60_000;
  const from = Date.parse(r.request.from);
  const to = Date.parse(r.request.to);
  const counts = new Map(r.buckets.map((b) => [Math.floor(Date.parse(b.start) / step) * step, b.count]));
  const inGap = (t: number) => r.gaps.some((g) => t >= Date.parse(g.from) && t < Date.parse(g.to));
  const late = r.late ?? [];
  const lateAt = (t: number) => late.find((l) => t >= Date.parse(l.from) && t < Date.parse(l.to));
  const kept = r.notKeptBefore ? Date.parse(r.notKeptBefore) : null;
  // At most 96 bars: each bar sums its buckets; a bar touching a gap is marked, a bar the index no longer keeps is a gap.
  const all: number[] = [];
  for (let t = Math.floor(from / step) * step; t < to; t += step) all.push(t);
  const per = Math.max(1, Math.ceil(all.length / 96));
  const points: Array<{ key: string; value: number | null; tone: Tone; tip: string }> = [];
  for (let i = 0; i < all.length; i += per) {
    const slice = all.slice(i, i + per);
    const unknown = kept !== null && slice.every((t) => t < kept);
    const sum = slice.reduce((n, t) => n + (counts.get(t) ?? 0), 0);
    const gap = slice.some(inGap);
    const lateHere = slice.map(lateAt).find(Boolean);
    const label = `${local(new Date(slice[0]!).toISOString(), tz)} – ${local(new Date(slice.at(-1)! + step).toISOString(), tz)}`;
    points.push({
      key: String(slice[0]),
      value: unknown ? null : sum,
      tone: unknown ? "unk" : gap ? "bad" : lateHere ? "warn" : "info",
      tip: unknown
        ? `${label}: no longer kept by the index (not verifiable, not zero)`
        : `${label}: ${num(sum)} events${gap ? " · missing, no data even now" : lateHere ? ` · arrived late, up to ${lateHere.maxDelayMinutes} min after the event` : ""}`,
    });
  }
  const delay = "error" in r.delay ? null : r.delay;
  const tone: Tone = r.gaps.length ? "bad" : late.length ? "warn" : r.events > 0 ? "ok" : "unk";
  const figs: Array<{ label: string; value: string; note: string; tone?: Tone }> = [
    { label: "Happened in the window", value: num(r.events), note: "by event time" },
    { label: "Received in the window", value: r.received == null ? "—" : num(r.received), note: r.countsError ? "could not be read" : "by indexing time" },
    {
      label: "Arrived late",
      value: late.length ? `up to ${Math.max(...late.map((l) => l.maxDelayMinutes))} min` : "none",
      note: late.length ? `${late.length} period${late.length > 1 ? "s" : ""}${r.arrivedAfter ? ` · ${num(r.arrivedAfter)} after the window` : ""}` : `later than ${r.minGapMinutes} min counts`,
      tone: late.length ? "warn" : undefined,
    },
    { label: "Missing even now", value: r.gaps.length ? `${r.gapMinutes} min` : "none", note: r.gaps.length ? `${r.gaps.length} gap${r.gaps.length > 1 ? "s" : ""}` : `gaps over ${r.minGapMinutes} min`, tone: r.gaps.length ? "bad" : undefined },
    { label: "Indexing delay", value: delay?.p95 != null ? `${Math.round(delay.p95)} s` : "—", note: delay ? "95th percentile" : "could not be read" },
  ];
  return (
    <Section
      className="v3-fade"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">DELIVERY PROOF · {ref(p.number)}</span>
          <StatusBadge tone={tone} label={r.gaps.length ? "Missing data" : late.length ? "Arrived late" : r.events > 0 ? "Delivered" : "Nothing received"} />
        </span>
      }
      description={`${KIND_LABEL[r.request.kind]} ${r.request.subject} · ${r.request.customer} · ${local(r.request.from, tz)} → ${local(r.request.to, tz)} (${tz}) · ${r.server}`}
      action={
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button size="sm" variant="outline" onClick={() => downloadCsv(`delivery-${ref(p.number)}.csv`, r.buckets)}><Download /> CSV</Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> Print</Button>
          {p.signature && <Button size="sm" variant="outline" onClick={() => downloadSigned(p)} title="For a customer or auditor to verify with OpenSSL"><ShieldCheck /> Signed proof</Button>}
        </div>
      }
    >
      <div className="space-y-5">
        <p className="font-heading text-lg font-medium text-foreground">{r.verdict}</p>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {figs.map((f) => (
            <div key={f.label} className="rounded-lg border px-3 py-2">
              <dt className="text-xs text-muted-foreground">{f.label}</dt>
              <dd className={cn("font-heading text-lg font-medium tabular-nums", f.tone === "bad" ? "text-status-bad" : f.tone === "warn" ? "text-status-warn" : "text-foreground")}>{f.value}</dd>
              <dd className="text-xs text-muted-foreground">{f.note}</dd>
            </div>
          ))}
        </dl>
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Events per {r.stepMinutes === 1 ? "minute" : `${r.stepMinutes} min`}{per > 1 ? ` (grouped by ${per} to fit)` : ""}</h3>
          <BandBars points={points} label="Events received per time bucket" axis={[local(r.request.from, tz), local(r.request.to, tz)]} />
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info" />Received</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-warn" />Arrived late</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-bad" />Missing (no data even now)</span>
            <span>Hatched: older than the index keeps (not verifiable, not zero)</span>
          </p>
        </div>
        {late.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-sm font-medium text-foreground">Arrived late: the data exists, but detections were blind until it arrived</h3>
            <ul className="space-y-1 text-sm">
              {late.slice(0, 20).map((l) => (
                <li key={l.from} className="flex items-start gap-2"><StatusIcon tone="warn" className="mt-0.5" />{local(l.from, tz)} → {local(l.to, tz)} · up to {l.maxDelayMinutes} min late · all in by {local(l.arrivedBy, tz)}</li>
              ))}
            </ul>
          </div>
        )}
        {r.gaps.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-sm font-medium text-foreground">Missing: gaps longer than its usual rhythm, still without data</h3>
            <ul className="space-y-1 text-sm">
              {r.gaps.slice(0, 20).map((g) => (
                <li key={g.from} className="flex items-start gap-2"><StatusIcon tone="bad" className="mt-0.5" />{local(g.from, tz)} → {local(g.to, tz)} · {g.minutes} min without events</li>
              ))}
            </ul>
            {r.gaps.length > 20 && <p className="text-xs text-muted-foreground">+{r.gaps.length - 20} more (in the CSV)</p>}
          </div>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-1.5">
            <h3 className="text-sm font-medium text-foreground">What OpsX recorded at the time</h3>
            <p className="text-sm text-muted-foreground">{r.opsx.results.length ? `Checks: ${r.opsx.results.map((x) => `${x.n} ${x.condition}`).join(" · ")}` : "No OpsX check of this source in the window."}</p>
            <ul className="space-y-1 text-sm">
              {r.opsx.issues.map((i) => (
                <li key={i.id} className="flex items-start gap-2">
                  <StatusIcon tone={i.closed_at ? "ok" : i.condition === "broken" ? "bad" : "warn"} className="mt-0.5" />
                  <span><Link to={`/issues/${i.id}`} className="hover:underline">{i.title}</Link> · {i.condition} · {local(i.opened_at, tz)} → {i.closed_at ? local(i.closed_at, tz) : "still open"}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1.5 text-sm">
            <h3 className="text-sm font-medium text-foreground">Proof</h3>
            <p>Splunk server <strong>{r.server}</strong> · run {when(r.ranAt)} by {r.ranBy}</p>
            <p className="break-all">
              SHA-256 <span className="font-mono text-xs">{p.fingerprint}</span>{" "}
              <span className={p.intact ? "text-status-ok" : "text-status-bad"}>{p.intact ? "· intact (matches the stored answer)" : "· CHANGED since it was stored"}</span>
            </p>
            <p className="flex items-start gap-1.5">
              {p.signature ? (p.signatureValid ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-status-ok" /> : <ShieldX className="mt-0.5 size-4 shrink-0 text-status-bad" />) : null}
              <span>
                Signature:{" "}
                {p.signature ? (
                  <>
                    Ed25519, key <span className="font-mono text-xs">{p.key_id}</span>{" "}
                    <span className={p.signatureValid ? "text-status-ok" : "text-status-bad"}>
                      {p.signatureValid ? "· valid (signed by this OpsX; the key is not in the database)" : "· NOT VALID: the proof or its fingerprint was changed"}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">not signed (created before signing existed)</span>
                )}
              </span>
            </p>
          </div>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">The searches that produced these numbers ({r.queries.length})</summary>
          <div className="mt-2 space-y-2">
            {r.queries.map((q) => <code key={q} className="block rounded-md bg-muted/50 p-2 font-mono text-xs break-all whitespace-pre-wrap">{q}</code>)}
          </div>
        </details>
        <p className="text-xs text-muted-foreground"><Explain>{"Every number comes from read-only searches on the customer's own Splunk, shown above. Time the index no longer keeps is reported as not verifiable, never as zero."}</Explain></p>
      </div>
    </Section>
  );
}
