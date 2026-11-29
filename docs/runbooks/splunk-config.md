# Splunk Configuration Explorer: set-up and use (Phase 4, ADR-0014)

Read-only. OpsX shows a self-hosted Splunk server's configuration files and logs, what Splunk ends up using after
precedence (`btool`), what Splunk's REST interface reports, and which files changed after Splunk last started. It does
this through a separate reader on the Splunk server. That reader runs as the Splunk user, never root, and cannot change
anything. Splunk Cloud is not supported (no file access).

Home: Platforms › **Configuration** (`/splunk/config`), with the views Explorer, Effective and Access.

## 1. On the Splunk server (once)

As an admin, open Configuration › **Access** › *Install the reader on a Splunk server*. Tick SSH only if you use SSH
(paste a **separate** public key for the `opsx-splunkconf` user), click **Show the command**, copy it and paste it into a
terminal on the Splunk server. It:
- writes the files to `/root/opsx-setup` and checks their SHA-256;
- runs `install.sh --config`, which detects how Splunk runs (Docker container, systemd unit or `/opt/splunk`) and
  installs `/usr/local/bin/opsx-splunkconf` (root, 0755) and `/usr/local/lib/opsx/splunkconf.py` (root, 0644);
- also installs or refreshes the Splunk control wrapper and `/etc/opsx/splunkctl.conf` (systemd installs now record
  `SPLUNK_USER`);
- for SSH, creates the locked user `opsx-splunkconf`, whose one key can only run the reader (sudoers line checked by
  `visudo`);
- asks the reader for `info`, checks that it refuses anything else, and prints what to enter in OpsX.

It never starts or stops Splunk. The same thing from a repo checkout:
`sudo deploy/splunk-control/install.sh --config [--config-ssh-key '…']`. To remove it:
`sudo bash /root/opsx-setup/install.sh --uninstall`.

After editing `deploy/splunk-config/*`, run `deploy/splunk-control/bundle.sh` (a test fails while the bundled copy is
out of date) and `deploy/splunk-config/test-splunkconf.sh`.

## 2. The reader channel (pick one; never reuse the control or diagnostic one)

**AWS SSM:** create the Command document `OpsX-SplunkConfig` from `deploy/splunk-config/OpsX-SplunkConfig.ssm.json`.
Give OpsX's SSM role `ssm:SendCommand` on that document for the Splunk instance (same shape as the control policy in
`splunk-control.md`), plus `ssm:GetCommandInvocation`. Then add a connection: Settings › Connections › AWS SSM,
document `OpsX-SplunkConfig`.

**SSH:** Settings › Connections › SSH, user `opsx-splunkconf`, with the private key that matches the public key you
gave the installer.

## 3. In OpsX

1. Automation › Access › Servers & access: bind the reader connection to the server and run **Check access** (the
   reader answers `uname -s`). For SSH, trust the host key.
2. Configuration › Access › the Splunk › **Connect**: pick the server, the reader connection, the environment, and the
   roles that may view (engineer, SOC lead, admin; viewers never). Nobody can view until you tick roles.
3. **Check reader**: shows SPLUNK_HOME, the Splunk version, the user it reads as and whether btool is there.

## What the reader allows

| | |
|---|---|
| Locations | under the detected SPLUNK_HOME: `etc/system/{local,default}`, `etc/apps`, `etc/users`, `etc/deployment-apps`, `etc/manager-apps`, `etc/master-apps`, `etc/peer-apps`, `etc/slave-apps`, `etc/shcluster`, `var/log/splunk`, plus `etc/splunk.version` and `etc/splunk-launch.conf` |
| File types | `.conf .meta .spec .example .xml .json .txt .md .manifest`, README, and logs in `var/log/splunk` |
| Never | `splunk.secret`, `passwords.conf`, keys, certificates, folders named `auth`/`certs`/`keys`/`ssl` or starting with a dot, lookups (CSV), scripts, indexed data, anything outside the locations, or any link that leads outside them or into a protected folder |
| Secrets | values of `password`, `pass4SymmKey`, `sslPassword`, `token`, `secret`, … and Splunk-encrypted `$1$`/`$7$` values become `********` **on the server**; PEM private-key blocks are dropped |
| Limits | 2,000 entries per folder, 300 search hits (20 s), one read fits SSM's 24,000-character output (compressed; "Load more" for the rest), btool 60 s, 2 reads per server at a time |

OpsX checks the same path rules before it sends a request. Every file read, search, check and effective view is in
the audit log (`splunk.config.*`).

## Using it

- **Explorer**: the file tree (arrow keys, Enter; drag the edge to resize), Find (`/`), and open files as tabs. The
  viewer has syntax colours, line numbers, Find in file (Ctrl+F), wrap, copy path and copy content, and full screen.
  The right panel shows the file's size, time, permissions and owner, its stanzas, and related files (default ↔ local,
  every copy of the same file) with **Compare**. Click a line in a stanza, then **Show effective settings**: for each
  setting, OpsX shows whether this file's value wins or which file overrides it.
- **Effective**: a `.conf` name (and optionally a stanza or one app). btool's merged answer, with the file each setting
  comes from. For one stanza, it also shows what Splunk's REST interface reports. Files changed after Splunk's last
  start and Splunk's own "restart required" messages are shown as **pending**.
- Logs open at their end (newest lines).

What OpsX does **not** claim: it shows a setting as reported by Splunk only when Splunk's REST interface returns it.
"Changed after Splunk last started" means the change may not be loaded; it doesn't decide whether a restart is needed.

## Rollback

On the server: `sudo bash /root/opsx-setup/install.sh --uninstall`, or delete the SSM document. In OpsX:
Configuration › Access › Remove, or switch it off. Database: `DROP TABLE splunk_config_access;` (nothing depends on it).
