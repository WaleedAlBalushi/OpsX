// Estimates from measured points only. Each returns null when the data can't support one: no guess is better than a
// wrong one. Always shown as an estimate, and only used to warn early.

const HOUR = 3_600_000;

// Where a day ends at its current pace. Needs at least 4 hours of the day, so a morning burst doesn't decide it.
export function dayForecast(
  usedMib: number | null,
  hoursElapsed: number,
): number | null {
  if (usedMib === null || hoursElapsed < 4 || hoursElapsed > 24) return null;
  return (usedMib / hoursElapsed) * 24;
}

// Days until a falling value (free disk) reaches a floor, from a straight-line fit. Needs at least 3 days of points,
// a clear trend (R² of at least 0.7), and a value that is really falling.
export function daysToFloor(
  points: Array<{ t: number; value: number | null }>,
  floor: number,
): number | null {
  const p = points.filter((x): x is { t: number; value: number } =>
    Number.isFinite(x.value),
  );
  if (p.length < 12) return null;
  const span = p[p.length - 1].t - p[0].t;
  if (span < 72 * HOUR) return null;
  const n = p.length;
  const mx = p.reduce((s, x) => s + x.t, 0) / n;
  const my = p.reduce((s, x) => s + x.value, 0) / n;
  const sxx = p.reduce((s, x) => s + (x.t - mx) ** 2, 0);
  const sxy = p.reduce((s, x) => s + (x.t - mx) * (x.value - my), 0);
  const syy = p.reduce((s, x) => s + (x.value - my) ** 2, 0);
  if (!sxx || !syy) return null;
  const slope = sxy / sxx;
  if (slope >= 0 || (sxy * sxy) / (sxx * syy) < 0.7) return null;
  const last = p[n - 1];
  if (last.value <= floor) return 0;
  return (last.value - floor) / -slope / (24 * HOUR);
}
