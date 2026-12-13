# Deploy

| Path | What it is |
|---|---|
| `docker-compose.yml` | The installation. Used through `cli/opsxctl` |
| `.env` | Secrets of this installation. Made by `opsxctl init`, never in git |
| [connect/](connect/README.md) | The one command that connects AWS accounts and servers |
| [splunk-control/](splunk-control/README.md) | Program for service control on a Splunk server; also builds the bundles |
| [splunk-config/](splunk-config/README.md) | Reader and apply step for Splunk configuration |
| [server-files/](server-files/README.md) | Read-only file reader for any server |
| [recovery/](recovery/README.md) | Recovery agent |
| [aws/](aws/README.md) | IAM policy and the backup storage stack |
| `smoke-test.sh` | A whole installation from empty, tested and removed |
| `test-ec2-operations.sh` | Start, stop and reboot of an instance end to end, against a stand-in for AWS |
| `test-ui-fixtures.sh`, `test-scale.sh` | Test data for a throwaway installation; they refuse any other |

**After changing a program in these folders** run `deploy/splunk-control/bundle.sh`. The API image contains only `server/`, so the programs are copied into it; a test fails while the copy is old. If `connect/` or an agent changed, [publish the bundle](../docs/operations/publish-connect-bundle.md) too.
