# Splunk Configuration Explorer: set-up and use

Read-only. OpsX shows a self-hosted Splunk server's configuration files and logs, what Splunk ends up using after
precedence (`btool`), what Splunk's REST interface reports, and which files changed after Splunk last started. It does
this through a separate reader on the Splunk server. That reader runs as the Splunk user, never root, and cannot change
anything. Splunk Cloud is not supported (no file access).

Home: a Splunk's workspace › **Configuration** (`?tab=config`); access is set at **Splunk configuration access** (`/splunk/config/access`).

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
document `OpsX-SplunkConfig` (pick it in the list). An existing connection without a document: **Edit** it and pick
the document; its server bindings stay. The Connection Doctor checks exactly that document. If AWS refuses to create
the document, use the current file from the repository (older copies had a `{1,2000}` pattern AWS rejects).

**SSH:** Settings › Connections › SSH, user `opsx-splunkconf`, with the private key that matches the public key you
gave the installer.

## 3. In OpsX

1. Settings › Automation access: bind the reader connection to the server and run **Check access** (the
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

> **After pulling (29 Nov):** paste the install command again on the Splunk server (with the reader option). The newer
> reader can open `etc/system/README` (Splunk's .spec files, used for "What this setting means") and reads large
> files in fewer windows.

- **Explorer**: the file tree (arrow keys, Enter; drag the edge to resize), Find (`/`), and open files as tabs. The
  viewer has syntax colours, line numbers, Find in file (Ctrl+F), wrap, copy path and copy content, and full screen.
  The right panel shows the file's size, time, permissions and owner, its stanzas, and related files (default ↔ local,
  every copy of the same file) with **Compare**. Click a line in a stanza, then **Show effective settings**: for each
  setting, OpsX shows whether this file's value wins or which file overrides it.
- **Effective**: a `.conf` name (and optionally a stanza or one app). btool's merged answer, with the file each setting
  comes from. For one stanza, it also shows what Splunk's REST interface reports. Files changed after Splunk's last
  start and Splunk's own "restart required" messages are shown as **pending**.
- Logs open at their end (newest lines).
- **What a setting means:** click a line `key = value` (right panel), or a setting's name in Effective. The text comes
  from that Splunk's own `.spec` file for its version. The first time per .conf takes a few reads; after that it's
  cached for 6 hours. No entry = OpsX says so.
- **Related log lines** (under a .conf file): **Read splunkd.log** shows the latest lines from the components that
  act on that file (for example TailReader and TcpInputProc for inputs.conf).
- **Save as evidence:** attaches the lines around your selection (or the window) or the Effective result to an
  investigation. OpsX reads it again on the server and keeps that copy with the file's hash and change time. It shows
  under the investigation's Evidence view.
- **Keys:** `/` find, or paste a path starting with `/` and press Go. Alt+] / Alt+[ switch tabs, Alt+W closes one.
  The tree can be hidden.

What OpsX does **not** claim: it shows a setting as reported by Splunk only when Splunk's REST interface returns it.
"Changed after Splunk last started" means the change may not be loaded; it doesn't decide whether a restart is needed.

## Editing: approved changes to local .conf files

> **Switched off in this release: configuration is read-only.** The code is tested, but it has never changed a real
> server. Install the apply step and give edit roles only after a trial on a lab Splunk.

Off until an admin sets it up. Only `etc/system/local/*.conf` and `etc/apps/<app>/local/*.conf` can be changed (never
`default`, `passwords.conf`, or a file whose secret values are hidden). A draft can't contain a password, key, token or
encrypted value either: OpsX refuses to save it, because it would be stored and shown to approvers. Set secrets on the
server.

**Set-up (admin, once per Splunk):**
1. On the Splunk server, paste the install command with **Also install the apply step** ticked (`install.sh --config
   --apply`). It adds `/usr/local/bin/opsx-splunkconf-apply`, which accepts only `stage`, `apply`, `restore` and runs as
   the Splunk user. For SSH, give it a third key (user `opsx-splunkapply`).
2. AWS: create the Command document `OpsX-SplunkConfigApply` from
   `deploy/splunk-config/OpsX-SplunkConfigApply.ssm.json`, allow OpsX's SSM role to send it to the Splunk instance, and
   add a **separate** SSM connection with that document. Bind it to the server and run Check access.
3. Configuration › Access › Change: pick it as the **Apply channel** and tick who **May propose** (they must also be
   allowed to view).
4. Add an operation policy that allows `splunk.config.apply` (and `splunk.config.rollback`) for those roles. Without
   one, requests are denied. Every change still needs an approver, or an Admin Override in a permitted non-production
   environment (ADR-0013). Production raises the risk to high and needs an approved change request.

**Workflow:**
1. Explorer › open the file › **Edit**. OpsX reads the current file from the server and starts a draft. Saving
   (Ctrl+S) writes only to OpsX's database.
2. **Changes** shows your draft next to the file side by side.
3. **Validate** checks lint (stanza headers, lines without `=`, duplicates, `********`), whether the file changed on the
   server since your draft started, today's `btool check` lines for the file, the risk and the policy.
4. **Request approval** creates an operation. Approvers see the diff in the operation drawer.
5. After approval, the operator checks that the file is unchanged (SHA-256), sends the content in chunks, writes it
   atomically with a backup under `$SPLUNK_HOME/var/opsx/backups/<operation>`, and reads it back. It succeeds only when
   the read-back SHA-256 equals the approved content. New `btool check` lines for the file are shown in the result.
6. OpsX does **not** restart Splunk. Most changes take effect after a reload or restart (Splunk Control).
7. Configuration › **Changes** lists every change and rollback. **Roll back** requests putting the backup back (or
   removing a file that was new), only if the file still has what OpsX wrote.

Backups older than 90 days are pruned on the server; staged parts older than a day are removed.

## Rollback

On the server: `sudo bash /root/opsx-setup/install.sh --uninstall`, or delete the SSM document. In OpsX:
Configuration › Access › Remove, or switch it off. Database: `DROP TABLE splunk_config_access;` (nothing depends on it).
