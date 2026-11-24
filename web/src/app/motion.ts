import { useEffect, useRef, useState, type RefObject } from "react";

// Motion helpers. Script-driven animation uses the Web Animations API (allowed by the CSP, unlike injected <style>),
// and every helper checks prefers-reduced-motion first.

const QUERY = "(prefers-reduced-motion: reduce)";

export const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches;

/** Live reduced-motion preference, for components that switch behaviour (not just duration). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    const m = window.matchMedia?.(QUERY);
    if (!m) return;
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Fade and lift the element in whenever `key` changes (a page, a tab), without remounting what is inside. */
export function useEnter<T extends HTMLElement>(key: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useEffect(() => {
    // Not on the first paint after sign-in: the whole app appearing at once needs no motion.
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    if (!el || reducedMotion() || !el.animate) return;
    el.animate(
      [
        { opacity: 0, transform: "translateY(6px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, [key]);
  return ref;
}
