#!/usr/bin/env python3
"""BOTSv3 multi-customer Splunk replay engine."""

import argparse
import fcntl
import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

os.umask(0o077)

LAB = Path.home() / "splunk-lab"
SIM = LAB / "simulator"

DB = SIM / "customer_replay.sqlite3"
LOCK = SIM / "customer_replay_worker.lock"
CACHE = SIM / "events.jsonl"
TOKEN = LAB / "secrets/hec-customers-token"

sys.path.insert(0, str(Path(__file__).resolve().parent))

from botsv3_customer_converter import load_mapping, convert

CUSTOMERS = (
    "Aster Finance",
    "Cedar Logistics",
    "Nova Retail",
)


# =========================================
# DATABASE
# =========================================

def connect():
    db = sqlite3.connect(DB, timeout=30)
    db.row_factory = sqlite3.Row

    db.execute("PRAGMA busy_timeout=30000")
    db.execute("PRAGMA journal_mode=WAL")

    db.executescript("""
        CREATE TABLE IF NOT EXISTS events (
            event_id TEXT PRIMARY KEY,
            customer TEXT NOT NULL,
            host TEXT NOT NULL,
            idx TEXT NOT NULL,
            payload TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'QUEUED'
              CHECK(state IN ('QUEUED','HEC_ACCEPTED')),
            queued_at REAL NOT NULL,
            accepted_at REAL
        );

        CREATE INDEX IF NOT EXISTS events_customer_state
        ON events(customer,state,queued_at);

        CREATE TABLE IF NOT EXISTS paused_hosts (
            host TEXT PRIMARY KEY,
            paused INTEGER NOT NULL DEFAULT 0
        );
    """)

    return db


# =========================================
# STAGE BOTSV3 EVENTS
# =========================================

def stage(limit):
    if not CACHE.is_file():
        raise SystemExit(f"Missing BOTSv3 cache: {CACHE}")

    mapping = load_mapping()

    inserted = 0
    ignored = 0
    skipped_smoke = set()

    with connect() as db, CACHE.open() as stream:
        for line in stream:
            if not line.strip():
                continue

            result = convert(json.loads(line), mapping)

            if result is None:
                ignored += 1
                continue

            customer = result["customer"]

            # Skip the first event already used by
            # our previous customer indexing smoke test.
            if customer not in skipped_smoke:
                skipped_smoke.add(customer)
                continue

            event = result["hec"]

            cursor = db.execute("""
                INSERT OR IGNORE INTO events
                (event_id,customer,host,idx,payload,queued_at)
                VALUES (?,?,?,?,?,?)
            """, (
                result["event_id"],
                customer,
                event["host"],
                event["index"],
                json.dumps(event, ensure_ascii=False),
                time.time()
            ))

            inserted += cursor.rowcount

            if inserted >= limit:
                break

    print("\n=== STAGING RESULTS ===")
    print("New events staged:", inserted)
    print("Unmapped/incomplete skipped:", ignored)
    print("Previous smoke events skipped:", len(skipped_smoke))
    print("Database:", DB)


# =========================================
# SEND EVENTS TO SPLUNK HEC
# =========================================

def send_batch(rows):
    if not TOKEN.is_file():
        raise RuntimeError("Customer HEC token missing")

    token = TOKEN.read_text().strip()

    if not token:
        raise RuntimeError("Customer HEC token is empty")

    now = time.time()
    events = []

    for row in rows:
        event = json.loads(row["payload"])

        # Simulate current event arrival.
        # Original historical time remains in
        # opsx_original_time.
        event["time"] = now

        events.append(
            json.dumps(event, ensure_ascii=False)
        )

    command = [
        "docker", "exec", "-i", "opsx-splunk",
        "sh", "-c",
        'IFS= read -r TOKEN; '
        'curl -skS --fail --max-time 90 '
        'https://127.0.0.1:8088/services/collector/event '
        '-H "Authorization: Splunk $TOKEN" '
        '-H "Content-Type: application/json" '
        '--data-binary @-'
    ]

    result = subprocess.run(
        command,
        input=token + "\n" + "".join(events),
        text=True,
        capture_output=True,
        timeout=110
    )

    if result.returncode != 0:
        raise RuntimeError(
            "HEC transport failure: " +
            result.stderr.strip()[:300]
        )

    reply = json.loads(result.stdout)

    if reply.get("code") != 0:
        raise RuntimeError(
            f"HEC rejected events: {reply}"
        )


