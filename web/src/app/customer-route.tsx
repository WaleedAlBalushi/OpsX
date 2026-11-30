import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useScope } from "../scope";
import { customerOf } from "../scope-url";

// One rule for the whole app (IA restructure): choosing a customer in the header means working in that customer's
// workspace. A shared page about something that belongs to a customer (its telemetry, Splunk, servers, problems,
// changes, map) opens inside the chosen customer's workspace, keeping the rest of the address (an opened item, a
// filter). With "All customers" it shows the shared, cross-customer page.
export function ForCustomer({ section, mode, children }: { section: string; mode?: string; children: ReactNode }) {
  const { scope } = useScope();
  const { search } = useLocation();
  // The address wins over the remembered choice: a link with ?customer=all (or another customer) is applied to the
  // scope one render later, so reading the scope alone would send it back to the previous customer.
  const asked = customerOf(new URLSearchParams(search));
  const chosen = asked !== undefined ? asked : scope;
  if (!chosen) return <>{children}</>;
  const p = new URLSearchParams(search);
  p.delete("customer");
  if (mode) p.set("mode", mode);
  const q = p.toString();
  // section "" is the customer's Overview (the Customers list with one customer chosen).
  return <Navigate to={`/customers/${chosen}${section ? `/${section}` : ""}${q ? `?${q}` : ""}`} replace />;
}
