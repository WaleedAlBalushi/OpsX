## 2026-10-21 testing addendum — not a new certified test run

The user reported 60/60 sampled accepted HEC event IDs searchable (20 each from Aster, Cedar and Nova), and an Aster snapshot of 1,884 indexed events per 15m, 0.1s P95 lag and 20/20 sample. These are snapshots, not all-event SLA or current results.

Next regression must cover: clean migration through 20261030; current 18 expected source identities with REPORTING/NOT_REPORTING/UNKNOWN and connector failure; Asia/Bahrain dated snapshot list, idempotent POST and XLSX; customer licensing absent limit/partial attribution; index throughput/age and P95 freshness; sampled HEC IDs and stale/unknown results; shared error pattern positive/zero-match; real server fresh/stale CPU/RAM/disk/history; separate Docker internal health. For unified infrastructure, test explicit LAB/customer mapping, simulated vs actual provenance, thresholds, missing collection UNKNOWN (not host DOWN), issue open/recovery and cross-customer isolation. Builds and docs alone do not establish pass.

---

# OpsX Testing and Verification — October 2026

**Status:** Existing backend unit/integration tests and TypeScript/Vite builds; full browser E2E, security testing and lab automation are **not complete**. Earlier September claims of 30 automated tests refer to that snapshot; rerun/measure current tests to establish a present count.

## Quality layers

| Layer | Command / action | Minimum expectation |
|---|---|---|
| Backend TypeScript | `cd backend && npm run build` | No compile errors |
| Backend tests | `cd backend && npm test` | Relevant Vitest tests pass; test DB configured safely |
| Frontend TypeScript+Vite | `cd frontend && npm run build` | No compile errors; bundle warnings tracked |
| Docker smoke | `docker compose ps -a` and `/health` | API/worker/Postgres running, migration completed |
| Read API smoke | Listed below | Correct HTTP status and response shape |
| UI route smoke | Manual now; automate later | Every route loads on refresh and from nav |
| Simulation workflow | Controlled lab queue failure/recovery | Assurance, issue and recovery evidence correct |
| Security | Planned penetration/authorization and dependency tests | **Not met** for production deployment |

## Endpoint smoke (read-only)

```bash
cd ~/OpsX
for path in health overview assurance customers inventory customer-issues internal-infrastructure internal-infrastructure/assurance siem-operations siem-operations/history siem-operations/diagnostics simulation-lab operations-visuals/infrastructure-history; do
  printf '%-50s' "$path"
  curl -sS -o /dev/null -w '%{http_code}\n' "http://localhost:3000/$path"
done
```

For scoped APIs, obtain **real IDs** from `/customers` + `/customers/:id`; never invent UUIDs. Then test `/service-delivery/:env/:svc`, `/topology/:env/:svc`, `/service-incidents/:env/:svc`, `/service-evidence/:env/:svc`, `/infrastructure/resource-metrics/:env/:svc`, `/device-investigation/:customer/:device`, and `/pipeline-probes/:env/:svc`. Confirm body shape, provenance, missing data semantics, not just HTTP 200.

## Mandatory UI route verification

- `/`: portfolio metrics and prioritized findings navigate correctly. No stale results treated as current.
- `/customers` -> selected customer -> service -> device; back/forward/browser refresh works.
- Service Pipeline/Topology/Devices/Monitoring/Incidents/Evidence tabs; stage/node click and inspector update; relationship arrows correctly labeled.
- Device Overview/Metrics/Issues/Evidence; time series units, 24h window, per-mount separation and no missing-value interpolation.
- `/tickets`: severity/state/customer/search filters; ticket detail timeline, navigation links and notes/assignment in isolated test fixture only.
- `/platform`: reference graph node selection, six-hour CPU/RAM charts, stale asset state, internal tickets link.
- `/siem`: one integration selector, rolling value labels and diagnostics noise filter; no customer attribution of index license metric.
- `/simulation-lab`: customer switch resets evidence; Collector/Transport status, queue and cumulative HEC charts, recovery history, correct lab wording.
- Sidebar expand/collapse, mobile overlay, global theme toggle, keyboard focus, screen-width 390/768/1440, loading/error/empty states.

## Assurance unit/integration regression expectations

Source fresh/stale/missing; integration unavailable; source mapped/unmapped; ingest threshold and estimated/raw-vs-license semantics; component UP/DEGRADED/DOWN/missing; resource warning/critical, stale and mount separation; pipeline queue paused/backlog/worker down/no recent delivery; issue `OPENED/ESCALATED/DEESCALATED/RESOLVED/REOPENED`, UNKNOWN should neither open nor resolve; event noise suppression; dependency direct/transitive/cycle safety; internal Docker unverified vs stale; ticket ownership notes 400/404/409 states; cross-customer authorization should **fail once auth is implemented**.

## Visualization tests

- Numeric samples sorted chronologically; tooltip time and unit correct.
- Missing `null` creates a gap; no invented zero.
- When no sample in window, show explicit empty state.
- Sampled last 5min per bucket distinguished from raw event rate.
- Splunk rolling 24h license curve **not** summed as five-minute ingestion.
- Simulation HEC cumulative counter **not** displayed as verified indexed events.
- No source timestamp/replay timestamp confusion.
- Model edges come only from known topology; no fake links.
- Stale status badge != Healthy; integration health != component health.

## Performance and code-health gates

The user-reported October Vite build completed but warned about ~922KB minified JS. Track bundle size and consider route-level lazy imports of React Flow/Recharts. Measure chart responsiveness on large dataset and paginate long issue/inventory tables. Add CI for lint, TypeScript, DB migrations from clean state, backend tests, frontend component/E2E and dependency/container vulnerability scans. Do not suppress warnings as a substitute for remediation.

## Validation evidence to record per milestone

Date, Git commit, environment versions, Docker service status, tests run/results, API status/body excerpts with redaction, screenshots of primary flows, simulated customer/scenario, failure and detection timestamps, unexpected states, known gaps and reviewer sign-off. Maintain a separate acceptance report; don't update status from "planned" to "passed" until evidence exists.