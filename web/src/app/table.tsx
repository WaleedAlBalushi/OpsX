import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ROWS_MAX, useWholeTable } from "./report/source";
import { nextSort, pageOf, sortRows, type SortDir, type SortState, type SortValue } from "./table-logic";

// Shared table behaviour for long V3 lists: sortable headers (real buttons with aria-sort), paging with a clear
// "1–50 of 312", and a copy button for IDs. Rules live in table-logic.ts.

export function useTable<T>(
  rows: T[],
  value: (row: T, key: string) => SortValue,
  { size = 50, initial = null, resetOn = [] }: { size?: number; initial?: SortState | null; resetOn?: unknown[] } = {},
) {
  const [sort, setSort] = useState<SortState | null>(initial);
  const [page, setPage] = useState(0);
  // A new filter or search starts at the first page.
  useEffect(() => setPage(0), resetOn); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortRows(rows, sort, value), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  // A report reads every filtered row, not the page on the screen.
  const whole = useWholeTable();
  const view = pageOf(sorted, whole ? 0 : page, whole ? ROWS_MAX + 1 : size);
  return {
    ...view,
    sorted,
    sort,
    setPage,
    toggle: (key: string, first: SortDir = "asc") => {
      setSort((s) => nextSort(s, key, first));
      setPage(0);
    },
  };
}
type Table = ReturnType<typeof useTable<unknown>>;

/** A column header that sorts. `first` is the direction of the first click (times: newest first = "desc"). */
export function SortHead({ table, k, first = "asc", className, children }: { table: Pick<Table, "sort" | "toggle">; k: string; first?: SortDir; className?: string; children: ReactNode }) {
  const on = table.sort?.key === k ? table.sort.dir : null;
  const Icon = on === "asc" ? ArrowUp : on === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead className={className} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : "none"}>
      <button
        type="button"
        onClick={() => table.toggle(k, first)}
        className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {children}
        <Icon className={cn("size-3.5", on ? "text-foreground" : "text-muted-foreground/60")} aria-hidden />
        <span className="sr-only">{on ? `sorted ${on === "asc" ? "ascending" : "descending"}, click to reverse` : "click to sort"}</span>
      </button>
    </TableHead>
  );
}

/** "1–50 of 312" with previous / next. Hidden when everything fits on one page. */
export function Pager({ table, noun = "rows", className }: { table: Pick<Table, "page" | "pages" | "from" | "to" | "total" | "setPage">; noun?: string; className?: string }) {
  if (table.pages <= 1) return null;
  // A new page starts at its top: the pager sits under the list, so without this the reader lands at the bottom.
  const go = (p: number) => {
    table.setPage(p);
    window.scrollTo({ top: 0 });
  };
  return (
    <nav aria-label={`Pages of ${noun}`} className={cn("flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground", className)}>
      <span className="tabular-nums" aria-live="polite">
        {table.from}–{table.to} of {table.total} {noun}
      </span>
      <span className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={table.page === 0} onClick={() => go(table.page - 1)} aria-label="Previous page">
          <ChevronLeft /> Previous
        </Button>
        <span className="px-2 tabular-nums">
          Page {table.page + 1} of {table.pages}
        </span>
        <Button variant="outline" size="sm" disabled={table.page >= table.pages - 1} onClick={() => go(table.page + 1)} aria-label="Next page">
          Next <ChevronRight />
        </Button>
      </span>
    </nav>
  );
}

/** An ID with a copy button: the value stays selectable text; the button says when it was copied. */
export function CopyId({ value, label = "ID", className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 1500);
    return () => window.clearTimeout(t);
  }, [done]);
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1", className)}>
      <span className="truncate font-mono text-xs" title={value}>{value}</span>
      <button
        type="button"
        aria-label={done ? `${label} copied` : `Copy ${label}`}
        title={done ? "Copied" : `Copy ${label}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => setDone(true), () => undefined);
        }}
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {done ? <Check className="size-3.5 text-status-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      </button>
    </span>
  );
}

/** The browser's time zone, for "Times in …" notes under lists. */
export const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "your local time";
  } catch {
    return "your local time";
  }
};
