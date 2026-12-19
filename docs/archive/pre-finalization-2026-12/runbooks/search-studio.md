# Runbook: Search studio (Phase 3, ADR-0012)

Platforms › **Search studio** (`/splunk/search`). Saved, parameterised SPL; the same approved search on several
Splunks with results kept apart; Splunk's own macros read (and, if the owner agrees, changed through approval).

## 1. Turn it on for a Splunk (admin)

1. **Search studio › Access**: for each Splunk, tick the roles that may run searches there (engineer, SOC lead,
   admin) and save. With no role ticked, nobody runs searches on it. Viewers never do.
2. Set its **environment** (production, staging, test, lab). Production raises the risk of macro changes one level.

Nothing on the Splunk server changes. Searches use the connection's existing **read-only** token.

## 2. What the read-only Splunk role needs

- `search` (already required by the connector).
- To list macros: read access to the apps whose macros you want to see. If Splunk refuses `configs/conf-macros`,
  the Macros view shows Splunk's message and the list stays empty. That's "couldn't read", not "no macros".
- Searches run as that account, inside its Splunk quotas (concurrent searches, disk). OpsX adds its own limits:
  2 at once per Splunk, 120 s, 5,000 rows kept, 24 h range for engineers (7 days for SOC leads and admins).

## 3. Using it

- **Search**: pick a library search (or type ad-hoc SPL), fill in its parameters, choose a time range and one or more
  Splunks. **Check** shows exactly what would run on the first Splunk (macros expanded, commands parsed) without
  running it. **Run** starts one search per Splunk; each answers on its own card.
- **Library**: every save is a new version. A SOC lead or admin who didn't write that version approves it. Only an
  approved version runs on several Splunks at once. **OpsX shortcuts** are text snippets for the editor, not Splunk
  macros.
- **Runs**: who searched what, where, when, and the outcome. Results are kept 7 days; the record stays.
- From a problem: **Situation › Recovery › Searches run › Search studio** opens it with that Splunk chosen. Runs
  started there are listed on the situation.

States: Done (Splunk said done), Failed (Splunk's message shown), Refused (OpsX's checks stopped it before it ran),
Timed out / Cancelled (OpsX told Splunk to stop the job), Interrupted (OpsX stopped mid-run, so the result is unknown).

## 4. Macro changes (optional, owner decision Q10)

Off by default. To turn on for one Splunk:

1. In Splunk, create a **separate** user and token for OpsX macro changes. Splunk's REST reference says adding a
   stanza through `configs/conf-macros` requires the **`admin_all_objects`** capability, which is a powerful
   capability. Agree it with the owner first. Never use the read connector's token.
2. **Search studio › Access › Add token** (admin): paste it. It's encrypted at rest, never shown again and never
   logged. **Check token** shows the Splunk user, its roles and whether it has `admin_all_objects`.
3. **Macros › New macro / Change / Disable / Enable** → Preview (the current macro, a field-by-field diff, risk and
   policy) → Request. Every macro change needs an approver who isn't the requester (Changes › Operations).
4. The operator re-reads the macro with the write token and refuses if it changed since the preview. Then it writes,
   and reads the macro back with the **read-only** account. "Verified" only when the read-back matches. A mismatch or a
   lost answer is "Not confirmed": check the macro in Splunk.

Not supported: deleting macros, changing permissions (ACL), eval-based macros.

## 5. Turn off / roll back

- One Splunk: untick all roles (searches stop). **Remove token** stops macro changes.
- Code: check out the commit before Phase 3 and rebuild.
- Database (only if needed): `DROP TABLE spl_runs; DROP TABLE spl_search_versions; DROP TABLE spl_searches;
  DROP TABLE splunk_search_access;` (also in the migration header). Splunk itself is untouched by a rollback.
