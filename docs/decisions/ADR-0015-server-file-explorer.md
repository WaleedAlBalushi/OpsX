# ADR-0015: Server File Explorer (any registered server, read-only)

Status: accepted (29 Nov 2026). Changes Phase 4's architecture: the Splunk Configuration Explorer (ADR-0014) stays as
it is, with its narrow reader, and becomes one mode of a general file explorer.

## Context

The owner wants to investigate servers from OpsX without opening SSH: browse the whole file system from `/`, read
configuration, scripts, JSON/YAML and logs, and see sizes, owners and permissions, on any registered server, not only
Splunk. The Splunk reader is deliberately limited to Splunk folders and file types, and its safeguards must stay.

## Decision

1. **A separate, read-only agent per server.** `/usr/local/bin/opsx-fsread` with the helper `fsread.py`, reached only
   through its own SSM document `OpsX-FileRead`, or over SSH as the user `opsx-fsread` (forced command, no sudo). It
   never shares a connection with diagnostics or the Splunk channels. It accepts `info | list | read | find | stat`
   plus one base64url argument (and `uname -s`).
2. **Least privilege by the operating system.** The helper always reads as the unprivileged system user `opsx-fsread`.
   Started as root by SSM, it drops to that user (groups, gid, uid) as its very first step, checks it can't regain
   root, and refuses to run as root otherwise. It can read exactly what that user may read. An admin widens access on
   purpose by adding groups at install time (for example `adm` for `/var/log`, `splunk` for `/opt/splunk`). The
   installer refuses root-equivalent groups (root, sudo, wheel, admin, docker, disk, shadow).
3. **Configurable scope on the server.** `/etc/opsx/fsread.conf` (root-owned): `ROOTS` (default `/`), `DENY`, `HIDDEN`.
   `/proc`, `/sys`, `/dev` and `/run` are always excluded. Every path is resolved (`realpath`) and must stay in scope,
   through symlinks too.
4. **Never shown, even when readable:**
   - shadow and sudoers files;
   - SSH private keys, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, keytabs and other key stores;
   - cloud, tool and database credential files (`.aws/credentials`, `.kube/config`, `.docker/config.json`,
     `.netrc`, `.pgpass`, `.git-credentials`, `.my.cnf`);
   - shell histories, `.gnupg`, `/etc/ssl/private`, `splunk.secret`, `passwords.conf`.

   They are listed with their details and marked "protected". Inside readable files, secret values are replaced with
   `********` on the server: `key = value`, `key: value`, `KEY=value`, JSON `"key": "value"`, `user:password@` in URLs,
   Splunk-encrypted values, and PEM private-key blocks.
5. **Permission-denied is shown as such.** It never looks like an empty folder or a missing file. Special files
   (FIFOs, sockets, devices) are never opened.
6. **Bounded:** 2,000 entries per folder, 300 search hits, 80,000 entries and 20 s per search (by name, under one
   folder), one read window that fits SSM's 24,000-character output ("Load more"), logs open at their end.
7. **File types:** text of any kind is shown with colouring for config, script, YAML/.env and log files. Binary files
   show their type (ELF, gzip, zip, PNG, JPEG, PDF, SQLite, …) and details only.
8. **OpsX side:** `server_file_access` per server (connection, view roles: engineer, SOC lead, admin, never viewers;
   enabled). API `/api/server-files/*` with the same routes as the Configuration Explorer (`list`, `file`, `find`,
   `check`), so the web explorer is one component in two modes. Every read, search and check is audited.
9. **Splunk extras stay Splunk-only:** btool and effective configuration, pending changes, and editing through approved
   operations (ADR-0014). The general file reader has no write verb.

## Consequences

- One more paste per server (`deploy/server-files/install.sh`, from Server files › Access), one more SSM document.
  It needs python3 3.6+ on the server (present on current Amazon Linux, Ubuntu, RHEL).
- What OpsX shows depends on the server's own permissions. That's intended: OpsX never reads more than the reader user
  may.
