// Configuration changed in Splunk itself, not through OpsX. Splunk 9 and newer writes every .conf change to its
// _configtracker index: which file, which setting, old and new value. It doesn't say who, so OpsX doesn't either.
import { createHash } from "node:crypto";
import { redact } from "../change-recorder";
import type { Result } from "./http";
import { parseResults, search, type SplunkTarget } from "./splunk";
import { loadSplunkTarget } from "../assurance/discovery";
import { skipReason } from "../assurance/runner";
import { query } from "../db";

/** Files Splunk rewrites by itself, or that hold one person's view settings: not somebody changing the platform. */
const OWN_FILES = /\/(learned|user-prefs|splunk_instrumentation|splunk_monitoring_console\/local\/.*assets)\b|\/metadata\/|\/(migration|ui-prefs|ui-tour|user-prefs|viewstates|telemetry)\.conf$/;
const SPL = `search index=_configtracker sourcetype=splunk_configuration_change | table _time _raw | head 500`;

export interface SplunkChange {
  at: string;
  path: string;
  action: string;
  stanza: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  fingerprint: string;
}

/** One change per stanza of one event; null for a file Splunk writes by itself or an event of another shape. Pure. */
export function parseChange(raw: string): SplunkChange[] {
  let e: { datetime?: string; data?: { path?: string; action?: string; modtime?: string; epoch_time?: string; changes?: Array<{ stanza?: string; properties?: Array<{ name?: string; new_value?: string; old_value?: string }> }> } };
  try {
    e = JSON.parse(raw) as typeof e;
  } catch {
    return [];
  }
  const d = e.data;
  if (!d?.path || OWN_FILES.test(d.path)) return [];
  const at = d.epoch_time ? new Date(Number(d.epoch_time) * 1000) : new Date(e.datetime ?? NaN);
  if (Number.isNaN(at.getTime())) return [];
  const list = d.changes?.length ? d.changes : [{}];
  return list.map((c) => {
    const values = (k: "old_value" | "new_value") => {
      const o = Object.fromEntries((c.properties ?? []).filter((p) => p.name && p[k] !== undefined && p[k] !== "").map((p) => [p.name!, p[k]!]));
      return Object.keys(o).length ? (redact(o) as Record<string, unknown>) : null;
    };
    const x = { at: at.toISOString(), path: d.path!.slice(0, 400), action: (d.action ?? "update").slice(0, 40), stanza: c.stanza?.slice(0, 200) ?? null, before: values("old_value"), after: values("new_value") };
    return { ...x, fingerprint: createHash("sha256").update(JSON.stringify([x.at, x.path, x.stanza, raw.length, x.before, x.after])).digest("hex").slice(0, 32) };
  });
}

async function read(t: SplunkTarget): Promise<Result<SplunkChange[]>> {
  const r = await search(t, SPL, "-30m", "now");
  if (!r.ok) return r;
  return { ok: true, value: (parseResults(r.value) ?? []).flatMap((x) => (typeof x._raw === "string" ? parseChange(x._raw) : [])) };
}

/** Every Splunk OpsX reads, the last 30 minutes, every 10. A Splunk that can't be read is skipped; Activity › visibility says what OpsX can't see. */
export async function collectSplunkChanges(): Promise<number> {
  let n = 0;
  for (const c of await query<{ id: string }>("SELECT id FROM connections WHERE kind = 'splunk' AND status IN ('ok', 'partial')")) {
    if (skipReason(c.id)) continue;
    const t = await loadSplunkTarget(c.id);
    if (!t) continue;
    const r = await read(t.target);
    if (!r.ok) continue;
    for (const x of r.value) {
      const done = await query(
        `INSERT INTO splunk_changes (connection_id, at, path, action, stanza, before, after, fingerprint) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT DO NOTHING RETURNING id`,
        [c.id, x.at, x.path, x.action, x.stanza, x.before && JSON.stringify(x.before), x.after && JSON.stringify(x.after), x.fingerprint],
      );
      n += done.length;
    }
  }
  return n;
}
