---
name: opsx-no-screenshots-ui-guide
description: "Don't take/read screenshots for OpsX UI work (too many tokens); follow docs/UI_GUIDE.md and check pages with text-only headless checks"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-10-30T15:23:22.743Z
---

On 2026-10-30 the user said screenshots cost too many tokens. For OpsX web work, build from the documented design logic in `docs/UI_GUIDE.md` (in ~/OpsX-v2) instead of looking at images.

**Why:** the design logic is now understood and written down; reading images every change wastes tokens.

**How to apply:**
- Before any web change, read `docs/UI_GUIDE.md`, follow its page recipe, components and checklist, and update the guide when a pattern changes.
- Verify pages with a text-only headless check (console errors, horizontal overflow, overflowing cards, page height, 1440/390 px, light/dark), as described in section 8 of the guide.
- Take a screenshot only when the user asks for one, or when the text check shows a problem that text can't explain.
- Real-data checks on a temporary Splunk still apply ([[opsx-local-verification]]).
