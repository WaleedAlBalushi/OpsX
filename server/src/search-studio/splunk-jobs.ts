import { requestJson, type Result } from "../connectors/http";
import type { SplunkTarget } from "../connectors/splunk";
import { parseMacros, type MacroDef } from "./studio";

// Splunk REST calls for Search Studio (ADR-0012, endpoints verified against the Splunk 9.4 REST reference).
// All with the connection's read-only token except the macro writes, which only the operator makes (splunk-macro.ts).
// Writes and job creation never retry: a retry after a timeout could run the same search or change twice.

const NO_RETRY = { connectMs: 5000, readMs: 20_000, retries: 0 };
const READ = { connectMs: 5000, readMs: 20_000, retries: 1 };
const enc = encodeURIComponent;

export async function readMacros(t: SplunkTarget): Promise<Result<MacroDef[]>> {
  const r = await requestJson(t, "/servicesNS/-/-/configs/conf-macros?output_mode=json&count=0", { bearer: t.token ?? undefined, limits: READ });
  if (!r.ok) return r;
  const m = parseMacros(r.value);
  return m ? { ok: true, value: m } : { ok: false, kind: "bad_response", detail: "Unexpected answer from configs/conf-macros." };
}

/** One macro stanza in its own namespace, or null when it doesn't exist (404). */
export async function readMacro(t: SplunkTarget, owner: string, app: string, stanza: string): Promise<Result<MacroDef | null>> {
  const r = await requestJson(t, `/servicesNS/${enc(owner)}/${enc(app)}/configs/conf-macros/${enc(stanza)}?output_mode=json`, {
    bearer: t.token ?? undefined,
    limits: READ,
  });
  if (!r.ok) return r.detail.startsWith("HTTP 404") ? { ok: true, value: null } : r;
  const m = parseMacros(r.value);
  if (!m) return { ok: false, kind: "bad_response", detail: "Unexpected answer from configs/conf-macros." };
  return { ok: true, value: m.find((x) => x.stanza === stanza) ?? null };
}

export interface JobStatus {
  state: string;
  done: boolean;
  failed: boolean;
  resultCount: number | null;
  runSeconds: number | null;
  messages: string[];
}

/** Starts an asynchronous search job (exec_mode=normal); Splunk enforces max_time and max_count itself. */
export async function createJob(t: SplunkTarget, spl: string, earliest: string, latest: string, maxRows: number, maxSeconds: number): Promise<Result<string>> {
  const r = await requestJson(t, "/services/search/jobs", {
    bearer: t.token ?? undefined,
    limits: NO_RETRY,
    form: {
      search: spl,
      exec_mode: "normal",
      earliest_time: earliest,
      latest_time: latest,
      max_count: String(maxRows),
      max_time: String(maxSeconds),
      // Splunk deletes the job's artifacts 5 minutes after it stops.
      timeout: "300",
      output_mode: "json",
    },
  });
  if (!r.ok) return r;
  const sid = (r.value as { sid?: unknown })?.sid;
  return typeof sid === "string" && sid ? { ok: true, value: sid } : { ok: false, kind: "bad_response", detail: "Splunk didn't return a search id." };
}

export function parseJob(body: unknown): JobStatus | null {
  const c = (body as { entry?: Array<{ content?: Record<string, unknown> }> })?.entry?.[0]?.content;
  if (!c) return null;
  const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const msgs = Array.isArray(c.messages)
    ? c.messages.map((m) => (typeof m === "string" ? m : String((m as { text?: unknown })?.text ?? ""))).filter(Boolean)
    : [];
  const yes = (v: unknown) => v === true || v === 1 || v === "1" || v === "true";
  return {
    state: typeof c.dispatchState === "string" ? c.dispatchState : "",
    done: yes(c.isDone),
    failed: yes(c.isFailed),
    resultCount: n(c.resultCount),
    runSeconds: n(c.runDuration),
    messages: msgs.slice(0, 5).map((m) => m.slice(0, 300)),
  };
}

export async function jobStatus(t: SplunkTarget, sid: string): Promise<Result<JobStatus>> {
  const r = await requestJson(t, `/services/search/jobs/${enc(sid)}?output_mode=json`, { bearer: t.token ?? undefined, limits: READ });
  if (!r.ok) return r;
  const s = parseJob(r.value);
  return s ? { ok: true, value: s } : { ok: false, kind: "bad_response", detail: "Unexpected answer from search/jobs." };
}

/** The job's results: the v2 endpoint, or v1 on Splunk older than 9.0.1 (404). */
export async function jobResults(t: SplunkTarget, sid: string, count: number): Promise<Result<{ rows: Array<Record<string, unknown>>; fields: unknown }>> {
  const q = `?output_mode=json&count=${count}`;
  const opts = { bearer: t.token ?? undefined, limits: { connectMs: 5000, readMs: 60_000, retries: 1 } };
  let r = await requestJson(t, `/services/search/v2/jobs/${enc(sid)}/results${q}`, opts);
  if (!r.ok && r.detail.startsWith("HTTP 404")) r = await requestJson(t, `/services/search/jobs/${enc(sid)}/results${q}`, opts);
  if (!r.ok) return r;
  const v = r.value as { results?: unknown; fields?: unknown };
  return Array.isArray(v?.results)
    ? { ok: true, value: { rows: v.results as Array<Record<string, unknown>>, fields: v.fields } }
    : { ok: false, kind: "bad_response", detail: "Unexpected answer from the results endpoint." };
}

/** Stops the job and deletes its results on Splunk (control action=cancel). */
export async function cancelJob(t: SplunkTarget, sid: string): Promise<Result<unknown>> {
  return requestJson(t, `/services/search/jobs/${enc(sid)}/control`, { bearer: t.token ?? undefined, limits: NO_RETRY, form: { action: "cancel", output_mode: "json" } });
}

/** Creates or updates a macro stanza with the macro-change token (operator only). */
export async function writeMacro(
  t: SplunkTarget,
  owner: string,
  app: string,
  stanza: string,
  fields: Record<string, string>,
  create: boolean,
): Promise<Result<unknown>> {
  const path = create ? `/servicesNS/${enc(owner)}/${enc(app)}/configs/conf-macros` : `/servicesNS/${enc(owner)}/${enc(app)}/configs/conf-macros/${enc(stanza)}`;
  return requestJson(t, path, {
    bearer: t.token ?? undefined,
    limits: NO_RETRY,
    form: { ...(create ? { name: stanza } : {}), ...fields, output_mode: "json" },
  });
}
