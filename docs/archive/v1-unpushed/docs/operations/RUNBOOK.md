## 2026-10-21 operational additions

Active branch: feature/opsx-production-reshape. Useful safe GETs: /health, /daily-host-report/current, /daily-host-report/snapshots, /license-attribution, /siem-index-ingestion, /real-servers. Browser /platform now shows WSL LAB Linux monitored host; /platform/internal preserves OpsX Docker container monitoring.

Local collector: scripts/infrastructure/linux_host_collector.py once or --loop; a tmux session named opsx-real-linux-monitor may host its recurring process. Optional scripts/infrastructure/remote_linux_collector.py status checks external registered SSH targets; none independently verified in the recorded lab. The SSH script currently reuses local-source publishing tags and needs provenance correction. Sampled HEC ID checks are in scripts/lab/reconcile_hec_index.py and publish_delivery_assurance.py; external SQLite and independent recurring processes are prerequisites. Don't start duplicate replay processes or reset checkpoints, and don't treat missing metric collection as a physical server DOWN verdict.

---

# OpsX Lab Operations and Investigation Runbook

**Development-lab runbook** (not an emergency production incident response procedure).

## One-command BOTSv3 simulation startup

```bash
cd ~/OpsX
./scripts/lab/opsx-lab.sh
./scripts/lab/opsx-lab.sh status
```

Enter Splunk username/password when requested and open http://localhost:5173/simulation-lab. See [Simulation Quickstart](../lab/SIMULATION_QUICKSTART.md).

## First check — is the platform accessible?

```bash
cd ~/OpsX
docker compose ps -a
curl -i http://localhost:3000/health
docker compose logs --tail=100 api
docker compose logs --tail=100 worker
```

Expected: API running and healthy JSON, Postgres healthy, worker process running, migration completed. The frontend should load on Vite 5173 separately. Check port conflicts if `npm run dev` fails. If API drops during rebuild, wait and retry.

## Data flow checklist

1. Is the intended customer/environment/service active and does its baseline include the required component/check?
2. Is relevant connector enabled and does its integration-health record show recent success? A connector can be available while individual metrics are unavailable.
3. Is there a recent **observed** event/metric with correct customer/service/component mapping and provenance?
4. Did the applicable evaluator run after collection? Is latest result `HEALTHY/WARNING/CRITICAL/UNKNOWN`, what is its confidence and reason?
5. Is the result linked to an expected-vs-actual snapshot and evidence records?
6. If an issue exists, does the episode/event history reflect the transition? Don't auto-close based on UNKNOWN.
7. Does the frontend show actual vs simulated, modeled vs observed, valid dates and units?

## UI troubleshooting

- Blank overview: inspect `/overview`, `/assurance`, `/customer-issues`; check frontend network and Vite proxy.
- Customer detail errors: check `/customers/:id` existence, UUID shape, active baselines, exact route parameters.
- Service diagram blank: inspect `/topology/:environmentId/:serviceId`; no nodes/edges may mean unmodeled configuration, not empty traffic.
- Device chart missing: `/device-investigation/:customerId/:deviceId` has a strict 24h numeric window; no data must show unavailable.
- Infrastructure charts missing: `operations-visuals/infrastructure-history` returns samples only from last six hours; check local Docker monitor.
- SIEM trends blank: check enabled Splunk integration, last recorded observation age, `_internal` availability; don't fill missing data with zeros.
- Simulation zero/empty: check `opsx-lab.sh status`, external `~/splunk-lab`, queue publisher and active simulated baseline.
- Ticket actions fail: inspect HTTP status and backend logs; 409 can mean already acknowledged, resolved or unchanged; absence of auth is a security deficiency, not a feature.

## Lab-safe incident scenario

Record baseline -> pause one customer simulated TRANSPORT queue -> monitor queue backlog and publisher evidence -> allow ticket synchronizer to run -> verify incident -> resume -> observe recovery -> restore all controls. Detailed steps in `../lab/BOTSV3_SIMULATION.md`. Do not manipulate a real VPN or real customer log delivery.

## Common semantics

- **Critical assurance:** observed rule violation; still inspect confidence, scope and impact.
- **Unknown:** stale/missing data; may coexist with an unresolved incident.
- **Index-level Splunk license:** not per customer.
- **HEC delivered counter:** cumulative accepted-by-HEC events, not confirmed searchable indexed event count.
- **Running Docker container:** health check may be missing; `RUNNING_UNVERIFIED` not Healthy.
- **Modeled dependency:** possible downstream exposure, not root-cause proof.

## Operational guardrails

No `down -v`, destructive SQL, seed reset, SQLite deletion, large replay restarts, real connector credential changes or Git pushes without deliberate authorization and backup/rollback plan. Never paste secrets into ticket notes/screenshots. After troubleshooting, restore paused queues and verify evidence freshness, not just process liveness.