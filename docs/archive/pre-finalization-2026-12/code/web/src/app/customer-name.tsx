import { useContext } from "react";
import { Link, useLocation } from "react-router-dom";
import { InWorkspace } from "./page";
import { crumbsFor } from "./nav";

/**
 * A customer named on a fleet summary (Part 5): opens that customer's own workspace at the section the summary is about
 * (`section`, e.g. "telemetry?mode=blindspots"), the same page as from the customer, with "Back to …" the summary.
 * Inside a customer's workspace the name is plain text: you are already there. No id means no owner: never a link.
 */
export function CustomerName({ id, name, section, none = "Shared", className }: { id: string | null | undefined; name: string | null | undefined; section: string; none?: string; className?: string }) {
  const inner = useContext(InWorkspace);
  const { pathname, search } = useLocation();
  if (!id || !name) return <span className={className}>{name ?? none}</span>;
  if (inner) return <span className={className}>{name}</span>;
  const here = crumbsFor(pathname).at(-1)?.label ?? "the summary";
  return (
    <Link to={`/customers/${id}/${section}`} state={{ from: { label: `${here} · all customers`, to: `${pathname}${search}` } }} className={className ?? "text-foreground hover:underline"}>
      {name}
    </Link>
  );
}
