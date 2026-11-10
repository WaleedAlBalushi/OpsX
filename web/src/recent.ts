import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

// Recently opened resources (UI modernization Phase 3): the last 5 customers, problems, sources, servers, changes or
// workflows this browser opened, for the sidebar's "Recent" group. A per-browser convenience only: kept in
// localStorage, never sent anywhere, and the sidebar works the same when storage is blocked.

export interface Recent {
  path: string;
  label: string;
  kind: string;
  at: number;
}

const KEY = "opsx-recent";
const MAX = 5;
// Pages that are one resource, and what to call it.
const KINDS: Array<[RegExp, string]> = [
  [/^\/customers\/[0-9a-f-]{36}$/, "Customer"],
  [/^\/issues\/situations\/[0-9a-f-]{36}$/, "Problem"],
  [/^\/issues\/[0-9a-f-]{36}$/, "Alarm"],
  [/^\/telemetry\/source\/[^/]+\/[^/]+\/[^/]+$/, "Source"],
  [/^\/infrastructure\/[0-9a-f-]{36}$/, "Server"],
  [/^\/changes\/[0-9a-f-]{36}$/, "Change"],
  [/^\/workflows\/[0-9a-f-]{36}$/, "Workflow"],
];

export const kindOf = (path: string) =>
  KINDS.find(([re]) => re.test(path))?.[1] ?? null;

function load(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v)
      ? v.filter((x) => typeof x?.path === "string").slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}
function save(list: Recent[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage blocked: the list lives for this visit only
  }
}

// The label is the page's own last breadcrumb, read once the page has rendered it.
function pageLabel(): string | null {
  const here = document.querySelector(
    "#topbar-slot .here, .topbar .crumbs .here",
  );
  const t = here?.textContent?.trim();
  return t && t !== "OpsX" ? t.slice(0, 80) : null;
}

export function useRecent(): Recent[] {
  const { pathname } = useLocation();
  const [list, setList] = useState<Recent[]>(load);
  useEffect(() => {
    const kind = kindOf(pathname);
    if (!kind) return;
    // Pages load their data first; take the label when it appears (or give up after a few seconds).
    let tries = 0;
    const t = setInterval(() => {
      const label = pageLabel();
      if (!label && ++tries < 10) return;
      clearInterval(t);
      const next = [
        { path: pathname, label: label ?? kind, kind, at: Date.now() },
        ...load().filter((r) => r.path !== pathname),
      ].slice(0, MAX);
      save(next);
      setList(next);
    }, 500);
    return () => clearInterval(t);
  }, [pathname]);
  return list;
}
