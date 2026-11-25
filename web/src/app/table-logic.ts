// Sorting and paging for long V3 lists. Pure, so the rules are tested (table-logic.test.ts): missing values always
// sort last (a dash is not a zero), ties keep their original order, and the page is clamped when a filter shrinks the
// list.

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}
export type SortValue = string | number | null | undefined;

export function sortRows<T>(rows: T[], sort: SortState | null, value: (row: T, key: string) => SortValue): T[] {
  if (!sort) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: value(row, sort.key) }))
    .sort((a, b) => {
      const an = a.v === null || a.v === undefined || a.v === "";
      const bn = b.v === null || b.v === undefined || b.v === "";
      if (an || bn) return an === bn ? a.i - b.i : an ? 1 : -1; // missing last, whatever the direction
      const c =
        typeof a.v === "number" && typeof b.v === "number"
          ? a.v - b.v
          : String(a.v).localeCompare(String(b.v), undefined, { numeric: true, sensitivity: "base" });
      return c ? c * sign : a.i - b.i;
    })
    .map((x) => x.row);
}

/** Next sort when a column header is clicked: first click uses the column's natural direction, second flips it. */
export function nextSort(current: SortState | null, key: string, first: SortDir = "asc"): SortState {
  if (current?.key !== key) return { key, dir: first };
  return { key, dir: current.dir === "asc" ? "desc" : "asc" };
}

export interface Page<T> {
  rows: T[];
  page: number; // 0-based, clamped
  pages: number;
  from: number; // 1-based index of the first row shown, 0 when empty
  to: number;
  total: number;
}

export function pageOf<T>(rows: T[], page: number, size: number): Page<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  const slice = rows.slice(p * size, p * size + size);
  return { rows: slice, page: p, pages, from: slice.length ? p * size + 1 : 0, to: p * size + slice.length, total: rows.length };
}
