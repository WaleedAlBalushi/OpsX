# Test results

## `main` after 3.2.0, 19 December 2026

Not a release. Run on 19 December 2026 on commit `a16ffe5`, which is 3.2.0 plus one fix: the worker's heartbeat on its own timer (`eabd9dd`, *Unreleased* in the [changelog](../../CHANGELOG.md)). Same machine as 3.2.0 (WSL 2, 8 logical processors, Node 22.22.1, Docker 29.6.1). Every suite ran on its own throwaway stack, which it removed. The results of 3.2.0 below stay as they were.

| Check | Result |
|---|---|
| Types and unused code, `server` and `web` | Clean |
| Server unit tests | 917 passed, 85 files (3.2.0: 913 in 84; the new file tests the heartbeat) |
| Web unit tests | 132 passed, 19 files |
| Smoke test: a whole installation from empty | 414 passed, 0 failed |
| Enabling AWS management, EC2 operations, audit, counts, against a stand-in for AWS | 68 passed, 0 failed |
| Recovery through OpsX to an S3 gateway | 117 passed, 0 failed |
| Diagnostic commands: the list, and the installation in a container | 49 and 10 passed, 0 failed |
| Splunk control wrapper | 29 passed, 0 failed |
| Splunk configuration reader | 105 passed, 0 failed |
| File reader | 64 passed, 0 failed |
| `npm audit`, `server` | 0 known vulnerabilities |
| `npm audit`, `web` | **1 critical**: `vite` 8.3.6, advisory GHSA-p4f5-76q4-ffq7, about a development server exposed to the network. `vite` only builds the web app; the production image serves the built files with nginx (`web/Dockerfile`) and runs no `vite`. Reported after 3.2.0, where the audit found 0. Not fixed here: upgrading changes a dependency |
| Documentation check | 0 problems (113 documents, 5,690 links); 97 diagrams |

**Not run again:** the scale test, the pages at three widths, the recovery agent's own tests, the connection update and the secret scan. Their last result is in the sections below. Nothing here ran against a real Splunk or AWS account; what was only ever tested against a stand-in is listed under 3.2.0.

## Release 3.2.0

Run on 13 and 14 December 2026 on the same machine, on the code of 3.2.0. Recovery, the file reader and the Splunk programs on servers are unchanged and keep their result from 3.0.0 below.

| Check | Result |
|---|---|
| Types and unused code; production builds | Clean |
| Server and web unit tests | 913 and 132 passed |
| Smoke test: a whole installation from empty | 414 passed, 0 failed |
| Enabling AWS management, EC2 operations, audit, filter counts, health reasons, against a stand-in for AWS | 68 passed, 0 failed |
| Diagnostic commands: the list, and the installation in a container with the drop from root | 49 and 10 passed, 0 failed |
| The connection script against a stand-in for the AWS CLI, with the two new questions | 35 passed, part of the server tests |
| The changed pages at 1440, 820 and 390 px | No script error, nothing scrolls sideways |
| `npm audit`, `server` and `web` | 0 known vulnerabilities |
| Documentation check; diagrams | 0 problems; 92 drawn |

**Found and fixed on the way:** *Volume & quality* said "within normal" when nothing was measured; rows without a category were counted in *All* but in no category; two counts called *Compute* on one page meant different things; a test found Splunk-specific code in a shared folder, and it moved.

**Not tested on real systems:** installing the diagnostic commands on a real server, creating the management role in a real AWS account, the status of real servers over SSM and SSH, and changes read from a real Splunk's `_configtracker`. Each was tested against a stand-in or in a container only.

## Release 3.1.0

Run on 13 December 2026 on the same machine, on the code of 3.1.0. What this release didn't touch (recovery, the programs on servers) keeps its result from 3.0.0 below.

| Check | Result |
|---|---|
| Types and unused code; production builds | Clean |
| Server and web unit tests | 885 and 132 passed |
| Smoke test: a whole installation from empty | 414 passed, 0 failed |
| EC2 start, stop, reboot end to end, against a stand-in for AWS | 35 passed, 0 failed |
| The same in a browser as engineer, SOC lead and viewer | Request, approval, *Stopping*, *Stopped*, then *Start* offered; a viewer sees no buttons |
| Every page at 1440, 820 and 390 px: 336 views | No script error; four pages that scrolled sideways on narrow screens are fixed |
| The highlight: tabs, views, filters, time window, sidebar, lists | Slides 200 ms, row widths steady; jumps with the keyboard and with reduced motion |
| Documentation check | 0 problems |

**Found and fixed on the way:** an operation didn't know the customer of an instance that is a registered server; the sidebar's highlight was cut off while moving; a stopped instance was called "Unknown"; two unit test files gave up on a busy machine after 10 seconds.

**Not tested:** start, stop and reboot of 3.1.0 on a real AWS instance.

## Release 3.0.0

Run on 12 and 13 December 2026, on one Linux machine (WSL 2, Node 22.22, Docker 29.6), on the code that became release 3.0.0. The same checks run again on a fresh clone of `main` before the tag is made; that result is in the text of the tag: `git show v3.0.0`.

How each suite works: [testing](README.md).

### 1. Results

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

### 2. What failed first, and why

| Found | Cause | Fixed by |
|---|---|---|
| A billing unit test failed after updating vitest | The test assumed a package was missing that is installed | The test replaces the package itself |
| "A private key reached the state folder" in the agent test | The test was older than the agent's own key, which belongs there | The test allows only that key, checks that it is private, and now also looks inside the compressed inventory |
| `npm run build` in `web` failed on a fresh clone | Three tests imported `vitest`, which `web` doesn't declare. On the development machine a leftover folder hid it. The Docker build was never affected | `web/src/test-globals.d.ts` declares what tests use |

### 3. Not tested in this release

- A real Splunk and a real AWS account weren't part of this run. They were used during development, in the lab.
- Moving a complete environment to another place and running it there.
- Changing a Splunk configuration file on a real server. The function is switched off.
- Sending mail through a real Gmail or Microsoft 365 mailbox.
- Upgrading a real installation. With test data, the state before the clean-up and 3.0.0 were swapped forth and back on one database; 3.0.0 adds no migration to it.
- Load beyond 50 simulated customers; penetration testing.

The reasons and the plan: [limitations](../product/limitations.md).
