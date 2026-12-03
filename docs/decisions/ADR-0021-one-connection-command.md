# ADR-0021: One button, one command

Status: accepted (2 Dec 2026, the owner's clarification of Phase 8). Changes ADR-0018 §4 and §7 and ADR-0020 §1–2.
Use: `docs/runbooks/connect-environment.md`.

## Context

The first version asked what to connect, for the account, the Regions and the capabilities. The owner wants
*Click → Copy → Run → Connected*: the command finds out what it runs on, and the complexity stays in the backend.

## Decision

1. **Add connection** (header, admins) starts a *session*: one command, valid 24 hours. Nothing is chosen first. The customer
   picked at the top goes with it.
2. **One script** (`deploy/connect/connect.py`) goes into the command with all agents (xz, base85). It detects:
   - **AWS CloudShell:** the account, its Regions and servers, and the OpsX server. It asks which servers, the environment,
     costs (AWS charges for them) and Splunk changes; lists every change; asks once. Then: roles, Systems Manager access,
     documents, the Splunk port (from the OpsX server's security group only), and the Splunk admin sign-in on each server.
   - **A Linux server:** installs the agents and an SSH route that can only run them. On an AWS server it first says that
     CloudShell does the whole account in one run, and goes on only after a yes.
   - **Azure or Google Cloud Shell, or anything else:** says it isn't built, and changes nothing.
3. **OpsX hears from it without being reachable.** In AWS the script writes its progress to one SSM parameter
   (`/opsx/connect/<tag>`, no secret) that OpsX reads through the role it created. Elsewhere the person pastes one line:
   the script puts it on the clipboard (OSC 52, where the terminal allows it) and the page takes Ctrl+V anywhere.
   A callback would need a public address; OpsX usually sits behind a tunnel.
4. **The session starts everything it found** as separate enrollments (account, each server), follows them, and opens the
   workspace when one thing was connected, or lists them when several were. The engine, its checks, retries, approvals and
   audit are those of ADR-0018.
5. **The Splunk sign-in** happens on the Splunk server (`splunklink.py`, installed with the agents), from CloudShell through
   Session Manager or with one short command. The encrypted answer stays there until OpsX picks it up.
6. **Changes to Splunk's configuration need three yeses** (service control: ADR-0023)**:** the AWS administrator in the script, an OpsX admin with their password, and in
   production another person. Until then OpsX's role can't start those documents.
7. **The Cloud workspace lists only providers with a connected account.**

8. **Over SSH, Splunk needs no open port** (3 Dec). The `opsx-splunkconf` key may forward to `127.0.0.1:<management port>` of
   its own server and to nothing else (`permitopen`, and `permitlisten` on OpenSSH 7.8 or newer). OpsX reads Splunk through
   that (`execution/tunnel.ts`, `connections.settings.tunnel`), still checks the pinned certificate inside it, and goes
   direct where sshd forbids forwarding. It gives OpsX no more than an open 8089 would: the Splunk user stays read-only.
9. **Cancelling removes nothing, and repeating adds nothing** (3 Dec). A server is recognised by its EC2 instance id, or its
   address with the same host key; its connections, Splunk connection and set-ups are taken over. A customer named later is
   filled in; a different one asks. A new Splunk sign-in offers to disable the older `opsx_reader` tokens.

## Consequences

- The old forced command `sudo -n <program>` never worked: sudo drops `SSH_ORIGINAL_COMMAND`, so every request arrived empty
  ("refused: unknown request"). The programs now read the request as their SSH user and call sudo themselves, like the
  discovery agent, and the installer checks the route as that user.
- Not polled on purpose: trying the session's key on known servers would fill their logs with failed sign-ins.

- AWS CloudShell takes 65,412 characters per command; this one is about 64,400, so there is little room left. `connect.test.ts` fails past the limit. Then:
  shorten the agents, or split the Splunk change tools off.
- The external id is per OpsX installation, not per account: the script can't compute one for an account it hasn't seen. The
  role's trust still names only OpsX's own role.
- SSH servers of one session share one key; each user on the server can run only its own agent.
- Not automated, on purpose: the Splunk admin sign-in, the yes to changes in AWS, and baseline approval.
- Not built: Azure, Google Cloud, Splunk Cloud, Sentinel, Windows servers, Splunk changes over SSH, and a direct callback for
  an OpsX that is reachable.
