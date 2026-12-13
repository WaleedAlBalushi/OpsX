# Threat model

What could go wrong, which control answers it, and what is left. Boundaries are numbered as in [the trust boundary diagram](../diagrams/architecture/trust-boundaries.svg).

## What is worth protecting

1. **Customer systems:** Splunk, servers, AWS accounts.
2. **Credentials** that reach them.
3. **Customer data** OpsX shows: host names, log volumes, configuration, search results.
4. **The truth of the evidence:** results, approvals, reports.
5. **The backups.**

## Threats and answers

| # | Threat | Control | What is left |
|---|---|---|---|
| T1 | Someone guesses or steals a password | Lock after 5, 12 characters, 8-hour sessions, sign-ins audited | No second factor |
| T2 | Another website makes the browser act (CSRF) | `SameSite=Strict` and a custom header on every write | — |
| T3 | Script injection in a page | React escaping, content security policy without inline code, no HTML from data | A fault in a dependency |
| T4 | A stolen database | Secrets sealed, passwords and sessions hashed, backup keys not in it | Names, volumes and configuration are readable |
| T5 | A stolen OpsX server | Read-only tokens, fixed programs, change roles limited to a catalog | It can read what OpsX can read, and the master key opens the stored credentials. Rotate every credential |
| T6 | An insider changes something alone | Two-person rule, database trigger, override only outside production | Two people together |
| T7 | An insider edits the history, or changes something past it | Append-only triggers, no `TRUNCATE`, hash chain, signed proofs; a configuration row changed in the database itself is recorded too | A database superuser could drop the trigger; the chain then shows the break |
| T8 | A request reaches the wrong server | Target and channel pinned in the approval, server name typed for a stop or restart, state hash | — |
| T9 | Command injection on a server | No shell: OpsX splits arguments, the program accepts fixed verbs. Diagnostic commands: a fixed read-only list on the server, as an unprivileged user, with secrets hidden | A fault in that program |
| T10 | Reading secrets through the file or configuration reader | Protected names, masking on the server, unprivileged user | An unusual secret format that the masks don't know |
| T11 | A fake Splunk or server | Pinned certificate and host key | The first trust is a person's comparison |
| T12 | A workflow reaches internal services (SSRF) | Host fixed by the connection, address checked once, metadata address always refused | Private ranges where an admin allowed them |
| T13 | A changed connection script | Signed release, SHA-256 and RSA signature checked before anything runs | The signing key's safety |
| T14 | Ransomware deletes backups | Writer sessions can't delete, bucket versioning keeps replaced objects | An AWS administrator of the account |
| T15 | One customer sees another's data | Scope fails closed, customer copies cleaned on the server | A person must still read a customer copy before sending it |
| T16 | A dependency with a fault | Exact versions, lockfiles, `npm audit` at 0 on 13 December 2026 | New advisories: run it again |
| T17 | A heavy search harms a customer's Splunk | Blocked commands, time windows per role, 2 searches per Splunk, 120 s, 5,000 rows | Load from many small searches |

## Assumptions

- The OpsX server and its Docker host are managed by the same trusted team.
- The network in front of OpsX is private.
- Splunk and AWS answer truthfully. OpsX reports what they say.
