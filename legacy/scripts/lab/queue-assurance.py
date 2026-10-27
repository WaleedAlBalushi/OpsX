#!/usr/bin/env python3
"""BOTSv3 simulator queue evidence -> OpsX assurance."""

import argparse
import fcntl
import json
import sqlite3
import subprocess
import time
from pathlib import Path

ROOT = Path.home() / "splunk-lab/simulator"
DB = ROOT / "pipeline_queue.sqlite3"
WORKER_LOCK = ROOT / "pipeline_worker.lock"

CUSTOMERS = (
    "Aster Finance",
    "Cedar Logistics",
    "Nova Retail",
)

STAGES = ("COLLECTOR", "TRANSPORT")


def sql(value):
    return "'" + str(value).replace("'", "''") + "'"


def worker_running():
    if not WORKER_LOCK.exists():
        return False

    with WORKER_LOCK.open("a") as lock:
        try:
            fcntl.flock(
                lock,
                fcntl.LOCK_EX | fcntl.LOCK_NB
            )
            fcntl.flock(lock, fcntl.LOCK_UN)
            return False
        except BlockingIOError:
            return True


def snapshot():
    if not DB.exists():
        raise RuntimeError("Pipeline SQLite database not found")

    connection = sqlite3.connect(
        f"file:{DB}?mode=ro",
        uri=True,
        timeout=10
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only=ON")

    try:
        now = time.time()
        active = worker_running()
        results = []

        for customer in CUSTOMERS:
            counter = connection.execute("""
                SELECT accepted, delivered, last_delivered
                FROM counters WHERE customer=?
            """, (customer,)).fetchone()

            if counter is None:
                raise RuntimeError(
                    f"Missing simulator customer: {customer}"
                )

            last_delivery = counter["last_delivered"]

            recent_delivery = (
                last_delivery is not None
                and 0 <= now - last_delivery <= 300
            )

            for stage in STAGES:
                control = connection.execute("""
                    SELECT paused FROM controls
                    WHERE customer=? AND stage=?
                """, (customer, stage)).fetchone()

                if control is None:
                    raise RuntimeError(
                        f"Missing stage: {customer}/{stage}"
                    )

                queue = connection.execute("""
                    SELECT COUNT(*) AS depth,
                           MIN(queued_at) AS oldest
                    FROM pending
                    WHERE customer=? AND stage=?
                """, (customer, stage)).fetchone()

                depth = int(queue["depth"])
                oldest = queue["oldest"]

                age = (
                    max(0, int(now - oldest))
                    if oldest is not None else 0
                )

                paused = bool(control["paused"])

                if not active:
                    status = "CRITICAL" if depth else "UNKNOWN"
                    reason = (
                        "Simulator pipeline worker is not running."
                    )

                elif paused:
                    status = (
                        "CRITICAL"
                        if depth and age >= 10
                        else "WARNING"
                    )
                    reason = (
                        f"Simulated {stage} paused; "
                        f"{depth} dataset events waiting "
                        f"(oldest {age}s)."
                    )

                elif depth and age >= 30:
                    status = "WARNING"
                    reason = (
                        f"Simulated {stage} backlog: "
                        f"{depth} BOTSv3 events, oldest {age}s."
                    )

                elif recent_delivery:
                    status = "HEALTHY"
                    reason = (
                        f"Simulated {stage} active; "
                        "recent BOTSv3 events delivered to Splunk HEC."
                    )

                else:
                    status = "UNKNOWN"
                    reason = (
                        f"No recent delivery evidence for "
                        f"{customer}/{stage}."
                    )

                evidence = {
                    "dataset": "BOTSv3",
                    "simulation": True,
                    "evidenceSource": "pipeline_queue.sqlite3",
                    "customer": customer,
                    "stage": stage,
                    "queueDepth": depth,
                    "oldestPendingSeconds": age,
                    "paused": paused,
                    "workerRunning": active,
                    "acceptedTotal": int(counter["accepted"]),
                    "deliveredTotal": int(counter["delivered"]),
                    "lastDeliveredAt": last_delivery,
                    "deliveryTarget": "Splunk HEC",
                    "indexingVerified": False,
                }

                confidence = (
                    "PARTIAL" if active else "UNAVAILABLE"
                )

                results.append((
                    customer, stage, status,
                    confidence, evidence, reason
                ))

        return results

    finally:
        connection.close()


def publish(results):
    values = []

    for customer, stage, status, confidence, evidence, reason in results:
        values.append(
            "(" + ",".join([
                sql(customer),
                sql(stage),
                sql(status),
                sql(confidence),
                sql(json.dumps(evidence)) + "::jsonb",
                sql(reason),
            ]) + ")"
        )

    statement = """
    INSERT INTO assurance_rules (
      rule_key, rule_type, version, enabled, config
    )
    VALUES (
      'BOTSV3_PIPELINE_QUEUE',
      'PIPELINE_MONITORING',
      1,
      TRUE,
      '{"dataset":"BOTSv3","simulation":true}'::jsonb
    )
    ON CONFLICT (rule_key, version) DO NOTHING;

    WITH evidence(
      customer_name, stage, status,
      confidence, actual, reason
    ) AS (
      VALUES
    """ + ",\n".join(values) + """
    )
    INSERT INTO assurance_results (
      customer_id,
      environment_id,
      service_id,
      managed_component_id,
      rule_id,
      check_type,
      pipeline_stage,
      status,
      data_confidence,
      actual_snapshot,
      reason,
      observed_at,
      evaluated_at
    )
    SELECT DISTINCT
      c.id,
      b.environment_id,
      b.service_id,
      mc.id,
      ar.id,
      'PIPELINE_MONITORING',
      ev.stage,
      ev.status,
      ev.confidence,
      ev.actual,
      ev.reason,
      NOW(),
      NOW()
    FROM evidence ev
    JOIN customers c
      ON c.name = ev.customer_name
    JOIN environments env
      ON env.customer_id = c.id
    JOIN service_baselines b
      ON b.environment_id = env.id
    JOIN baseline_items bi
      ON bi.baseline_id = b.id
      AND bi.item_type = 'PIPELINE_MONITORING'
    JOIN managed_components mc
      ON mc.id = bi.component_id
      AND mc.pipeline_stage = ev.stage
    JOIN assurance_rules ar
      ON ar.rule_key = 'BOTSV3_PIPELINE_QUEUE'
      AND ar.version = 1
      AND ar.enabled = TRUE
    WHERE b.status = 'ACTIVE'
      AND b.service_id IS NOT NULL
      AND (b.effective_from IS NULL OR b.effective_from <= NOW())
      AND (b.effective_to IS NULL OR b.effective_to > NOW())
      AND mc.metadata->>'logicalOnly' = 'true'
      AND mc.metadata->>'simulation' = 'true'
      AND mc.metadata->>'opsxPipelineEnvironment'
          = b.environment_id::text
      AND mc.metadata->>'opsxPipelineService'
          = b.service_id::text;
    """

    result = subprocess.run(
        [
            "docker", "compose", "exec", "-T",
            "postgres", "psql",
            "-v", "ON_ERROR_STOP=1",
            "-U", "opsx", "-d", "opsx"
        ],
        input=statement,
        text=True,
        capture_output=True,
        check=False,
    )

    if result.returncode != 0:
        raise RuntimeError(result.stderr or result.stdout)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--interval", type=int, default=30)
    args = parser.parse_args()

    if args.interval < 10:
        parser.error("Minimum interval is 10 seconds")

    print("BOTSv3 queue assurance started.", flush=True)

    while True:
        try:
            results = snapshot()
            publish(results)

            for customer, stage, status, _, evidence, _ in results:
                print(
                    f"{customer} | {stage} | {status} | "
                    f"queue={evidence['queueDepth']}",
                    flush=True
                )

        except Exception as error:
            print(f"Telemetry error: {error}", flush=True)
            if args.once:
                raise SystemExit(1)

        if args.once:
            break

        time.sleep(args.interval)


if __name__ == "__main__":
    main()
