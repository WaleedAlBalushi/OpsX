// Situation notification text and Slack URL validation. Pure: sending is the worker's job.
// Ported from main notify.ts (0d33fee).
import { knownLine } from "./known";
import type { Analysis } from "./situations";

// The webhook URL is a secret: only https://hooks.slack.com/... is accepted, and it is never logged.
export function slackUrl(secret: string): URL | null {
  try {
    const u = new URL(secret.trim());
    return u.protocol === "https:" && u.hostname === "hooks.slack.com" ? u : null;
  } catch {
    return null;
  }
}

const ICON: Record<string, string> = {
  broken: ":red_circle:",
  degraded: ":large_orange_circle:",
  unknown: ":white_circle:",
};

// One message per situation: the probable root cause, what follows from it, what it harms, what was ruled out.
export function formatSituation(
  event: "opened" | "worse" | "resolved",
  s: {
    title: string;
    condition: string;
    who: string;
    members: number;
    analysis: Partial<Analysis>;
  },
): string {
  if (event === "resolved")
    return `:large_green_circle: Resolved — ${s.who} · ${s.title}${s.members > 1 ? ` (all ${s.members} alarms recovered, verified)` : ""}`;
  const state = s.condition.charAt(0).toUpperCase() + s.condition.slice(1);
  const a = s.analysis;
  const effects = (a.chain ?? []).slice(1);
  return [
    `${ICON[s.condition] ?? ""} ${event === "worse" ? "Worse: " : ""}${state} — ${s.who} · ${s.title}`,
    ...(a.summary ? [a.summary] : []),
    ...(effects.length
      ? [
          `Effects: ${effects
            .slice(0, 4)
            .map((e) => e.title)
            .join(" · ")}${effects.length > 4 ? ` · +${effects.length - 4} more` : ""}`,
        ]
      : []),
    ...(a.impact ?? []).slice(0, 2).map((x) => `Impact: ${x}`),
    ...(a.ruledOut?.length ? [`Not observed: ${a.ruledOut.map((r) => r.name).join(" · ")}`] : []),
    ...(a.unknown?.length ? [`Still unknown: ${a.unknown.join(" ")}`] : []),
    ...(a.changes?.length ? [`Change at the time: ${a.changes.map((c) => c.title).join(" · ")}`] : []),
    ...(a.seenBefore && knownLine(a.seenBefore) ? [knownLine(a.seenBefore)!] : []),
  ].join("\n");
}
