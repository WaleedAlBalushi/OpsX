## 2026-10-21 customer replay/index assurance update

Additional scripts/lab/botsv3_customer_converter.py, customer_source_stage.py, customer_stream.py and customer_replay.py replay original BOTSv3 host/source/sourcetype identities into three separate customer index scopes on ONE Splunk lab instance: Aster opsx_aster (5), Cedar opsx_cedar (4), Nova opsx_nova (9), with original historical index untouched and original timestamps separately retained. Splunk source-host identities are not physical machine verification: serverless is an aggregate feed.

Reconciliation script scripts/lab/reconcile_hec_index.py verifies up to 20 recently accepted HEC event IDs/index via direct Splunk searches. scripts/lab/publish_delivery_assurance.py persists sampled evidence to PostgreSQL lab_delivery_samples; both depend on external replay SQLite state and an optionally separate recurring process. User reported 60/60 searchable sample on October 20. Do not treat this as complete delivery certification. Do not restart duplicate customer streams or delete the external replay checkpoints/queue. Queue transport is not a physical VPN.

---

# BOTSv3 Multi-Customer Simulation Lab — Operator and Developer Guide

**Lab only; not a real customer's traffic or VPN.** Reviewed against `scripts/lab/*` on `main` and associated `~/splunk-lab/simulator` path assumptions. Treat external home-directory state as **untracked local prerequisites**: cloning OpsX does not provision this lab automatically.

## Goals

Exercise service assurance under realistic-scale event volume without sensitive production customer data. Partition original historical BOTSv3 events into synthetic service/customer scopes, replay with simulated arrival times, queue stages, HEC delivery, assurance and tickets; demonstrate failure detection and recovery. Customers in code: **Aster Finance, Cedar Logistics, Nova Retail**.

## Two independent data domains

1. **Source events:** original BOTSv3 historical records read from locally configured Splunk `botsv3` index by replay scripts. `replay.py` converts events, assigns synthetic customer context and new replay timestamps (inspect exact mapping before modifying).
2. **Simulated delivery pipeline:** local SQLite `~/splunk-lab/simulator/pipeline_queue.sqlite3` tracks each customer's pending events (`COLLECTOR`, `TRANSPORT`), pause control rows, accepted/delivered counters and last delivery. Worker process forwards Collector -> Transport then sends original converted payload via Splunk HEC.

OpsX PostgreSQL separately stores authoritative **assurance results and incidents**. SQLite queue is lab process state, not the canonical customer inventory database. Replay checkpoints/spool/locks live outside repository; not part of the Git tracked source.

## Process architecture

```mermaid
flowchart LR
  BOTSv3[Original BOTSv3] --> Replay[full_replay.py / replay.py]
  Replay --> C[SQLite COLLECTOR queue]
  C --> T[SQLite TRANSPORT queue]
  T --> HEC[Splunk HEC]
  SQLite[SQLite queue snapshot] --> Pub[queue-assurance.py]
  Pub --> PG[(OpsX PostgreSQL)]
  PG --> Worker[OpsX Issue Sync]
  Worker --> UI[Simulation Lab + Ticket Center]
```

Collector and Transport nodes are simulated **queue processing stages**. "VPN paused" means the **logical Transport queue is paused**, not a network tunnel operation.

## Local prerequisites

- OpsX at `~/OpsX`; PostgreSQL/API/worker Docker Compose running.
- Configured Splunk Enterprise lab reachable on local REST port 8089 with BOTSv3 index loaded and HEC credentials available. Do not document secrets in repository.
- External `~/splunk-lab/simulator` with `pipeline.py`, `full_replay.py`, `replay.py`, SQLite initialization/state as required.
- Python 3; no tmux is required by the updated manager. Check host/port/cert assumptions against your own local environment.

## Start everything with one command (preferred)

```bash
cd ~/OpsX
./scripts/lab/opsx-lab.sh
```

The new manager checks the existing local Splunk lab, starts the `opsx-splunk` container as necessary, starts the OpsX database/API/worker/frontend, then starts queue processing and assurance and prompts for Splunk credentials **once** in the terminal when replay is not running. Replay runs in the background; tmux attach/detach is no longer needed.

```bash
./scripts/lab/opsx-lab.sh status
./scripts/lab/opsx-lab.sh logs
./scripts/lab/opsx-lab.sh stop
./scripts/lab/opsx-lab.sh pause "Cedar Logistics"
./scripts/lab/opsx-lab.sh resume "Cedar Logistics"
```

