import { knownLine } from "./assurance/known";
import * as https from "https";
import { one, query } from "./db";
import { open } from "./security/secretbox";
import type { Analysis } from "./assurance/situations";

// Situation notifications to Slack incoming webhooks (connection kind "slack", secret = the webhook URL).
// Only for live customers and shared (SOC-owned) servers — onboarding and shadow customers are never alerted.

// The webhook URL is a secret: only https://hooks.slack.com/... is accepted, and it is never logged.
export function slackUrl(secret: string): URL | null {
  try {
    const u = new URL(secret.trim());
    return u.protocol === "https:" && u.hostname === "hooks.slack.com"
      ? u
      : null;
  } catch {
    return null;
  }
}

export function postSlack(
  url: URL,
  text: string,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  return new Promise((resolve) => {
    const req = https.request(
      {
        method: "POST",
        hostname: url.hostname,
        path: url.pathname,
        headers: { "Content-Type": "application/json" },
        timeout: 5000,
      },
      (res) => {
        res.resume();
        resolve(
          res.statusCode === 200
            ? { ok: true }
            : { ok: false, detail: `HTTP ${res.statusCode}` },
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => resolve({ ok: false, detail: e.message }));
    req.end(JSON.stringify({ text }));
  });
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
            .join(
              " · ",
            )}${effects.length > 4 ? ` · +${effects.length - 4} more` : ""}`,
        ]
      : []),
    ...(a.impact ?? []).slice(0, 2).map((x) => `Impact: ${x}`),
    ...(a.ruledOut?.length
      ? [`Not observed: ${a.ruledOut.map((r) => r.name).join(" · ")}`]
      : []),
    ...(a.unknown?.length ? [`Still unknown: ${a.unknown.join(" ")}`] : []),
    ...(a.changes?.length
      ? [`Change at the time: ${a.changes.map((c) => c.title).join(" · ")}`]
      : []),
    ...(a.seenBefore && knownLine(a.seenBefore)
      ? [knownLine(a.seenBefore)!]
      : []),
  ].join("\n");
}

/** A plain message to every Slack connection (backup failures, for example). True when one took it. */
export async function notifyText(text: string): Promise<boolean> {
  let ok = false;
  for (const w of await webhooks()) if ((await postSlack(w.url, text)).ok) ok = true;
  return ok;
}

async function webhooks(): Promise<Array<{ name: string; url: URL }>> {
  const rows = await query<{ name: string; ciphertext: string }>(
    `SELECT k.name, s.ciphertext FROM connections k JOIN secrets s ON s.id = k.secret_id WHERE k.kind = 'slack'`,
  );
  return rows.flatMap((r) => {
    const url = slackUrl(open(r.ciphertext));
    return url ? [{ name: r.name, url }] : [];
  });
}

// Returns true when at least one webhook took the message. Onboarding and shadow customers are never alerted;
// maintenance on the customer or its server mutes it (evidence and situations are still recorded).
export async function notifySituation(
  situationId: string,
  event: "opened" | "worse" | "resolved",
): Promise<boolean> {
  const s = await one<{
    title: string;
    condition: string;
    analysis: Partial<Analysis>;
    customer_id: string | null;
    customer_name: string | null;
    customer_status: string | null;
    connection_id: string | null;
    connection_name: string | null;
    members: number;
  }>(
    `SELECT s.title, s.condition::text AS condition, s.analysis, s.customer_id, c.name AS customer_name,
       c.status AS customer_status, s.connection_id, k.name AS connection_name,
       (SELECT count(*)::int FROM issues i WHERE i.situation_id = s.id) AS members
     FROM situations s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN connections k ON k.id = s.connection_id
     WHERE s.id = $1`,
    [situationId],
  );
  if (!s || (s.customer_id && s.customer_status !== "live")) return false;
  // A window without a check list covers its customer / connection (older windows). A window from a change covers only
  // its chosen checks: the situation is muted only when every open alarm in it belongs to those checks.
  const muted = await one(
    `SELECT 1 FROM maintenance_windows m
     WHERE m.starts_at <= NOW() AND m.ends_at > NOW()
       AND ((m.baseline_item_ids IS NULL AND (m.customer_id = $1 OR m.connection_id = $2))
         OR (m.baseline_item_ids IS NOT NULL
             AND EXISTS (SELECT 1 FROM issues i WHERE i.situation_id = $3 AND i.closed_at IS NULL)
             AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.situation_id = $3 AND i.closed_at IS NULL
                             AND (i.baseline_item_id IS NULL OR NOT i.baseline_item_id = ANY(m.baseline_item_ids)))))
     LIMIT 1`,
    [s.customer_id, s.connection_id, situationId],
  );
  if (muted) return false;
  const hooks = await webhooks();
  if (!hooks.length) return false;
  const text = formatSituation(event, {
    title: s.title,
    condition: s.condition,
    who:
      s.customer_name ??
      (s.analysis.level === "opsx"
        ? "OpsX side"
        : `Shared · ${s.connection_name ?? "server"}`),
    members: s.members,
    analysis: s.analysis,
  });
  let sent = false;
  for (const h of hooks) {
    const r = await postSlack(h.url, text);
    if (r.ok) sent = true;
    else console.error(`slack notification via ${h.name} failed: ${r.detail}`);
  }
  return sent;
}
