# Test data

For throwaway installations only. The loaders in `deploy/` refuse a project whose name doesn't look like a test. Everything here is invented.

| Path | Loaded by | Holds |
|---|---|---|
| `fixtures/ui/` | `deploy/test-ui-fixtures.sh` | Aster Finance, Cedar Logistics, an AWS account, problems, backups, a 36 × 24 matrix, cost |
| `fixtures/scale/` | `deploy/test-scale.sh` | N customers with servers, checks and results |

Splunk answers for unit tests are in `server/test/fixtures/`. What the tests prove: [docs/testing](../docs/testing/README.md).
