import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  MoreHorizontal,
  X,
} from "lucide-react";

// The OpsX design system: one drawer, one table, one set of view tabs, one way to fold detail. A page chooses what to
// show. These decide how it behaves, so the same thing works the same way everywhere.

// --- Drawer: one resource's detail, beside the list that opened it. Esc closes it and focus returns. ------------------
export function Drawer({
  title,
  sub,
  onClose,
  actions,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <aside
      ref={ref}
      className="ds-drawer"
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <header className="ds-drawer-head">
        <div>
          {sub && <span className="ds-note">{sub}</span>}
          <h2 id={titleId}>{title}</h2>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="ds-drawer-body">{children}</div>
      {actions && <footer className="ds-drawer-foot">{actions}</footer>}
    </aside>
  );
}

// --- View tabs: sections of one page, kept in the address so a link opens the same view. ------------------------------
export function useView<K extends string>(keys: readonly K[], param = "view") {
  const [params, setParams] = useSearchParams();
  const asked = params.get(param) as K | null;
  const view: K = asked && keys.includes(asked) ? asked : keys[0]!;
  const setView = (next: K) => {
    const p = new URLSearchParams(params);
    if (next === keys[0]) p.delete(param);
    else p.set(param, next);
    setParams(p, { replace: true });
  };
  return [view, setView] as const;
}

export function ViewTabs<K extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: K;
  onChange: (k: K) => void;
  options: Array<{ key: K; label: string; note?: ReactNode }>;
}) {
  const move = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = options[(i + step + options.length) % options.length]!;
    onChange(next.key);
  };
  return (
    <div className="ds-tabs" role="tablist" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          tabIndex={value === o.key ? 0 : -1}
          className={value === o.key ? "on" : undefined}
          onClick={() => onChange(o.key)}
          onKeyDown={(e) => move(e, i)}
        >
          {o.label}
          {o.note != null && <small>{o.note}</small>}
        </button>
      ))}
    </div>
  );
}

// --- Disclosure: technical depth stays one click away and says what it holds. ------------------------------------------
export function Disclosure({
  title,
  note,
  children,
  open,
}: {
  title: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="ds-disclosure" open={open}>
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <span>{title}</span>
        {note && <small>{note}</small>}
      </summary>
      <div className="ds-disclosure-body">{children}</div>
    </details>
  );
}

