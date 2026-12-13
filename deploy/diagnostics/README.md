# Diagnostic commands on a server

`opsx-diag` runs one read-only command at a time for OpsX, without a shell, as the unprivileged user `opsx-diag` ([ADR-0027](../../docs/decisions/ADR-0027-automatic-access-and-accountability.md)). *Add connection* installs it when the person running the script says yes; nobody needs to run these files by hand.

| File | What |
|---|---|
| `opsx-diag` | The only program OpsX's command channel may start. Refuses shell characters |
| `diag.py` | The fixed list of commands and what each may be given. Hides secrets in the output |
| `install.sh` | User, program, optional SSH key with a forced command, self-check. `--uninstall` removes it |
| `OpsX-Commands.ssm.json` | The SSM document for servers in AWS |
| `test-diag.sh` | `--container` also tests the installation in a throwaway container |

Allowed: `uname uptime hostname date id whoami nproc lscpu who df free du ls stat lsblk findmnt ps ss ip vmstat systemctl journalctl tail head`, each only with reading options. `ps` never shows command lines. `tail` and `head` read only under `/var/log`. `systemctl` knows no verb that changes something.

To allow more, change `diag.py`, add a test, and run `bash deploy/splunk-control/bundle.sh`. Never add a program that can start another one, write, or read any file it is given.
