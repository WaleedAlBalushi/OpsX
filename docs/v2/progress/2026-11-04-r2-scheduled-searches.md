# 2026-11-04 · R2 Scheduled Search Health

**Question it answers:** did the approved scheduled searches run as approved — on time, not skipped, without errors?

**Scope (agreed):** execution only. A search that runs every five minutes can still contain a bad query; R2 never
claims a detection works. R1 asks whether the security logs arrive; R2 whether the searches on them run; Situations
what may have caused a problem and who is affected.

## What was built

| Part | What it does |
|---|---|
| Check `scheduled_search` | One approved search (`app/name`), every 5 min: exists, enabled, scheduled, schedule not slower than approved, last successful run, recent skipped / late / failed runs |
| Scheduler check | Every Splunk, with the health job: runs, skipped and late runs over 15 min; no runs while frequent searches are due |
| Evidence | Saved-search list (REST) + one `_internal` search: `sourcetype=scheduler` joined by `sid` with `splunk_search_messages log_level=ERROR`. Verified on Splunk 10: a run that fails at search time is logged by the scheduler as `status=success`; only the ERROR message shows it. The read-only role can read both; it cannot read other users' jobs |
| States | Healthy ran on time · Degraded slower schedule, or 2+ recent problems (1 for hourly or slower; "recent" = last problem within 15 min or 3 runs) · Broken disabled / unscheduled / deleted, or no success for 2 × interval · Unknown unreadable |
| Disabled approved search | **Broken alarm** with who/when (last change, owner); only a person closes it (re-enable, or approve the change with a reason). Discovery never withdraws it |
| Discovery | Lists every readable scheduled search; reads runs once a day (25 h); proposes enabled, at least daily, successful in 25 h; only on a customer's own Splunk |
| Cron | Interval from the cron schedule (longest gap over a week); weekly or unknown forms are not watched |
| SIEM health | New "Scheduled searches" section: scheduler per Splunk, approvals ("Approve these N"), approved searches with verdict and limit bar, every other readable search with the reason it is not watched |
| Playbook | "Scheduled Search Not Running": enabled and scheduled? changed recently? runs in 24 h with Splunk's error or skip reason; whole scheduler behind? Splunk healthy? |
| Situations | Skipped or silently stopped searches group under their Splunk's scheduler (probable cause); searches with their own cause (disabled, own error) are never grouped as one cause; searches never link to data alarms |
| Lab & Scenarios | 3 scenarios: scheduler skips searches, approved search disabled, approved search fails when it runs |
| R1 leftover | Manual expectation form shows the right example for each kind (`index/host|log type`, `app/search name`) |

## Verified on a temporary Splunk (deleted afterwards)

A temporary Splunk 10 with three test searches every minute (one fine, one failing at run time, one changed during
the test) and a throwaway OpsX connected as a customer's own Splunk, read with a read-only role. Test searches only;
nothing was added to the real lab or the real OpsX.

| Case | Result |
|---|---|
| Discovery | 12 scheduled searches read; the 2 working ones proposed; the failing one **not** proposed (no successful run); Splunk's own daily/weekly searches not proposed |
| Approved search disabled | **Broken** 2 min after the change: *"OpsX test ok" is disabled — it no longer runs. Last changed 20:22 UTC (owner admin)*; the playbook says re-enable it or approve its removal; discovery kept it approved; re-enabled → verified recovery. Lab run **passed (3 of 3)** |
| Approved search fails at run time | **Broken** *No successful run for 4 min … Last error: The lookup table … requires a … lookup definition* — while the scheduler logged every run as success; the playbook: *the latest runs end with an error … it was changed at 20:25 UTC — check that change first*; restored → verified recovery. Lab run **passed (4 of 4)** |
| Splunk restarted (unreadable) | All four checks **Unknown**, one situation "OpsX cannot read Splunk Lab" — never Broken |
| Scheduler | Healthy with real numbers (≈45 runs / 15 min, 0 skipped); search errors counted but not blamed on the scheduler |
| Pages | SIEM health, Issues, Situations, Lab, Customers at 390 / 768 / 1440 px, both themes: no errors, nothing off screen |

**Not reproduced live:** real skipped runs. On this small Splunk, lowering the scheduler's quota either changed
nothing or (quota 0) stopped the scheduler without logging skips. The skip and "scheduler stopped" rules are covered by
unit tests; the scheduler scenario stays to be run on the lab.

## Found and fixed during the build and live check

- A search's own last error message was read as "OpsX could not read Splunk" (Unknown instead of Broken) — read
  failures now use a separate field (unit test caught it).
- The playbook concluded "runs again" for a search whose **latest** runs failed (it needed all 24 h to fail).
- A disabled search and an unrelated failing search were grouped as one cause.
- A fixed search stayed Degraded for an hour (old errors in the window) — problems now count only while recent.
- Weekly searches were labelled "schedule not understood".

## Known limits

- Execution only — never detection quality.
- Per-search checks only on a customer's own Splunk; a shared Splunk's searches are listed, not watched, until
  ownership can be assigned (registry, R5).
- Private searches of other users are not visible to a read-only account.
- Search errors come from `splunk_search_messages` (present on this Splunk 10; older versions may not write it —
  failures would then not be seen, only skips and missing runs).
- Searches running weekly or less often are not watched.

## Tests

Server 239 (29 new in `searches.test.ts`), web 9, both builds clean.
