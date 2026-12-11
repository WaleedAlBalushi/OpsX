import { knownLine } from "./assurance/known";
import { mailConnection, sendMail } from "./assurance/change-mail";
import { one, query } from "./db";
import type { Analysis } from "./assurance/situations";

// Notifications go by email only (owner, 11 Dec: Slack removed). The organization's email sender (Settings ›
// Connections, the one change emails use) writes to every active SOC lead and admin with an address. Only for live
// customers and shared (SOC-owned) servers — onboarding and shadow customers are never alerted. Each send is written
// to notification_log (delivery status) without the message body's secrets: the text never carries any.

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Email `text` to the leads. Returns whether the sender accepted it; never throws. */
export async function emailLeads(subject: string, text: string, kind: string, ref: string | null = null): Promise<boolean> {
  const to = (
    await query<{ email: string }>(
      "SELECT email FROM users WHERE NOT disabled AND role IN ('soc_lead', 'admin') AND email IS NOT NULL AND email <> '' ORDER BY email",
    )
  ).map((r) => r.email).slice(0, 20);
  const mail = await mailConnection().catch(() => null);
  // No sender or nobody to tell: nothing is attempted (the Notifications page says so), nothing is logged.
  if (!mail || !to.length) return false;
  let ok = false;
  let detail: string;
  {
    try {
      detail = await sendMail(mail, { to, subject: subject.slice(0, 200), text, html: `<pre style="font:14px/1.5 system-ui,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` });
      ok = true;
    } catch (e) {
      detail = (e as Error).message.slice(0, 300);
      console.error(`email notification failed: ${detail}`);
    }
  }
  await query(
    "INSERT INTO notification_log (kind, ref, subject, recipients, ok, detail) VALUES ($1, $2, $3, $4, $5, $6)",
    [kind, ref, subject.slice(0, 200), to.length, ok, detail],
  ).catch(() => undefined);
  return ok;
}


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
    return `Resolved — ${s.who} · ${s.title}${s.members > 1 ? ` (all ${s.members} alarms recovered, verified)` : ""}`;
  const state = s.condition.charAt(0).toUpperCase() + s.condition.slice(1);
  const a = s.analysis;
  const effects = (a.chain ?? []).slice(1);
  return [
    `${event === "worse" ? "Worse: " : ""}${state} — ${s.who} · ${s.title}`,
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

/** A plain notice to the leads by email (backup failures, for example). True when the sender took it. */
export async function notifyText(text: string): Promise<boolean> {
  return emailLeads(`[OpsX] ${text.split("\n")[0]!.slice(0, 150)}`, text, "backup.problem");
}

// Returns true when the email sender took the message. Onboarding and shadow customers are never alerted;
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
  // A failed send is retried by the next correlation run; at most one attempt per situation and event every 15 min.
  const recent = await one(
    "SELECT 1 FROM notification_log WHERE ref = $1 AND kind = $2 AND at > NOW() - INTERVAL '15 minutes'",
    [situationId, `situation.${event}`],
  ).catch(() => null);
  if (recent) return false;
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
  return emailLeads(`[OpsX] ${text.split("\n")[0]}`.slice(0, 200), text, `situation.${event}`, situationId);
}
