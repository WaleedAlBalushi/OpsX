import { one } from "../db";
import { open } from "../security/secretbox";
import type { Check } from "../setup/doctor";

// Mail for change approvals (Change Management C5). One sender, configured as an `email` connection:
//  - SMTP (any relay; STARTTLS or TLS; user + password sealed), via nodemailer 10.2.1 (pinned);
//  - Microsoft 365 through Microsoft Graph `sendMail` with an app registration (client credentials, permission
//    Mail.Send limited to the sending mailbox by the tenant admin; client secret sealed).
// Nothing here decides anything: the email only carries links to OpsX's decision page.

// nodemailer ships no TypeScript types; this is the part OpsX uses (checked in its source, smtp-connection options).
interface Transport {
  verify(): Promise<true>;
  sendMail(m: {
    from: string;
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    html: string;
  }): Promise<{ messageId?: string }>;
  close(): void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodemailer = require("nodemailer") as {
  createTransport(o: Record<string, unknown>): Transport;
};

export interface MailConn {
  id: string;
  name: string;
  provider: "smtp" | "m365";
  from: string;
  host: string;
  port: number;
  security: "starttls" | "tls" | "none";
  username: string | null;
  secret: string | null;
  tenantId?: string;
  clientId?: string;
  status: string | null;
}

export async function mailConnection(
  id?: string | null,
): Promise<MailConn | null> {
  const k = await one<{
    id: string;
    name: string;
    host: string;
    port: number;
    username: string | null;
    settings: Record<string, unknown>;
    status: string | null;
    ciphertext: string | null;
  }>(
    `SELECT k.id, k.name, k.host, k.port, k.username, k.settings, k.status::text AS status, s.ciphertext
     FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id
     WHERE k.kind = 'email' AND ($1::uuid IS NULL OR k.id = $1) ORDER BY (k.id = (SELECT mail_connection_id FROM change_settings WHERE id = 1)) DESC NULLS LAST, k.name LIMIT 1`,
    [id ?? null],
  );
  if (!k) return null;
  const s = k.settings ?? {};
  return {
    id: k.id,
    name: k.name,
    provider: s.provider === "m365" ? "m365" : "smtp",
    from: String(s.from ?? ""),
    host: k.host,
    port: k.port,
    security:
      s.security === "tls"
        ? "tls"
        : s.security === "none"
          ? "none"
          : "starttls",
    username: k.username,
    secret: k.ciphertext ? open(k.ciphertext) : null,
    tenantId: s.tenantId as string | undefined,
    clientId: s.clientId as string | undefined,
    status: k.status,
  };
}

function smtp(c: MailConn): Transport {
  return nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.security === "tls",
    requireTLS: c.security === "starttls",
    auth: c.username ? { user: c.username, pass: c.secret ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

async function graphToken(c: MailConn): Promise<string> {
  const r = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(c.tenantId ?? "")}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: c.clientId ?? "",
        client_secret: c.secret ?? "",
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const d = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    error_description?: string;
  };
  if (!r.ok || !d.access_token)
    throw new Error(
      `Microsoft sign-in failed: ${(d.error_description ?? `HTTP ${r.status}`).slice(0, 200)}`,
    );
  return d.access_token;
}

export async function sendMail(
  c: MailConn,
  m: {
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    html: string;
  },
): Promise<string> {
  if (!c.from) throw new Error("The email connection has no sender address.");
  if (c.provider === "m365") {
    const token = await graphToken(c);
    const r = await fetch(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(c.from)}/sendMail`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            subject: m.subject,
            body: { contentType: "HTML", content: m.html },
            toRecipients: m.to.map((address) => ({
              emailAddress: { address },
            })),
            ccRecipients: (m.cc ?? []).map((address) => ({
              emailAddress: { address },
            })),
          },
          saveToSentItems: true,
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (r.status !== 202)
      throw new Error(
        `Microsoft Graph refused the email: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`,
      );
    return "accepted by Microsoft Graph";
  }
  const t = smtp(c);
  try {
    const info = await t.sendMail({
      from: c.from,
      ...m,
      cc: m.cc?.length ? m.cc : undefined,
    });
    return info.messageId ? `accepted, message ${info.messageId}` : "accepted";
  } finally {
    t.close();
  }
}

// Connection Doctor for the sender: SMTP sign-in (no email sent), or a Microsoft 365 token.
export async function mailDoctor(c: MailConn): Promise<Check[]> {
  const checks: Check[] = [];
  checks.push(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.from)
      ? { name: "Sender", state: "ok", detail: `Emails come from ${c.from}.` }
      : {
          name: "Sender",
          state: "fail",
          detail: "No valid sender address.",
          fix: "Set the sender address in the connection.",
        },
  );
  try {
    if (c.provider === "m365") {
      await graphToken(c);
      checks.push({
        name: "Microsoft 365",
        state: "ok",
        detail:
          "Signed in to Microsoft Graph with the app registration (Mail.Send must be granted for the sender).",
      });
    } else {
      const t = smtp(c);
      try {
        await t.verify();
      } finally {
        t.close();
      }
      checks.push({
        name: "SMTP",
        state: c.security === "none" ? "warn" : "ok",
        detail: `${c.host}:${c.port} accepted the connection${c.username ? " and the sign-in" : ""}${c.security === "none" ? "; no encryption" : ""}.`,
        ...(c.security === "none" && {
          fix: "Use STARTTLS or TLS outside a lab.",
        }),
      });
    }
  } catch (e) {
    checks.push({
      name: c.provider === "m365" ? "Microsoft 365" : "SMTP",
      state: "fail",
      detail: (e as Error).message.slice(0, 300),
    });
  }
  return checks;
}

// ---- The approval email -------------------------------------------------------------------------------------------

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const para = (v: unknown) => esc(v).replace(/\n/g, "<br>");
const utc = (d: string) =>
  `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export interface MailChange {
  number: number;
  title: string;
  change_type: string | null;
  risk: string | null;
  customer_name: string | null;
  environment: string;
  window_start: string | null;
  window_end: string | null;
  requested_by_name: string | null;
  what_changes: string | null;
  reason: string;
  impact: string | null;
  steps: string | null;
  verification_plan: string | null;
  rollback: string | null;
  suppress_alerts: boolean;
  targets: Array<{ kind: string; name: string }>;
  evidence: Array<{
    kind: string;
    title: string;
    condition: string | null;
    summary: string;
    period_from?: string | null;
    period_to?: string | null;
  }>;
}

export function approvalEmail(
  c: MailChange,
  links: {
    approve: string;
    changes: string;
    reject: string;
    page: string;
  } | null,
  expires: string,
  // A notification recipient gets the same request without decision buttons (approving is for OpsX managers only).
  notify?: { page: string | null },
) {
  const ref = `CHG-${String(c.number).padStart(3, "0")}`;
  const when = (a: string | null, b: string | null) =>
    a && b
      ? `${new Date(a).toUTCString()} → ${new Date(b).toUTCString()}`
      : "Not scheduled yet";
  const rows: Array<[string, string]> = [
    ["Type", c.change_type ?? "—"],
    ["Risk", c.risk ?? "—"],
    ["Customer", c.customer_name ?? "No single customer"],
    ["Environment", c.environment || "—"],
    ["Resources", c.targets.map((t) => t.name).join(", ") || "—"],
    ["Window", when(c.window_start, c.window_end)],
    [
      "Alerts in the window",
      c.suppress_alerts ? "Muted for chosen checks only" : "Not muted",
    ],
    ["Requested by", c.requested_by_name ?? "—"],
  ];
  const sections: Array<[string, string | null]> = [
    ["What will change", c.what_changes],
    ["Why it is needed", c.reason],
    ["Expected impact", c.impact],
    ["Execution plan", c.steps],
    ["Verification plan", c.verification_plan],
    ["Rollback", c.rollback],
  ];
  const period = (e: MailChange["evidence"][number]) =>
    e.period_from
      ? `${utc(e.period_from)} → ${e.period_to ? utc(e.period_to) : "still open"}`
      : e.period_to
        ? `taken ${utc(e.period_to)}`
        : "";
  const risk =
    c.risk === "high" ? "#b42318" : c.risk === "medium" ? "#b54708" : "#067647";
  const button = (href: string, label: string, bg: string) =>
    `<a href="${esc(href)}" style="display:inline-block;padding:10px 18px;margin:0 8px 8px 0;border-radius:6px;background:${bg};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px">${esc(label)}</a>`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f2f4f7;font-family:Segoe UI,Arial,sans-serif;color:#101828">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f7;padding:24px 0"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">
<tr><td style="background:#0b1b33;padding:18px 24px;color:#ffffff"><div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7fd8de">OpsX · ${notify ? "Change request · for your information" : "Change approval"}</div>
<div style="font-size:20px;font-weight:600;margin-top:4px">${esc(ref)} · ${esc(c.title)}</div>
<div style="margin-top:8px;font-size:13px">Risk <span style="display:inline-block;padding:2px 8px;border-radius:10px;background:${risk};color:#fff">${esc(c.risk ?? "not set")}</span></div></td></tr>
<tr><td style="padding:20px 24px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">
${rows.map(([k, v]) => `<tr><td style="padding:5px 0;color:#475467;width:170px;vertical-align:top">${esc(k)}</td><td style="padding:5px 0">${esc(v)}</td></tr>`).join("")}
</table></td></tr>
${sections
  .filter(([, v]) => v)
  .map(
    ([k, v]) =>
      `<tr><td style="padding:10px 24px 0"><div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#475467">${esc(k)}</div><div style="font-size:14px;line-height:1.5;margin-top:3px">${para(v)}</div></td></tr>`,
  )
  .join("")}
<tr><td style="padding:14px 24px 0"><div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#475467">Evidence (${c.evidence.length})</div>
${
  c.evidence.length
    ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:14px;line-height:1.5">${c.evidence
        .slice(0, 10)
        .map(
          (e) =>
            `<li><strong>${esc(e.title)}</strong>${e.condition ? ` · observed ${esc(e.condition.replace("_", " "))}` : ""}${period(e) ? ` · ${esc(period(e))}` : ""}${e.summary ? ` — ${esc(e.summary.slice(0, 220))}` : ""}</li>`,
        )
        .join("")}</ul>`
    : `<div style="font-size:14px;margin-top:3px">None attached; the request relies on its justification.</div>`
}</td></tr>
<tr><td style="padding:20px 24px 6px">${
    notify
      ? `<div style="font-size:14px">You are receiving this for your information. Approval is decided in OpsX by an authorized manager${notify.page ? `: <a href="${esc(notify.page)}" style="color:#0e7490">view the request</a> (OpsX sign-in required)` : ""}.</div>`
      : links
        ? button(links.approve, "Approve", "#067647") +
          button(links.changes, "Request changes", "#b54708") +
          button(links.reject, "Reject", "#b42318")
        : `<div style="font-size:14px">Open OpsX › Change Management › Pending approvals to decide.</div>`
  }</td></tr>
${
  notify
    ? ""
    : `<tr><td style="padding:6px 24px 22px;font-size:12px;color:#667085;line-height:1.5">Each button opens this request in OpsX. You sign in (password and MFA) and confirm there; the link alone approves nothing.
It works once, only for you, and expires ${esc(new Date(expires).toUTCString())}. If the request is changed, this email no longer applies.${links ? ` <a href="${esc(links.page)}" style="color:#0e7490">Open the request</a>.` : ""}</td></tr>`
}
</table><div style="font-size:11px;color:#98a2b3;margin-top:10px">Sent by OpsX. OpsX never carries out the change.</div></td></tr></table></body></html>`;
  const text = [
    `${ref} · ${c.title} — ${notify ? "for your information" : "approval requested"}`,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    ...sections
      .filter(([, v]) => v)
      .flatMap(([k, v]) => [`${k}:`, String(v), ""]),
    `Evidence: ${c.evidence.length ? c.evidence.map((e) => `${e.title}${e.condition ? ` (${e.condition})` : ""}${period(e) ? ` [${period(e)}]` : ""}`).join("; ") : "none"}`,
    "",
    notify
      ? `For your information. Approval is decided in OpsX by an authorized manager.${notify.page ? ` View: ${notify.page} (sign-in required)` : ""}`
      : links
        ? `Approve: ${links.approve}\nRequest changes: ${links.changes}\nReject: ${links.reject}`
        : "Open OpsX › Change Management › Pending approvals to decide.",
    "",
    notify
      ? ""
      : `You sign in to OpsX and confirm there; the link alone approves nothing. Single use, expires ${new Date(expires).toUTCString()}.`,
  ].join("\n");
  return {
    subject: (notify
      ? `[OpsX] For information: ${ref} ${c.title}`
      : `[OpsX] Approval requested: ${ref} ${c.title}`
    ).slice(0, 200),
    html,
    text,
  };
}
