import type { Check, CheckState } from "../setup/doctor";
import { Endpoint, FailureKind, Limits, requestJson, Result } from "./http";

// Splunk connector (REST, port 8089, token auth). Read-only: only GET and search requests.
// Required role setup: docs/operations/splunk-setup.md

export interface SplunkTarget extends Endpoint {
  username: string | null;
  token: string | null;
}

export interface SplunkContext {
  username: string;
  roles: string[];
  capabilities: string[];
}
export interface IndexActivity {
  index: string;
  events: number;
  lastEvent: Date | null;
}

const REQUIRED_CAPABILITIES = ["search"];
// Read-only extras, each with what OpsX loses without it. Granted by splunklink.py on every new connection.
const RECOMMENDED_CAPABILITIES: Record<string, string> = {
  list_health: "Splunk's health report",
  license_read: "the licensed daily volume (Splunk licence)",
};

// Run on the Splunk server by its admin: gives OpsX's own role (made by splunklink.py) the read-only capabilities above.
// The password is asked by curl itself, so it is never on the command line; Splunk replaces the role's list with these.
export const roleFixCommand = (port: number): string =>
  `read -rp "Splunk admin username: " U && curl -sk -u "$U" -o /dev/null -w "Splunk answered %{http_code} (200 = done)\\n" ` +
  `https://127.0.0.1:${port}/services/authorization/roles/opsx_reader ` +
  Object.keys(RECOMMENDED_CAPABILITIES)
    .map((c) => `-d capabilities=${c}`)
    .join(" ");
// The health check's finding, added to the Doctor's last result (runner.ts) when Splunk refuses the licence read.
export const licenceDeniedCheck = (detail: string): Check => ({
  name: "Licence permission",
  state: "warn",
  detail: `Seen by the health check: Splunk refused the licence read (${detail}).`,
  fix: "Run the Doctor again: it names the missing capability and, for OpsX's own role, shows a one-line fix.",
});
// Any of these means the account can change Splunk — more than OpsX needs.
const POWERFUL_ROLES = ["admin", "sc_admin"];
const POWERFUL_CAPABILITIES = [
  "admin_all_objects",
  "delete_by_keyword",
  "edit_user",
  "edit_roles",
  "change_authentication",
  "edit_tokens_all",
  "edit_server",
];

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;

export function parseContext(body: unknown): SplunkContext | null {
  const content = (
    body as { entry?: Array<{ content?: Record<string, unknown> }> }
  )?.entry?.[0]?.content;
  const roles = strings(content?.roles);
  const capabilities = strings(content?.capabilities);
  if (typeof content?.username !== "string" || !roles || !capabilities)
    return null;
  return { username: content.username, roles, capabilities };
}

export function parseResults(
  body: unknown,
): Array<Record<string, unknown>> | null {
  const results = (body as { results?: unknown })?.results;
  return Array.isArray(results) ? results : null;
}

export function parseIndexActivity(
  rows: Array<Record<string, unknown>>,
): IndexActivity[] {
  return rows
    .filter((r) => typeof r.index === "string")
    .map((r) => {
      const last = Number(r.last_time);
      return {
        index: r.index as string,
        events: Number(r.count) || 0,
        lastEvent:
          Number.isFinite(last) && last > 0 ? new Date(last * 1000) : null,
      };
    })
    .sort((a, b) => b.events - a.events);
}

