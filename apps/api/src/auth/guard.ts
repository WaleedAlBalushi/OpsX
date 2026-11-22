import { CanActivate, ExecutionContext, Injectable, SetMetadata, createParamDecorator } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { problems } from "../http";
import { loadSession, parseCookies, SESSION_COOKIE, type AuthContext } from "./session";

// Global guard (ported idea from OpsX v2 `auth/guard.ts`): every route is denied unless marked @Public();
// mutating requests need the X-OpsX-Request header (CSRF: a custom header can't be sent cross-site without a
// CORS preflight, and CORS is off); a route outside the sign-in flow needs stage "full".

const PUBLIC = "opsx:public";
const ANY_STAGE = "opsx:any-stage";
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** No session needed (health, setup, sign-in). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Allowed before the sign-in flow is complete (password change, MFA enrolment and verification). */
export const AnyStage = () => SetMetadata(ANY_STAGE, true);

export type AuthedRequest = Request & { auth: AuthContext };

/** The caller's AuthContext in a handler: `@Auth() a: AuthContext`. */
export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().auth;
});

@Injectable()
export class AuthGuard implements CanActivate {
  // Reflector only reads metadata; creating it directly avoids depending on emitted constructor types.
  private readonly reflector = new Reflector();

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const targets = [context.getHandler(), context.getClass()];
    if (MUTATING.has(req.method) && req.headers["x-opsx-request"] !== "1")
      throw problems.forbidden("Missing the X-OpsX-Request header.");
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const scope = typeof req.headers["x-opsx-scope"] === "string" ? req.headers["x-opsx-scope"] : undefined;
    const auth = await loadSession(parseCookies(req.headers.cookie)[SESSION_COOKIE], scope);
    if (!auth) throw problems.unauthorized();
    if (scope && scope !== "all" && auth.scopedTenantIds.length === 0) throw problems.notFound("That customer");
    req.auth = auth;
    if (auth.stage !== "full" && !this.reflector.getAllAndOverride<boolean>(ANY_STAGE, targets))
      throw problems.forbidden("Finish signing in first.", auth.stage);
    return true;
  }
}
