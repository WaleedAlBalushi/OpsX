import { createHash } from "node:crypto";
import {
  HttpException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import type { Response } from "express";
import { catchError, from, mergeMap, Observable, throwError } from "rxjs";
import type { AuthedRequest } from "./auth/guard";
import { audit, clientIp } from "./audit";
import { one } from "./db";
import { context, runAs } from "./request-context";

// One recorder for every change made through OpsX: "perform the work,
// automatically track it and share it with management when needed". It wraps every writing request (POST, PUT, PATCH,
// DELETE) of a signed-in user:
//  - a handler that already writes its own audit entry (most do, with the right words and before/after values) is left
//    alone; the recorder only remembers that entry's id;
//  - a handler that changed something without an audit entry gets a generic one (who, what, where, the request with
//    secrets removed, the result);
//  - a request that fails gets a failure entry, unless its handler recorded the failure itself.
// The id of the entry goes back in the X-OpsX-Change header, so the page can offer "Send to manager" for exactly that
// change. The worker copies audit entries into the hash-chained activity log (activity/ingest.ts), which is what Change
// History shows. Reads sent as POST (previews, checks, tests, searches) are not changes and are skipped.

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Not changes: sign-in and generated reports (both audited by their handlers), reads and dry runs that happen to be POSTs, and a map's saved layout.
const SKIP_PREFIX = /^\/api\/(auth\/|splunk\/search\/runs|change-history\/shared\/[^/]+\/seen$|reports\/documents$)/;
const SKIP_LAST =
  /\/(preview|preview\.html|check|checks|test|doctor|try|validate|dry-run|status|logs|install-command|notify-test|download|refresh|discover|investigate|layout(\/[^/]+)?)$/;

export function isChangeRequest(method: string, path: string): boolean {
  if (!MUTATING.has(method)) return false;
  const p = path.split("?")[0]!.replace(/\/+$/, "");
  return !SKIP_PREFIX.test(p) && !SKIP_LAST.test(p);
}

// ---- Redaction: nothing secret reaches the record ---------------------------------------------------------------

const SECRET_KEY = /pass|secret|token|credential|private|cookie|authori[sz]ation|session|ciphertext|signature|apikey|api_key|accesskey|access_key|^key$|_key$|Key$|otp|mfa/i;
// File and configuration bodies may hold secrets in plain text: their size and fingerprint are kept, not the text.
const CONTENT_KEY = /^(content|contents|text|body|conf|file|data|script|code|stanza|raw|payload)$/i;
const SECRET_VALUE = /-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AGE-SECRET-KEY-1|xox[abpr]-|hooks\.slack\.com\/services\//;

export function redact(v: unknown, depth = 0, key = ""): unknown {
  if (v === null || v === undefined) return v;
  if (key && typeof v !== "boolean" && SECRET_KEY.test(key)) return "[hidden]";
  if (typeof v === "string") {
    if (SECRET_VALUE.test(v)) return "[hidden]";
    if (key && CONTENT_KEY.test(key) && v.length > 80)
      return `[${v.length} characters, sha256 ${createHash("sha256").update(v).digest("hex").slice(0, 12)}]`;
    return v.length > 300 ? `${v.slice(0, 300)}…` : v;
  }
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (Buffer.isBuffer(v)) return `[file, ${v.length} bytes]`;
  if (depth >= 3) return Array.isArray(v) ? `[${v.length} items]` : "[…]";
  if (Array.isArray(v)) {
    const out = v.slice(0, 20).map((x) => redact(x, depth + 1));
    return v.length > 20 ? [...out, `… ${v.length - 20} more`] : out;
  }
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 40)) out[k] = redact(x, depth + 1, k);
    return out;
  }
  return String(v);
}

