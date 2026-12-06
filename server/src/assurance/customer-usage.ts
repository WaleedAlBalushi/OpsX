// Customer allowance (ADR-0025): which Splunk data counts for a customer, and how its parts add up. Pure — no database.
// A dedicated Splunk (connection owned by the customer) counts whole; on a shared Splunk only the indexes a person assigned
// to this customer count. Nothing is guessed, and no data is counted twice.

import { dayStart } from "./checks";

export interface Resource {
  connectionId: string;
  name: string;
  shared: boolean;
  // null = every index of that Splunk.
  indexes: string[] | null;
}

export interface ResourceRow {
  connectionId: string;
  name: string;
  // The certificate Splunk presents: two connections with the same one reach the same Splunk.
  fingerprint: string | null;
  // Set for an index assigned on a shared Splunk; absent for a dedicated Splunk.
  index?: string;
}

export function resourcesOf(dedicated: ResourceRow[], assigned: ResourceRow[]): Resource[] {
  const same = (r: ResourceRow) => r.fingerprint ?? r.connectionId;
  const whole = new Map<string, Resource>();
  for (const r of dedicated)
    if (!whole.has(same(r))) whole.set(same(r), { connectionId: r.connectionId, name: r.name, shared: false, indexes: null });
  const parts = new Map<string, Resource>();
  for (const r of assigned) {
    if (!r.index || whole.has(same(r))) continue; // already counted whole
    const p = parts.get(same(r)) ?? { connectionId: r.connectionId, name: r.name, shared: true, indexes: [] };
    if (!p.indexes!.includes(r.index)) p.indexes!.push(r.index);
    parts.set(same(r), p);
  }
  return [...whole.values(), ...parts.values()];
}

export type Part = { name: string } & ({ mib: number; lastEntry: Date | null } | { error: string });

// Today's total for the customer. One part that can't be read makes the total unknown (a partial sum would look lower than
// it is); the oldest "newest log entry" decides freshness, so one Splunk whose log stopped can't hide behind another.
export function sumParts(parts: Part[]): { mib: number; lastEntry: Date | null } | { error: string } {
  const failed = parts.filter((p): p is Part & { error: string } => "error" in p);
  if (failed.length) return { error: failed.map((p) => `${p.name}: ${p.error}`).join("; ") };
  const ok = parts as Array<{ name: string; mib: number; lastEntry: Date | null }>;
  const entries = ok.map((p) => p.lastEntry);
  return {
    mib: ok.reduce((a, p) => a + p.mib, 0),
    lastEntry: entries.some((e) => e === null) ? null : new Date(Math.min(...entries.map((e) => e!.getTime()))),
  };
}

// Customer-local days from hourly rows: the last `days` days up to today. A day without any licence-log entry is a gap
// (null), never 0.
export function dailyTotals(
  hours: Array<{ start: Date; mib: number }>,
  timeZone: string,
  now: Date,
  days = 30,
): Array<{ day: string; mib: number | null }> {
  const byDay = new Map<string, number>();
  for (const h of hours) {
    const d = dayStart(h.start, timeZone).day;
    byDay.set(d, (byDay.get(d) ?? 0) + h.mib);
  }
  const out: Array<{ day: string; mib: number | null }> = [];
  const today = dayStart(now, timeZone);
  for (let i = days - 1; i >= 0; i--) {
    // Noon of each earlier day, so a DST change never skips or repeats a day.
    const d = dayStart(new Date(today.start.getTime() - i * 86_400_000 + 12 * 3_600_000), timeZone).day;
    if (out.some((x) => x.day === d)) continue;
    out.push({ day: d, mib: byDay.has(d) ? Math.round(byDay.get(d)! * 10000) / 10000 : null });
  }
  return out;
}
