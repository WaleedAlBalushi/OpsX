# ADR-0011: Splunk service control through the operations engine and a fixed server-side wrapper

- **Status:** Implemented. Proposed on 28 Nov 2026 with Phase 2 ("The owner accepts it with Phase 2"); no separate
  acceptance note was recorded ([status note](#status-note-19-december-2026)).
- **Context:** Phase 2 of the owner's "New Development Goals": start, stop, restart, status, version and recent logs
  of self-hosted Splunk instances from OpsX, without a terminal. The brief forbids a second execution system and any
  unrestricted remote command.

## What exists

- **Operations engine** (ADR-0010, `server/src/operations/*`, `server/src/operator.ts`). It does preview with a state
  hash, policy (deny > approve > allow, default deny), approvals (never the requester, enforced in the database too;
  MFA for critical), a queue, a precheck that the state is unchanged, execute, read back, "unknown" when in doubt,
  crash recovery, 24 h expiry and audit. It only knows AWS targets (`account_ref`, `Ec2Port`).
- **Remote execution** (`server/src/execution/*`). It has SSH and SSM adapters, registered servers, host-key pinning,
  one command per server at a time (`withSlot`), and arguments that never reach a shell unquoted (`commandLine`). Its
  user `opsx-diag` deliberately has **no sudo and no docker rights** (`docs/runbooks/remote-commands.md`), so it can't
  start or stop anything.

## Decision

1. **One lifecycle.** Splunk actions (`splunk.start`, `splunk.restart`, `splunk.stop`) are rows in the same
   `operations` table, with `target_kind = 'splunk'`. `resource_id` is the Splunk connection's id: the same identity as
   the Splunk environment page `/infrastructure/:id`. They use the same policies, approvals, queue, expiry, operator
   process, audit and Activity Log. They appear in Changes › Operations next to AWS operations.
2. **A fixed control channel, separate from diagnostics.** Each Splunk instance an admin enables gets a control
   setting (`splunk_controls`): which registered server it runs on, which SSH or SSM connection reaches it, and its
   environment (production, staging, test, lab). The connection is a dedicated one:
   - SSM: the document `OpsX-SplunkControl`, whose `allowedPattern` accepts only `status`, `start`, `stop`,
     `restart`, `logs <n>` and `uname -s`, and which runs `/usr/local/bin/opsx-splunkctl` as root.
   - SSH: user `opsx-splunkctl` with a forced command (`command="/usr/local/bin/opsx-splunkctl"`, which calls sudo itself since ADR-0021) and one
     sudoers line for that script only.

   OpsX sends one word. The wrapper on the server validates it again and knows locally how Splunk runs (Docker
   container, systemd unit or `$SPLUNK_HOME/bin/splunk`, from `/etc/opsx/splunkctl.conf`). Even a compromised OpsX can
   only start, stop or restart Splunk on servers an admin set up.
3. **Success is observed, never assumed.** After the action, the operator reads the service state through the wrapper
   *and* Splunk's REST health through the existing read-only connector, until the expected state shows:
   - start and restart need the service running, REST answering, and (for a restart) a new start time;
   - stop needs the service stopped.

   A failed command is `failed`. No answer after sending is `unknown`. Running without REST within 5 minutes is
   `unknown`, not success.
4. **Safeguards.**
   - Default deny: an admin adds an operation policy for the Splunk actions.
   - Stop and restart always need an approver (`ALWAYS_APPROVE`). Production raises them to critical (two approvers
     with MFA) and needs a linked approved change request.
   - The requester confirms by typing the server's name.
   - One open operation per instance (unique index and claim check).
   - OpsX refuses to stop or restart the machine it runs on.
   - Splunk Cloud is marked unsupported.
   - Status and log reads are engineer-only and audited; viewers see the last stored status.

## Consequences

- One migration: `operations.target_kind`, `account_ref` nullable for Splunk rows, a Splunk-specific unique index,
  `operations.situation_ref`, and the `splunk_controls` table.
- New files: `deploy/splunk-control/` (wrapper, SSM document, sudoers line) and `docs/runbooks/splunk-control.md`.
  Server side: `server/src/operations/splunk-control.ts` and `splunk-control.controller.ts`. Web: a "Control" view on
  the Splunk environment page.
- Not covered: Splunk Cloud (no service control by design), Windows Splunk, clustered rolling restarts (later; a
  restart here is one instance).

## Status note, 19 December 2026

Added in a documentation review. It records what the repository shows; it is not an approval.

- **Implemented** with commit `2a1befc` (28 Nov 2026): `server/src/operations/splunk-control.ts`,
  `splunk-control.controller.ts` and `deploy/splunk-control/`. Stop and restart always need an approver
  (`server/src/operations/policy.ts:61-62`).
- **Recorded elsewhere, not in this record:** ADR-0012 (28 Nov 2026) builds on it, and the earlier decision index
  ([archive copy](../archive/pre-finalization-2026-12/decisions/README.md), line 30) listed it as Accepted. No note by the owner
  accepting it was found.
- **Changed since:** [ADR-0017](ADR-0017-username-sign-in.md) removed the second factor named above;
  [ADR-0021](ADR-0021-one-connection-command.md) lets the SSH wrapper call sudo itself (`300c4bd`). The runbooks named
  above are now [`docs/operations/splunk-control.md`](../operations/splunk-control.md) and
  [`docs/operations/remote-commands.md`](../operations/remote-commands.md).
- **Tested:** the wrapper's own test (29 passed in 3.0.0) and the unit tests of `splunk-control.test.ts`
  ([results](../testing/results.md)). [Coverage](../COVERAGE.md#splunk) records it as "Accepted in the lab"; no dated
  lab result for it is in `docs/testing/`.
