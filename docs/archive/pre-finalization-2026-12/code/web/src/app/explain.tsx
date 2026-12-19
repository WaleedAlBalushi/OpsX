import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { firstLine } from "./explain-text";

// Less text on every page (owner review 11 Dec: "the typing in the content is too much, it's noisy"). An explanation
// shows its first sentence only; the rest is one ⓘ away: on hover as a tip, on click (or tap) in place. Nothing is
// deleted, so every rule a page explains is still there for whoever needs it.

export { firstLine };

/** A text that stays one short line; long ones fold behind ⓘ. Non-string content passes through untouched. */
export function Explain({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  if (typeof children !== "string") return <>{children}</>;
  const short = firstLine(children);
  if (!short) return <span className={className}>{children}</span>;
  if (open)
    return (
      <span className={className}>
        {children}{" "}
        <button type="button" onClick={() => setOpen(false)} className="m-0 cursor-pointer appearance-none border-0 bg-transparent p-0 font-[inherit] text-primary underline-offset-2 hover:underline">Less</button>
      </span>
    );
  return (
    // A report reads the whole text, not its first sentence (report/capture.ts).
    <span data-full={children} className={cn("inline", className)}>
      {short}
      <TooltipProvider delayDuration={250}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Read the full explanation"
              onClick={() => setOpen(true)}
              className="m-0 ml-1.5 inline-grid size-[18px] translate-y-[3px] cursor-pointer appearance-none place-items-center rounded-full border-0 bg-transparent p-0 text-muted-foreground transition-colors duration-(--dur-1) hover:bg-accent hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Info className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-sm text-left leading-relaxed">{children}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}
