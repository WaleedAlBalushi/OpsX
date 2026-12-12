# Security

How OpsX is protected: [docs/security/README.md](docs/security/README.md). Threats and what is left: [threat model](docs/security/threat-model.md).

## Reporting a problem

Tell the repository owner privately. Don't open an issue or a pull request with the details, and don't include real credentials, customer names or data. Say what you did, what happened, and which version (`cli/opsxctl status`).

## Supported version

The latest release tag on `main`.

## If a secret was exposed

Removing it from a file is not enough: it stays in the history of Git. **Change the secret first.**

| Exposed | Do |
|---|---|
| `OPSX_MASTER_KEY` together with a database copy | Treat every stored credential as known: renew all of them, then install with a new key |
| A Splunk token | Disable it in Splunk, connect again |
| An SSH key of OpsX | Remove its line from `authorized_keys`, run the connection command again |
| An AWS role or external id | Run the connection command with `--remove`, then connect again |
| A recovery private key | Add a new key, retire the old one, and back up again into new repositories |
| A password | Admin resets it; the person's sessions end |
| The release signing key | [Publish with a new key](docs/operations/publish-connect-bundle.md#the-release-key) |

## Checks before each push

The diff is searched for credentials. The whole history was scanned on 12 December 2026 and holds no real one.

## Basic rules for running it

1. Keep it on localhost or a private network.
2. `deploy/.env` has mode 600. Store the master key elsewhere too.
3. Give people the lowest role that works.
4. Keep the recovery key with two people, outside OpsX.
