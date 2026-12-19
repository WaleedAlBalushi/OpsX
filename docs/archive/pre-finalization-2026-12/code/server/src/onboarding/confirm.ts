import { ForbiddenException } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { checkPassword, LOCKED_TEXT } from "../auth/credentials";
import type { AuthedRequest } from "../auth/guard";

/** Sensitive onboarding steps ask for the person's password again. A wrong one is audited. */
export async function confirm(req: AuthedRequest, b: Record<string, unknown> | undefined, what: string): Promise<void> {
  if (typeof b?.password !== "string" || !b.password) throw new ForbiddenException(`Enter your password to ${what}.`);
  const c = await checkPassword(req.auth.user, b.password);
  if (c.result === "ok") return;
  await audit(req.auth.user, "enrollment.confirm_refused", { type: "user", id: req.auth.user.id }, { what }, clientIp(req));
  throw new ForbiddenException(c.result === "locked" ? LOCKED_TEXT : "That password is wrong.");
}