See [SIMULATION_QUICKSTART.md](SIMULATION_QUICKSTART.md). The external `~/splunk-lab`, BOTSv3 index and HEC token must already be prepared. The launcher does **not** provision the lab or erase its existing queue/checkpoint data. Existing legacy managed `opsx-*` tmux sessions are closed on first use to avoid duplicate replay processes.

## Read-only status and targeted CLI control

```bash
python3 ~/splunk-lab/simulator/pipeline.py status

# Example single-customer failure scenario:
python3 ~/splunk-lab/simulator/pipeline.py pause 'Cedar Logistics' TRANSPORT
# Inspect queue after a short collection window:
python3 ~/splunk-lab/simulator/pipeline.py status
# Restore immediately after test:
python3 ~/splunk-lab/simulator/pipeline.py resume 'Cedar Logistics' TRANSPORT
```

The commands mutate local SQLite controls, **not** live networking infrastructure. Record that the test is ongoing, restore all paused stages before leaving, and confirm replay publisher remains alive. `queue-assurance.py --once` can publish a single snapshot where safe; normal publisher runs every 30 seconds. Ticket synchronization runs on a separate worker interval (Docker default ~60 seconds), so issue appearance/recovery is not instantaneous.

Stop managed simulator processes:

```bash
./scripts/lab/opsx-lab.sh stop
```

The OpsX API, PostgreSQL and frontend remain available; no SQLite or PostgreSQL data is removed. Never delete SQLite/spool/checkpoint state casually; doing so may cause duplicate replays, counters reset or lost evidence.

## Queue assurance logic — from `queue-assurance.py`

For each customer and `COLLECTOR`/`TRANSPORT` stage, publisher records queueDepth, oldestPendingSeconds, paused, workerRunning, acceptedTotal, deliveredTotal, lastDeliveredAt, deliveryTarget, indexingVerified:false and dataset/simulation metadata. Status logic:

- Worker absent: pending queue => Critical, otherwise Unknown.
- Stage paused: pending queue whose oldest event >=10s => Critical; else Warning.
- Running/unpaused with oldest pending >=30s => Warning.
- Otherwise recent delivery within 300s => Healthy.
- Otherwise Unknown.

These are **lab-specific** decision rules, not contractual SOC customer SLAs. The API often considers latest queue assurance current only when evaluated within ~180 seconds. `UNKNOWN` never automatically resolves an existing customer issue.

## API and UI

- `GET /simulation-lab`: active scopes with simulated logical components, per-stage six-hour history sampled latest/5min.
- `GET /service-incidents/:environmentId/:serviceId`: current simulated queue stage evidence plus latest customer pipeline tickets and event history.
- `/simulation-lab`: customer service selector, clickable flow, Collector/Transport queue state, backlog chart, cumulative HEC deliveries chart, ticket transitions and link to full service.
- `/tickets`: persistently tracked issues; does **not** mean queue status changes necessarily create distinct new incidents on every refresh.

## Failure/recovery demo acceptance

1. Confirm active replay/pipeline/publisher/worker and known customer/service exists.
2. Record start time and baseline queue depth/counters/issue state.
3. Pause **one** customer's TRANSPORT and verify queues grow under replay.
4. Wait for queue assurance and worker ticket sync. Expected: Warning/Critical evidence and a customer issue *when the configured baseline and data permit*.
5. Capture timestamps `failure injected`, `first finding`, `issue opened` and age of observation.
6. Resume and allow queue drain; observe new assurance and ticket transition as applicable.
7. Confirm no other customer's queue control was modified; restore lab to healthy baseline.
8. Report missing data/delays explicitly rather than inventing success.

## Failure modes

| Symptom | Check | Do not assume |
|---|---|---|
| No lab scopes | Active baselines, logical component `simulation`/`logicalOnly` metadata, populated customers | Backend broken without evidence |
| No history points | Publisher running, recent `assurance_results`, `BOTSV3_PIPELINE_QUEUE`, 6h window | Zero backlog |
| Queue never grows | Replay process/state, checkpoint completed, original BOTSv3 source loaded | VPN healthy |
| Delivered stops | HEC reachability/credentials, Transport pause, pipeline worker lock | Splunk indexing stopped |
| Tickets missing | `syncCustomerIssues`, check type/baseline item, worker interval, recent findings | No failure occurred |
| No change after resume | Backlog drain latency, evaluation age, worker sync and underlying check results | Recovery is immediate |

## Safety and reproducibility

The lab scripts contain local TLS exceptions/interactive credentials and intentionally mutating HEC writes; isolate them from production systems. Do not commit passwords, SQLite, spools, checkpoints, raw BOTSv3 dataset or customer-like secrets. Document provenance and timestamps in reports. Prioritize a reproducible, isolated provisioning path before inviting other developers to run the simulator.