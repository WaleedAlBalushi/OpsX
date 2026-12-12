import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ReportButton } from "./report/generate";
import type { ReportFacts } from "./report/source";

// A side panel that keeps the page behind it usable (a list, a map): select something, read its detail, select the
// next, without losing your place. Non-modal, because a modal sheet locks scrolling with an inline <style> that the
// CSP (style-src 'self') blocks. Its width is resizable by dragging the left edge or with the arrow keys on it, and
// remembered per browser (a convenience; it works without storage). Full width on a phone.

const MIN = 360;
const MAX = 960;
const KEY = "opsx-panel-width";
const readWidth = () => {
  try {
    const n = Number(localStorage.getItem(KEY));
    return n >= MIN && n <= MAX ? n : 520;
  } catch {
    return 520;
  }
};

export function SidePanel({
  open,
  onClose,
  title,
  description,
  report,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Makes a report of what the panel shows. */
  report?: ReportFacts;
  children: ReactNode;
}) {
  const [width, setWidth] = useState(readWidth);
  const drag = useRef<{ x: number; w: number } | null>(null);
  // Keyboard: on open, focus goes to the title (not the resize handle); on close it returns to the last thing used
  // outside the panel (the row or box that opened it, or the next one chosen while it was open).
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !content.current?.contains(t)) back.current = t;
    };
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  }, [open]);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, String(width));
    } catch {
      // storage blocked: the width still works for this visit
    }
  }, [width]);
  const clamp = (w: number) => Math.round(Math.min(Math.min(MAX, window.innerWidth - 48), Math.max(MIN, w)));
  const down = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setWidth(clamp(drag.current.w + (drag.current.x - e.clientX)));
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === "ArrowLeft") setWidth((w) => clamp(w + step));
    else if (e.key === "ArrowRight") setWidth((w) => clamp(w - step));
    else return;
    e.preventDefault();
  };
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent
        ref={content}
        className="v3 w-full gap-0 overflow-y-auto sm:w-(--panel-w) sm:max-w-none"
        style={{ ["--panel-w" as string]: `${width}px` }}
        // Clicking the list or map behind it selects the next item; it doesn't close the panel (close, Escape, Back do).
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          back.current = (document.activeElement as HTMLElement | null) ?? back.current;
          e.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (back.current?.isConnected) back.current.focus();
        }}
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the panel"
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={keys}
          title="Drag, or use the arrow keys, to resize"
          className="absolute inset-y-0 left-0 hidden w-1.5 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-primary/30 focus-visible:bg-primary/50 focus-visible:outline-none sm:block"
        />
        <SheetHeader className="pr-12">
          <SheetTitle ref={heading} tabIndex={-1} className="font-heading text-lg leading-snug outline-none">{title}</SheetTitle>
          {description && <SheetDescription asChild><div>{description}</div></SheetDescription>}
          {report && <ReportButton target="panel" own={report} className="mt-1 self-start" />}
        </SheetHeader>
        <div className="space-y-5 px-4 pb-8">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

/** A labelled block inside a side panel. */
export function PanelBlock({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
