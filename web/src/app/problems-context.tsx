import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { useScope } from "../scope";
import { LEVEL_LABEL, type Situation } from "../pages/Situations";
import type { CauseOption } from "../pages/Known";
import { buildProblems, openByCustomer, type Alarm, type Problem } from "./problems";

// The open-problem list every screen counts from (rules in problems.ts). Read once for the whole app from
// GET /api/situations and /api/issues, every minute and on the header's refresh, so the sidebar badge, the header
// picker, the customer cards, the Command Center and Investigations always show the same numbers at the same time.

export interface SituationsData {
  situations: Situation[];
  resolved: Situation[];
  waiting: number;
  windows?: Array<{ id: string; reason: string; starts_at: string; ends_at: string; customer_name: string | null; connection_name: string | null; created_by_name: string | null }>;
  causes?: CauseOption[];
}
interface IssuesData {
  open: Alarm[];
  closed: Alarm[];
}
interface Problems {
  rows: Problem[] | null;
  /** Raw reads, for pages that need more than the counts. */
  situations: SituationsData | null;
  issues: IssuesData | null;
  byCustomer: Map<string, { open: number; broken: number }>;
  error: unknown;
  /** When the list was last read successfully. */
  checkedAt: Date | null;
  reload: () => void;
}
const Ctx = createContext<Problems>({
  rows: null,
  situations: null,
  issues: null,
  byCustomer: new Map(),
  error: null,
  checkedAt: null,
  reload: () => undefined,
});

export function ProblemsProvider({ children }: { children: ReactNode }) {
  const { tick } = useScope();
  const [situations, setSituations] = useState<SituationsData | null>(null);
  const [issues, setIssues] = useState<IssuesData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  // One read at a time: on a slow link a read can take longer than the minute between reads, and stacked reads made
  // every one slower. A read asked for while one runs is done right after it, once.
  const busy = useRef(false);
  const again = useRef(false);
  const reload = useCallback(() => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    Promise.all([api.get<SituationsData>("/situations"), api.get<IssuesData>("/issues")])
      .then(([s, i]) => {
        setSituations(s);
        setIssues(i);
        setError(null);
        setCheckedAt(new Date());
      })
      .catch(setError)
      .finally(() => {
        busy.current = false;
        if (again.current) {
          again.current = false;
          reload();
        }
      });
  }, []);
  useEffect(() => {
    reload();
    // Not while the tab is hidden; a tab that comes back reads at once.
    const t = setInterval(() => {
      if (!document.hidden) reload();
    }, 60_000);
    const onShow = () => {
      if (!document.hidden) reload();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [reload, tick]);
  const rows = useMemo(() => (situations && issues ? buildProblems(situations, issues, LEVEL_LABEL) : null), [situations, issues]);
  const byCustomer = useMemo(() => openByCustomer(rows ?? []), [rows]);
  return <Ctx.Provider value={{ rows, situations, issues, byCustomer, error, checkedAt, reload }}>{children}</Ctx.Provider>;
}

export const useProblems = () => useContext(Ctx);
