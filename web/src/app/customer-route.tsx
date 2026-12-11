import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useScope } from "../scope";

// Owner decision (30 Nov): the customer chosen in the header is a filter, not a move. A shared page (Problems,
// Telemetry, Splunk, Servers, Changes, Map…) stays where it was opened and shows only that customer's rows (and the
// shared ones it relies on); nothing redirects into the customer workspace. The workspace (/customers/:id/…) is opened
// on purpose, from the Customers list or a customer link.
//
// Kept as a wrapper so the routes that are about customers stay marked in main.tsx, and the section they match in the
// workspace stays documented next to them.
export function ForCustomer({ children }: { section: string; mode?: string; children: ReactNode }) {
  return <>{children}</>;
}

// Part 2 (owner, 11 Dec): global pages are overviews; a view that only makes sense for one customer (its matrix,
// history, delivery check, ingestion detail) lives in the customer workspace. Its old shared address opens the chosen
// customer's view, or the overview to choose one from.
export function CustomerOnly({ section, mode, overview }: { section: string; mode: string; overview: string }) {
  const { scope } = useScope();
  const navigate = useNavigate();
  const all = new URLSearchParams(useLocation().search).get("customer") === "all";
  useEffect(() => {
    if (scope && !all) navigate(`/customers/${scope}/${section}?mode=${mode}`, { replace: true });
  }, [scope, section, mode, navigate, all]);
  return scope && !all ? null : <Navigate to={overview} replace />;
}
