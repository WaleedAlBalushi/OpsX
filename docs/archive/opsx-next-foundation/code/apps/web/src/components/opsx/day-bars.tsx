import { useId } from "react";

// Daily amounts as bars. Days AWS still marks as estimated are drawn lighter and said so; days with no row from AWS
// are absent (a gap), never drawn as zero.

interface Props {
  days: { day: string; amount: number; estimated: boolean }[];
  unit: string;
  label: string;
}

export function DayBars({ days, unit, label }: Props) {
  const id = useId();
  if (!days.length)
    return (
      <div className="flex h-36 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">
        No daily cost read yet.
      </div>
    );
  const max = Math.max(...days.map((d) => d.amount), 0.01);
  const W = 600;
  const H = 140;
  const step = W / days.length;
  const bar = Math.max(1, step * 0.7);
  const money = (v: number) => `${unit === "USD" ? "$" : ""}${v.toFixed(2)}${unit === "USD" ? "" : ` ${unit}`}`;
  return (
    <figure className="space-y-1.5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-36 w-full rounded-md border bg-muted/30"
        role="img"
        aria-labelledby={id}
      >
        <title id={id}>
          {label}: {days.length} days, highest {money(max)}, latest {money(days.at(-1)!.amount)}
        </title>
        {days.map((d, i) => {
          const h = (d.amount / max) * (H - 8);
          return (
            <rect
              key={d.day}
              x={i * step + (step - bar) / 2}
              y={H - h}
              width={bar}
              height={h}
              className={d.estimated ? "fill-chart-2/40" : "fill-chart-2"}
            >
              <title>
                {d.day}: {money(d.amount)}
                {d.estimated ? " (AWS: estimated, not final)" : ""}
              </title>
            </rect>
          );
        })}
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{days[0]!.day}</span>
        <span>0–{money(max)} a day · lighter bars: AWS estimate, not final</span>
        <span>{days.at(-1)!.day}</span>
      </div>
    </figure>
  );
}
