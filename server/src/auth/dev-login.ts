import { Logger } from "@nestjs/common";
import { one } from "../db";
import type { SessionRow, UserRow } from "./session";

// TEMPORARY development switch (owner, 25 Nov 2026): skip the sign-in screen while the UI is being rebuilt.
// OFF unless OPSX_DEV_AUTO_LOGIN names an existing, enabled user. Then a request without a valid session acts as that
// user: same role checks, same audit entries under that user's name, no password and no MFA. It refuses to work when
// the web/API port is bound beyond localhost (OPSX_BIND other than 127.0.0.1), so it only applies through an SSH
// tunnel. Remove this file and its two call sites to take it out for good.

const log = new Logger("DevAutoLogin");
const NO_SESSION = "00000000-0000-0000-0000-000000000000";
let warned = false;

export function devAutoLoginEmail(): string | null {
  const email = (process.env.OPSX_DEV_AUTO_LOGIN ?? "").trim().toLowerCase();
  if (!email) return null;
  const bind = (process.env.OPSX_BIND ?? "127.0.0.1").trim();
  if (bind !== "127.0.0.1" && bind !== "localhost") {
    if (!warned) log.error(`OPSX_DEV_AUTO_LOGIN is set but ignored: OPSX_BIND is ${bind}, not localhost.`);
    warned = true;
    return null;
  }
  if (!warned) log.warn(`Sign-in is OFF: requests without a session act as ${email}. Unset OPSX_DEV_AUTO_LOGIN to restore it.`);
  warned = true;
  return email;
}

export async function devAutoLogin(): Promise<{ session: SessionRow; user: UserRow } | null> {
  const email = devAutoLoginEmail();
  if (!email) return null;
  const user = await one<UserRow>("SELECT * FROM users WHERE lower(email) = $1 AND disabled = FALSE", [email]);
  if (!user) return null;
  // A stand-in session: it matches no row, so session-only actions (MFA, password change) change nothing.
  return { user, session: { id: NO_SESSION, user_id: user.id, mfa_passed: true, expires_at: new Date(Date.now() + 3_600_000) } };
}
