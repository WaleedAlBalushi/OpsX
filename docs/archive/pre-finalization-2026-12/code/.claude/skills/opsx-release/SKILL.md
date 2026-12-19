---
name: opsx-release
description: Use when preparing an OpsX release — version numbers, changelog, container images, release notes, upgrade/rollback testing. Not for day-to-day feature work.
---

# OpsX release

## Steps
1. **Version** with SemVer: breaking = major, feature = minor, fix = patch.
2. **Changelog**: what changed, what users must do, known issues.
3. **Images**: build per service (api, worker, web), tag `x.y.z`, record the image digest.
4. **Security**: dependency scan, `security-review` on the release diff, no secrets in images.
5. **Upgrade test** in the AWS lab: install previous version → `opsxctl upgrade` → `opsxctl doctor` → `opsxctl rollback` → doctor again.
6. **Fresh install test** for each installer role.
7. Only then tag the release — and only when the user says so.

## Never
- Release with failing tests or an unverified migration.
- Push tags or images without explicit approval.
