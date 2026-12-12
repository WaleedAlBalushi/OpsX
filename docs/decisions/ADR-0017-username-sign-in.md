# ADR-0017: Sign in with username and password; no MFA; no typed setup token

Status: accepted (owner, 2 Dec 2026). Amends the MFA parts of ADR-0010, ADR-0011, ADR-0013 and ADR-0016; their text is
kept as history.

## Context

The owner wants OpsX easier to open and manage. Sign-in needed an email, a password and an authenticator code, and the
first admin had to paste a setup token. Asked what should happen to MFA, the owner decided: remove all of it, because
OpsX isn't a real product yet.

## Decision

1. **Username + password.** Every user has a unique username: 3–32 lower-case letters, digits, `.`, `-` or `_`.
   Email is optional and used only for notifications and approval emails. An account that has an email can still type
   it in the username field, so the upgrade locks nobody out.
2. **MFA is removed**: the routes, the screens and the code. The database columns stay, unused and still sealed, so it
   can be brought back.
3. **Critical operations** asked each approver for a fresh MFA code. They now ask for the approver's **password again**.
   Two approvers and "nobody approves their own request" are unchanged. The download step-up in ADR-0016 (not built yet)
   becomes a password check too.
4. **First admin without a typed token.** Allowed without anything when OpsX is bound to localhost, opened as localhost,
   and no other proxy forwarded the request (the server itself, or an SSH/SSM tunnel). From any other address it needs
   the one-time link from `opsxctl setup-link`, which carries the token. Creation is refused for good once any user
   exists, and never signs anyone in.
5. **One password check** (`auth/credentials.ts`) for sign-in, password change and critical approvals. All three count
   towards the same lock: 5 wrong passwords, 15 minutes. Wrong attempts are audited.
6. New audit entries name the user by username. Older entries keep the email they were written with.

## Consequences

- **A stolen or guessed password is now enough to act as that user**, including an admin or an approver. What is left:
  the 12-character minimum, the lock, 8-hour sessions, roles, separation of duties, the audit log, and keeping OpsX off
  the public internet.
- **Before OpsX is used for real customers or opened to the network, bring a second factor back** (or single sign-on).
  Tracked in `docs/rebuild/OPEN_ISSUES.md`.
- Anyone with a shell on the OpsX machine, or a tunnel to it, can create the first admin on a fresh install. Create it
  right after the first start.
