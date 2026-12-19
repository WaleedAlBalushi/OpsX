# ADR-0023: Ownership, service control and environments

Status: accepted (3 Dec 2026, owner's "Phase 8, final onboarding improvements"). Adds to ADR-0021 and ADR-0022, changes
ADR-0021 §6 for service control only. Use: `docs/runbooks/connect-environment.md`.

## Decision

1. **Who it belongs to is a step of the pipeline** (`configure:owner`), once per server: an existing customer, a new one (starts in
   onboarding, no alerts) or shared. The customer picked at the top, or the one it had, is filled in. The pipeline goes on by
   itself after the answer. Server, its SIEM connection and its enrollment always move together (`onboarding/owner.ts`).
2. **Splunk service control comes with the connection.** The script asks one question (Enter = yes) and sets up what exists:
   the `opsx-splunkctl` wrapper, reached by its own SSH user, or by the document `OpsX-SplunkControl` in AWS. It doesn't need AWS.
   OpsX verifies it by really reading the status and the log; it never tries a start or stop.
3. **Approvals are unchanged.** Start, stop and restart are operations: preview, policy, another person's approval, precheck,
   read-back, audit. With the admin's tick on the ownership card OpsX adds one rule with effect *approve* for **that Splunk
   only** (`operation_policies.resource_id`). Without it, they stay denied until an admin clicks *Allow requests*.
4. **Configuration changes stay apart:** their own question and IAM part, off until an admin switches them on with the password, and
   a second person in production. In AWS the control document has its own condition too (`Control`), apart from `Change`.
5. **Connections › Manage shows environments**, not a list of connections: a server, an AWS account, or a SIEM without a connected
   server, each with customer, identity, integration, status, capabilities and, folded, its technical connections. It's a view
   over the existing tables (`onboarding/environments.ts`), never a second copy.
   - Per capability: *Check* (engineers), *Switch on / off* (admins). Off means OpsX doesn't use it; nothing is uninstalled.
   - *Disconnect environment* also for servers set up by hand: with the connections made by hand only for that server.
   - A connection that nothing uses is listed on top, so an orphan is never hidden.
6. **The same name and address isn't the same machine:** another SSH host key starts another enrollment and server.

## Consequences

- "Works" is what the last check said, with its age. Nothing is green without an answer. "Off" isn't a failure.
- `splunk_config_apply` is switched off on the page, and on only through Add connection.
- Moving a server to another customer doesn't move baselines or history; they belong to the customer they were made for.
- The command is about 64,400 of the 65,412 characters CloudShell takes. The next agent needs a smaller packing first.
- Not built: configuration changes over SSH, Windows servers, moving an AWS account to another customer from this page.
