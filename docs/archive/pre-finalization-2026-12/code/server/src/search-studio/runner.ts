import type { Result } from "../connectors/http";
import type { SplunkTarget } from "../connectors/splunk";
import { checkSpl, hasMacro, normalizeSpl, withSlot, type SplCheck } from "../workflows/spl";
import { cancelJob, createJob, jobResults, jobStatus, readMacros, type JobStatus } from "./splunk-jobs";
import { expandMacros, fieldsOf, fitRows, heavyProblem, LIMITS, StudioError, type MacroDef } from "./studio";

// Runs one search on one Splunk (ADR-0012): expand macros with this Splunk's own definitions → Splunk parser + allow-list
// → role limits → async job → poll → results. Every outcome is written to the run row; "done" only when Splunk said so.

export interface RunRow {
  id: string;
  spl: string;
  earliest: string;
  latest: string;
  max_rows: number;
}
export interface RunPatch {
  state?: "running" | "done" | "failed" | "refused" | "timeout" | "cancelled";
  expanded?: string;
  macros?: unknown;
  warnings?: string[];
  commands?: string[];
  sid?: string;
  result_count?: number | null;
  rows_kept?: number;
  capped?: boolean;
  duration_ms?: number;
  error?: string | null;
  fields?: string[];
  results?: Array<Record<string, unknown>>;
  started?: boolean;
  finished?: boolean;
}
export interface RunnerDeps {
  save(id: string, patch: RunPatch): Promise<void>;
  cancelRequested(id: string): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now(): number;
  signal: AbortSignal;
  // Seams for tests; the real Splunk calls by default.
  macros?(t: SplunkTarget): Promise<Result<MacroDef[]>>;
  check?(t: SplunkTarget, spl: string): Promise<SplCheck>;
  create?(t: SplunkTarget, spl: string, earliest: string, latest: string, maxRows: number, maxSeconds: number): Promise<Result<string>>;
  status?(t: SplunkTarget, sid: string): Promise<Result<JobStatus>>;
  results?(t: SplunkTarget, sid: string, count: number): Promise<Result<{ rows: Array<Record<string, unknown>>; fields: unknown }>>;
  cancel?(t: SplunkTarget, sid: string): Promise<Result<unknown>>;
}

const why = (r: { kind: string; detail: string }) => `Splunk: ${r.kind.replace("_", " ")} — ${r.detail}`;

export async function runOne(row: RunRow, conn: { id: string; target: SplunkTarget }, role: string, d: RunnerDeps): Promise<RunPatch["state"]> {
  const t = conn.target;
  const end = async (patch: RunPatch) => {
    await d.save(row.id, { ...patch, finished: true });
    return patch.state;
  };
  await d.save(row.id, { state: "running", started: true });
  const started = d.now();

  // 1. Macros, expanded with this Splunk's definitions.
  let spl = row.spl;
  let macros: unknown = [];
  let warnings: string[] = [];
  if (hasMacro(spl)) {
    const m = await (d.macros ?? readMacros)(t);
    if (!m.ok) return end({ state: "refused", error: `The search uses macros, but OpsX couldn't read this Splunk's macros. ${why(m)}` });
    try {
      const x = expandMacros(spl, m.value);
      spl = x.spl;
      macros = x.used;
      warnings = x.warnings;
    } catch (e) {
      if (e instanceof StudioError) return end({ state: "refused", error: e.message });
      throw e;
    }
  }
  const expanded = normalizeSpl(spl);
  await d.save(row.id, { expanded, macros, warnings });

  // 2. Splunk parses it; every command at every level must be a read command; role limits on top.
  const check = await (d.check ?? checkSpl)(t, expanded);
  if (!check.ok) return end({ state: "refused", commands: check.commands, error: `Refused (${check.layer}): ${check.reason}` });
  const heavy = heavyProblem(check.commands, role);
  if (heavy) return end({ state: "refused", commands: check.commands, error: heavy });
  await d.save(row.id, { commands: check.commands });

  // 3. The job, in this Splunk's Search Studio slot (separate from workflow and monitoring searches).
  return withSlot(`studio:${conn.id}`, LIMITS.concurrencyPerSplunk, d.signal, async () => {
    const created = await (d.create ?? createJob)(t, expanded, row.earliest, row.latest, row.max_rows, LIMITS.maxSeconds);
    if (!created.ok) return end({ state: "failed", error: why(created), duration_ms: d.now() - started });
    const sid = created.value;
    await d.save(row.id, { sid });
    const cancel = d.cancel ?? cancelJob;
    const deadline = d.now() + (LIMITS.maxSeconds + 30) * 1000;
    let last: JobStatus | null = null;
    let readErrors = 0;
    for (;;) {
      if (await d.cancelRequested(row.id)) {
        const c = await cancel(t, sid);
        return end({ state: "cancelled", error: c.ok ? "Cancelled; Splunk stopped the search." : `Cancelled in OpsX; Splunk didn't confirm stopping it (${why(c)}).`, duration_ms: d.now() - started });
      }
      if (d.now() > deadline) {
        const c = await cancel(t, sid);
        return end({ state: "timeout", result_count: last?.resultCount ?? null, error: `No result within ${LIMITS.maxSeconds} s.${c.ok ? " Splunk stopped the search." : " Splunk didn't confirm stopping it."}`, duration_ms: d.now() - started });
      }
      const s = await (d.status ?? jobStatus)(t, sid);
      if (!s.ok) {
        // A few unreadable polls are tolerated; then the run is failed (the job's own max_time still stops it on Splunk).
        if (++readErrors >= 5) return end({ state: "failed", error: `Lost contact with the job. ${why(s)}`, duration_ms: d.now() - started });
      } else {
        readErrors = 0;
        last = s.value;
        if (s.value.failed) return end({ state: "failed", result_count: s.value.resultCount, error: s.value.messages.join(" ") || `Splunk reports the search failed (${s.value.state}).`, duration_ms: d.now() - started });
        if (s.value.done) break;
      }
      await d.sleep(LIMITS.pollMs);
    }
    const res = await (d.results ?? jobResults)(t, sid, row.max_rows);
    if (!res.ok) return end({ state: "failed", result_count: last?.resultCount ?? null, error: `The search finished but its results couldn't be read. ${why(res)}`, duration_ms: d.now() - started });
    const fit = fitRows(res.value.rows, row.max_rows);
    const total = last?.resultCount ?? res.value.rows.length;
    return end({
      state: "done",
      result_count: total,
      rows_kept: fit.rows.length,
      capped: fit.cut || total > fit.rows.length,
      fields: fieldsOf(fit.rows, res.value.fields),
      results: fit.rows,
      // Splunk's own notes on a finished job (e.g. "truncated") are warnings, not errors.
      warnings: [...warnings, ...(last?.messages ?? []).map((m) => `Splunk: ${m}`)],
      error: null,
      duration_ms: d.now() - started,
    });
  });
}
