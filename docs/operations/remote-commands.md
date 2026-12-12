# Runbook: remote commands (SSH and AWS SSM)

For Workflow Studio's Remote command node (U4, [Workflow Studio](../automation/workflow-studio.md) §9). OpsX runs only commands
that match an approved rule (Workflow Studio › Allowed commands), splits them into arguments itself and refuses every
shell character. The setup below makes the server side hold even if OpsX were wrong: a low-privilege user, a pinned
host key, and (SSM) a document that accepts only plain arguments.

Nothing here gives OpsX more than diagnostic access. Never use root, an admin user, a personal key, or
`AWS-RunShellScript`.

## 1. The user on each Linux server (both ways)

```bash
sudo useradd --system --create-home --shell /bin/sh opsx-diag
sudo passwd --lock opsx-diag            # no password sign-in
# No sudo rights, no groups such as docker, wheel, adm (unless reading /var/log needs adm: decide per server).
```

## 2. SSH

1. Create a key pair for OpsX only (on an admin machine, not on OpsX):
   ```bash
   ssh-keygen -t ed25519 -N "" -C opsx-diag -f opsx-diag
   ```
2. On each server: put `opsx-diag.pub` in `/home/opsx-diag/.ssh/authorized_keys` (folder 700, file 600, owned by
   opsx-diag). Recommended options at the start of the key line:
   `restrict,from="<OpsX private IP>"` (no port forwarding, no agent, no pty, only from OpsX).
3. In OpsX: Setup › Connections › Add connection › **SSH (run allowed commands)**: user `opsx-diag`, port, the
   **private** key (stored sealed, never shown again). Run the Connection Doctor: User and Private key must be OK.
4. Workflow Studio › Servers & access: add the servers (address = what OpsX can reach), add a binding (one server or a
   rule), then on each server press **Check access**. The first time OpsX shows the host key and stops. Compare it on
   the server:
   ```bash
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
   ```
   If it is the same, an admin presses **Trust this host key**. OpsX pins it, signs in and runs `uname -s`. If a host
   key ever changes, OpsX stops before signing in and asks again (possible impersonation).

## 3. AWS SSM

1. Instances need the SSM agent online and an instance profile that allows the agent (`AmazonSSMManagedInstanceCore`).
2. Create OpsX's document in each Region (name `OpsX-Diagnostic`, type Command). It runs **one** command as
   `opsx-diag`, and SSM itself refuses any parameter that contains shell characters:

   ```json
   {
     "schemaVersion": "2.2",
     "description": "OpsX: runs one allow-listed diagnostic command as opsx-diag. Plain arguments only.",
     "parameters": {
       "commandLine": {
         "type": "String",
         "description": "One command; OpsX quotes every argument.",
         "allowedPattern": "^[A-Za-z0-9_./:=,@+' -]{1,1000}$"
       }
     },
     "mainSteps": [
       {
         "action": "aws:runShellScript",
         "name": "run",
         "precondition": { "StringEquals": ["platformType", "Linux"] },
         "inputs": {
           "timeoutSeconds": "120",
           "runCommand": ["runuser -u opsx-diag -- {{ commandLine }}"]
         }
       }
     ]
   }
   ```

   ```bash
   aws ssm create-document --region eu-north-1 --name OpsX-Diagnostic --document-type Command \
     --document-format JSON --content file://OpsX-Diagnostic.json
   ```
3. Give OpsX a **separate** permission to run it. Either add a second role OpsX assumes (recommended: its own trust
   policy, external ID) or add this to a role used only for SSM. Tag the instances OpsX may reach with
   `opsx-diagnostics = enabled`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "OnlyTheOpsXDocument",
         "Effect": "Allow",
         "Action": "ssm:SendCommand",
         "Resource": "arn:aws:ssm:eu-north-1:<ACCOUNT>:document/OpsX-Diagnostic"
       },
       {
         "Sid": "OnlyTaggedInstances",
         "Effect": "Allow",
         "Action": "ssm:SendCommand",
         "Resource": "arn:aws:ec2:eu-north-1:<ACCOUNT>:instance/*",
         "Condition": { "StringEquals": { "ssm:resourceTag/opsx-diagnostics": "enabled" } }
       },
       {
         "Sid": "ReadResultsAndAgents",
         "Effect": "Allow",
         "Action": ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"],
         "Resource": "*"
       },
       {
         "Sid": "CheckTheDocument",
         "Effect": "Allow",
         "Action": "ssm:GetDocument",
         "Resource": "arn:aws:ssm:eu-north-1:<ACCOUNT>:document/OpsX-Diagnostic"
       }
     ]
   }
   ```
   `SendCommand` is allowed only with OpsX's document **and** only on tagged instances (AWS checks both resources).
   The read role OpsX uses for EC2 / CloudWatch stays unchanged and can't run commands.
4. In OpsX: Setup › Connections › **AWS SSM (run allowed commands)**: Region, account ID, the role ARN (empty only if
   the policy is on OpsX's own instance role), external ID, document `OpsX-Diagnostic`. The Connection Doctor checks the
   identity, that the document is OpsX's (argument pattern and `runuser -u opsx-diag`), and that managed instances can
   be listed.
5. Servers & access: add the instances (AWS instances list), bind the SSM connection, press **Check access** on each
   (agent online, Linux, `uname -s` through the document).

## 4. Rules and switches

- Workflow Studio › **Allowed commands**: engineers propose rules; a SOC lead or admin who didn't write a rule approves
  it. Start with read-only commands (`uptime`, `df -h`, `free -m`, `systemctl status <unit>`,
  `journalctl -u <unit> -n <lines:1-500> --no-pager`, `tail -n <lines:1-500> <file:/var/log/>`). Never approve a rule
  that changes something (restart, kill, rm, write, install): those are external changes (ADR-0009 class 3, disabled).
- Limits (admin, `PUT /api/workflows/settings`): `execTimeoutSec` (≤ 120), `execMaxOutputBytes`, `execConcurrency`;
  `remoteCommands: false` stops every remote command at once (workflows keep running their other steps).
- Every command is in the audit log (`exec.command`): server, command, rule, connection, exit code, output hash, run.

Sources for the IAM pattern (checked 2026-11-08):
[Setting up Run Command](https://docs.aws.amazon.com/systems-manager/latest/userguide/sysman-rc-setting-up.html),
[Restricting access to root-level commands through SSM Agent](https://docs.aws.amazon.com/systems-manager/latest/userguide/ssm-agent-restrict-root-level-commands.html),
[Actions, resources, and condition keys for AWS Systems Manager](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awssystemsmanager.html).