export function ago(date: Date, now = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// Runs a blocking (oneshot) search. Times are Splunk time modifiers or epoch seconds.
export function search(
  t: SplunkTarget,
  spl: string,
  earliest: string,
  latest = "now",
  limits?: Limits,
  // Extra job parameters Splunk enforces itself (max_count, max_time, count). Workflow searches always set them.
  extra?: Record<string, string>,
): Promise<Result<unknown>> {
  return requestJson(t, "/services/search/jobs", {
    bearer: t.token ?? undefined,
    limits,
    form: {
      search: spl,
      exec_mode: "oneshot",
      output_mode: "json",
      earliest_time: earliest,
      latest_time: latest,
      count: "0",
      ...(extra ?? {}),
    },
  });
}

const FIX: Record<FailureKind, string> = {
  auth_failed:
    "Check the token is correct, enabled and not expired (Splunk → Settings → Tokens). OpsX uses Splunk authentication tokens, not passwords.",
  permission_denied:
    "Give the OpsX role the missing capability (see docs/operations/splunk-setup.md).",
  timeout: "Splunk is slow or overloaded — check splunkd on that server.",
  unreachable:
    "Check splunkd is running and the security group allows OpsX on this port.",
  untrusted_certificate: "Trust the certificate in the TLS step first.",
  unavailable:
    "Splunk is running but refused the request. Common causes: free disk space below Splunk's minimum for searches, a search concurrency limit, or a licence block. Splunk's own message is shown above; also check splunkd.log on that server.",
  bad_response:
    "Check this is Splunk's management port (8089), not Splunk Web or HEC.",
};

function failed(name: string, r: { kind: FailureKind; detail: string }): Check {
  if (r.kind === "untrusted_certificate")
    return {
      name,
      state: "skip",
      detail:
        "Not run — OpsX does not send the token until the certificate is trusted.",
    };
  return {
    name,
    state: "fail",
    detail: `${r.kind.replace("_", " ")}: ${r.detail}`,
    fix: FIX[r.kind],
  };
}

const worst = (states: CheckState[]): CheckState =>
  states.includes("fail") ? "fail" : states.includes("warn") ? "warn" : "ok";

// Connection Doctor steps 4–6 for Splunk: Login → Permission → Test query.
export async function splunkChecks(
  t: SplunkTarget,
  now = new Date(),
): Promise<Check[]> {
  const blocked = (name: string): Check => ({
    name,
    state: "skip",
    detail: "Not run — fix the step above first.",
  });
  if (!t.token)
    return [
      {
        name: "Login",
        state: "fail",
        detail: "No token stored for this connection.",
        fix: "Delete and add the connection again with the Splunk token.",
      },
      blocked("Permission"),
      blocked("Test query"),
    ];

  // 4. Login
  const res = await requestJson(
    t,
    "/services/authentication/current-context?output_mode=json",
    {
      bearer: t.token,
    },
  );
  if (!res.ok)
    return [failed("Login", res), blocked("Permission"), blocked("Test query")];
  const ctx = parseContext(res.value);
  if (!ctx)
    return [
      failed("Login", {
        kind: "bad_response",
        detail: "Unexpected answer to current-context.",
      }),
      blocked("Permission"),
      blocked("Test query"),
    ];
  const sameUser = !t.username || t.username === ctx.username;
  const login: Check = {
    name: "Login",
    state: sameUser ? "ok" : "warn",
    detail: `Signed in as ${ctx.username} (roles: ${ctx.roles.join(", ") || "none"}).`,
    ...(!sameUser && {
      fix: `The token belongs to "${ctx.username}", but the connection says "${t.username}". Use a token issued to the OpsX account.`,
    }),
  };

  // 5. Permission
  const states: CheckState[] = [];
  const notes: string[] = [];
  const fixes: string[] = [];
  const missing = REQUIRED_CAPABILITIES.filter(
    (c) => !ctx.capabilities.includes(c),
  );
  if (missing.length) {
    states.push("fail");
    notes.push(`missing ${missing.join(", ")}`);
    fixes.push(
      `Add capability ${missing.join(", ")} (or inherit the "user" role).`,
    );
  }
  const optional = Object.keys(RECOMMENDED_CAPABILITIES).filter(
    (c) => !ctx.capabilities.includes(c),
  );
  // Only OpsX's own role is changed by the command; any other role is the admin's to change.
  const ownRole = ctx.roles.includes("opsx_reader");
  if (optional.length) {
    states.push("warn");
    notes.push(`no ${optional.join(", ")}`);
    fixes.push(
      `Add ${optional.join(", ")} so OpsX can read ${optional.map((c) => RECOMMENDED_CAPABILITIES[c]).join(" and ")}.` +
        (ownRole
          ? " Run the command below on the Splunk server; the connection stays as it is."
          : ""),
    );
  } else
    notes.push(`${Object.keys(RECOMMENDED_CAPABILITIES).join(", ")} ✓`);
  if (!missing.length) {
    // splunkd writes to _internal all the time, so zero events means the role cannot read it.
    const probe = await search(
      t,
      "| tstats count where index=_internal",
      "-15m",
    );
    const rows = probe.ok ? parseResults(probe.value) : null;
    const count = Number(rows?.[0]?.count ?? 0);
    if (!probe.ok) {
      states.push("warn");
      notes.push(`_internal not checked (${probe.kind.replace("_", " ")})`);
    } else if (count > 0) notes.push("_internal readable ✓");
    else {
      states.push("warn");
      notes.push("_internal not readable");
      fixes.push(
        "Add _internal to the role's searchable indexes — OpsX needs it for ingestion and licence evidence.",
      );
    }
  }
  const powerful = [
    ...ctx.roles.filter((r) => POWERFUL_ROLES.includes(r)),
    ...ctx.capabilities.filter((c) => POWERFUL_CAPABILITIES.includes(c)),
  ];
  if (powerful.length) {
    states.push("warn");
    notes.push(`more access than needed: ${powerful.join(", ")}`);
    fixes.push('OpsX only reads. Use a role that inherits only "user".');
  }
  const permission: Check = {
    name: "Permission",
    state: worst(states),
    detail: `search ${missing.length ? "✗" : "✓"} · ${notes.join(" · ")}.`,
    ...(fixes.length > 0 && { fix: fixes.join(" ") }),
    ...(optional.length > 0 &&
      ownRole && { command: roleFixCommand(t.port) }),
  };
  if (missing.length) return [login, permission, blocked("Test query")];

  // 6. Test query — which indexes this account sees, how much and how fresh (last 24 h).
  const q = await search(
    t,
    "| tstats count max(_time) as last_time where index=* by index",
    "-24h",
  );
  if (!q.ok) return [login, permission, failed("Test query", q)];
  const rows = parseResults(q.value);
  if (!rows)
    return [
      login,
      permission,
      failed("Test query", {
        kind: "bad_response",
        detail: "Search answer has no results.",
      }),
    ];
  const indexes = parseIndexActivity(rows);
  const test: Check = indexes.length
    ? {
        name: "Test query",
        state: "ok",
        detail:
          `${indexes.length} index${indexes.length > 1 ? "es" : ""} with events in the last 24 h: ` +
          indexes
            .slice(0, 5)
            .map(
              (i) =>
                `${i.index} ${i.events.toLocaleString("en-US")}${i.lastEvent ? ` (last ${ago(i.lastEvent, now)})` : ""}`,
            )
            .join(", ") +
          (indexes.length > 5 ? ", …" : "") +
          ".",
      }
    : {
        name: "Test query",
        state: "warn",
        detail:
          "Search works, but no events in the last 24 h in the indexes this account can see.",
        fix: "Check the role's searchable indexes, and that data is arriving.",
      };
  return [login, permission, test];
}
