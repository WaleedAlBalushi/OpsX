# Server files: set-up and use (ADR-0015)

Read-only file browsing on any registered Linux server: folders from `/`, file contents, sizes, owners and permissions.
It goes through a separate reader that runs as the unprivileged user `opsx-fsread`. Home: a server's workspace › **Files**; access is set at **Server file access**
(`/servers/files`), with the views Explorer and Access.

## 1. On the server (once)

As an admin, open Server files › **Access** › *Install the file reader on a server*. Optionally choose:
- **Only these folders:** for example `/etc /opt /var/log /home`. Empty means the whole file system.
- **Also exclude:** more folders to keep out.
- **Groups:** for example `adm` to read `/var/log`, or `splunk` to read `/opt/splunk`. The reader may then read what
  those groups may. Root-equivalent groups are refused.
- **Hidden files:** shown by default.
- **SSH:** a public key, if you use SSH instead of SSM.

Click **Show the command**, copy it, and paste it into a terminal on the server (needs sudo and python3 3.6+). It:
- writes the files to `/root/opsx-fsread-setup` and checks their SHA-256;
- creates the locked system user `opsx-fsread`;
- installs `/usr/local/bin/opsx-fsread` and `/usr/local/lib/opsx/fsread.py`, and writes `/etc/opsx/fsread.conf`;
- for SSH, sets that user's key with a forced command (no sudo);
- checks that the reader answers, refuses other requests and never shows `/etc/shadow`.

Change the scope later by running the installer again with other options, or by editing `/etc/opsx/fsread.conf` (root)
and checking the reader in OpsX. To remove it: `sudo bash /root/opsx-fsread-setup/install.sh --uninstall`.

After editing `deploy/server-files/*`, run `deploy/splunk-control/bundle.sh` (a test fails while the bundled copy is out
of date) and `deploy/server-files/test-fsread.sh`.

## 2. The channel (pick one)

- **AWS SSM:** create the Command document `OpsX-FileRead` from `deploy/server-files/OpsX-FileRead.ssm.json`. Give
  OpsX's SSM role `ssm:SendCommand` on that document for the server, plus `ssm:GetCommandInvocation` and
  `ssm:GetDocument` on it. Add a connection: Settings › Connections › AWS SSM, document **OpsX-FileRead**.
- **SSH:** Settings › Connections › SSH, user `opsx-fsread`, the private key matching the public key you gave the
  installer.

Bind the connection to the server in Settings › Automation access and run **Check access**. Run the
Connection Doctor: it should say that `OpsX-FileRead` only runs the read-only server file reader.

## 3. In OpsX

Server files › Access › the server › **Connect**: pick the connection and the roles that may browse (engineer, SOC
lead, admin; viewers never). Then **Check reader**: it shows the user it reads as, its groups and the scope.

## Using it

- **Tree:** expand folders with the mouse or arrow keys (Enter opens a file). Hover a file for its size, owner and
  permissions.
- **Locks:** a lock means you can't open it. The reason shows: permission denied, protected (keys or credentials),
  outside the scope, a special file, or a broken link.
- **Find** (`/`): searches by name under the folder in focus. A query containing `/` matches the whole path.
- **Viewer:** tabs, line numbers, colouring for config, scripts, YAML/.env and logs, find in file (Ctrl+F), wrap, copy
  the path or the content, full screen. Logs open at their end. Binary files show their type and details only.
- **Details** (right panel): owner:group, permissions (setuid/setgid flagged), size and change time. Config files also
  show their stanzas, and you can compare two files.
- **Secrets:** values of passwords, tokens and keys are replaced with `********` on the server, and private-key files
  never open.

Save as evidence attaches a file excerpt to an investigation (read again on the server). Pick a customer to narrow the
server list. Everything is read-only. Every file opened and every search is in the audit log (`server.files.*`).

## Rollback

On the server: `--uninstall`, or delete the SSM document. In OpsX: Server files › Access › Remove, or switch it off.
Database: `DROP TABLE server_file_access;`.