// "/api/recovery/schedules/:id/state" → "recovery.schedules.state"; the verb says what happened to it.
export function actionOf(method: string, route: string): string {
  const parts = route
    .replace(/^\/?api\//, "")
    .split("/")
    .filter((s) => s && !s.startsWith(":"));
  const verb = method === "DELETE" ? "removed" : method === "POST" ? null : "updated";
  return [...parts, ...(verb ? [verb] : [])].join(".") || "request";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function customerOf(req: AuthedRequest): string | null {
  const b = (req.body ?? {}) as Record<string, unknown>;
  for (const v of [b.customerId, b.customer_id, (req.query as Record<string, unknown>)?.customerId])
    if (typeof v === "string" && UUID.test(v)) return v;
  const m = req.originalUrl.match(/\/api\/customers\/([0-9a-f-]{36})/i);
  return m ? m[1]! : null;
}

@Injectable()
export class ChangeRecorder implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    if (!req.auth?.user || !MUTATING.has(req.method)) return next.handle();
    const who = { id: req.auth.user.id, username: req.auth.user.username, role: req.auth.user.role };
    // Browsers send Sec-Fetch-Site; opsxctl and scripts don't.
    const origin = req.headers["sec-fetch-site"] ? "web" : "api";
    // Not a change by itself (a test, a preview): no entry, but whatever it does write still names its author.
    if (!isChangeRequest(req.method, req.originalUrl ?? req.url)) return new Observable((sub) => runAs(origin, who, () => next.handle().subscribe(sub)));
    const started = Date.now();
    const route = (req.route as { path?: string } | undefined)?.path ?? req.path;
    const base = () => {
      const params = Object.fromEntries(Object.entries(req.params ?? {}).map(([k, v]) => [k, String(v)]));
      const id = params.id ?? Object.values(params)[0] ?? null;
      const parts = route.replace(/^\/?api\//, "").split("/").filter((s) => s && !s.startsWith(":"));
      return {
        target: id ? { type: parts.slice(0, 2).join("_") || "opsx", id } : null,
        detail: {
          via: "recorder",
          method: req.method,
          route: `/${route.replace(/^\/+/, "")}`,
          params,
          request: redact(req.body ?? {}),
          customer_id: customerOf(req),
          took_ms: Date.now() - started,
        } as Record<string, unknown>,
      };
    };
    const setHeader = () => {
      const id = context()?.audited.at(-1);
      if (id && !res.headersSent) res.setHeader("X-OpsX-Change", id);
    };
    const onOk = async () => {
      try {
        if (!context()?.audited.length) {
          const b = base();
          await recordAudit(req, actionOf(req.method, route), b.target, { ...b.detail, status: res.statusCode, ok: true });
        }
        setHeader();
      } catch (e) {
        // A record that can't be written never turns a change that worked into an error for the engineer.
        console.error(`change recorder: ${(e as Error).message}`);
      }
    };
    const onFail = async (err: unknown) => {
      try {
        if (!context()?.audited.length) {
          const b = base();
          const status = err instanceof HttpException ? err.getStatus() : 500;
          const message = err instanceof HttpException ? httpMessage(err) : "The request failed inside OpsX.";
          await recordAudit(req, `${actionOf(req.method, route)}.failed`, b.target, { ...b.detail, status, ok: false, error: String(redact(message)) });
        }
        setHeader();
      } catch (e) {
        console.error(`change recorder: ${(e as Error).message}`);
      }
    };
    // The handler runs inside the store, so audit() calls it makes (however deep, however async) are seen here.
    return new Observable((sub) =>
      runAs(origin, who, () =>
        next
          .handle()
          .pipe(
            mergeMap(async (value) => {
              await onOk();
              return value;
            }),
            catchError((err: unknown) => from(onFail(err)).pipe(mergeMap(() => throwError(() => err)))),
          )
          .subscribe(sub),
      ),
    );
  }
}

function httpMessage(e: HttpException): string {
  const r = e.getResponse();
  if (typeof r === "string") return r;
  const m = (r as { message?: unknown }).message;
  return Array.isArray(m) ? m.join("; ") : typeof m === "string" ? m : e.message;
}

async function recordAudit(
  req: AuthedRequest,
  action: string,
  target: { type: string; id?: string } | null,
  detail: Record<string, unknown>,
): Promise<void> {
  if (typeof detail.customer_id === "string") {
    const c = await one<{ name: string }>("SELECT name FROM customers WHERE id = $1", [detail.customer_id]);
    if (c) detail.customer = c.name;
    else delete detail.customer_id;
  } else delete detail.customer_id;
  await audit(req.auth.user, action, target, detail, clientIp(req));
}
