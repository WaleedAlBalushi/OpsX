# What v2 takes from v1

v2 is written fresh. These v1 parts were reused (copied and reviewed, not imported blindly). The v1 files are no
longer in the tree; read them with `git show v1-prototype:<path>`.

## Keep
| v1 source | Why | How |
|---|---|---|
| `backend/src/customer-ingestion/license-assurance.logic.ts` + tests | Proven licence assurance rules | Port logic and tests |
| `backend/src/assurance/ingestion-usage.logic.ts` + tests | Ingestion usage calculation | Port logic and tests |
| `backend/src/integrations/connectors/splunk/license-usage.ts` + tests | Splunk licence-usage parsing | Port into the Splunk connector |
| Splunk queries used by the v1 connector | Known-good searches | Re-check against the AWS lab |
| `backend/seeds/troubleshooting.sql` (3 guides) | Real troubleshooting knowledge | Becomes starter workflow templates (not seed data) |
| Lessons from the 29 v1 migrations | Data model knowledge | Inform the new schema; files are not copied |

## Leave behind
- All seeded / mock / demo data.
- Hardcoded customer names (e.g. `BOTSV3_CUSTOMER_SPLUNK_V1`).
- Conflicting lab mapping files (`botsv3-customers.json`, `map-botsv3-resources.sql`, `replay.py` assignments).
- v1 UI and CSS.

## v1 problems v2 must not repeat
- One failing step stopping the whole worker cycle.
- Connector calls without timeouts.
- UNKNOWN results not raising issues ("no data" looking like "fine").
