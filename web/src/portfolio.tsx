import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api } from "./api";

// Every customer's current standing (GET /api/portfolio), shared by the sidebar, the search box,
// the Customers page and the customer page's previous/next buttons. Refreshed every minute.

export interface PortfolioRow {
  id: string;
  name: string;
  code: string;
  status: string;
  timezone: string;
  ownerTeam: string | null;
  packages: string[];
  connections: number;
  overall: string | null;
  areas: Record<"telemetry" | "service" | "infrastructure", string | null>;
  checks: { total: number; healthy: number; unknown: number };
  licence: {
    index: string;
    approvedMib: number;
    usedMib: number | null;
    percent: number | null;
    condition: string;
    evaluatedAt: string | null;
  } | null;
  issues: {
    open: number;
    broken: number;
    worst: { id: string; title: string; condition: string } | null;
  };
  days: Array<{ day: string; value: number | null }>;
  lastEvidence: string | null;
  next: { text: string; to: string } | null;
}

interface Portfolio {
  rows: PortfolioRow[] | null;
  error: unknown;
  reload: () => void;
}

const Ctx = createContext<Portfolio>({
  rows: null,
  error: null,
  reload: () => undefined,
});

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState<PortfolioRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(() => {
    api
      .get<PortfolioRow[]>("/portfolio")
      .then((r) => {
        setRows(r);
        setError(null);
      })
      .catch(setError);
  }, []);
  useEffect(() => {
    reload();
    const t = setInterval(reload, 60_000);
    return () => clearInterval(t);
  }, [reload]);
  return (
    <Ctx.Provider value={{ rows, error, reload }}>{children}</Ctx.Provider>
  );
}

export const usePortfolio = () => useContext(Ctx);

// Worst first: Broken, Degraded, Unknown, Healthy, then customers with nothing checked yet.
const RANK: Record<string, number> = {
  broken: 0,
  degraded: 1,
  unknown: 2,
  healthy: 3,
};
export const rankOf = (r: PortfolioRow) => RANK[r.overall ?? ""] ?? 4;
export const worstFirst = (a: PortfolioRow, b: PortfolioRow) =>
  rankOf(a) - rankOf(b) ||
  b.issues.broken - a.issues.broken ||
  b.issues.open - a.issues.open ||
  a.name.localeCompare(b.name);

// Typing in a field must never trigger a page shortcut.
export const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return (
    !!t &&
    (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
  );
};
