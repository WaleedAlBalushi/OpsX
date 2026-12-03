# ADR-0022: Disconnect environment

Status: accepted (3 Dec 2026, owner's request after the first lab run). Adds to ADR-0018 and ADR-0021.
Use: `docs/runbooks/connect-environment.md`.

## Context

Cancelling a connection removes nothing, on purpose. Undoing one by hand meant the server, its agent set-ups, then each
connection, in the right order. It could also get stuck: removing a server only marked it removed, its set-ups stayed, every
page hid them, and deleting their connection was refused as "in use".

## Decision

1. **One action, `Disconnect environment`**, on every connection (a session, an AWS account, a server), in every state: working,
   failed, connected or cancelled. Admins, with their password.
2. **The list first.** It shows what goes, what stays and why, and what has to be settled first. It runs only when the list is
   still the same, in one transaction: all or nothing.
3. **What goes:** what Add connection made. The servers it registered (marked removed, as by hand), their set-ups and bindings,
   the connections, their keys and tokens, the sessions' keys. For an AWS account: the account with its servers and channels.
4. **What stays:** anything made by hand; a connection another server, rule or Splunk still uses; the audit log and Activity Log;
   finished operations and restore tests (they used to be deleted with the AWS account); closed issues; customers and baselines.
5. **What stops it:** an operation that waits or runs, and a recovery plan of the AWS account.
6. **Nothing outside OpsX changes.** OpsX has no right to remove its agents, its Splunk user or its AWS roles. It shows the
   optional commands for a person. Without its keys and tokens it can't reach anything any more.
7. **Connecting again starts fresh** and reuses what is on the server. A session never restarts what a person ended.
8. **Removing a server by hand** (Servers & Access) removes its set-ups too, and is refused for a server that came through Add
   connection: there Disconnect does it completely. A removed server no longer counts as a use of a connection.

## Consequences

- Stored readings (Splunk facts, AWS resources) and open issues of a removed connection are deleted; they're read again later.
- "Made by Add connection" is the connection's `enrollment_id`; for a server, that it was registered after its first enrollment
  began.
- Not built: disconnecting an environment that was set up entirely by hand (its set-ups, connections and server are still
  removed one by one), and removing the agents from OpsX.
