// The global guard: every route is denied unless the session, the role and the customer scope allow it.
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import {
  loadSession,
  nextStage,
  parseCookies,
  Role,
  SESSION_COOKIE,
  SessionRow,
  Stage,
  UserRow,
} from "./session";
import { CUSTOMER_SCOPE, scopeProblem, type ScopeRule } from "./customer-scope";
import { audit, clientIp } from "../audit";
import { query } from "../db";

const PUBLIC = "opsx:public";
const ROLES = "opsx:roles";
const ANY_STAGE = "opsx:any-stage";

/** Route needs no session (health, setup, login). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route is allowed while the user still has a temporary password. */
export const AnyStage = () => SetMetadata(ANY_STAGE, true);
/** Only these roles may call the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  stage: Stage;
  /** The customers this user is limited to; null = all of them. */
  customers: ReadonlySet<string> | null;
}

export type AuthedRequest = Request & { auth: AuthContext };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// A refused change is recorded: who tried what, and why not. Reads aren't (a page may ask for parts a role can't see), and
// the same attempt counts once a minute, so a script can't flood the log.
const recent = new Map<string, number>();
async function denied(req: AuthedRequest, reason: string): Promise<void> {
  if (!MUTATING.has(req.method)) return;
  const route = (req.route as { path?: string } | undefined)?.path ?? req.path;
  const key = `${req.auth.user.id} ${req.method} ${req.originalUrl}`;
  if (Date.now() - (recent.get(key) ?? 0) < 60_000) return;
  if (recent.size > 2000) recent.clear();
  recent.set(key, Date.now());
  const id = Object.values(req.params ?? {}).map(String)[0];
  await audit(req.auth.user, "request.denied", id ? { type: route.replace(/^\/?(api\/)?/, "").split("/")[0]!.replace(/s$/, ""), id } : null, { method: req.method, route, params: req.params, role: req.auth.user.role, reason, ok: false, error: reason }, clientIp(req)).catch((e) => console.error(`recording a refused request: ${(e as Error).message}`));
}

// Global guard: everything is denied unless a route opts out with @Public().
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { auth?: AuthContext }>();
    const targets = [context.getHandler(), context.getClass()];

    // CSRF: a custom header cannot be sent cross-site without a CORS preflight, and CORS is off.
    if (MUTATING.has(req.method) && req.headers["x-opsx-request"] !== "1") {
      throw new ForbiddenException("Missing request header.");
    }
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const loaded = await loadSession(
      parseCookies(req.headers.cookie)[SESSION_COOKIE],
    );
    if (!loaded) throw new UnauthorizedException("Sign in required.");
    const stage = nextStage(loaded.user);
    const customers =
      loaded.user.customer_scope === "list"
        ? new Set(
            (
              await query<{ id: string }>(
                "SELECT customer_id AS id FROM user_customers WHERE user_id = $1",
                [loaded.user.id],
              )
            ).map((r) => r.id),
          )
        : null;
    req.auth = { ...loaded, stage, customers };

    if (
      stage !== "full" &&
      !this.reflector.getAllAndOverride<boolean>(ANY_STAGE, targets)
    ) {
      throw new ForbiddenException({
        message: "Finish signing in first.",
        stage,
      });
    }
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (roles && !roles.includes(loaded.user.role)) {
      await denied(req as AuthedRequest, "Your role does not allow this.");
      throw new ForbiddenException("Your role does not allow this.");
    }
    const refused = scopeProblem(
      this.reflector.getAllAndOverride<ScopeRule>(CUSTOMER_SCOPE, targets),
      customers,
      req.params as Record<string, string | undefined>,
    );
    if (refused) {
      await denied(req as AuthedRequest, refused);
      throw new ForbiddenException(refused);
    }
    return true;
  }
}
