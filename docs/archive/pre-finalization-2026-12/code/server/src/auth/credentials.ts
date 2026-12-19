import { timingSafeEqual } from "crypto";
import { one, query } from "../db";
import { verifyPassword } from "../security/password";
import type { UserRow } from "./session";

// Passwords are the only sign-in factor, so every check of one goes through here and counts towards the same lock:
// sign-in, changing the password, and confirming a critical approval.

export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;
export const LOCKED_TEXT = `Account locked. Try again after ${LOCK_MINUTES} minutes.`;

export type PasswordCheck =
  | { result: "ok" }
  | { result: "locked" }
  | { result: "wrong"; attempts: number; nowLocked: boolean };

export async function checkPassword(
  user: Pick<UserRow, "id" | "password_hash" | "locked_until">,
  password: string,
): Promise<PasswordCheck> {
  if (user.locked_until && user.locked_until > new Date())
    return { result: "locked" };
  if (await verifyPassword(password, user.password_hash)) {
    // Only if nothing locked the account while this password was being checked (parallel guesses).
    const ok = await one(
      `UPDATE users SET failed_attempts = 0, locked_until = NULL
       WHERE id = $1 AND (locked_until IS NULL OR locked_until <= NOW()) RETURNING id`,
      [user.id],
    );
    return { result: ok ? "ok" : "locked" };
  }
  // Counted in the database, so parallel guesses can't share one count.
  const row = await one<{ failed_attempts: number }>(
    "UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = $1 RETURNING failed_attempts",
    [user.id],
  );
  const attempts = row?.failed_attempts ?? 1;
  const nowLocked = attempts >= MAX_FAILED;
  if (nowLocked)
    await query(
      `UPDATE users SET failed_attempts = 0, locked_until = NOW() + interval '${LOCK_MINUTES} minutes' WHERE id = $1`,
      [user.id],
    );
  return { result: "wrong", attempts, nowLocked };
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * May this request create the first admin? (The caller also requires that no user exists yet.)
 * Nothing to type when OpsX is reachable only from its own machine or an SSH/SSM tunnel: the port is bound to localhost,
 * the browser asked for localhost, and no other proxy sits in front. Anywhere else whoever opens the page first could
 * claim the install, so the one-time link printed by `opsxctl` is needed; it carries the token by itself.
 */
export function setupAllowed(r: {
  bind: string;
  host: string | undefined;
  forwardedFor: string | string[] | undefined;
  token: string;
  expected: string;
}): boolean {
  if (r.expected && r.token && sameToken(r.token, r.expected)) return true;
  if (!LOCAL_HOSTS.has(r.bind.trim())) return false;
  const host = (r.host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(host)) return false;
  // OpsX's own web container adds one address; a second one means another proxy forwarded the request.
  const hops = [r.forwardedFor ?? []].flat().join(",");
  return !hops.includes(",");
}
