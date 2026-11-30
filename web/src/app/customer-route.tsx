import type { ReactNode } from "react";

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
