import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { openOf, usePortfolio, type PortfolioRow } from "./portfolio";
import { toneOf } from "./kit";
import { customerOf, fillScope, hoursOf, withScope } from "./scope-url";
import { headerControls, workspaceCustomer } from "./app/nav";

// Customer scope for the whole app: "All customers" (summary of everyone) or one customer.
// Remembered per browser; pages filter their own rows with inScope().

const KEY = "opsx-scope";
const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export const WINDOWS = [
  { hours: 6, label: "6 h" },
  { hours: 24, label: "24 h" },
  { hours: 168, label: "7 d" },
];

/** "push" adds a history entry (a person chose it, so Back undoes it); "replace" doesn't (a page syncing itself). */
type HistoryMode = "push" | "replace";
interface Scope {
  scope: string | null;
  customer: PortfolioRow | null;
  setScope: (id: string | null, mode?: HistoryMode, to?: string) => void;
  // The time window shown on every page, and a counter that makes pages read fresh data.
  hours: number;
  setHours: (h: number, mode?: HistoryMode) => void;
  tick: number;
  refresh: () => void;
}
const Ctx = createContext<Scope>({
  scope: null,
  customer: null,
  setScope: () => undefined,
  hours: 24,
  setHours: () => undefined,
  tick: 0,
  refresh: () => undefined,
});

