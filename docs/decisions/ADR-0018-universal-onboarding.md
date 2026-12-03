# ADR-0018: Universal onboarding (Connect environment)

Status: accepted (2 Dec 2026; the owner told the developer to build the Phase 8 plan and decide). **ADR-0021 changed how a
connection starts** (one command instead of a wizard, §4) and where the Splunk answer goes (§7); the engine is as below.
Plan and background: `docs/rebuild/PHASE8_ONBOARDING_PLAN.md`. Use: `docs/runbooks/connect-environment.md`.

## Context

Connecting one Splunk server on AWS took an IAM edit, an SSM document, a paste, a connection, a binding and a set-up page,
five times over. OpsX must not solve that by holding administrator rights, or by becoming a remote shell.

## Decision

1. **One engine** (`server/src/onboarding/`): adapters declare capabilities and steps; a runner inside the `operator`
   process works through discover → identify → plan → authorize → install → configure → connect → verify → monitor.
2. **Every step looks before it acts**, and `done` comes only from reading the result back. Repeating a run is safe. A lease
   in the database means one runner at a time; after a crash the step starts again with its check.
3. **Five automatic tries, then "failed" with the last reason.** Waiting for a person never uses them up: it's checked every
   30 seconds and goes on by itself.
4. **AWS administrators act for themselves.** OpsX generates one script for **AWS CloudShell**. It creates read-only roles as
   a CloudFormation stack (external id, only OpsX's own role may use them) and the SSM documents. Running it again updates
   what it created. The page gives it as one command to paste (the script packed into it, because CloudShell can't reach
   OpsX); `--review` only shows it; `--remove` undoes it. It never touches a document it didn't create.
5. **Installers live inside SSM documents whose content the administrator fixed.** OpsX may only *start* them, only on
   instances tagged `opsx-enroll=allowed`, and has no right to create or change a document. **This replaces the plan's signed
   bundles (D2, D3):** the same protection, with no signing key for the owner to keep. Updating an agent means running the
   script again.
6. **Separate channels stay.** One enrollment per server, but each capability keeps its own document. Splunk service control
   is left out of the account's permissions unless it was ticked.
7. **Splunk's admin password never reaches OpsX.** It's typed on the Splunk server, used there against localhost, and the new
   read-only token comes back as one line encrypted for that enrollment only. The certificate OpsX pins is the one the
   server itself reads, so nobody compares fingerprints by hand.
8. **Approvals.** Only admins start an enrollment. A sensitive capability asks for the password again. In production it also
   waits for another SOC lead or admin. Baselines are proposed, never approved, by OpsX.
9. **Not built is said so.** Servers outside AWS, Splunk Cloud, Sentinel, Azure and Google Cloud are listed as "Not available
   yet" and refused by the API.

## Consequences

- OpsX can install its own agents as root on servers the AWS administrator tagged. That is new trust; it is limited to
  fixed content, not removed.
- All OpsX containers share the EC2 role, so AWS can't tell the API from the operator.
- Connections made by hand keep working and aren't changed. An AWS account or server OpsX already knows is reused.
- The Splunk REST calls were tested against a fake Splunk, not a real one, until the lab run.
