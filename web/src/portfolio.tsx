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
  connections: number;
  overall: string | null;
  areas: Record<"telemetry" | "service" | "infrastructure", string | null>;
  checks: { total: number; healthy: number; unknown: number };
  /** Why it isn't healthy: the checks in exactly that state. Null when healthy; absent from a server older than 3.2. */
  why?: { total: number; checks: number; reasons: Array<{ area: "Telemetry" | "Service" | "Splunk"; what: string; condition: string; explanation: string; since: string | null; to: string; more: number }> } | null;
  licence: {
    // "customer": the customer allowance over all its data (ADR-0025); "index": an optional index allowance.
    scope: "customer" | "index";
    index: string;
    approvedMib: number;
    usedMib: number | null;
    percent: number | null;
    condition: string;
    evaluatedAt: string | null;
  } | null;
  /** Open problems by the server's one definition. Absent from a server older than R15. */
  problems?: { open: number; broken: number };
  /** Raw open alarms (one problem can carry several). */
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

/**
 * A customer's open count for lists and pickers: problems when the server sends them, else alarms, labelled as
 * alarms so an older server's number is never shown as a problem count.
 */
export function openOf(r: PortfolioRow): { open: number; broken: number; word: "problem" | "alarm" } {
  return r.problems ? { ...r.problems, word: "problem" } : { open: r.issues.open, broken: r.issues.broken, word: "alarm" };
}

export const worstFirst = (a: PortfolioRow, b: PortfolioRow) =>
  rankOf(a) - rankOf(b) ||
  openOf(b).broken - openOf(a).broken ||
  openOf(b).open - openOf(a).open ||
  a.name.localeCompare(b.name);

// Typing in a field must never trigger a page shortcut.
export const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return (
    !!t &&
    (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
  );
};
