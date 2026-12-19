import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Download, FileCheck2, FileText, ShieldCheck, ShieldX } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BandBars, Legend } from "../charts";
import { downloadCsv } from "../export";
import { openReport } from "../report/generate";
import type { Section as DocSection } from "../report/model";
import { useReportFacts } from "../report/source";
import { EmptyNote, ErrorBlock, LoadingBlock, Section, StatStrip } from "../page";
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

const PRESETS: Array<{ label: string; hours: number }> = [
  { label: "Last hour", hours: 1 },
  { label: "4 hours", hours: 4 },
  { label: "24 hours", hours: 24 },
  { label: "7 days", hours: 168 },
];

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
  const [preset, setPreset] = useState<number | null>(4);
  const usePreset = (h: number) => {
    const now = Date.now();
    setPreset(h);
    setRange({ from: toLocalInput(now - h * 3_600_000, tz), to: toLocalInput(now, tz) });
  };
  useEffect(() => usePreset(preset ?? 4), [tz]); // eslint-disable-line react-hooks/exhaustive-deps
  const [proof, setProof] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [recentTerm, setRecentTerm] = useState("");
  const [recentAll, setRecentAll] = useState(false);
  const list = (sources.data?.sources ?? []).filter((s) => s.kind === kind);
  const known = list.some((s) => s.subject === subject);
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
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err);
    }
  };
  const rq = recentTerm.trim().toLowerCase();
  const recentList = (recent.data ?? []).filter((d) => !rq || `${d.subject} ${d.customer_name} ${d.created_by ?? ""} ${ref(d.number)}`.toLowerCase().includes(rq));
  return (
    <TelemetryFrame
      title="Delivery check"
      sub="Did we receive a source's logs in a time window? Answered from the customer's own Splunk, with signed proof to hand over."
    >
      <div>
        <Section title="What to check" description={`Times are the customer's (${tz}). Up to 31 days. Read-only; every check is kept and audited.`}>
          <form className="flex flex-col gap-4" onSubmit={run}>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="mb-2 text-sm font-medium text-foreground">Source</legend>
                {!scope && (
                  <select aria-label="Customer" className="h-9 rounded-md border bg-transparent px-2 text-sm" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setSubject(""); }} required>
                    <option value="">Choose a customer…</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
                <div role="group" aria-label="Source type" className="ox-segs grid! grid-cols-3">
                  {(["host", "sourcetype", "index"] as Kind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kind === k}
                      onClick={() => { setKind(k); setSubject(""); }}
                      className="ox-seg h-auto justify-center px-2 text-xs"
                    >
                      {KIND_LABEL[k]} <span className="tabular-nums text-muted-foreground">{(sources.data?.sources ?? []).filter((s) => s.kind === k).length}</span>
                    </button>
                  ))}
                </div>
                {/* Type to search; the list holds every source the customer's Splunk reported. */}
                <Input
                  aria-label={KIND_LABEL[kind]}
                  list="delivery-sources"
                  placeholder={customerId ? (list.length ? `Type or pick a ${KIND_LABEL[kind].toLowerCase()} (${list.length})` : sources.data ? "None reported yet" : "Reading…") : "Choose a customer first"}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={!customerId || !list.length}
                  required
                />
                <datalist id="delivery-sources">
                  {list.map((s) => <option key={s.subject} value={s.subject}>{s.connection}</option>)}
                </datalist>
                {subject && !known && list.length > 0 && <p className="text-xs text-status-warn">Not in this customer's reported {KIND_LABEL[kind].toLowerCase()}s. The check still runs, and an unknown name finds nothing.</p>}
              </fieldset>
              <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="mb-2 text-sm font-medium text-foreground">Time window</legend>
                <div role="group" aria-label="Quick windows" className="flex flex-wrap gap-1.5">
                  {PRESETS.map((p) => (
                    <button key={p.hours} type="button" aria-pressed={preset === p.hours} onClick={() => usePreset(p.hours)} className="ox-chip">
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    From
                    <Input type="datetime-local" value={range?.from ?? ""} onChange={(e) => { setPreset(null); setRange((r) => r && { ...r, from: e.target.value }); }} required />
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    To
                    <Input type="datetime-local" value={range?.to ?? ""} onChange={(e) => { setPreset(null); setRange((r) => r && { ...r, to: e.target.value }); }} required />
                  </label>
                </div>
              </fieldset>
            </div>
            <ErrorBlock error={sources.error ?? error} what={sources.error ? "the customer's sources" : "the delivery check"} />
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              {canRun ? (
                <Button type="submit" disabled={busy || !subject || !customerId}>
                  <FileCheck2 />
                  {busy ? "Searching the customer's Splunk…" : "Check delivery"}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">An engineer, SOC lead or admin runs delivery checks.</p>
              )}
              {subject && range && <span className="min-w-0 truncate text-sm text-muted-foreground">{KIND_LABEL[kind]} <span className="text-foreground">{subject}</span> · {range.from.replace("T", " ")} → {range.to.replace("T", " ")}</span>}
            </div>
          </form>
        </Section>
      </div>
      {proof && <ProofView key={proof.id} p={proof} />}
      <div>
        <Section
          title="Earlier checks"
          description="Every answer is kept as proof. Open one to see it again and re-check its fingerprint."
          action={(recent.data?.length ?? 0) > 5 ? <Input type="search" aria-label="Search earlier checks" placeholder="Search" className="h-8 w-44" value={recentTerm} onChange={(e) => setRecentTerm(e.target.value)} /> : undefined}
          flush
        >
          <div className="px-5"><ErrorBlock error={recent.error} what="earlier checks" /></div>
          {!recent.data && !recent.error && <div className="px-5"><LoadingBlock rows={3} /></div>}
          {recent.data?.length === 0 && <div className="px-5"><EmptyNote title="No delivery checks yet">Choose a source and a time window above.</EmptyNote></div>}
          {recentList.length > 0 && (
            <ul className="divide-y border-t">
              {(recentAll ? recentList : recentList.slice(0, 8)).map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => open(d.id)}
                    aria-pressed={proof?.id === d.id}
                    className={cn("grid w-full grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-accent", proof?.id === d.id && "bg-accent")}
                  >
                    <span className="font-mono text-xs text-muted-foreground">{ref(d.number)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-foreground" title={d.subject}>{KIND_LABEL[d.kind]} {d.subject}</span>
                      <span className="block truncate text-xs text-muted-foreground" title={d.verdict}>{d.verdict}</span>
                    </span>
                    <span className="text-right text-xs text-muted-foreground">
                      <span className="block">{when(d.created_at)}</span>
                      <span className="block">{d.customer_name} · {d.created_by ?? "—"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {recentList.length > 8 && (
            <div className="border-t px-5 pt-2"><Button size="sm" variant="ghost" className="-ml-2" onClick={() => setRecentAll(!recentAll)}>{recentAll ? "Show fewer" : `Show all ${recentList.length}`}</Button></div>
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
  // The window in minutes, split four ways: what the answer means at a glance.
  const span = Math.max(1, Math.round((to - from) / 60_000));
  const unverifiable = kept !== null ? Math.min(span, Math.max(0, Math.round((kept - from) / 60_000))) : 0;
  const missing = Math.min(span - unverifiable, r.gapMinutes);
  const lateMin = Math.min(span - unverifiable - missing, late.reduce((n, l) => n + Math.max(0, Math.round((Date.parse(l.to) - Date.parse(l.from)) / 60_000)), 0));
  const received = Math.max(0, span - unverifiable - missing - lateMin);
  const delay = "error" in r.delay ? null : r.delay;
  const tone: Tone = r.gaps.length ? "bad" : late.length ? "warn" : r.events > 0 ? "ok" : "unk";
  const word = r.gaps.length ? "Missing data" : late.length ? "Arrived late" : r.events > 0 ? "Delivered" : "Nothing received";
  const pct = (m: number) => `${Math.round((m / span) * 1000) / 10}%`;
  const parts: Array<{ k: string; m: number; cls: string; word: string }> = [
    { k: "r", m: received, cls: "bg-status-ok", word: "Received on time" },
    { k: "l", m: lateMin, cls: "bg-status-warn", word: "Received late" },
    { k: "g", m: missing, cls: "bg-status-bad", word: "Missing even now" },
    { k: "u", m: unverifiable, cls: "bg-status-unknown", word: "Not verifiable (index no longer keeps it)" },
  ];
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => local(new Date(from + f * (to - from)).toISOString(), tz));
  const meta = {
    title: `Delivery proof ${ref(p.number)}`,
    scope: r.request.customer,
    filters: `${KIND_LABEL[r.request.kind]} ${r.request.subject} · ${r.request.from} → ${r.request.to} (UTC) · shown in ${tz}`,
    legend: [`Verdict: ${r.verdict}`, `SHA-256 ${p.fingerprint}${p.signature ? ` · Ed25519 key ${p.key_id}` : ""}`, "count = events by event time in each bucket; a bucket older than the index keeps is not verifiable, never zero."],
  };
  // The proof's own document: the same numbers as on the screen, plus every period and the searches behind them.
  const long = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  const verified = p.intact && (!p.signature || !!p.signatureValid);
  useReportFacts({
    whole: true,
    title: `Delivery proof ${ref(p.number)}`,
    kind: "Delivery proof",
    customer: r.request.customer,
    resource: `${KIND_LABEL[r.request.kind]} ${r.request.subject}`,
    period: `${local(r.request.from, tz)} to ${local(r.request.to, tz)} (${long(span)})`,
    timeZone: tz,
    filters: [`${KIND_LABEL[r.request.kind]}: ${r.request.subject}`],
    summary: { text: r.verdict, s: tone, sub: word },
    proof: [
      verified ? `${ref(p.number)} verified: the stored answer matches its fingerprint${p.signature ? " and its signature is valid" : ""}.` : `${ref(p.number)} FAILED its check: the stored answer was changed. Do not use it as evidence.`,
      `SHA-256 ${p.fingerprint}${p.signature ? `. Ed25519 key ${p.key_id}` : ". Not signed (created before signing existed)"}`,
    ],
    before: () => {
      const sections: DocSection[] = [
        {
          title: "What arrived",
          blocks: [
            { k: "share", label: `The ${long(span)} asked about`, items: parts.map((x, i) => ({ name: x.word, value: x.m, text: long(x.m), s: (["ok", "warn", "bad", "unk"] as const)[i]! })) },
            {
              k: "stats",
              items: [
                { label: "Happened in the window", value: num(r.events), note: "events, by event time" },
                { label: "Received in the window", value: r.received == null ? "Not read" : num(r.received), note: r.countsError ?? "events, by indexing time" },
                { label: "Missing even now", value: r.gaps.length ? `${r.gapMinutes} min` : "None", note: r.gaps.length ? `${r.gaps.length} gap${r.gaps.length > 1 ? "s" : ""}` : `gaps over ${r.minGapMinutes} min count`, ...(r.gaps.length ? { s: "bad" as const } : {}) },
                { label: "Arrived late", value: late.length ? `up to ${Math.max(...late.map((l) => l.maxDelayMinutes))} min` : "None", note: late.length ? `${late.length} period${late.length > 1 ? "s" : ""}` : `later than ${r.minGapMinutes} min counts`, ...(late.length ? { s: "warn" as const } : {}) },
              ],
            },
            { k: "bars", label: `Events per ${per * r.stepMinutes === 1 ? "minute" : `${per * r.stepMinutes} minutes`}`, unit: "events", points: points.map((x) => ({ l: x.tip, v: x.value, s: x.tone })), axis: ticks, legend: [{ name: "Received", s: "info" }, { name: "Arrived late", s: "warn" }, { name: "Missing, no data even now", s: "bad" }, { name: "Not verifiable (not zero)", s: "unk" }] },
          ],
        },
        ...(r.gaps.length ? [{ title: "Missing periods", blocks: [{ k: "table" as const, head: ["From", "To", "Minutes without events"], rows: r.gaps.map((g) => [local(g.from, tz), local(g.to, tz), String(g.minutes)]) }] }] : []),
        ...(late.length ? [{ title: "Late periods", note: "Detections were blind for these events until they arrived.", blocks: [{ k: "table" as const, head: ["From", "To", "Latest delay (min)", "All in by"], rows: late.map((l) => [local(l.from, tz), local(l.to, tz), String(l.maxDelayMinutes), local(l.arrivedBy, tz)]) }] }] : []),
        {
          title: "What OpsX recorded at the time",
          blocks: [
            { k: "text", text: r.opsx.results.length ? `Checks: ${r.opsx.results.map((x) => `${x.n} ${x.condition}`).join(", ")}.` : "No OpsX check of this source in the window." },
            { k: "table", head: ["Alarm", "Condition", "Opened", "Closed"], rows: r.opsx.issues.map((i) => [i.title, { t: i.condition, s: i.condition === "broken" ? ("bad" as const) : ("warn" as const) }, local(i.opened_at, tz), i.closed_at ? local(i.closed_at, tz) : "Still open"]) },
          ],
        },
        {
          title: "How it was measured",
          blocks: [
            { k: "facts", items: [{ label: "First event", value: local(r.firstEvent, tz) }, { label: "Last event", value: local(r.lastEvent, tz) }, { label: "Indexing delay", value: delay?.p95 != null ? `95% within ${Math.round(delay.p95)} s, half within ${delay.p50 != null ? `${Math.round(delay.p50)} s` : "unknown"}` : "Could not be read" }, ...(r.notKeptBefore ? [{ label: "Index keeps data from", value: local(r.notKeptBefore, tz) }] : []), { label: "Measured", value: local(r.ranAt, tz) }] },
            { k: "facts", internal: true, items: [{ label: "Splunk server", value: r.server }, { label: "Run by", value: r.ranBy }] },
            ...r.queries.map((q) => ({ k: "code" as const, text: q })),
          ],
        },
      ];
      return sections;
    },
  });
  return (
    <Section
      className="v3-fade"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">Delivery proof · {ref(p.number)}</span>
          <StatusBadge tone={tone} label={word} />
        </span>
      }
      description={`${KIND_LABEL[r.request.kind]} ${r.request.subject} · ${r.request.customer} · ${local(r.request.from, tz)} → ${local(r.request.to, tz)} (${tz}) · ${r.server}`}
      action={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => downloadCsv(meta, ["Bucket start (UTC)", "Events", "Arrived (UTC)"], r.buckets.map((b) => [b.start, b.count, b.arrived ?? ""]))}><Download /> CSV</Button>
          <Button size="sm" variant="outline" onClick={() => openReport()}><FileText /> Report</Button>
          {p.signature && <Button size="sm" variant="outline" onClick={() => downloadSigned(p)} title="For a customer or auditor to verify with OpenSSL"><ShieldCheck /> Signed proof</Button>}
        </div>
      }
    >
      <div className="space-y-5">
        <div className={cn("flex items-start gap-3 rounded-xl border px-4 py-3", tone === "bad" ? "border-status-bad/40 bg-status-bad/5" : tone === "warn" ? "border-status-warn/40 bg-status-warn/5" : tone === "ok" ? "border-status-ok/40 bg-status-ok/5" : "bg-card")}>
          <StatusIcon tone={tone} className="mt-1 size-5" />
          <div className="min-w-0 space-y-2">
            <p className="font-heading text-lg font-medium text-foreground">{r.verdict}</p>
            <div role="img" aria-label={parts.map((x) => `${x.word}: ${x.m} minutes`).join(", ")} className="flex h-2.5 w-full max-w-2xl overflow-hidden rounded-full bg-muted">
              {parts.map((x) => x.m > 0 && <span key={x.k} className={x.cls} style={{ width: pct(x.m) }} />)}
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {parts.map((x) => (
                <span key={x.k} className="inline-flex items-center gap-1.5"><span className={cn("size-2 rounded-sm", x.cls)} />{x.word} <span className="text-foreground tabular-nums">{x.m >= 60 ? `${Math.floor(x.m / 60)} h ${x.m % 60} min` : `${x.m} min`}</span></span>
              ))}
            </p>
          </div>
        </div>
        <StatStrip
          className="lg:grid-cols-5"
          items={[
            { label: "Happened in the window", value: num(r.events), note: "events, by event time" },
            { label: "Received in the window", value: r.received == null ? "—" : num(r.received), note: r.countsError ? "could not be read" : "events, by indexing time" },
            { label: "Arrived late", value: late.length ? `up to ${Math.max(...late.map((l) => l.maxDelayMinutes))} min` : "none", tone: late.length ? "warn" : undefined, note: late.length ? `${late.length} period${late.length > 1 ? "s" : ""}${r.arrivedAfter ? ` · ${num(r.arrivedAfter)} after the window` : ""}` : `later than ${r.minGapMinutes} min counts` },
            { label: "Missing even now", value: r.gaps.length ? `${r.gapMinutes} min` : "none", tone: r.gaps.length ? "bad" : undefined, note: r.gaps.length ? `${r.gaps.length} gap${r.gaps.length > 1 ? "s" : ""}` : `gaps over ${r.minGapMinutes} min` },
            { label: "Indexing delay", value: delay?.p95 != null ? `${Math.round(delay.p95)} s` : "—", note: delay ? `95th percentile · median ${delay.p50 != null ? `${Math.round(delay.p50)} s` : "—"}` : "could not be read" },
          ]}
        />
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Events per {r.stepMinutes === 1 ? "minute" : `${r.stepMinutes} min`}{per > 1 ? ` (grouped by ${per} to fit)` : ""} <span className="font-normal text-muted-foreground">· {tz}</span></h3>
          <BandBars points={points} height={180} label="Events received per time bucket" />
          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
          <Legend items={[{ name: "Received", tone: "info" }, { name: "Arrived late", tone: "warn" }, { name: "Missing (no data even now)", tone: "bad" }, { name: "Not verifiable (dashed stub, not zero)", tone: "unk" }]} />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {r.gaps.length > 0 && (
            <Evidence title={`Missing · ${r.gaps.length} gap${r.gaps.length > 1 ? "s" : ""}, ${r.gapMinutes} min`} open tone="bad">
              <ul className="space-y-1 text-sm">
                {r.gaps.slice(0, 20).map((g) => <li key={g.from}>{local(g.from, tz)} → {local(g.to, tz)} · {g.minutes} min without events</li>)}
              </ul>
              {r.gaps.length > 20 && <p className="text-xs text-muted-foreground">+{r.gaps.length - 20} more in the CSV</p>}
            </Evidence>
          )}
          {late.length > 0 && (
            <Evidence title={`Arrived late · ${late.length} period${late.length > 1 ? "s" : ""}: detections were blind until it arrived`} open tone="warn">
              <ul className="space-y-1 text-sm">
                {late.slice(0, 20).map((l) => <li key={l.from}>{local(l.from, tz)} → {local(l.to, tz)} · up to {l.maxDelayMinutes} min late · all in by {local(l.arrivedBy, tz)}</li>)}
              </ul>
            </Evidence>
          )}
          <Evidence title={`What OpsX recorded at the time · ${r.opsx.issues.length} alarm${r.opsx.issues.length === 1 ? "" : "s"}`} open={r.opsx.issues.length > 0}>
            <p className="text-sm text-muted-foreground">{r.opsx.results.length ? `Checks: ${r.opsx.results.map((x) => `${x.n} ${x.condition}`).join(" · ")}` : "No OpsX check of this source in the window."}</p>
            <ul className="space-y-1 text-sm">
              {r.opsx.issues.map((i) => (
                <li key={i.id} className="flex items-start gap-2">
                  <StatusIcon tone={i.closed_at ? "ok" : i.condition === "broken" ? "bad" : "warn"} className="mt-0.5" />
                  <span><Link to={`/issues/${i.id}`} className="hover:underline">{i.title}</Link> · {i.condition} · {local(i.opened_at, tz)} → {i.closed_at ? local(i.closed_at, tz) : "still open"}</span>
                </li>
              ))}
            </ul>
          </Evidence>
          <Evidence title={`Proof · ${p.intact && (!p.signature || p.signatureValid) ? "intact and verified" : "CHECK FAILED"}`} tone={p.intact && (!p.signature || p.signatureValid) ? undefined : "bad"} open={!(p.intact && (!p.signature || p.signatureValid))}>
            <div className="space-y-1.5 text-sm">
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
                      <span className={p.signatureValid ? "text-status-ok" : "text-status-bad"}>{p.signatureValid ? "· valid (signed by this OpsX; the key is not in the database)" : "· NOT VALID: the proof or its fingerprint was changed"}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">not signed (created before signing existed)</span>
                  )}
                </span>
              </p>
            </div>
          </Evidence>
        </div>
        <Evidence title={`Searches that produced these numbers (${r.queries.length}, SPL)`}>
          <div className="space-y-2">
            {r.queries.map((q) => <code key={q} className="block rounded-md bg-muted/50 p-2 font-mono text-xs break-all whitespace-pre-wrap">{q}</code>)}
          </div>
        </Evidence>
        <p className="text-xs text-muted-foreground"><Explain>{"Every number comes from read-only searches on the customer's own Splunk. Time the index no longer keeps is reported as not verifiable, never as zero."}</Explain></p>
      </div>
    </Section>
  );
}

/** One block of supporting evidence: closed unless it matters (gaps, late periods, alarms, a failed proof check). */
function Evidence({ title, open, tone, children }: { title: string; open?: boolean; tone?: Tone; children: ReactNode }) {
  return (
    <details open={open} className={cn("group rounded-xl border bg-card px-4 py-2.5", tone === "bad" && "border-status-bad/40", tone === "warn" && "border-status-warn/40")}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 text-muted-foreground transition-transform duration-(--dur-1) group-open:rotate-90" aria-hidden />
        {tone && <StatusIcon tone={tone} />}
        <span className="min-w-0">{title}</span>
      </summary>
      <div className="mt-2 space-y-2 pl-6">{children}</div>
    </details>
  );
}
