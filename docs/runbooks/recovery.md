# Environment recovery: set-up and use (ADR-0016)

Phase 6 makes a server's environment portable: export it into an encrypted package, then restore it on any compatible
Linux server, anywhere. Home: Infrastructure › **Recovery** (`/recovery`).

**Built so far (P6.2):**
- the recovery agent on a server;
- its set-up in OpsX;
- **discovery**: what runs on the server, where, how big, what couldn't be read, which secrets exist, and what won't
  move to another server.

**Not built yet:** exports, packages, the restore utility, schedules and restore tests. So no server shows as
recoverable yet.

## 1. On the server (once)

1. As an admin, open Recovery › *Install the recovery agent on a server*.
2. Optionally restrict what may **ever** be exported:
   - **Only these folders:** empty means the whole file system.
   - **Never export:** folders to keep out. `/proc /sys /dev /run` are always excluded.
   - **SSH:** a public key, if you use SSH instead of SSM.
3. Click **Show the command**, copy it, and paste it into a terminal on the server. It needs sudo and python3 3.6+.

The command:
- writes the files to `/root/opsx-recover-setup` and checks their SHA-256;
- installs `/usr/local/bin/opsx-recover` and `/usr/local/lib/opsx/recover.py`;
- writes `/etc/opsx/recovery.conf` (root-owned; it wins over anything OpsX asks);
- creates `/var/lib/opsx-recover` (mode 700);
- for SSH, creates the locked user `opsx-recover` with a forced command, and a sudoers rule for **exactly** the agent;
- checks that the agent answers, and that it refuses anything else and any export without a signed plan.

The agent runs as root so it can see every application's data (Splunk buckets, database files, Docker volumes). This
version **only lists and measures**: no verb returns file content, and nothing leaves the server except names, paths,
sizes, versions and counts. It also tells you whether `age` and `zstd` are installed; exports (next stage) will need
them.

To remove it: `sudo bash /root/opsx-recover-setup/install.sh --uninstall` (the last inventory in
`/var/lib/opsx-recover` is kept).

After editing `deploy/recovery/*`, run `deploy/splunk-control/bundle.sh` (a test fails while the bundled copy is out of
date) and `deploy/recovery/test-recover.sh` (read-only; with `sudo` for the full picture).

## 2. The channel (pick one)

- **AWS SSM:** this is a change in AWS, made by the owner.
  1. Create the Command document `OpsX-RecoveryExport` from `deploy/recovery/OpsX-RecoveryExport.ssm.json`.
  2. Give OpsX's SSM role `ssm:SendCommand` on that document for the server, plus `ssm:GetCommandInvocation` and
     `ssm:GetDocument` on it.
  3. Add a connection: Settings › Connections › AWS SSM, document **OpsX-RecoveryExport**.
- **SSH:** a connection for user `opsx-recover` with the private key matching the one given to the installer.

Then bind the connection to the server in Automation › Access › Servers & access, and run **Check access**. The
Connection Doctor recognises the document and checks its argument pattern.

## 3. In OpsX

1. Open Recovery › the server › **Set-up** (admins): pick the agent's connection and who may see and discover
   (engineer, SOC lead, admin; viewers never).
2. Click **Check agent**: it must answer as root.
3. Click **Discover**.
   - It runs in the background and usually takes under four minutes, because folder sizes are measured within a time
     limit. A size that hit the limit shows with a "+".
   - The page updates by itself.
   - Afterwards OpsX fetches the full inventory in pages and checks its SHA-256.

Every set-up change, check and discovery is in the audit log (`recovery.agent.*`, `recovery.discovery.*`).

## 4. Reading the result

- **What runs on this server:** each application OpsX has an adapter for (Splunk, PostgreSQL, Docker, OpsX), with its
  size, where it lives and its warnings. For Splunk: every index, its size and its hot, warm and cold buckets. Hot
  buckets are copied during the short stop of a two-pass export.
  - "Supported, not yet restore-tested" means the method exists but no lab restore has proven it.
  - "Files only: restore not verified" is the generic case.
- **Other folders with data:** folders no adapter knows. They can go into a package as plain files.
- **Secrets found:** for example `splunk.secret`, `.env` files, TLS and SSH private keys, cloud credentials. They are
  **excluded by default**; a restore asks for them unless you approve including them.
- **Won't move as is:** machine or provider settings (network config, `fstab`, `machine-id`, cloud agents, SSH host
  keys). They are kept as reference only.
- **Couldn't read:** anything discovery couldn't see. Treat it as unknown, never as fine.

## 5. Troubleshooting

| Message | Meaning |
|---|---|
| "The recovery agent isn't set up on the server" | The agent's files or `/etc/opsx/recovery.conf` are missing: run the install command again |
| "The agent isn't running as root" | The SSH route's sudoers rule is missing or was edited: run the installer with `--ssh-key` again |
| "A discovery is already running" | Wait for it. A run older than 10 minutes counts as interrupted |
| "The inventory's checksum doesn't match" | A page was damaged on the way: discover again |
| A size shows "+" | The time limit was reached while measuring; the real size is larger |
