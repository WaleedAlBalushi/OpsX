#!/usr/bin/env python3
"""Durable BOTSv3 replay delivery pipeline — simulation lab."""

import argparse
import fcntl
import json
import os
import sqlite3
import time
from contextlib import closing
from pathlib import Path

from replay import send

ROOT = Path(__file__).resolve().parent
DB = ROOT / "pipeline_queue.sqlite3"
LOCK = ROOT / "pipeline_worker.lock"

CUSTOMERS = (
    "Aster Finance",
    "Cedar Logistics",
    "Nova Retail",
)

STAGES = ("COLLECTOR", "TRANSPORT")
MAX_PENDING = 10000

os.umask(0o077)


def connect():
    db = sqlite3.connect(DB, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=30000")
    return db


def initialize():
    with closing(connect()) as db:
        db.execute("PRAGMA journal_mode=WAL")

        db.executescript("""
        CREATE TABLE IF NOT EXISTS pending (
            event_id TEXT PRIMARY KEY,
            customer TEXT NOT NULL,
            payload TEXT NOT NULL,
            stage TEXT NOT NULL
                CHECK(stage IN ('COLLECTOR','TRANSPORT')),
            queued_at REAL NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_pending_stage
          ON pending(customer,stage,queued_at);

        CREATE TABLE IF NOT EXISTS delivered_ids (
            event_id TEXT PRIMARY KEY,
            delivered_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS controls (
            customer TEXT NOT NULL,
            stage TEXT NOT NULL,
            paused INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(customer,stage)
        );

        CREATE TABLE IF NOT EXISTS counters (
            customer TEXT PRIMARY KEY,
            accepted INTEGER NOT NULL DEFAULT 0,
            delivered INTEGER NOT NULL DEFAULT 0,
            last_delivered REAL
        );
        """)

        with db:
            for customer in CUSTOMERS:
                db.execute(
                    "INSERT OR IGNORE INTO counters(customer) VALUES (?)",
                    (customer,),
                )

                for stage in STAGES:
                    db.execute(
                        "INSERT OR IGNORE INTO controls(customer,stage) VALUES (?,?)",
                        (customer, stage),
                    )


initialize()


def enqueue(events):
    """Store events durably before the source checkpoint advances."""
    while True:
        with closing(connect()) as db:
            queued = db.execute(
                "SELECT COUNT(*) FROM pending"
            ).fetchone()[0]

            if queued + len(events) <= MAX_PENDING:
                with db:
                    for event in events:
                        detail = event["event"]
                        event_id = detail["event_id"]
                        customer = detail["customer"]

                        if customer not in CUSTOMERS:
                            raise ValueError("Unknown customer: " + customer)

                        previous = db.execute(
                            "SELECT 1 FROM delivered_ids WHERE event_id=?",
                            (event_id,),
                        ).fetchone()

                        if previous:
                            continue

                        result = db.execute("""
                            INSERT OR IGNORE INTO pending
                              (event_id,customer,payload,stage,queued_at)
                            VALUES (?, ?, ?, 'COLLECTOR', ?)
                        """, (
                            event_id,
                            customer,
                            json.dumps(event),
                            time.time(),
                        ))

                        if result.rowcount:
                            db.execute("""
                                UPDATE counters
                                SET accepted=accepted+1
                                WHERE customer=?
                            """, (customer,))

                return

        # Prevent unlimited disk growth during a long failure.
        time.sleep(1)


def is_paused(db, customer, stage):
    row = db.execute("""
        SELECT paused FROM controls
        WHERE customer=? AND stage=?
    """, (customer, stage)).fetchone()

    return bool(row["paused"]) if row else True


def cycle(batch_size):
    delivered = 0

    with closing(connect()) as db:
        for customer in CUSTOMERS:

            # Collector forwards dataset events into transport queue.
            if not is_paused(db, customer, "COLLECTOR"):
                rows = db.execute("""
                    SELECT event_id FROM pending
                    WHERE customer=? AND stage='COLLECTOR'
                    ORDER BY queued_at, rowid
                    LIMIT ?
                """, (customer, batch_size)).fetchall()

                with db:
                    db.executemany("""
                        UPDATE pending
                        SET stage='TRANSPORT'
                        WHERE event_id=? AND stage='COLLECTOR'
                    """, ((row["event_id"],) for row in rows))

            # Paused VPN: retain the customer's actual events.
            if is_paused(db, customer, "TRANSPORT"):
                continue

            rows = db.execute("""
                SELECT event_id,payload FROM pending
                WHERE customer=? AND stage='TRANSPORT'
                ORDER BY queued_at, rowid
                LIMIT ?
            """, (customer, batch_size)).fetchall()

            if not rows:
                continue

            # Only this stage delivers the original converted event to HEC.
            try:
                send([
                    json.loads(row["payload"])
                    for row in rows
                ])
            except Exception as error:
                print(
                    f"HEC delivery failed for {customer}: {error}",
                    flush=True,
                )
                continue

            now = time.time()

            with db:
                db.executemany("""
                    INSERT OR IGNORE INTO delivered_ids
                    VALUES (?,?)
                """, (
                    (row["event_id"], now)
                    for row in rows
                ))

                db.executemany("""
                    DELETE FROM pending WHERE event_id=?
                """, (
                    (row["event_id"],)
                    for row in rows
                ))

                db.execute("""
                    UPDATE counters
                    SET delivered=delivered+?,
                        last_delivered=?
                    WHERE customer=?
                """, (len(rows), now, customer))

            delivered += len(rows)

    return delivered


def status():
    with closing(connect()) as db:
        for customer in CUSTOMERS:
            rows = db.execute("""
                SELECT stage, COUNT(*) AS total,
                       MIN(queued_at) AS oldest
                FROM pending
                WHERE customer=?
                GROUP BY stage
            """, (customer,)).fetchall()

            counts = {
                row["stage"]: row["total"]
                for row in rows
            }

            oldest = min(
                (row["oldest"] for row in rows
                 if row["oldest"] is not None),
                default=None,
            )

            stats = db.execute("""
                SELECT * FROM counters WHERE customer=?
            """, (customer,)).fetchone()

            paused = ", ".join(
                stage for stage in STAGES
                if is_paused(db, customer, stage)
            ) or "none"

            age = int(time.time() - oldest) if oldest else 0

            print(
                f"{customer}: "
                f"collector={counts.get('COLLECTOR', 0)}, "
                f"vpn_queue={counts.get('TRANSPORT', 0)}, "
                f"oldest_pending={age}s, "
                f"delivered={stats['delivered']}, "
                f"paused={paused}"
            )


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)

    worker = commands.add_parser("run")
    worker.add_argument("--batch", type=int, default=30)
    worker.add_argument("--interval", type=float, default=1)

    commands.add_parser("status")

    for action in ("pause", "resume"):
        cmd = commands.add_parser(action)
        cmd.add_argument("customer", choices=CUSTOMERS)
        cmd.add_argument("stage", choices=STAGES)

    args = parser.parse_args()

    if args.command == "status":
        status()
        return

    if args.command in ("pause", "resume"):
        with closing(connect()) as db:
            with db:
                db.execute("""
                    UPDATE controls SET paused=?
                    WHERE customer=? AND stage=?
                """, (
                    int(args.command == "pause"),
                    args.customer,
                    args.stage,
                ))

        status()
        return

    if args.batch < 1 or args.interval < 0.1:
        parser.error("Invalid batch or interval")

    with open(LOCK, "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error("Pipeline worker already running")

        print("BOTSv3 pipeline running.", flush=True)

        count = 0

        try:
            while True:
                cycle(args.batch)
                count += 1

                if count % 10 == 0:
                    status()

                time.sleep(args.interval)

        except KeyboardInterrupt:
            print("Stopped. Queued events preserved.")


if __name__ == "__main__":
    main()