# =========================================
# REPLAY WORKER
# =========================================

def run(limit, batch, delay):
    with LOCK.open("a+") as lock:
        try:
            fcntl.flock(
                lock,
                fcntl.LOCK_EX | fcntl.LOCK_NB
            )
        except BlockingIOError:
            raise SystemExit(
                "Another customer replay worker is running"
            )

        delivered = 0

        with connect() as db:
            while delivered < limit:
                progress = False

                for customer in CUSTOMERS:
                    rows = db.execute("""
                        SELECT e.event_id, e.payload
                        FROM events e
                        LEFT JOIN paused_hosts p
                          ON p.host = e.host COLLATE NOCASE
                        WHERE e.customer = ?
                          AND e.state = 'QUEUED'
                          AND COALESCE(p.paused,0) = 0
                        ORDER BY e.queued_at, e.rowid
                        LIMIT ?
                    """, (
                        customer,
                        min(batch, limit - delivered)
                    )).fetchall()

                    if not rows:
                        continue

                    send_batch(rows)

                    with db:
                        db.executemany("""
                            UPDATE events
                            SET state='HEC_ACCEPTED',
                                accepted_at=?
                            WHERE event_id=?
                              AND state='QUEUED'
                        """, (
                            (time.time(), row["event_id"])
                            for row in rows
                        ))

                    delivered += len(rows)
                    progress = True

                    print(
                        f"{customer}: {len(rows)} accepted"
                        f" | Total: {delivered}",
                        flush=True
                    )

                    if delivered >= limit:
                        break

                    time.sleep(delay)

                if not progress:
                    break

        print("\n=== REPLAY COMPLETED ===")
        print("HEC accepted:", delivered)
        print("Verify indexing through Splunk search.")
        print("A crash before DB update may cause a retry.")


# =========================================
# STATUS
# =========================================

def status():
    with connect() as db:
        print("\n=== CUSTOMER REPLAY STATUS ===")

        for customer in CUSTOMERS:
            rows = db.execute("""
                SELECT state, COUNT(*) AS n
                FROM events
                WHERE customer=?
                GROUP BY state
            """, (customer,)).fetchall()

            counts = {
                row["state"]: row["n"]
                for row in rows
            }

            print(f"\n{customer}")
            print("  Queued:", counts.get("QUEUED", 0))
            print(
                "  HEC accepted:",
                counts.get("HEC_ACCEPTED", 0)
            )

        paused = db.execute("""
            SELECT host FROM paused_hosts
            WHERE paused=1
        """).fetchall()

        print("\nPaused hosts:",
              [row["host"] for row in paused])
        print("Database:", DB)


# =========================================
# PAUSE / RESUME HOST
# =========================================

def set_paused(host, paused):
    mapping = load_mapping()

    if host.casefold() not in mapping:
        raise SystemExit(
            f"Unknown configured host: {host}"
        )

    with connect() as db:
        db.execute("""
            INSERT OR REPLACE INTO paused_hosts
            (host,paused)
            VALUES (?,?)
        """, (
            host.casefold(),
            int(paused)
        ))

    print(
        "PAUSED:" if paused else "RESUMED:",
        host
    )


# =========================================
# CLI
# =========================================

def main():
    parser = argparse.ArgumentParser()

    commands = parser.add_subparsers(
        dest="command",
        required=True
    )

    p = commands.add_parser("stage")
    p.add_argument("--limit", type=int, default=900)

    p = commands.add_parser("run")
    p.add_argument("--limit", type=int, default=900)
    p.add_argument("--batch", type=int, default=30)
    p.add_argument("--delay", type=float, default=0.2)

    commands.add_parser("status")

    commands.add_parser("pause").add_argument("host")
    commands.add_parser("resume").add_argument("host")

    args = parser.parse_args()

    if getattr(args, "limit", 1) <= 0:
        parser.error("Limit must be positive")
    if getattr(args, "batch", 1) <= 0:
        parser.error("Batch must be positive")
    if getattr(args, "delay", 0) < 0:
        parser.error("Delay cannot be negative")

    if args.command == "stage":
        stage(args.limit)

    elif args.command == "run":
        run(args.limit, args.batch, args.delay)

    elif args.command == "status":
        status()

    elif args.command == "pause":
        set_paused(args.host, True)

    elif args.command == "resume":
        set_paused(args.host, False)


if __name__ == "__main__":
    main()
