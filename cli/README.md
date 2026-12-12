# opsxctl

One Bash script to operate an installation. It needs Docker, openssl and curl, and only touches this repository's `deploy/` folder and its containers.

| Command | Does |
|---|---|
| `init [--force]` | Writes `deploy/.env` with new secrets (mode 600). Refuses if it exists. **`--force` on an installation with data makes the stored secrets unreadable** |
| `start` | Builds both images, then starts everything and waits until healthy |
| `stop`, `restart`, `status` | As they say; data stays |
| `logs [service]` | Follows the log |
| `doctor` | Containers, health, `.env` rights and key, disk, clock. Exit code 1 on a failure |
| `setup-link` | How to create the first admin |
| `backup` | Database dump into `deploy/backups/` |
| `aws-check <region> [account]` | Read-only test of AWS access from the container |
| `activity-verify` | Checks the hash chain of the activity log |
| `url` | Prints the address |

`start` also notes the EC2 instance it runs on, so *Add connection* needn't ask. There is no `restore` command on purpose: [restoring](../docs/database/README.md#8-backup-and-restore) is a decision.

More: [deployment](../docs/deployment/README.md).
