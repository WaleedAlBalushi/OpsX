# ADR-0014: Splunk Configuration Explorer (Phase 4)

Status: accepted for P4.1–P4.3 (read-only). Editing (P4.4) is a later addendum, built only after the read-only part
works on the lab Splunk.

## Context

Engineers want to see which configuration Splunk has without opening a terminal on the server: the files on disk, the
merged result after Splunk applies precedence (`btool`), what Splunk itself reports over REST, and what changed after
the last start. The Phase 2 control channel runs one fixed wrapper with five words. It must not grow into a general
command channel.

## Decision

1. **A separate, read-only channel.** A second fixed program on the Splunk server, `/usr/local/bin/opsx-splunkconf`,
   reached through its own SSM document `OpsX-SplunkConfig` (or its own SSH user `opsx-splunkconf`). It never shares a
   connection with Splunk control or diagnostics. It accepts one verb (`info`, `list`, `read`, `find`, `stat`, `btool`,
   `uname -s`) and one base64url JSON argument. The SSM document pattern only allows those characters, so nothing in a
   path can reach a shell.
2. **The server is the boundary.** The verb runs a Python helper (`splunkconf.py`) with Splunk's own Python, **as the
   Splunk user**, never as root (Docker: `docker exec -u splunk`). The helper:
   - allows only these locations under the detected `SPLUNK_HOME`: `etc/system/{default,local}`, `etc/apps`,
     `etc/users`, `etc/deployment-apps`, `etc/manager-apps`, `etc/master-apps`, `etc/peer-apps`, `etc/slave-apps`,
     `etc/shcluster`, `var/log/splunk`, plus `etc/splunk.version` and `etc/splunk-launch.conf`;
   - resolves every path (`realpath`) and refuses anything that ends outside them, including through symlinks;
   - reads only text types (`.conf .meta .spec .example .xml .json .txt .md .manifest`, logs in `var/log/splunk`);
   - never reads `splunk.secret`, `passwords.conf`, keys or certificates, or anything under a folder named `auth`,
     `certs` or starting with a dot;
   - hides secret values (`password`, `pass4SymmKey`, `sslPassword`, `token`, `secret`, Splunk-encrypted `$1$`/`$7$`
     values, PEM private-key blocks) on the server, so they never leave it;
   - bounds everything: 2,000 entries per folder, 300 search hits, a read window that fits SSM's 24,000-character
     output (gzip + base64), 20 s search time, 60 s for `btool`.
   OpsX checks the same path rules before sending (defence in depth) and audits every file read, search and `btool`.
3. **Who sees it.** Per Splunk, an admin sets the server, the channel, the environment and which roles may view
   (engineer, SOC lead, admin; viewers never). Empty by default. OpsX has no per-user customer scope yet, so access is
   per Splunk per role.
4. **Four honest layers.** *On disk* (the file), *Effective* (`btool --debug`: each setting with the file it came
   from), *Splunk reports* (REST `configs/conf-*`, read with the existing read-only connector) and *Pending*: a file
   changed after splunkd's last start, or Splunk's own "restart required" message. OpsX never says a setting is active
   unless Splunk reports it; it shows "not confirmed" otherwise. It shows no built-in table of "needs restart" rules.
5. **Editing later (P4.4).** Writes will be operations (same approvals, operator, audit, Admin Override rules as
   ADR-0013) through a separate write verb with an allow-list of editable files, a state hash of the file, a backup and
   read-back. Nothing in P4.1–P4.3 can write.

## Consequences

- One more paste on the Splunk server (`install.sh --config`) and one more SSM document.
- File reads over SSM take 2–4 s each; OpsX caches folder listings for 30 s.
- Splunk Cloud is not supported (no file system access there).
