# 2026-11-01 · Edit a customer's licence limit in the platform

## What changed

- **Where:** Telemetry → Ingestion & licence.
  - **Edit limit** on every customer row (All customers) and on the customer's own licence card.
  - **Add the contracted allowance / Add allowance** for customers without one.
- **The panel:**
  - the index;
  - the daily limit in MiB or GB;
  - a **required source / reason**;
  - a warning when today's measured use is already at or over the new limit;
  - the **history** of every version (value, reason, who, when).
- **Who can save:** admin and SOC lead save a new version directly. The old version is kept (`superseded`), and both the change and the issue update go to the audit log. Engineers see **Request change**, which opens Change Approval pre-filled.
- **Open issues keep verified recovery:** when an expected value is replaced (manual edit or approved proposal), an open issue moves to the new version instead of being closed. It closes only after 3 healthy checks against the new value. The issue timeline shows "Expected value changed 20 → 25 MiB/day · who".
- **API:**
  - new `GET /api/customers/:id/allowances` (current, proposed, history, the customer's indexes);
  - editing uses the existing `POST /api/customers/:id/baseline`.

## Bug found and fixed on the way

Before this change, replacing an approved value closed its open issue at the next worker run without verification. The first version of the fix used one SQL parameter as both `uuid` and `text`, which failed with a 500. The smoke test caught it, and it now passes separate parameters.

## Verified

- **Unit tests:** 114.
- **Smoke checks:** 115 / 115, 8 new:
  - edit creates version 2;
  - old value kept in history with who and why;
  - engineer can read but not change;
  - the open issue follows the new limit and stays open;
  - the timeline records the change.
- **Browser check, text only, 1440 and 390 px:**
  - edit, save and history shown;
  - Save disabled until a reason is given;
  - customer without indexes explained;
  - no console errors, no horizontal overflow.
