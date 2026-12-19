# M3 · Forecasts and shift brief (idea, parked)

_Status: discussed 2026-11-03, **parked by decision** — kept for a later milestone. Nothing is built._

_Update 2026-11-04: **Part 2 (shift brief) removed from the roadmap** by decision — not enough value for the
shifts and settings it asks engineers to manage; Home stays the start screen. Part 1 (forecasts) is kept as R7._

**The idea:** warn before a limit is hit, not after; and replace "what happened while I was away?" with one screen
at the start of every shift.

## Part 1 · Forecasts

Projected forward with simple, explainable maths from data OpsX already measures. No AI.

| Forecast | Example | Data OpsX already has | Method |
|---|---|---|---|
| Licence today | "Aster passes its 500 MiB allowance at ~16:40 today" | Hourly licence usage (`license_usage.log`) | Today so far + the usual pace for the remaining hours (same hours on earlier days) |
| Licence trend | "At this growth Aster exceeds its allowance in 9 days" | 30 days of daily usage | Trend over 14–30 days |
| Disk full | "Splunk 01 `/opt/splunk` reaches the point where searches stop in 6 days" | Disk history (`_introspection`, Partitions) | Trend over 7 days vs Splunk's minimum free space |
| Retention shorter than contract | "opsx_aster keeps 90 days by setting, but its size cap will delete data after ~60 days" | Index settings, size, oldest event | Growth vs size cap |
| Certificate expiry | "Splunk 01's certificate expires in 21 days" | Certificate validity (Connection Doctor) | Date − today |
| Splunk licence expiry | "The Trial licence ends in 12 days" | Not read yet — would need one more read-only Splunk permission (to verify which) | Date − today |

**Rules**
- **Labelled as forecasts**, with method and data: "based on 14 days".
- **Not enough history** → "not enough history yet", never a guess.
- **Urgency (proposal):** 🔴 within 2 days · 🟡 within 7 days · ⚪ within 30 days (its page only). Certificates: 30 / 14 / 7 days.
- **A forecast is not an alarm** (nothing is broken yet): its own page, Home and the brief. Slack only for 🔴.

## Part 2 · Shift brief

At the start of each shift, one screen and one Slack message, per customer and for all customers:

1. **Since last shift:** situations opened, resolved (verified), still open, with owners.
2. **Needs you now:** open situations not acknowledged; sources that are Late.
3. **Coming up:** 🔴 / 🟡 forecasts; change requests and maintenance windows in this shift.
4. **Health in one line:** "Aster: 45 of 46 sources reporting · licence 34% · disk OK".

Where: Home → **Shift brief** tab, and Slack. Email later (M6).

## Open questions (to answer when this is picked up)

1. SOC shift times (e.g. 3 × 8 h: 07–15, 15–23, 23–07 Bahrain time, or 2 × 12 h)?
2. Urgency levels: 🔴 2 days / 🟡 7 days right?
3. Slack: only 🔴 forecasts and the brief? (recommended)
4. Contract retention per customer: set by hand now, by packages later (M5)? (recommended)
5. Splunk licence expiry: add one read-only permission to the OpsX Splunk role?

**Out of scope even then:** night/weekend quiet hours, email delivery (M6), MTTD/MTTR (M4).
