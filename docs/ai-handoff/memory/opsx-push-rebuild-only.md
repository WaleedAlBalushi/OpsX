---
name: opsx-push-rebuild-only
description: Push OpsX work only to rebuild/v2; main is merged once at the end, when the other branches are also removed
metadata:
  type: feedback
---
On "push it", push to `rebuild/v2` only. Do not push to `main`. This replaces the earlier rule of pushing to both.

**Why:** the user decided on 2026-11-06 that all work stays on rebuild/v2 until it is finished.

**How to apply:** when the work ends and the user says so, merge rebuild/v2 into main and remove the other branches. Never do that without their explicit go. Deleting remote branches was blocked by the safety check earlier, so the user may need to run or allow it.
