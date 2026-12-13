// The OpsX logo: the name itself. "Ops" in the heading font and an X drawn at the same cap height: one stroke runs
// through in teal, the other passes behind it. The X alone is the favicon (public/favicon.svg) and the folded sidebar.
// Colours come from the surroundings: the text colour, and --logo-x (teal unless a page sets it).
import { cn } from "@/lib/utils";

/** The X. Its height is the capital letters' height of the text it stands in, so it sits on the same line. */
export function BrandX({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 66 71" aria-hidden className={cn("inline-block h-[0.71em] w-auto align-baseline", className)} style={{ height: "0.71em", width: "auto" }}>
      <path d="M0 0h17l49 71H49z" style={{ fill: "var(--logo-x, var(--primary))" }} />
      <path d="M49 0h17L44.5 31.2 36 18.8zM17 71H0l21.5-31.2 8.5 12.4z" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="OpsX" className={cn("ox-wordmark", className)}>
      <span aria-hidden>Ops</span>
      <BrandX />
    </span>
  );
}

/** The logo as it stands at the top of the sidebar, the sign-in page and a report. */
export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("ox-brand", className)}>
      <Wordmark />
      <span className="ox-brand-line">SOC Engineering</span>
    </span>
  );
}
