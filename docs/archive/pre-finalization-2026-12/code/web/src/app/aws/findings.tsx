import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Sev } from "./kit";

// Security findings grouped (owner review 1 Dec): one row per kind of risk at one severity, listing every resource it
// affects, instead of one large card per resource. The row says what is wrong in plain words, how sure OpsX is and
// what can be done; why, the response and the AWS evidence open in place. Used by AWS › Security and Resource 360°.

export interface IndicatorLike {
  id: string;
  severity: "high" | "medium" | "low" | "info";
  title: string;
  resource: { row: string; type: string; id: string; name: string; region: string } | null;
  evidence: Array<{ source: string; detail: string }>;
  limits: string;
  guide?: {
    class: string;
    plain: string;
    why: string;
    response: string;
    action: null | { kind: string; label: string };
  };
}

const CLASS: Record<string, [string, string]> = {
  configuration: ["Confirmed setting", "Read from AWS configuration."],
  exposure_path: ["Path configured, not tested", "Rule, address and route all allow it; OpsX didn't test a connection."],
  verified: ["Verified by OpsX", "OpsX tested it."],
  unknown: ["Unknown", "The input wasn't read."],
};
const ORDER = { high: 0, medium: 1, low: 2, info: 3 } as const;

export interface Group {
  key: string;
  severity: IndicatorLike["severity"];
  plain: string;
  cls: string;
  why: string;
  response: string;
  action: { label: string } | null;
  items: IndicatorLike[];
}

export function groupFindings(list: IndicatorLike[]): Group[] {
  const m = new Map<string, Group>();
  for (const i of list) {
    const kind = i.id.split(":")[0]!;
    const key = `${kind}|${i.severity}|${i.guide?.plain ?? i.title}`;
    const g = m.get(key) ?? {
      key,
      severity: i.severity,
      plain: i.guide?.plain ?? i.title,
      cls: i.guide?.class ?? "configuration",
      why: i.guide?.why ?? "",
      response: i.guide?.response ?? "",
      action: i.guide?.action ? { label: i.guide.action.label } : null,
      items: [],
    };
    g.items.push(i);
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.items.length - a.items.length);
}

/** Where a risk can be acted on: the security group's own actions (for an instance, the group named in the title). */
function actionRow(i: IndicatorLike, all: IndicatorLike[]): string | null {
  if (i.resource?.type === "security_group") return i.resource.row;
  const sg = i.title.match(/\b(sg-[0-9a-f]+)\b/)?.[1];
  return sg ? (all.find((x) => x.resource?.type === "security_group" && x.resource.id === sg)?.resource?.row ?? null) : null;
}

export function FindingGroups({ groups, all, empty }: { groups: Group[]; all: IndicatorLike[]; empty: string }) {
  if (!groups.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {groups.map((g) => (
        <GroupRow key={g.key} g={g} all={all} />
      ))}
    </ul>
  );
}

function GroupRow({ g, all }: { g: Group; all: IndicatorLike[] }) {
  const [open, setOpen] = useState(false);
  const cls = CLASS[g.cls] ?? CLASS.configuration!;
  const first = g.action ? g.items.map((i) => actionRow(i, all)).find(Boolean) : null;
  const shown = g.items.slice(0, 3);
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Sev level={g.severity} />
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="group flex min-w-0 flex-1 items-start gap-2 text-left">
          <span className="min-w-0">
            <span className="block font-medium text-foreground">{g.plain}</span>
            <span className="block text-sm text-muted-foreground">
              {g.items.length === 1 ? (g.items[0]!.resource ? g.items[0]!.resource.name || g.items[0]!.resource.id : "Account-wide") : `${g.items.length} resources`}
              {" · "}
              <span title={cls[1]}>{cls[0]}</span>
            </span>
          </span>
          <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {first && (
          <Button asChild size="sm" variant="outline">
            <Link to={`/aws/resource/${first}?tab=manage`}>{g.action!.label}</Link>
          </Button>
        )}
      </div>
      {open && (
        <div className="space-y-3 border-t bg-background/40 px-4 py-3 text-sm">
          {g.why && (
            <p>
              <span className="text-muted-foreground">Why it matters · </span>
              {g.why}
            </p>
          )}
          {g.response && (
            <p>
              <span className="text-muted-foreground">What to do · </span>
              {g.response}
            </p>
          )}
          <ul className="space-y-2">
            {g.items.map((i) => {
              const row = g.action ? actionRow(i, all) : null;
              return (
                <li key={i.id} className="rounded-lg border bg-card px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {i.resource ? (
                      <Link to={`/aws/resource/${i.resource.row}`} className="font-medium text-primary hover:underline">
                        {i.resource.name || i.resource.id}
                        <span className="ml-1.5 font-normal text-muted-foreground">{i.resource.region}</span>
                      </Link>
                    ) : (
                      <span className="font-medium">Account-wide</span>
                    )}
                    {row && row !== first && (
                      <Link to={`/aws/resource/${row}?tab=manage`} className="text-primary hover:underline">
                        {g.action!.label}
                      </Link>
                    )}
                  </div>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-muted-foreground select-none">AWS evidence</summary>
                    <p className="mt-1 text-xs">{i.title}</p>
                    <ul className="mt-1 space-y-0.5 font-mono text-xs text-muted-foreground">
                      {i.evidence.map((e) => (
                        <li key={`${e.source}${e.detail}`}>
                          {e.source}: {e.detail}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-muted-foreground">Doesn't prove: {i.limits}</p>
                  </details>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!open && g.items.length > 1 && (
        <p className="-mt-1 truncate px-4 pb-3 pl-[calc(1rem+5.5rem)] text-xs text-muted-foreground">
          {shown.map((i) => (i.resource ? i.resource.name || i.resource.id : "account")).join(", ")}
          {g.items.length > 3 ? ` and ${g.items.length - 3} more` : ""}
        </p>
      )}
    </li>
  );
}
