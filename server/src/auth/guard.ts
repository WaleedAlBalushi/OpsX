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

const PUBLIC = "opsx:public";
const ROLES = "opsx:roles";
const ANY_STAGE = "opsx:any-stage";

/** Route needs no session (health, setup, login). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route is allowed before the login flow is complete (MFA, password change, enrolment). */
export const AnyStage = () => SetMetadata(ANY_STAGE, true);
/** Only these roles may call the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  stage: Stage;
}

export type AuthedRequest = Request & { auth: AuthContext };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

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
    const stage = nextStage(loaded.user, loaded.session.mfa_passed);
    req.auth = { ...loaded, stage };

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
      throw new ForbiddenException("Your role does not allow this.");
    }
    return true;
  }
}
