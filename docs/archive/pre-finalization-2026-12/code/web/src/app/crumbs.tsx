import { Fragment, createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { crumbsFor, locate, type Crumb } from "./nav";

// Breadcrumbs for every page, from the navigation registry: section › item › view, plus the object's own name on an
// object page (an alarm, a customer, a resource). An object page names itself with useCrumb(name); everything else is
// derived from the address, so a page can't show a trail that disagrees with the sidebar. Links keep the customer and
// time window (the scope provider adds them to any address without them).

type Trail = string | Crumb[] | null;
const Ctx = createContext<{ object: Trail; set: (s: Trail) => void }>({ object: null, set: () => undefined });

export function CrumbProvider({ children }: { children: ReactNode }) {
  // Cleared by the page that set it when it unmounts or changes (useCrumb), never here: a parent effect would run
  // after the new page's own and wipe its name.
  const [object, set] = useState<Trail>(null);
  return <Ctx.Provider value={{ object, set }}>{children}</Ctx.Provider>;
}

/**
 * An object page's name in the breadcrumb (null while it loads), or a trail of crumbs under the item (Part 5: a server
 * inside a customer is "Aster Finance › Environment › aster-splunk-01"). `false`: this component sets nothing, because
 * a page inside it names the trail.
 */
export function useCrumb(label: string | Crumb[] | null | undefined | false) {
  const { set } = useContext(Ctx);
  const value = label === false ? false : Array.isArray(label) ? JSON.stringify(label) : label?.trim() ? label.trim() : null;
  useEffect(() => {
    if (value === false) return;
    set(value && value.startsWith("[") ? (JSON.parse(value) as Crumb[]) : value);
    return () => set(null);
  }, [value, set]);
}

export function Crumbs() {
  const { pathname } = useLocation();
  const { object } = useContext(Ctx);
  const crumbs = crumbsFor(pathname, object);
  const here = locate(pathname);
  if (!crumbs.length) return <div className="truncate text-sm font-medium text-foreground">OpsX</div>;
  return (
    <Breadcrumb className="min-w-0" title={here?.workspace.question}>
      <BreadcrumbList className="flex-nowrap gap-1 text-[13px] sm:gap-1.5">
        {crumbs.map((c, i) => (
          <Fragment key={`${i}-${c.label}`}>
            {/* The separator before the first crumb shown on a phone hides with the crumbs before it. */}
            {i > 0 && <BreadcrumbSeparator className={i <= crumbs.length - 2 ? "hidden md:list-item" : undefined} />}
            {/* On a phone only the last two crumbs show; the full trail is in the title. */}
            <BreadcrumbItem className={i < crumbs.length - 2 ? "hidden min-w-0 md:inline-flex" : "min-w-0"}>
              {c.to ? (
                <BreadcrumbLink asChild>
                  <Link to={c.to} className="truncate">{c.label}</Link>
                </BreadcrumbLink>
              ) : i === crumbs.length - 1 ? (
                <BreadcrumbPage className="max-w-[28ch] truncate font-medium">{c.label}</BreadcrumbPage>
              ) : (
                <span className="truncate">{c.label}</span>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
