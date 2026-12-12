# Splunk configuration reader and apply step

| File | Runs as | Can |
|---|---|---|
| `opsx-splunkconf`, `splunkconf.py` | the Splunk user | List, read, find, `btool`; never shows secrets |
| `opsx-splunkconf-apply` | the Splunk user | Stage, apply, restore one local `.conf` whose SHA-256 was approved |
| `OpsX-SplunkConfig.ssm.json`, `OpsX-SplunkConfigApply.ssm.json` | — | One SSM document each |
| `test-splunkconf.sh` | — | Path rules, masking, sizes, apply and restore |

The reader resolves every path and refuses what lies outside the allowed folders, also through a link. Installing the apply step is a separate choice. Guide: [splunk-config.md](../../docs/operations/splunk-config.md).
