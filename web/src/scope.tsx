import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePortfolio, type PortfolioRow } from "./portfolio";
import { toneOf } from "./kit";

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

interface Scope {
  scope: string | null;
  customer: PortfolioRow | null;
  setScope: (id: string | null) => void;
  // The time window shown on every page, and a counter that makes pages read fresh data.
  hours: number;
  setHours: (h: number) => void;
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
  const [raw, setRaw] = useState<string | null>(read);
  const [hours, setHours] = useState(24);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const setScope = useCallback((id: string | null) => {
    setRaw(id);
    try {
      if (id) localStorage.setItem(KEY, id);
      else localStorage.removeItem(KEY);
    } catch {
      // storage blocked: the scope still works for this visit
    }
  }, []);
  // A link with ?customer=<id> (from a customer's summary card) opens the page scoped to that customer.
  const { search } = useLocation();
  const linked = new URLSearchParams(search).get("customer");
  useEffect(() => {
    if (linked) setScope(linked);
  }, [linked, setScope]);
  // A remembered customer that no longer exists falls back to All.
  const customer = rows?.find((r) => r.id === raw) ?? null;
  const scope = rows ? (customer?.id ?? null) : raw;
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
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (!rows?.length) return null;
  const pick = (id: string) => {
    const next = id || null;
    setScope(next);
    // On a customer's own page the picker moves between customers.
    if (pathname.startsWith("/customers/"))
      navigate(next ? `/customers/${next}` : "/customers");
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
            {r.issues.open ? ` · ${r.issues.open} open` : ""}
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
