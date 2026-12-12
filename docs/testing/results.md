# Test results: release 3.0.0

Run on 12 and 13 December 2026, on one Linux machine (WSL 2, Node 22.22, Docker 29.6), on the code that became release 3.0.0. The same checks run again on a fresh clone of `main` before the tag is made; that result is in the text of the tag: `git show v3.0.0`.

How each suite works: [testing](README.md).

## 1. Results

| Check | Result |
|---|---|
| Types and unused code, `server` and `web` | Clean |
| Server unit tests | 880 passed, 82 files |
| Web unit tests | 132 passed, 19 files |
| Web production build | Built |
| Smoke test: a whole installation from empty | 414 passed, 0 failed |
| Recovery through OpsX to an S3 gateway | 117 passed, 0 failed |
| Recovery agent to an S3 gateway | 61 passed, 0 failed |
| Recovery agent, refusals and discovery | 13 passed, 0 failed |
| Splunk control wrapper | 29 passed, 0 failed |
| Splunk configuration reader | 105 passed, 0 failed |
| File reader | 64 passed, 0 failed |
| Connection command, run again and repair | 18 passed, 0 failed |
| Pages before and after the clean-up | 112 compared; no unintended difference |
| `npm audit`, `server` and `web` | 0 known vulnerabilities |
| Secret scan of the whole Git history (gitleaks) | No real credential; 19 hits, all invented test values, search patterns or a public fingerprint |
| Documentation check | 109 documents, 5,200 links, 0 problems |
| Diagrams | 88 of 88 drawn by Mermaid itself and by the SVG generator |

## 2. What failed first, and why

| Found | Cause | Fixed by |
|---|---|---|
| A billing unit test failed after updating vitest | The test assumed a package was missing that is installed | The test replaces the package itself |
| "A private key reached the state folder" in the agent test | The test was older than the agent's own key, which belongs there | The test allows only that key, checks that it is private, and now also looks inside the compressed inventory |
| `npm run build` in `web` failed on a fresh clone | Three tests imported `vitest`, which `web` doesn't declare. On the development machine a leftover folder hid it. The Docker build was never affected | `web/src/test-globals.d.ts` declares what tests use |

## 3. Not tested in this release

- A real Splunk and a real AWS account weren't part of this run. They were used during development, in the lab.
- Moving a complete environment to another place and running it there.
- Changing a Splunk configuration file on a real server. The function is switched off.
- Sending mail through a real Gmail or Microsoft 365 mailbox.
- Upgrading a real installation. With test data, the state before the clean-up and 3.0.0 were swapped forth and back on one database; 3.0.0 adds no migration to it.
- Load beyond 50 simulated customers; penetration testing.

The reasons and the plan: [limitations](../product/limitations.md).
