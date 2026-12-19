# 2026-11-08 · Workflow Studio U4: remote commands

Fourth step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in §9, setup in `docs/runbooks/remote-commands.md`).
The owner's example works: one workflow runs `uptime` on every lab server that can run commands, and returns output,
status and evidence per server.

## What changed
- Migration `202611161000_remote_commands.sql`: `command_rules`, `server_access_checks`, `workflow_settings.remote_commands`.
- `server/src/execution/`: `commands.ts` (allow-list), `adapters.ts` (SSH, SSM), `run.ts` (checks, run, audit),
  `rules.controller.ts`; Check access and Trust host key on servers; connection Doctor for SSH / SSM.
- Node `exec.command` (`server/src/workflows/nodes/exec.ts`). New dependencies, pinned: `ssh2` 1.17.0,
  `@aws-sdk/client-ssm` 3.1156.0, `@types/ssh2` 1.15.6 (dev); `npm audit --omit=dev`: 0.
- Pages: Workflow Studio › Allowed commands; Check access / Trust this host key on each way into a server.
- Parse text: key = value now drops surrounding quotes (`PRETTY_NAME="Alpine Linux"` → `Alpine Linux`).

## Verified (throwaway stack + two throwaway SSH servers `opsx-v2-check-ssh`, `-ssh2`; throwaway key; test data only)
- Connection Doctor (SSH): user and key OK. Check access: OpsX showed `SHA256:MkAkMW…`, the same as
  `ssh-keygen -lf` on the server; a wrong fingerprint was refused; after trusting: signed in as opsx-diag, `uname -s` Linux.
- Rules: author can't approve own rule (403); `$HOME` pattern refused; tried commands: pipes, `/etc/shadow`,
  `../`, `systemctl restart` all refused with the reason.
- Workflow "Uptime on lab servers": Select targets (lab, can run commands) → For each → `uptime` → Parse load →
  `cat /etc/os-release` → Parse → Transform → Collect: both servers answered (load, "Alpine Linux v3.20"); 3 servers
  left out with their reason (no address, not checked).
- Host key changed (container recreated): that server failed alone ("possible impersonation"), the other answered
  (partial); the next run left it out before connecting; Check access showed the new key with the warning; after
  trusting, both answered again.
- In a workflow, `cat /etc/shadow` failed with "Not allowed" and its closest rule; with remote commands switched off
  the step failed with "switched off by an admin".
- Audit: 20 `exec.command` records (server, command, exit code, output hash, run), checks and trusts with the admin.
- Server 342 tests, web 13, builds clean; Allowed commands, Servers & access, the workflow and Connections pages
  without errors or sideways scrolling at 390 and 1440 px.

## Not verified
- **AWS SSM** against real AWS (no AWS access here): built from the SDK types and AWS's IAM documentation; the lab
  check is the owner's (runbook §3). Windows commands are not supported yet.
