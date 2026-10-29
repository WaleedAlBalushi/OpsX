import {
  createContext,
  useCallback,
  useContext,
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

interface Scope {
  scope: string | null;
  customer: PortfolioRow | null;
  setScope: (id: string | null) => void;
}
const Ctx = createContext<Scope>({
  scope: null,
  customer: null,
  setScope: () => undefined,
});

export function ScopeProvider({ children }: { children: ReactNode }) {
  const { rows } = usePortfolio();
  const [raw, setRaw] = useState<string | null>(read);
  const setScope = useCallback((id: string | null) => {
    setRaw(id);
    try {
      if (id) localStorage.setItem(KEY, id);
      else localStorage.removeItem(KEY);
    } catch {
      // storage blocked: the scope still works for this visit
    }
  }, []);
  // A remembered customer that no longer exists falls back to All.
  const customer = rows?.find((r) => r.id === raw) ?? null;
  const scope = rows ? (customer?.id ?? null) : raw;
  return (
    <Ctx.Provider value={{ scope, customer, setScope }}>
      {children}
    </Ctx.Provider>
  );
}

export const useScope = () => useContext(Ctx);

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
      >
        <option value="">All customers · summary</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
            {r.issues.open ? ` · ${r.issues.open} open` : ""}
          </option>
        ))}
      </select>
      {scope && (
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
