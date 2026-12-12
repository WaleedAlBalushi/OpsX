---
name: opsx-release
description: Use when preparing an OpsX release — version numbers, changelog, images, release notes, upgrade/rollback testing. Not for day-to-day feature work.
---

# OpsX release

The steps are in `CONTRIBUTING.md` (*Releases*). In short:

1. **Version** with SemVer, in one change: `server/package.json`, `web/package.json` and their lockfiles, `cli/opsxctl` (`init`), the defaults in `deploy/docker-compose.yml`, `server/src/config.ts`.
2. **Changelog**: what changed, what a user must **do**, known issues.
3. **Checks** from a fresh clone: types, unit tests, web build, smoke test, agent tests, `npm audit`, secret scan, `node docs/tools/check.mjs`. Write them in `docs/testing/results.md`, with what wasn't tested.
4. **Migrations** only add. Try the upgrade from the previous release on a throwaway stack, and the way back.
5. **Tag** `vX.Y.Z` on `main`, only when the user says so. Images are built on the server from the tag; none are published.

## Never
- Release with a failing test or an unverified migration.
- Push a tag or a branch without explicit approval.
- Call something production-ready that a test hasn't shown.