// --- A section: a heading and its content on the page itself. Space separates it, not a box. ---------------------------
export function Block({
  title,
  note,
  actions,
  children,
  id,
}: {
  title?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="ds-section" id={id}>
      {(title || actions) && (
        <header className="ds-section-head">
          <div>
            {title && <h2>{title}</h2>}
            {note && <p>{note}</p>}
          </div>
          {actions && <div className="ds-section-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

// --- Empty, and loading in the shape of what is coming. ----------------------------------------------------------------
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="ds-empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="ds-skeleton" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}

// --- Help that appears once, where it matters, and stays gone once dismissed. A preference of this browser only. --------
const seen = (id: string) => {
  try {
    return localStorage.getItem(`opsx-hint-${id}`) === "1";
  } catch {
    return false;
  }
};

export function Hint({ id, children }: { id: string; children: ReactNode }) {
  const [hidden, setHidden] = useState(() => seen(id));
  if (hidden) return null;
  return (
    <div className="ds-hint" role="note">
      <span>{children}</span>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          setHidden(true);
          try {
            localStorage.setItem(`opsx-hint-${id}`, "1");
          } catch {
            // Without storage the hint simply returns next time.
          }
        }}
      >
        Got it
      </button>
    </div>
  );
}

// --- Secondary actions in one quiet menu. -------------------------------------------------------------------------------
export function MoreMenu({
  children,
  label = "More actions",
  icon,
  text,
  keepOpen = false,
}: {
  children: ReactNode;
  label?: string;
  icon?: ReactNode;
  // A visible word next to the icon (e.g. "Columns").
  text?: string;
  // Lists of checkboxes stay open while ticking.
  keepOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="ds-menu" ref={ref}>
      <button
        type="button"
        className="btn btn-sm"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {icon ?? <MoreHorizontal size={15} aria-hidden="true" />}
        {text}
      </button>
      {open && (
        <div
          role="menu"
          onClick={(e) => {
            e.stopPropagation();
            if (!keepOpen) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// --- A drilldown row: state, what it means, where it goes. ---------------------------------------------------------------
export function DrillRow({
  to,
  label,
  state,
  children,
}: {
  to: string;
  label: string;
  state: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Link className="ds-drill" to={to}>
      <strong>{label}</strong>
      <span className="ds-drill-state">{state}</span>
      <span className="ds-drill-note">{children}</span>
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  );
}

// --- Data table: search, filters, sort, groups, and a sensible first page. ---------------------------------------------
export interface Column<T> {
  key: string;
  head: string;
  cell: (row: T) => ReactNode;
  sort?: (row: T) => string | number;
  align?: "right";
  // Can be switched off in "Columns"; `hidden` = off until switched on.
  hideable?: boolean;
  hidden?: boolean;
}
export interface RowAction {
  label: string;
  to?: string;
  onSelect?: () => void;
}
export interface Filter<T> {
  key: string;
  label: string;
  get: (row: T) => string;
  options?: Array<{ value: string; label: string }>;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRow,
  selected,
  search,
  searchLabel = "Search",
  filters = [],
  quick,
  groupBy,
  pageSize = 25,
  empty,
  actions,
  rowLabel,
  id,
  rowActions,
}: {
  rows: T[];
  columns: Array<Column<T>>;
  rowKey: (row: T) => string;
  onRow?: (row: T) => void;
  selected?: string | null;
  search?: (row: T) => string;
  searchLabel?: string;
  filters?: Array<Filter<T>>;
  // The one filter people use all day, as a row of counted choices.
  quick?: {
    label: string;
    get: (row: T) => string;
    options: Array<{ value: string; label: string }>;
    initial?: string;
    // Controlled from outside (summary cards). The inline buttons are then hidden.
    value?: string;
    onChange?: (v: string) => void;
  };
  groupBy?: { label: string; get: (row: T) => string };
  pageSize?: number;
  empty?: ReactNode;
  actions?: ReactNode;
  rowLabel?: (row: T) => string;
  // Remembers which columns are shown, per browser.
  id?: string;
  // The row's own actions, in a menu at the end of the row.
  rowActions?: (row: T) => RowAction[];
}) {
  const [text, setText] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [ownQ, setOwnQ] = useState(quick?.initial ?? "");
  const q = quick?.onChange ? (quick.value ?? "") : ownQ;
  const setQ = quick?.onChange ?? setOwnQ;
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [all, setAll] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const colKey = id ? `opsx-cols-${id}` : null;
  const [off, setOff] = useState<Set<string>>(() => {
    const dflt = new Set(columns.filter((c) => c.hidden).map((c) => c.key));
    if (!colKey) return dflt;
    try {
      const v = JSON.parse(localStorage.getItem(colKey) ?? "null");
      return Array.isArray(v) ? new Set(v as string[]) : dflt;
    } catch {
      return dflt;
    }
  });
  const toggleCol = (k: string) => {
    const next = new Set(off);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setOff(next);
    if (colKey)
      try {
        localStorage.setItem(colKey, JSON.stringify([...next]));
      } catch {
        // storage blocked: the choice lasts for this visit
      }
  };
  const cols = columns.filter((c) => !c.hideable || !off.has(c.key));
  const hideable = columns.filter((c) => c.hideable);
  const active = filters.filter((f) => values[f.key]);
  const term = text.trim().toLowerCase();
  const base = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!term || (search?.(r) ?? "").toLowerCase().includes(term)) &&
          filters.every((f) => !values[f.key] || f.get(r) === values[f.key]),
      ),
    [rows, term, values, filters, search],
  );
  const shown = useMemo(() => {
    const list = base.filter((r) => !q || quick?.get(r) === q);
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!col?.sort) return list;
    return [...list].sort((a, b) => {
      const x = col.sort!(a);
      const y = col.sort!(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort!.dir;
    });
  }, [base, q, quick, sort, columns]);
  const visible = all ? shown : shown.slice(0, pageSize);
  const groups = useMemo(() => {
    if (!grouped || !groupBy) return null;
    const map = new Map<string, T[]>();
    for (const r of shown) {
      const g = groupBy.get(r);
      map.set(g, [...(map.get(g) ?? []), r]);
    }
    return [...map];
  }, [grouped, groupBy, shown]);
  const line = (r: T) => {
    const k = rowKey(r);
    return (
      <tr
        key={k}
        className={selected === k ? "on" : undefined}
        onClick={onRow ? () => onRow(r) : undefined}
        tabIndex={onRow ? 0 : undefined}
        aria-label={onRow ? rowLabel?.(r) : undefined}
        aria-selected={onRow ? selected === k : undefined}
        onKeyDown={
          onRow
            ? (e) => {
                if (e.key === "Enter" && e.target === e.currentTarget) onRow(r);
              }
            : undefined
        }
      >
        {cols.map((c) => (
          <td key={c.key} className={c.align === "right" ? "num" : undefined}>
            {c.cell(r)}
          </td>
        ))}
        {rowActions && (
          <td className="ds-row-actions" onClick={(e) => e.stopPropagation()}>
            <MoreMenu label={`Actions for ${rowLabel?.(r) ?? "this row"}`}>
              {rowActions(r).map((a) =>
                a.to ? (
                  <Link key={a.label} role="menuitem" to={a.to}>
                    {a.label}
                  </Link>
                ) : (
                  <button
                    key={a.label}
                    type="button"
                    role="menuitem"
                    onClick={a.onSelect}
                  >
                    {a.label}
                  </button>
                ),
              )}
            </MoreMenu>
          </td>
        )}
      </tr>
    );
  };
  const hasBar =
    !!search ||
    filters.length > 0 ||
    !!quick ||
    !!groupBy ||
    !!actions ||
    hideable.length > 0;
  return (
    <div className="ds-table">
      {hasBar && (
        <div className="ds-bar">
          {quick && !quick.onChange && (
            <span className="ds-quick" role="group" aria-label={quick.label}>
              {[{ value: "", label: "All" }, ...quick.options].map((o) => {
                const n = o.value
                  ? base.filter((r) => quick.get(r) === o.value).length
                  : base.length;
                if (o.value && !n && q !== o.value) return null;
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={q === o.value}
                    className={q === o.value ? "on" : undefined}
                    onClick={() => setQ(o.value)}
                  >
                    {o.label} <b>{n}</b>
                  </button>
                );
              })}
            </span>
          )}
          {search && (
            <input
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
          {filters.map((f) => {
            const options =
              f.options ??
              [...new Set(rows.map(f.get))]
                .filter(Boolean)
                .sort()
                .map((value) => ({ value, label: value }));
            if (options.length < 2) return null;
            return (
              <select
                key={f.key}
                aria-label={f.label}
                value={values[f.key] ?? ""}
                onChange={(e) =>
                  setValues({ ...values, [f.key]: e.target.value })
                }
              >
                <option value="">{f.label}: all</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            );
          })}
          {groupBy && (
            <label className="ds-check">
              <input
                type="checkbox"
                checked={grouped}
                onChange={(e) => setGrouped(e.target.checked)}
              />
              Group by {groupBy.label}
            </label>
          )}
          {hideable.length > 0 && (
            <MoreMenu
              label="Choose columns"
              icon={<Columns3 size={14} aria-hidden="true" />}
              text="Columns"
              keepOpen
            >
              {hideable.map((c) => (
                <label
                  key={c.key}
                  className="ds-check"
                  role="menuitemcheckbox"
                  aria-checked={!off.has(c.key)}
                >
                  <input
                    type="checkbox"
                    checked={!off.has(c.key)}
                    onChange={() => toggleCol(c.key)}
                  />
                  {c.head}
                </label>
              ))}
            </MoreMenu>
          )}
          <span className="ds-count" aria-live="polite">
            {shown.length === rows.length
              ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}`
              : `${shown.length} of ${rows.length}`}
          </span>
          {actions && <span className="ds-bar-actions">{actions}</span>}
        </div>
      )}
      {active.length > 0 && (
        <div className="ds-chips" aria-label="Active filters">
          {active.map((f) => (
            <button
              key={f.key}
              type="button"
              className="ds-chip"
              onClick={() => setValues({ ...values, [f.key]: "" })}
              aria-label={`Remove filter ${f.label}`}
            >
              {f.label}:{" "}
              {f.options?.find((o) => o.value === values[f.key])?.label ??
                values[f.key]}
              <X size={12} aria-hidden="true" />
            </button>
          ))}
          {active.length > 1 && (
            <button
              type="button"
              className="ds-chip-clear"
              onClick={() => setValues({})}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        (empty ?? <EmptyState title="Nothing matches these filters" />)
      ) : (
        <div className="ds-scroll">
          <table className={onRow ? "ds-pick" : undefined}>
            <thead>
              <tr>
                {cols.map((c) => {
                  const on = sort?.key === c.key;
                  return (
                    <th
                      key={c.key}
                      className={c.align === "right" ? "num" : undefined}
                      aria-sort={
                        on
                          ? sort!.dir === 1
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      {c.sort ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSort(
                              on
                                ? { key: c.key, dir: sort!.dir === 1 ? -1 : 1 }
                                : { key: c.key, dir: 1 },
                            )
                          }
                        >
                          {c.head}
                          {on && (
                            <ChevronDown
                              size={12}
                              aria-hidden="true"
                              style={{
                                transform:
                                  sort!.dir === 1
                                    ? "rotate(180deg)"
                                    : undefined,
                              }}
                            />
                          )}
                        </button>
                      ) : (
                        c.head
                      )}
                    </th>
                  );
                })}
                {rowActions && (
                  <th className="ds-row-actions">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            {groups ? (
              groups.map(([g, list]) => {
                const closed = shut.has(g);
                return (
                  <tbody key={g}>
                    <tr className="ds-group">
                      <td colSpan={cols.length + (rowActions ? 1 : 0)}>
                        <button
                          type="button"
                          aria-expanded={!closed}
                          onClick={() => {
                            const next = new Set(shut);
                            if (closed) next.delete(g);
                            else next.add(g);
                            setShut(next);
                          }}
                        >
                          <ChevronRight
                            size={13}
                            aria-hidden="true"
                            style={{
                              transform: closed ? undefined : "rotate(90deg)",
                            }}
                          />
                          {g} <small>{list.length}</small>
                        </button>
                      </td>
                    </tr>
                    {!closed && list.map(line)}
                  </tbody>
                );
              })
            ) : (
              <tbody>{visible.map(line)}</tbody>
            )}
          </table>
        </div>
      )}
      {!groups && shown.length > pageSize && (
        <button
          type="button"
          className="ds-showall"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${shown.length}`}
        </button>
      )}
    </div>
  );
}

// --- A term with its meaning on hover or focus. For words a new engineer may not know. ----------------------------------
export function Term({
  children,
  means,
}: {
  children: ReactNode;
  means: string;
}) {
  const id = useId();
  return (
    <span className="ds-term">
      <button type="button" aria-describedby={id}>
        {children}
      </button>
      <span role="tooltip" id={id}>
        {means}
      </span>
    </span>
  );
}

// --- Summary cards that are also the filter. The count and the way in are the same thing. -------------------------------
export function SummaryCards({
  items,
  value,
  onChange,
  label,
}: {
  items: Array<{
    key: string;
    label: string;
    count: number;
    tone?: "ok" | "warn" | "bad" | "unk";
    note?: string;
  }>;
  value?: string;
  onChange?: (key: string) => void;
  label: string;
}) {
  return (
    <div className="ds-cards" role="group" aria-label={label}>
      {items.map((i) => {
        const on = value === i.key;
        const body = (
          <>
            <span className="ds-card-label">{i.label}</span>
            <span
              className={`ds-card-value${i.count && i.tone ? ` cx-${i.tone}` : ""}`}
            >
              {i.count}
            </span>
            {i.note && <span className="ds-card-note">{i.note}</span>}
          </>
        );
        return onChange ? (
          <button
            key={i.key}
            type="button"
            className={`ds-card${on ? " on" : ""}`}
            aria-pressed={on}
            onClick={() => onChange(on ? "" : i.key)}
          >
            {body}
          </button>
        ) : (
          <div key={i.key} className="ds-card">
            {body}
          </div>
        );
      })}
    </div>
  );
}

// --- One automated finding: what was checked, what it showed, and the evidence, all visible. Only the query folds. -------
export type FindingResult =
  "warning" | "supports" | "not_observed" | "cannot" | "failed";
export const FINDING_WORD: Record<FindingResult, string> = {
  warning: "Warning observed",
  supports: "Evidence supports",
  not_observed: "Not observed",
  cannot: "Cannot determine",
  failed: "Check failed",
};
const FINDING_TONE: Record<FindingResult, string> = {
  warning: "warn",
  supports: "bad",
  not_observed: "ok",
  cannot: "unk",
  failed: "unk",
};

export function Finding({
  result,
  title,
  children,
  meta,
  detail,
}: {
  result: FindingResult;
  title: ReactNode;
  children?: ReactNode;
  meta?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <article className={`ds-finding t-${FINDING_TONE[result]}`}>
      <header>
        <span className={`ds-result t-${FINDING_TONE[result]}`}>
          {FINDING_WORD[result]}
        </span>
        <strong>{title}</strong>
      </header>
      {children && <div className="ds-finding-body">{children}</div>}
      {meta && <div className="ds-finding-meta">{meta}</div>}
      {detail && (
        <details className="ds-finding-raw">
          <summary>Query and raw result</summary>
          {detail}
        </details>
      )}
    </article>
  );
}

// --- Ranked contributors with a bar each, so the biggest is obvious at a glance. -----------------------------------------
export function RankBars({
  items,
  kind,
  unit = "MiB",
}: {
  items: Array<{ name: string; value: number; share: number; note?: string }>;
  kind: string;
  unit?: string;
}) {
  if (!items.length)
    return (
      <p className="small muted" style={{ margin: 0 }}>
        No {kind.toLowerCase()} reported.
      </p>
    );
  const top = Math.max(...items.map((i) => i.share), 1);
  return (
    <ol className="ds-rank" aria-label={kind}>
      {items.map((i) => (
        <li key={i.name}>
          <span className="ds-rank-name" title={i.name}>
            {i.name}
          </span>
          <span className="ds-rank-bar" aria-hidden="true">
            <i style={{ width: `${(i.share / top) * 100}%` }} />
          </span>
          <span className="ds-rank-value">
            {i.value} {unit} · {i.share}%
          </span>
          {i.note && <span className="ds-rank-note">{i.note}</span>}
        </li>
      ))}
    </ol>
  );
}
