import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

// The motion system. One curve, three durations (app.css --dur-*), and four jobs:
//  - the page:       useRouteMotion: the shell and any tab row you stay on keep still; the content under them arrives,
//                    from the side you moved to when you switch tabs.
//  - "you are here": useIndicators / slideFrom: the highlight slides from the old choice to the new one.
//  - a new number:   useLive: a figure that changed settles in; a refresh that changed nothing moves nothing.
//  - the rest is CSS (app.css): press, hover, panels, sheets, notes, progress.
// Script-driven motion uses the Web Animations API: it runs off the main thread, can be interrupted, and the page's
// security policy allows it. Nothing waits for an animation: content is there and usable from the first frame.
// With prefers-reduced-motion everything that moves stops, and what is left is a short fade.

const QUERY = "(prefers-reduced-motion: reduce)";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

export const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches;

/** Fade in, from a few pixels away. A fade alone when motion is reduced. */
function arrive(el: Element, { x = 0, y = 0, from = 0, duration = 200 }: { x?: number; y?: number; from?: number; duration?: number }) {
  const move = !reducedMotion() && (x !== 0 || y !== 0);
  el.animate?.(
    [
      { opacity: from, ...(move ? { transform: `translate(${x}px, ${y}px)` } : {}) },
      { opacity: 1, ...(move ? { transform: "none" } : {}) },
    ],
    { duration: move ? duration : Math.min(duration, 120), easing: EASE },
  );
}

// ---- The highlight ----------------------------------------------------------------------------------------------

