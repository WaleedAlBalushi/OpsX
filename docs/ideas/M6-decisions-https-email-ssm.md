# M6 · HTTPS, email approval, read-only server commands (idea, parked)

_Status: parked 2026-11-03 as a future plan. Each part needs a decision and a security design first. Nothing is
built._

| Part | What it gives | Needs first |
|---|---|---|
| **HTTPS** and a reachable private address | Teammates use OpsX without an SSH tunnel; required for links in email | Certificate, address, who may reach it |
| **Email approve / reject** for change requests | Approver acts from the email; the decision is audited like on screen | HTTPS, an SMTP account, signed one-time links that expire |
| **Read-only server commands (AWS SSM)** | What Splunk cannot show: is the forwarder service running, disk on the source host, last restart | A fixed list of read-only commands, per-server opt-in, every run audited, a security review |

**Rules that stay:** OpsX never changes a customer system; nothing is exposed publicly; every action is audited.

**Open questions for later:** private address and certificate; SMTP provider; which servers may opt in to SSM and
which commands are allowed.
