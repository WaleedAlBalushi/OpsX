# Archive: earlier work, kept on `main`

Everything that earlier generations of OpsX left in the tree, its documents and its code, copied **byte for byte**
from the tags and commits that hold them, so it can be read, cited and captured from `main` without choosing a tag.
Nothing here describes the current product: for that, start at [docs/README.md](../README.md). Links inside these
files may point to files that no longer exist.

**Never edit a file in this folder.** A copy that differs from its source is no longer evidence. The documentation
tools skip this folder (`docs/tools/check.mjs`, `docs/tools/diagrams.mjs`), and no build, test or check reads it: the
old code here is for reading, not for running.

## What is here

| Folder | Copied from | Commit | Date | Documents | Code | What it is |
|---|---|---|---|---|---|---|
| `first-documents-8789e0f/` | commit `8789e0f` | `8789e0f` | 23 Sep 2026 | 23 | – | The first documents: scope, architecture, data and assurance model |
| `commits/02eba03/`, `commits/6e8b4e5/` | commits `02eba03`, `6e8b4e5` | same | 26 Oct, 27 Sep 2026 | 2 | – | `v2/REUSE.md` (lessons for the rebuild), `project/OPEN_QUESTIONS.md` (after the SOC Engineering meeting) |
| `v1-botsv3-historical/` | tag `v1-botsv3-historical` | `d3d843e` | 6 Oct 2026 | 35 | 111 | The first prototype on historical BOTSv3 data |
| `v1-prototype/` | tag `v1-prototype` | `b90abbf` | 21 Oct 2026 | 56 | 242 | The prototype, including `project/SOC_ENGINEERING_FINDINGS_2026-09-27.md` and `project/CHANGE_APPROVAL.md` |
| `opsx-next-foundation/` | tag `archive/opsx-next-foundation` | `58329ce` | 24 Nov 2026 | 41 | 260 | The second foundation that was not adopted |
| `pre-finalization-2026-12/` | tag `archive/pre-finalization-2026-12` | `ccc3a2b` | 12 Dec 2026 | 154 | 788 | The state before the finalization: plans, decision log (`progress/HISTORY.md`), 58 dated progress notes with live-check results, design concepts |

Each tag's folder holds the whole tag:

- **Documents** keep the source's paths under `docs/`. For example, `v1-prototype:docs/project/CHANGE_APPROVAL.md` is
  here as `v1-prototype/project/CHANGE_APPROVAL.md`.
- **Everything else** (code, configuration, scripts, the root `README.md`) is in its `code/` folder at the source's
  own path. For example, `v1-prototype:backend/src/main.ts` is here as `v1-prototype/code/backend/src/main.ts`.

## Checking a copy

[MANIFEST.tsv](MANIFEST.tsv) lists, for every copy, its source ref, the source commit, the source path and the Git
blob id. A copy is exact when its hash equals that blob id:

```bash
git hash-object docs/archive/v1-prototype/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md
git rev-parse v1-prototype:docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md      # the same id
git log -1 --format='%h %an %ad' --date=short v1-prototype -- docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md   # who wrote the original, when
```

The commit that added a file to this folder is not its origin: the manifest and the source ref are.

## Before you show or capture a file

These copies are as they were written. Cover in any picture or extract:

- the name of an internal company system (begins with "Orr"): `first-documents-8789e0f/project/MVP_SCOPE.md`,
  `first-documents-8789e0f/project/CURRENT_STATE.md`, the three `progress/2026-09-23-project-foundation.md` files, the
  three `architecture/diagrams/OPSX_OVERVIEW.md` files, and the picture `pre-finalization-2026-12/redesign/concept-c-decision-queue.png`;
- a real AWS account number of the lab: `pre-finalization-2026-12/rebuild/PLATFORM_EXPLORATION.md`, line 108, and in
  the code: `pre-finalization-2026-12/code/prototype/data.js` line 144 and `prototype/pages.js` line 217 (the same two
  files, same lines, in `opsx-next-foundation/code/`), `opsx-next-foundation/code/packages/aws/src/discovery.test.ts`
  lines 312, 315 and 316, `pre-finalization-2026-12/code/server/migrations/202612201000_enrollments.sql` line 12;
- the company name, which appears in several September files.