interface Box { x: number; y: number; w: number; h: number }
const boxIn = (el: Element, group: Element): Box => {
  const a = el.getBoundingClientRect();
  const g = group.getBoundingClientRect();
  return { x: a.left - g.left + group.scrollLeft, y: a.top - g.top + group.scrollTop, w: a.width, h: a.height };
};
const sliding = new WeakMap<Element, { anim: Animation; dx: number; dy: number; at: Box }>();
/** Where the highlight is on the screen: on its way when it was still moving, so a quick second choice never jumps. */
function onScreen(el: Element, rest: Box): Box {
  const s = sliding.get(el);
  const p = s?.anim.playState === "running" ? (s.anim.effect?.getComputedTiming().progress ?? 1) : 1;
  return p === 1 || !s ? rest : { ...rest, x: rest.x + s.dx * (1 - p), y: rest.y + s.dy * (1 - p), w: rest.w + (s.at.w - rest.w) * (1 - p), h: rest.h + (s.at.h - rest.h) * (1 - p) };
}
/** Slide the highlight (the ::after that app.css draws) from where it was. A choice made with the keyboard doesn't wait. */
function slideFrom(el: Element, now: Box, was: Box) {
  if (reducedMotion() || document.activeElement?.matches(":focus-visible") || !now.w || !now.h || !was.w || (Math.abs(was.x - now.x) < 1 && Math.abs(was.y - now.y) < 1)) return;
  try {
    const anim = el.animate([{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.w / now.w}, ${was.h / now.h})` }, { transform: "none" }], { duration: 200, easing: EASE, pseudoElement: "::after" });
    sliding.set(el, { anim, dx: was.x - now.x, dy: was.y - now.y, at: was });
  } catch {
    // An older browser without pseudo-element animation: the highlight simply appears.
  }
}

const rows = new Map<string, { box: Box; index: number; seen: number }>();
let clock = 0;
/** A tab row of links. Each page draws its own copy of the row, so the last position is remembered by its label. */
export function rememberRow(nav: HTMLElement, label: string) {
  const all = [...nav.children];
  const index = all.findIndex((a) => a.hasAttribute("aria-current"));
  if (index < 0) return;
  const box = boxIn(all[index]!, nav);
  const was = rows.get(label);
  // Only straight after the row was last on the screen: coming back later is arriving, not switching.
  if (was && was.index !== index && clock - was.seen <= 1) slideFrom(all[index]!, box, was.box);
  rows.set(label, { box, index, seen: clock });
}

const PICK = ".ox-tab, .ox-seg, .ox-nav-item, .ox-chip, .ox-pick";
const GROUP = '[role="tablist"], [role="radiogroup"], [role="group"], [data-sidebar="content"], nav, ul:has(.ox-pick)';
const ON = ["aria-selected", "aria-pressed", "aria-checked", "data-active"];
/** Choices that stay on the page (segmented switches, filters, the sidebar): slide the highlight, and let what they control answer. */
export function useIndicators() {
  useEffect(() => {
    const obs = new MutationObserver((list) => {
      const groups = new Map<Element, { on?: Element; off?: Element }>();
      for (const m of list) {
        const el = m.target as Element;
        const now = el.getAttribute(m.attributeName!);
        if (now === m.oldValue || !el.matches(PICK)) continue;
        const g = el.closest(GROUP);
        if (!g) continue;
        const pair = groups.get(g) ?? {};
        if (now === "true") pair.on = el;
        else if (m.oldValue === "true") pair.off = el;
        groups.set(g, pair);
      }
      for (const [g, { on, off }] of groups) {
        if (on && off) slideFrom(on, boxIn(on, g), onScreen(off, boxIn(off, g)));
        if (!on || on.matches(".ox-pick") || g.closest("header, [data-sidebar]") || on.closest(".ox-report")) continue;
        // What the choice controls follows its row: a view arrives, a filtered list answers with a short dip.
        let holder: Element | null = g;
        for (let i = 0; i < 3 && holder && !holder.nextElementSibling; i++) holder = holder.parentElement;
        const tabs = g.getAttribute("role") === "tablist";
        for (let s = holder?.nextElementSibling ?? null; s; s = s.nextElementSibling) arrive(s, tabs ? { x: off ? Math.sign(boxIn(on, g).x - boxIn(off, g).x) * 10 : 0, duration: 200 } : { from: 0.5, duration: 160 });
      }
    });
    obs.observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ON });
    return () => obs.disconnect();
  }, []);
}

// ---- The page ---------------------------------------------------------------------------------------------------

/** A tab row that was already there, and the content that follows it: rows keep still, the rest arrives. */
export function arriving(root: Element, kept: ReadonlySet<string>, still: ReadonlySet<string>): Element[] {
  const isKept = (n: Element) => kept.has(n.getAttribute("data-tabs") ?? "");
  const out: Element[] = [];
  for (const el of root.children) {
    if (el.hasAttribute("data-tabs") && isKept(el)) continue;
    if ([...el.querySelectorAll("[data-tabs]")].some(isKept)) out.push(...arriving(el, kept, still));
    // Above the row: the same customer name on both pages is not new.
    else if (!still.has(el.textContent ?? "")) out.push(el);
  }
  return out;
}

// Kept by a listener: asking for scrollY here would make the browser lay out the new page twice.
let scrolled = false;
if (typeof window !== "undefined") window.addEventListener("scroll", () => (scrolled = window.scrollY > 0), { passive: true });

/** Page and tab changes. Runs before the first paint of the new page, so it never flashes at full strength first. */
export function useRouteMotion<T extends HTMLElement>(key: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const before = useRef<{ tabs: Map<string, number>; texts: Set<string> } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const found = [...el.querySelectorAll<HTMLElement>("[data-tabs]")];
    const tabs = new Map(found.map((n) => [n.getAttribute("data-tabs")!, [...n.children].findIndex((a) => a.hasAttribute("aria-current"))]));
    const texts = new Set(found.slice(0, 1).flatMap((n) => [...(n.parentElement?.children ?? [])].filter((s) => s.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING).map((s) => s.textContent ?? "")));
    const was = before.current;
    before.current = { tabs, texts };
    clock++;
    // Every row on this page was on the screen now, also one whose own tab didn't change.
    for (const k of tabs.keys()) {
      const r = rows.get(k);
      if (r) r.seen = clock;
    }
    // Not on the first paint after sign-in: the whole app appearing at once needs no motion.
    if (!was) return;
    const kept = new Set([...tabs.keys()].filter((k) => was.tabs.has(k)));
    const moved = [...kept].find((k) => was.tabs.get(k) !== tabs.get(k));
    const dir = moved ? Math.sign(tabs.get(moved)! - was.tabs.get(moved)!) : 0;
    if (!kept.size) {
      // Another page: it starts at its top, and arrives as one piece.
      if (scrolled) window.scrollTo({ top: 0 });
      arrive(el, { y: 8, duration: 220 });
      return;
    }
    arriving(el, kept, was.texts).forEach((x) => arrive(x, { x: dir * 12, y: dir ? 0 : 4, duration: 200 }));
  }, [key]);
  return ref;
}

// ---- A figure that changed --------------------------------------------------------------------------------------

/** For the element that shows a live figure: when its text changes while it is on the screen, it settles in. */
export function useLive<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  const was = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = el.textContent ?? "";
    if (was.current !== null && was.current !== now) arrive(el, { y: 5, from: 0.15, duration: 260 });
    was.current = now;
  });
  return ref;
}
