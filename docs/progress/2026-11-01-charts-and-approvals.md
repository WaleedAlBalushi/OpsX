# 2026-11-01 · Charts that explain themselves, licence breakdown every day, approve all

## What changed

- **Every chart:**
  - **Instant hover card:** date/time, value with unit, and what the colour means. Works by mouse and by arrow keys.
  - **Daily strips:** customer cards and the profile get the same card.
  - **Grouped bars** (long series) say "highest of N points".
- **Time windows:**
  - issue page: check history **6 h / 24 h / 7 d**, live volume **3 h / 6 h / 24 h**;
  - server CPU / memory / disk: **6 h / 24 h / 7 d** (hourly steps for 7 days);
  - licence: **7 d / 30 d**.

  The API takes `hours` from a fixed list (anything else falls back to the default).
- **Licence page, per customer:**
  - **Click any day** to see its hours against the even pace (`allowance / 24`);
  - **"What makes up today's usage"** (log types and hosts against the same time yesterday, hourly against the even pace) is shown **every day, healthy or not**. It is read live and cached for 5 min. Before, it only appeared once the allowance passed 80 %.
- **Honesty fixes:**
  - a day without any licence-log entry is now a **gap**, not 0 MiB (it was shown as 0 even before the Splunk existed);
  - tiny values read **"< 0.01"** instead of 0.
- **Telemetry → Visibility gaps:**
  - shows **"N visibility checks waiting for approval"** with *Review* and **Approve all** (admin or SOC lead), following the customer picker. Each item is approved, versioned and audited like a single approval;
  - the section now shows even before any silence check is approved.
- **Phone width:** long bar series and the disk list fit at 390 px.
- **API:**
  - `GET /api/baseline/visibility?customerId=`;
  - `POST /api/baseline/visibility/approve`;
  - `?hours=` on `/issues/:id`, `/issues/:id/volume` and `/infrastructure/:id`;
  - `hours`, `why` and `whyError` in `/telemetry/licence`.

## Parked (decision 2026-11-01)

Writing the limit into Splunk's licence pool. The lab runs Splunk's **Trial** licence, where pools cannot be edited (Splunk answers *"Cannot edit pools within a stack with stackid=download-trial"*). It needs an Enterprise or Developer licence first.

## Verified on a real Splunk 10.6 (temporary, removed afterwards)

- **API:** the licence answer has hourly data and a live breakdown; server history for 6 h, 24 h and 7 d.
- **Browser check, text only:**
  - hover card reads "Sun, 1 Nov · < 0.01 MiB · 0% of the allowance · today so far";
  - a missing day reads "no data — a gap, not zero · no licence-log entry that day";
  - 7 d shows 7 bars, and clicking a day shows its hours;
  - "What makes up today's usage" is shown for a healthy customer;
  - Approve all approved the waiting check and it appeared in the table;
  - the server chart says "Last 7 d in 1-hour steps".
- **Sweep:** 10 main pages at 1440 and 390 px with no console errors and no horizontal overflow (after the phone-width fix).
- **Tests:** 137 unit tests; smoke 119 / 119 (4 new).