export function ScopeProvider({ children }: { children: ReactNode }) {
  const { rows } = usePortfolio();
  const location = useLocation();
  const navigate = useNavigate();
  const [raw, setRaw] = useState<string | null>(() => customerOf(new URLSearchParams(location.search)) ?? read());
  const [hours, setHoursRaw] = useState(() => hoursOf(new URLSearchParams(location.search)) ?? 24);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // Remembered per browser, for a visit that starts without ?customer= in the address.
  const apply = useCallback((id: string | null) => {
    setRaw(id);
    try {
      if (id) localStorage.setItem(KEY, id);
      else localStorage.removeItem(KEY);
    } catch {
      // storage blocked: the scope still works for this visit
    }
  }, []);
  // The address is the source of truth (scope-url.ts): Back, Forward, reload and shared links all carry the choice.
  const here = useRef(location);
  here.current = location;
  // navigate can change identity on every navigation; through a ref, setScope/setHours stay stable, so a page that
  // calls setScope in an effect (the customer page) doesn't loop.
  const nav = useRef(navigate);
  nav.current = navigate;
  const go = useCallback((customer: string | null, h: number, mode: HistoryMode, to?: string) => {
    const l = here.current;
    const target = to
      ? // `to` moves to another page in the same step (the picker on a customer's own page goes to the next customer).
        { pathname: to, search: withScope("", customer, h, headerControls(to)) }
      : { pathname: l.pathname, search: withScope(l.search, customer, h, headerControls(l.pathname)), hash: l.hash };
    if (!to && target.search === l.search) return; // already there: no navigation, no history entry
    nav.current(target, { replace: mode === "replace", state: to ? undefined : l.state });
  }, []);
  const hoursRef = useRef(hours);
  hoursRef.current = hours;
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const setScope = useCallback(
    (id: string | null, mode: HistoryMode = "replace", to?: string) => {
      apply(id);
      go(id, hoursRef.current, mode, to);
    },
    [apply, go],
  );
  const setHours = useCallback(
    (h: number, mode: HistoryMode = "replace") => {
      setHoursRaw(h);
      go(rawRef.current, h, mode);
    },
    [go],
  );
  // Part 4: what this address uses. The customer filter applies only to fleet lists split by customer; a customer's
  // workspace is scoped by its own address; every other page sees no customer filter (and its address carries none),
  // so a choice made on one page can't empty an unrelated one. The choice is remembered and comes back on the lists.
  const uses = headerControls(location.pathname);
  const own = workspaceCustomer(location.pathname);
  // Address → choice: a link with ?customer=<id> (a customer card), Back and Forward, on a page that uses it.
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const c = customerOf(p);
    if (uses.customer && c !== undefined && c !== rawRef.current) apply(c);
    const h = hoursOf(p);
    if (h !== undefined && h !== hoursRef.current) setHoursRaw(h);
  }, [location.search, uses.customer, apply]);
  // Choice → address: a page address without them gets them, replacing the entry (no extra Back step).
  useEffect(() => {
    // A page that redirected in this same render (its <Navigate> effect runs before this one) has already moved the
    // browser on: filling the old address now would undo that redirect. The new address gets filled on its own render.
    if (window.location.pathname !== location.pathname) return;
    const next = fillScope(location.search, raw, hours, headerControls(location.pathname));
    if (next !== null) nav.current({ pathname: location.pathname, search: next, hash: location.hash }, { replace: true, state: location.state });
  }, [location.pathname, location.search, location.hash, location.state, raw, hours]);
  // A remembered customer that no longer exists falls back to All.
  const chosen = rows ? (rows.find((r) => r.id === raw)?.id ?? null) : raw;
  const scope = own ?? (uses.customer ? chosen : null);
  const customer = rows?.find((r) => r.id === scope) ?? null;
  // ...and leaves the address too, since some pages read it there. Only when the list first loads: a customer created
  // later can be chosen before the list knows it.
  const checked = useRef(false);
  useEffect(() => {
    if (!rows || checked.current) return;
    checked.current = true;
    if (raw && !rows.some((r) => r.id === raw)) setScope(null);
  }, [rows, raw, setScope]);
  return (
    <Ctx.Provider
      value={{ scope, customer, setScope, hours, setHours, tick, refresh }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useScope = () => useContext(Ctx);

// Which global controls the current page really uses. A page that ignores the time window or the customer filter
// declares it, and the bar then says so instead of offering a control that changes nothing. Pages that declare
// nothing keep the previous behaviour (both controls active).
export interface PageControls {
  time: boolean;
  customer: boolean;
  note?: string; // shown on the disabled control: what the page shows instead
}
const ControlsCtx = createContext<{ controls: PageControls | null; set: (c: PageControls | null) => void }>({
  controls: null,
  set: () => undefined,
});
export function ControlsProvider({ children }: { children: ReactNode }) {
  const [controls, set] = useState<PageControls | null>(null);
  return <ControlsCtx.Provider value={{ controls, set }}>{children}</ControlsCtx.Provider>;
}
export const usePageControlsState = () => useContext(ControlsCtx).controls;
export function usePageControls(c: PageControls) {
  const { set } = useContext(ControlsCtx);
  const key = `${c.time}|${c.customer}|${c.note ?? ""}`;
  useEffect(() => {
    set(c);
    return () => set(null);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Rows of the chosen customer; shared rows (no customer, e.g. a central Splunk) stay visible
// unless `own` is set, because a shared server's problem affects every customer.
export function useInScope() {
  const { scope } = useScope();
  return (customerId: string | null | undefined, own = false) =>
    !scope || customerId === scope || (!own && !customerId);
}

export function ScopePicker() {
  const { rows } = usePortfolio();
  const { scope, customer, setScope } = useScope();
  const controls = usePageControlsState();
  const off = controls && !controls.customer;
  const { pathname } = useLocation();
  if (!rows?.length) return null;
  const pick = (id: string) => {
    const next = id || null;
    // A person's choice: Back undoes it. On a customer's own page the picker moves between customers.
    setScope(next, "push", pathname.startsWith("/customers/") ? (next ? `/customers/${next}` : "/customers") : undefined);
  };
  return (
    <span className={`scope${scope ? " on" : ""}`}>
      <span
        className={`dot bg-${customer?.overall ? toneOf(customer.overall) : "muted"}`}
        aria-hidden="true"
      />
      <select
        aria-label="Customer shown on every page"
        value={scope ?? ""}
        onChange={(e) => pick(e.target.value)}
        disabled={!!off}
        title={off ? `Not used on this page: ${controls?.note ?? "it shows data that isn't split by customer"}` : undefined}
      >
        <option value="">All customers</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
            {openOf(r).open ? ` · ${openOf(r).open} open` : ""}
          </option>
        ))}
      </select>
      {off && <span className="scope-off">not used here</span>}
      {scope && !off && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => pick("")}
          title="Show all customers"
        >
          Show all
        </button>
      )}
    </span>
  );
}
