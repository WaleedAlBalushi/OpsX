import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { Block, ReportDoc, Section } from "./model";

// How a page gives a report its evidence. Nothing here draws anything:
//  - a chart, matrix or diagram registers its own data (useBlock), so paper gets the numbers, not a picture of a screen;
//  - a page adds what only it knows (useReportFacts): the resource, findings, causes, steps, proof;
//  - while a report is read, tables show every filtered row instead of one page of them (useWholeTable).

type Make = (el: Element) => Block | Block[] | null;
const blocks = new WeakMap<Element, () => Block | Block[] | null>();
export const blockOf = (el: Element) => blocks.get(el);

/** A ref for the element that stands for this data in a report. `null` leaves the element out. */
export function useBlock(make: Make) {
  const latest = useRef(make);
  latest.current = make;
  return useCallback((el: Element | null) => {
    if (el) blocks.set(el, () => latest.current(el));
  }, []);
}

export interface ReportFacts extends Partial<Pick<ReportDoc, "title" | "kind" | "customer" | "resource" | "period" | "timeZone" | "filters" | "summary" | "proof">> {
  customerId?: string | null;
  /** Sections before and after what the page shows. May read more from the API. */
  before?: () => Section[] | Promise<Section[]>;
  after?: () => Section[] | Promise<Section[]>;
  /** The page's own document replaces the reading of the page. */
  whole?: boolean;
}
const facts: Array<{ current: ReportFacts | null }> = [];
/** Only what a page really knows counts: an undefined field never hides an outer one. */
export const pageFacts = (): ReportFacts => Object.assign({}, ...facts.map((f) => Object.fromEntries(Object.entries(f.current ?? {}).filter(([, v]) => v !== undefined)))) as ReportFacts;
/** The innermost page wins, field by field. A workspace around it (a customer) gives its facts as `base`. */
export function useReportFacts(f: ReportFacts | null, base = false) {
  const ref = useRef(f);
  ref.current = f;
  useEffect(() => {
    if (base) facts.unshift(ref);
    else facts.push(ref);
    return () => void facts.splice(facts.indexOf(ref), 1);
  }, [base]);
}

// ---- Whole tables while reading ---------------------------------------------------------------------------------

export const ROWS_MAX = 1000;
let reading = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** True only while a report reads the page. */
export const useWholeTable = () => useSyncExternalStore(subscribe, () => reading, () => false);

/**
 * A list that stops at `n` on the screen ("Show all 52") holds all of it in a report. Works in any component that reads
 * data: useLoad re-renders it while a report reads the page.
 */
export const capAll = (n: number | undefined) => (reading ? ROWS_MAX : n);

/** Run `fn` with every table showing all its rows, in one task, so nothing of it reaches the screen. */
export function withWholeTables<T>(fn: () => T): T {
  const set = (v: boolean) =>
    flushSync(() => {
      reading = v;
      listeners.forEach((l) => l());
    });
  set(true);
  try {
    return fn();
  } finally {
    set(false);
  }
}

// ---- Every tab of a page ----------------------------------------------------------------------------------------

let expanded = false;
let tabbed = 0;
const tabs = new Set<() => void>();
const onTabs = (l: () => void) => {
  tabs.add(l);
  tabbed++;
  return () => {
    tabs.delete(l);
    tabbed--;
  };
};
/** True while a report is prepared: a page with views of one object then draws all of them, so none is missing. */
export const useAllTabs = () => useSyncExternalStore(onTabs, () => expanded, () => false);

/** Open every view, wait until what they read has arrived (at most 8 s), run `fn`, and put the page back. */
export async function withAllTabs<T>(root: Element, fn: () => T | Promise<T>): Promise<T> {
  const set = (v: boolean) => {
    expanded = v;
    tabs.forEach((l) => l());
  };
  const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const open = tabbed > 0;
  if (open) set(true);
  try {
    let calm = 0;
    // Always leave the caller's effect first: inside one, React postpones flushSync and lists would stay short.
    await pause(open ? 60 : 0);
    for (let i = 0; i < 100 && calm < (open ? 3 : 1); i++) {
      calm = root.querySelector('[aria-busy="true"]') ? 0 : calm + 1;
      if (calm < (open ? 3 : 1)) await pause(80);
    }
    return await fn();
  } finally {
    if (open) set(false);
  }
}
