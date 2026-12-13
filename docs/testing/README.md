# Testing

What is tested, how to run it, what it proves, and what it doesn't. Results of the release: [results.md](results.md).

<!-- diagram: testing/test-layers -->
```mermaid
%% Purpose: which test proves what, from fastest to closest to reality.
flowchart TB
  u["Unit tests, vitest<br/>rules without database or network"]
  t["Types, unused code<br/>tsc strict"]
  a["Agent tests, bash and Python<br/>the real programs on a throwaway system"]
  s["Smoke test<br/>whole stack from empty, over the API"]
  e["EC2 operations test<br/>OpsX against a stand-in for AWS that changes state"]
  f["Recovery flow test<br/>agent, S3 gateway, Restic, OpsX"]
  b["Page comparison<br/>every page in a real browser, on fixtures"]
  l["Lab<br/>real Splunk and AWS, by the owner"]
  t --> u --> a --> s --> e --> f --> b --> l
```

<sub>Source: [test-layers.mmd](../diagrams/testing/test-layers.mmd) · [SVG](../diagrams/testing/test-layers.svg)</sub>
<!-- /diagram -->

## 1. Suites

| Suite | Command | Needs | Proves |
|---|---|---|---|
| Types and unused code | `npx tsc --noEmit` in `server` and `web` | Node 22 | Nothing unused, nothing mistyped |
| Server unit tests | `cd server && npx vitest run` | Node 22 | The rules: checks, grouping, policy, planning, parsing, signing |
| Web unit tests | `cd web && npm test` | Node 22 | Navigation, problems, table logic, report paging, configuration parsing |
| Smoke test | `bash deploy/smoke-test.sh` | Docker, about 10 min | A fresh install works from empty over the real API: sign-in, roles, isolation, every main feature |
| Diagnostic commands | `bash deploy/diagnostics/test-diag.sh --container` | Docker, under a minute | What the server's list allows and refuses, the drop from root, secrets in logs |
| EC2 operations, audit, counts | `bash deploy/test-ec2-operations.sh` | Docker, about 6 min | Enabling management, the audit trail and its protection, filter counts, health reasons. Start, stop and reboot from the button to the audit log, against a stand-in that changes state: live state, roles, approval, change role, one write, read-back, OpsX's own server refused |
| Recovery flow | `bash deploy/recovery/test-opsx-flow.sh` | Docker | Backups end to end through OpsX against an S3 gateway |
| Recovery agent | `bash deploy/recovery/test-recover.sh`, `test-s3.sh` | Docker | The agent: refusals, dumps, incremental, interruption |
| Splunk control wrapper | `bash deploy/splunk-control/test-opsx-splunkctl.sh` | bash | Only fixed words are accepted |
| Configuration reader | `bash deploy/splunk-config/test-splunkconf.sh` | Python 3 | Path rules, masking, size limits |
| File reader | `bash deploy/server-files/test-fsread.sh` | Python 3 | Protected files, links, masking, privilege drop |
| Connection update | `bash deploy/connect/test-reconnect.sh` | Docker | A second run repairs instead of duplicating |
| Scale | `bash deploy/test-scale.sh <project> …` | A throwaway stack | Page and API times with many customers |
| Documentation | `node docs/tools/check.mjs` | Node 22 | Links, diagrams and references are current |

The smoke, flow and scale scripts use their own project name, ports and volumes and remove them. They refuse a project whose name doesn't look like a test.

## 2. What each category covers

| Category | Where | Examples |
|---|---|---|
| Decision rules | `assurance/*.test.ts` | Every threshold at its edge, no data, stale, failed reading |
| Permissions | `auth/*.test.ts`, smoke test | 401, 403 per role, CSRF header, setup only once |
| Customer isolation | `customer-scope` in smoke test, `report-clean.test.ts` | Other customers refused; nothing of them in a customer copy |
| Separation of duties | `operations.test.ts`, smoke test | Own approval refused by the API and by the database |
| Secrets | `secretbox`, `change-recorder`, `protocol` tests, smoke test | Never returned, never in audit |
| Evidence | `delivery.test.ts`, `proof-signing.test.ts`, `ingest.test.ts` | One changed byte fails |
| Agents | Scripts above | Refusals first |
| Backups | `recovery/*.test.ts`, flow test | Retention never removes the last good copy |
| AWS | `aws/*.test.ts` with a fake client | No action that reads data; failed read marks nothing gone |

## 3. Fixtures

| Fixture | For |
|---|---|
| `server/test/fixtures/splunk` | Splunk answers in its documented shape, written by hand |
| `server/test/fixtures/fake-aws.py` | A stand-in for the AWS CLI in connection tests |
| `test/fixtures/ui` | Two customers, an AWS account, backups, a 36 × 24 matrix, for looking at pages |
| `test/fixtures/fake-ec2.py` | A stand-in for AWS: instances that take time to start and stop, a change role that needs its external ID |
| `test/fixtures/scale` | N customers with results |

Load the UI fixtures into a throwaway stack: `deploy/test-ui-fixtures.sh` (the header shows the arguments).

## 4. Lab scenarios

Settings › *Lab & scenarios* records real failures caused by hand on the lab: a source stops, the whole feed stops, too much data, too little data, wrong time, a lost forwarder, a full disk, lost access. Each run is judged: did OpsX open the right problem, and only that, in time? OpsX changes nothing itself.

## 5. What isn't tested

- **Real Splunk and AWS in automated tests.** They are used only in the lab, by a person.
- **Automated browser tests** aren't in the repository. Pages were compared in a real browser by hand-run scripts.
- **Load** beyond the scale fixture.
- **A complete move** of an environment.
- **Penetration testing** by someone else.
- **Splunk configuration changes** on a real server: the apply step was tested on a throwaway Splunk only.
