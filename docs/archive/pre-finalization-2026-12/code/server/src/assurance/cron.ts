// How often a cron schedule fires: the longest gap between two runs over one week. Pure — no I/O, tested.
// Standard 5 fields (minute hour day-of-month month day-of-week) with *, */n, a-b, a-b/n and lists. Splunk accepts
// the same form for saved searches. Anything else returns null (OpsX then does not guess an interval).

function field(spec: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return null;
    const step = m[2] ? Number(m[2]) : 1;
    if (step < 1) return null;
    let [a, b] = [min, max];
    if (m[1] !== "*") {
      const [x, y] = m[1].split("-").map(Number);
      a = x;
      b = y ?? (m[2] ? max : x);
    }
    if (a < min || b > max || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

export function cronIntervalMinutes(
  cron: string | null | undefined,
): number | null {
  const parts = (cron ?? "").trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = field(parts[0], 0, 59);
  const hour = field(parts[1], 0, 23);
  const dom = field(parts[2], 1, 31);
  const month = field(parts[3], 1, 12);
  const dow = field(parts[4].replace(/\b7\b/g, "0"), 0, 6);
  if (!minute || !hour || !dom || !month || !dow) return null;
  const domAny = parts[2] === "*";
  const dowAny = parts[4] === "*";
  // A fixed week in a 31-day month (Mon 2026-12-07 … Sun 2026-12-13, UTC): gaps longer than a week are not watched.
  const start = Date.UTC(2026, 11, 7);
  const fires: number[] = [];
  for (let m = 0; m < 7 * 1440; m++) {
    const d = new Date(start + m * 60_000);
    if (!minute.has(d.getUTCMinutes()) || !hour.has(d.getUTCHours())) continue;
    if (!month.has(d.getUTCMonth() + 1)) continue;
    const domOk = dom.has(d.getUTCDate());
    const dowOk = dow.has(d.getUTCDay());
    // Cron rule: when both day fields are restricted, either one matching is enough.
    const dayOk = domAny || dowAny ? domOk && dowOk : domOk || dowOk;
    if (dayOk) fires.push(m);
  }
  if (fires.length < 2) return null;
  let gap = 7 * 1440 - fires[fires.length - 1] + fires[0];
  for (let i = 1; i < fires.length; i++)
    gap = Math.max(gap, fires[i] - fires[i - 1]);
  return gap;
}
