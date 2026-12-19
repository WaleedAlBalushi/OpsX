# Task checklist and quality report (template)

How to use it:
- Copy this file to `docs/rebuild/reports/YYYY-MM-DD-<task>.md` at the start of a task and fill it in as you go.
- Stages and rules are in `DEVELOPMENT_PIPELINE.md`.
- Write "–" with a reason for a stage the change class skips.
- Keep it to about one page. Link to the `.pipeline/` summaries and logs instead of pasting them.

```markdown
# <Task title>

Class: D | U | B | M | I | O | P   ·   Status: Implemented | Locally Verified | Server Verified | Accepted | Blocked
Branch / commit: <branch> @ <sha>   ·   Developer: 1 | 2   ·   Parity rows: <#.#, …>

## 1. Requirements
Request (2–4 lines):
Acceptance criteria (each checkable):
- [ ] C1
- [ ] C2
Must not change:

## 2. Investigation
Map sections used: · Files affected (web / API / DB / integration / tests): · Already exists? · Depends on it:

## 3. Design
Approach (3–6 lines), reuse, new code and why, tests to add. Owner approval needed? no | yes → <link>

## 4. Implementation
Files changed:

## 5. Code quality
- [ ] `scripts/check.sh` PASS (summary: `.pipeline/…`)
- [ ] Self-review list (pipeline §3.5) · [ ] `/code-review` on the final diff (findings and fixes)

## 6. Automated tests
Tests added or changed: · Commands and results (counts): · Not run and why:

## 7. Security
1 least privilege · 2 tenant isolation · 3 authn/authz · 4 secrets · 5 input · 6 dependencies · 7 audit ·
8 operations path · 9 destructive actions → yes / no / n.a. with reason each. `/security-review`: n.a. | result

## 8. Browser
Pages and workflow: · States (loading / empty / error / denied / read failing): · Widths (desktop / ~960 px):
Console errors: · Failed requests: · Screenshot (if layout changed):

## 9. Server
Package sent: <link> · Owner output: <link or pasted, secrets removed> · Verdict: · Not needed because:

## 10. Acceptance
Criterion → evidence table. Old OpsX vs new (where replacing a feature). Not done / not verified:

## 11. Docs and handoff
- [ ] REPOSITORY_MAP · [ ] FEATURE_PARITY · [ ] OPEN_ISSUES · [ ] SHIFT_HANDOFF entry
Next task:
```
