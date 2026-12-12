# The connection command

What runs when a person clicks *Add connection* and pastes the command. Guide: [connect an environment](../../docs/operations/connect-environment.md). Decisions: [ADR-0021](../../docs/decisions/ADR-0021-one-connection-command.md), [ADR-0024](../../docs/decisions/ADR-0024-short-signed-command.md).

| File | Does |
|---|---|
| `connect.py` | Finds out where it runs, looks, shows a plan, asks, applies, reports. Python 3 standard library only |
| `iam-template.json` | Roles for an AWS account. Generated from `server/src/onboarding/aws-kit.ts` |
| `bundle.py` | Packs everything into `server/src/onboarding/connect-bundle.ts` |
| `publish.py` | Signs the bundle and puts it into the public `opsx-connect` repository |
| `test-reconnect.sh` | Runs it twice on a throwaway server |

It runs with the person's own rights and never sends them to OpsX. Nothing is changed before *Continue?* is answered. `--review` writes everything it would create into a folder, `--change` asks all questions again, `--remove` undoes the AWS part.
