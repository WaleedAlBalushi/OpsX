import * as https from "https";
import { one, query } from "./db";
import { open } from "./security/secretbox";

// Issue notifications to Slack incoming webhooks (connection kind "slack", secret = the webhook URL).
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

export function formatIssue(
  event: "opened" | "resolved",
  i: {
    title: string;
    condition: string;
    explanation: string;
    who: string;
    conclusion?: string | null;
  },
): string {
  if (event === "resolved")
    return `:large_green_circle: Resolved — ${i.who} · ${i.title}`;
  const state = i.condition.charAt(0).toUpperCase() + i.condition.slice(1);
  return [
    `${ICON[i.condition] ?? ""} ${state} — ${i.who} · ${i.title}`,
    `Why: ${i.explanation}`,
    ...(i.conclusion ? [`OpsX investigated: ${i.conclusion}`] : []),
  ].join("\n");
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

export async function notifyIssue(
  issueId: string,
  event: "opened" | "resolved",
): Promise<void> {
  const i = await one<{
    title: string;
    condition: string;
    explanation: string;
    investigation: { conclusion?: string } | null;
    customer_id: string | null;
    customer_name: string | null;
    customer_status: string | null;
    connection_name: string | null;
  }>(
    `SELECT i.title, i.condition, i.explanation, i.investigation, i.customer_id, c.name AS customer_name,
       c.status AS customer_status, k.name AS connection_name
     FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
     WHERE i.id = $1`,
    [issueId],
  );
  if (!i || (i.customer_id && i.customer_status !== "live")) return;
  // Planned work: evidence and issues are still recorded, but nobody is paged.
  const muted = await one(
    `SELECT 1 FROM maintenance_windows m, issues x
     WHERE x.id = $1 AND m.starts_at <= NOW() AND m.ends_at > NOW()
       AND (m.customer_id = x.customer_id OR m.connection_id = x.connection_id) LIMIT 1`,
    [issueId],
  );
  if (muted) return;
  const hooks = await webhooks();
  if (!hooks.length) return;
  const text = formatIssue(event, {
    title: i.title,
    condition: i.condition,
    explanation: i.explanation,
    who: i.customer_name ?? `Shared · ${i.connection_name ?? "server"}`,
    conclusion: i.investigation?.conclusion,
  });
  let sent = false;
  for (const h of hooks) {
    const r = await postSlack(h.url, text);
    if (r.ok) sent = true;
    else console.error(`slack notification via ${h.name} failed: ${r.detail}`);
  }
  if (sent && event === "opened")
    await query("UPDATE issues SET notified_at = NOW() WHERE id = $1", [
      issueId,
    ]);
}
