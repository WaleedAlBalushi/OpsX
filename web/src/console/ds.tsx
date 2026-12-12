import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, X } from "lucide-react";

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

// --- Data table: search, filters, sort, groups, and a sensible first page. ---------------------------------------------
export interface Column<T> {
  key: string;
  head: string;
  cell: (row: T) => ReactNode;
  sort?: (row: T) => string | number;
  align?: "right";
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
}) {
  // Every list longer than a screen is searchable: without a search of its own, the plain text of its cells.
  search ??=
    rows.length > 12
      ? (r: T) =>
          columns
            .map((c) => {
              const v = c.cell(r);
              return typeof v === "string" || typeof v === "number" ? String(v) : "";
            })
            .join(" ")
      : undefined;
  const [text, setText] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [ownQ, setOwnQ] = useState(quick?.initial ?? "");
  const q = quick?.onChange ? (quick.value ?? "") : ownQ;
  const setQ = quick?.onChange ?? setOwnQ;
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [all, setAll] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [shut, setShut] = useState<Set<string>>(new Set());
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
        {columns.map((c, i) => {
          const v = c.cell(r);
          const plain = typeof v === "string" || typeof v === "number";
          const s = plain ? String(v) : "";
          // A plain list ("a, b, c") wraps at its separators; any other long plain value is clipped, full text on hover.
          const list = plain && i > 0 && s.length > 40 && s.includes(", ");
          return (
            <td
              key={c.key}
              data-label={c.head}
              className={[c.align === "right" ? "num" : "", i === 0 ? "ds-lead" : "", list ? "ds-list" : ""].filter(Boolean).join(" ") || undefined}
            >
              {plain && !list ? (
                <span className="ds-clip" title={s.length > 24 ? s : undefined}>
                  {v}
                </span>
              ) : (
                v
              )}
            </td>
          );
        })}
      </tr>
    );
  };
  const hasBar =
    !!search || filters.length > 0 || !!quick || !!groupBy || !!actions;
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
          {actions && <span className="ds-bar-actions">{actions}</span>}
        </div>
      )}
      {shown.length === 0 ? (
        (empty ?? <EmptyState title="Nothing matches these filters" />)
      ) : (
        <div className="ds-scroll">
          <table className={onRow ? "ds-pick" : undefined}>
            <thead>
              <tr>
                {columns.map((c) => {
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
                                  sort!.dir === 1 ? "rotate(180deg)" : undefined,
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
              </tr>
            </thead>
            {groups ? (
              groups.map(([g, list]) => {
                const closed = shut.has(g);
                return (
                  <tbody key={g}>
                    <tr className="ds-group">
                      <td colSpan={columns.length}>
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
  if (!items.length) return <p className="small muted" style={{ margin: 0 }}>No {kind.toLowerCase()} reported.</p>;
  const top = Math.max(...items.map((i) => i.share), 1);
  return (
    <ol className="ds-rank" aria-label={kind}>
      {items.map((i) => (
        <li key={i.name}>
          <span className="ds-rank-name" title={i.name}>{i.name}</span>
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
