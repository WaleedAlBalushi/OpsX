# Server file reader

`opsx-fsread` lists, reads and finds files on any Linux server as the unprivileged user `opsx-fsread`. Started as root by SSM it drops its rights itself, and it refuses to run as root.

| File | Does |
|---|---|
| `opsx-fsread`, `fsread.py` | The program |
| `install.sh` | User, scope in `/etc/opsx/fsread.conf`, checks; `--uninstall` |
| `OpsX-FileRead.ssm.json` | The SSM document |
| `test-fsread.sh` | Tests |

Never shown: shadow and sudoers files, private keys, key stores, credential files, shell histories. Secret values in other files are replaced before they leave. Guide: [server-files.md](../../docs/operations/server-files.md).
