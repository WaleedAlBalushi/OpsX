# Splunk service control

`opsx-splunkctl` is a root-owned program that accepts only `status`, `start`, `stop`, `restart`, `logs <1-500>` and `uname -s`. How Splunk runs (Docker, systemd, its own command) is in `/etc/opsx/splunkctl.conf`.

| File | Does |
|---|---|
| `opsx-splunkctl` | The program |
| `install.sh` | Installs it; with `--config` and `--apply` also the configuration programs; `--uninstall` |
| `splunklink.py` | Makes OpsX's read-only Splunk user and token on the server |
| `OpsX-SplunkControl.ssm.json` | The SSM document |
| `sudoers-opsx-splunkctl` | The one sudo line for the SSH route |
| `bundle.sh` | Copies every program of `deploy/` into the server package |
| `test-opsx-splunkctl.sh` | Tests, refusals first |

Guide: [splunk-control.md](../../docs/operations/splunk-control.md).
