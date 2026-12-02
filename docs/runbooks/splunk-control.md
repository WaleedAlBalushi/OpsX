# Splunk service control: set-up (Phase 2, ADR-0011)

OpsX can show status, version and recent `splunkd.log` lines for a self-hosted Splunk instance, and start, stop or
restart it after the approvals policy asks for. It does this through one fixed wrapper on the Splunk server. OpsX
never gets a shell or root. Splunk Cloud is not supported (no service control there).

Nothing here runs until an admin finishes all four steps for an instance. Testing a stop or restart on a lab instance
needs the owner's go-ahead (`OPEN_ISSUES.md` Q9).

## 1. On the Splunk server (once)

**Easiest: one paste.** As an admin, open Platforms › Splunk › the environment › **Control** › *1. Install on the Splunk
server*. Choose SSM or SSH (paste the SSH public key for SSH), click **Show the command**, copy it and paste it into a
terminal on the Splunk server. The command is plain text you can read:
- it writes the wrapper and `install.sh` to `/root/opsx-setup` and checks the wrapper's SHA-256;
- `install.sh` detects how Splunk runs (a Splunk Docker container, a `Splunkd`/`splunk` systemd unit, or `/opt/splunk`)
  and writes `/etc/opsx/splunkctl.conf`;
- for SSH, it also creates the locked `opsx-splunkctl` user, its forced-command key and the sudoers line (checked by
  `visudo`);
- it runs the wrapper's read-only `status` and a refusal test, then prints the EC2 instance id and what to enter in
  OpsX.

It never starts, stops or restarts Splunk. Running it again is safe; replaced files are kept as `*.bak-<time>`. If
several Splunks run on one server, pick one under "More than one Splunk…". From a repo checkout the same is
`sudo deploy/splunk-control/install.sh [--mode … --container/--unit/--splunk-home …] [--ssh-key '…']`.
To remove: `sudo bash /root/opsx-setup/install.sh --uninstall` (Splunk untouched).

After editing `opsx-splunkctl` or `install.sh`, run `deploy/splunk-control/bundle.sh` (the API serves a bundled copy;
a test fails while it is out of date).

**By hand** (what the installer does):

```bash
sudo install -o root -g root -m 0755 opsx-splunkctl /usr/local/bin/opsx-splunkctl
sudo mkdir -p /etc/opsx && sudo chmod 755 /etc/opsx
# Pick the line that matches how Splunk runs here:
echo 'MODE=docker
CONTAINER=opsx-splunk' | sudo tee /etc/opsx/splunkctl.conf
#   MODE=systemd + UNIT=Splunkd + SPLUNK_HOME=/opt/splunk
#   MODE=cli     + SPLUNK_HOME=/opt/splunk + SPLUNK_USER=splunk
sudo chmod 644 /etc/opsx/splunkctl.conf
sudo /usr/local/bin/opsx-splunkctl status     # should print state=running (or stopped)
sudo /usr/local/bin/opsx-splunkctl 'rm -rf /' # must print "refused: ..." and exit 2
```

Files are in `deploy/splunk-control/`. The wrapper accepts only `status`, `start`, `stop`, `restart`, `logs <1-500>`
and `uname -s`. Start, stop and restart are capped at 5 minutes. It never waits for Splunk to be ready: OpsX checks that.

## 2. The control channel (pick one)

**AWS SSM (preferred on AWS):**
1. Create the SSM document `OpsX-SplunkControl` from `OpsX-SplunkControl.ssm.json` (Command document, Linux).
2. Give OpsX's SSM role `ssm:SendCommand` on that document and on instances tagged `opsx-splunk-control=enabled`
   (same shape as the diagnostic policy in `remote-commands.md`), plus `ssm:GetCommandInvocation`, `ssm:GetDocument`
   and `ssm:DescribeInstanceInformation`. Tag the Splunk instance `opsx-splunk-control=enabled`.
3. In OpsX: Settings › Connections › Add connection › **AWS SSM**, document `OpsX-SplunkControl`. Use a connection
   separate from the diagnostic one, so diagnostics can never reach the control document.

**SSH:**
1. `sudo useradd --system --create-home --shell /bin/sh opsx-splunkctl && sudo passwd --lock opsx-splunkctl`
2. `sudo install -m 0440 sudoers-opsx-splunkctl /etc/sudoers.d/opsx-splunkctl && sudo visudo -cf /etc/sudoers.d/opsx-splunkctl`
3. `~opsx-splunkctl/.ssh/authorized_keys` (700/600), one line:
   `command="sudo -n /usr/local/bin/opsx-splunkctl",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA… opsx-splunkctl`
4. In OpsX: Settings › Connections › Add connection › **SSH**, user `opsx-splunkctl`, the private key.

## 3. In OpsX

1. Automation › Access › Servers & access: register the server (EC2 instance id for SSM, address for SSH) and bind
   the control connection to it. Run **Check access** (the wrapper answers `uname -s`). Trust the host key for SSH.
2. Platforms › Splunk › the environment › **Control** › Set up (admin): pick the server, the control connection and the
   environment (production / staging / test / lab).
3. Settings: add an operation policy that allows `splunk.start`, `splunk.restart` and `splunk.stop` for the roles
   that may request them. With no policy, everything is denied.

**Testing alone as the admin (ADR-0013):** set the control environment to **lab**. Stop and restart still go for
approval; in the operation drawer use **Admin Override** (tick the confirmation, give a reason). It's recorded as an
override, not an approval. Production and critical operations always need a second person.

## 4. What happens on an action

Preview (current state, impact, risk, approvals needed) → request → approval → the operator runs the wrapper → OpsX
reads the service state and Splunk's REST health until the expected state shows.

| Action | Risk (production) | Approvals | Success means |
|---|---|---|---|
| Start | medium (high) | policy (1 in production) | service running **and** Splunk REST answers |
| Restart | high (critical) | 1 (2 in production, each with their password) | new start time, service running, REST answers |
| Stop | high (critical) | 1 (2 in production, each with their password) | service stopped |

- Production stop or restart also needs an approved or scheduled change request.
- The requester types the server's name to confirm a stop or restart.
- OpsX refuses to stop or restart the machine it runs on.
- One action per instance at a time.
- The result is `failed` when the command fails or the expected state is clearly not reached. It is `unknown` when
  OpsX couldn't tell (no answer, or the service is up but REST isn't). Never "succeeded" without seeing it.

Every action is in: the environment's Control history, Changes › Operations, the Audit log and Activity log, the
customer's history (when the Splunk belongs to one customer), and the linked change request and situation.

## Rollback

Remove `/usr/local/bin/opsx-splunkctl` and `/etc/opsx/splunkctl.conf` (and the SSH user or the SSM document): the
channel stops at once. In OpsX: Control › Remove set-up, or delete the operation policy.
