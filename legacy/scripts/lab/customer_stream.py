#!/usr/bin/env python3
"""Continuous BOTSv3 to customer-scoped Splunk replay."""

import argparse
import base64
import fcntl
import getpass
import hashlib
import json
import os
import signal
import ssl
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from botsv3_customer_converter import load_mapping, convert
from customer_replay import connect, run

os.umask(0o077)

ROOT = Path.home() / "splunk-lab/simulator"
STATE = ROOT / "customer_source_minute_checkpoint.json"
SPOOL = ROOT / "customer_source_minute_window.jsonl"
LOCK = ROOT / "customer_stream.lock"
CONFIG = Path(__file__).parent / "config/botsv3-customers.json"

parser = argparse.ArgumentParser()
parser.add_argument("--cycles", type=int, default=0)
parser.add_argument("--stage", type=int, default=250)
parser.add_argument("--deliver", type=int, default=250)
parser.add_argument("--batch", type=int, default=25)
parser.add_argument("--delay", type=float, default=0.7)
parser.add_argument("--interval", type=float, default=5)
parser.add_argument("--max-pending", type=int, default=2000)
args = parser.parse_args()

if (args.cycles < 0 or args.stage < 1 or
    args.deliver < 1 or args.batch < 1 or
    args.delay < 0 or args.interval < 0 or
    args.max_pending < args.stage):
    parser.error("Invalid replay settings")

mapping = load_mapping()
config_hash = hashlib.sha256(CONFIG.read_bytes()).hexdigest()

stop = False

def request_stop(*_):
    global stop
    stop = True
    print("\nStopping safely after current operation...", flush=True)

signal.signal(signal.SIGINT, request_stop)
signal.signal(signal.SIGTERM, request_stop)


def save_state(state):
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps(state, indent=2))
    temp.replace(STATE)


def pending_count():
    with closing(connect()) as db:
        return db.execute(
            "SELECT COUNT(*) FROM events WHERE state='QUEUED'"
        ).fetchone()[0]


def search(query):
    request = Request(
        "https://localhost:8089/services/search/v2/jobs/export",
        data=urlencode({
            "search": query,
            "output_mode": "json",
            "earliest_time": "0",
            "latest_time": "now"
        }).encode(),
        headers={"Authorization": f"Basic {auth}"}
    )

    with urlopen(request, context=context, timeout=900) as response:
        for line in response:
            if not line.strip():
                continue

            try:
                item = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                errors["malformed"] += 1
                continue

            for message in item.get("messages", []):
                if message.get("type") in ("ERROR", "FATAL"):
                    raise RuntimeError(message.get("text", "Splunk error"))

            if "result" in item:
                yield item["result"]


def load_state():
    if STATE.exists():
        state = json.loads(STATE.read_text())

        if state.get("config_hash") != config_hash:
            raise RuntimeError(
                "Customer mapping changed. Review checkpoint first."
            )

        return state

    print("Discovering original BOTSv3 source windows...")

    windows = sorted({
        int(float(r["window_epoch"]))
        for r in search(
            "| tstats count where index=botsv3 earliest=0 "
            "by _time span=1m "
            "| eval window_epoch=_time+0 "
            "| table window_epoch"
        )
    })

    if not windows:
        raise RuntimeError("No BOTSv3 source windows discovered")

    state = {
        "windows": windows,
        "window": 0,
        "offset": 0,
        "config_hash": config_hash
    }

    save_state(state)
    return state


def stage_events(state, limit):
    staged = 0
    duplicates = 0
    skipped = 0

    while staged < limit and state["window"] < len(state["windows"]):
        wi = state["window"]
        start = state["windows"][wi]

        if not SPOOL.exists():
            print(f"Reading BOTSv3 window {wi+1}/{len(state['windows'])}")

            temp = SPOOL.with_suffix(".tmp")
            count = 0

            try:
                with temp.open("w") as output:
                    query = (
                        f"search index=botsv3 earliest={start} "
                        f"latest={start+60} "
                        "| sort 0 _time _bkt _cd "
                        "| fields _time host source sourcetype "
                        "_raw _bkt _cd"
                    )

                    for row in search(query):
                        if "_raw" not in row:
                            continue

                        output.write(
                            json.dumps(row, ensure_ascii=False) + "\n"
                        )
                        count += 1

                if not count:
                    raise RuntimeError(
                        f"Empty source window {wi+1}; "
                        "checkpoint was not advanced"
                    )

                temp.replace(SPOOL)

            finally:
                temp.unlink(missing_ok=True)

        position = state["offset"]
        completed = True

        with closing(connect()) as db, SPOOL.open() as source:
            for _ in range(position):
                if not source.readline():
                    raise RuntimeError(
                        "Source checkpoint exceeds current spool"
                    )

            for line in source:
                position += 1

                try:
                    row = json.loads(line)
                    item = convert(row, mapping)
                except (ValueError, TypeError, KeyError):
                    item = None
                    errors["conversion"] += 1

                if item is None:
                    skipped += 1
                else:
                    event = item["hec"]

                    cursor = db.execute("""
                        INSERT OR IGNORE INTO events
                        (event_id,customer,host,idx,payload,queued_at)
                        VALUES (?,?,?,?,?,?)
                    """, (
                        item["event_id"],
                        item["customer"],
                        event["host"],
                        event["index"],
                        json.dumps(event, ensure_ascii=False),
                        time.time()
                    ))

                    if cursor.rowcount:
                        staged += 1
                    else:
                        duplicates += 1

                if position % 100 == 0 or staged >= limit:
                    db.commit()
                    state["offset"] = position
                    save_state(state)

                if staged >= limit:
                    completed = False
                    break

            db.commit()
            state["offset"] = position
            save_state(state)

        if completed:
            SPOOL.unlink()
            state["window"] = wi + 1
            state["offset"] = 0
            save_state(state)

    return staged, duplicates, skipped


def main():
    global auth, context, errors

    with LOCK.open("a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Customer stream is already running")

        user = input("Splunk username [admin]: ").strip() or "admin"
        password = getpass.getpass("Splunk password: ")

        auth = base64.b64encode(
            f"{user}:{password}".encode()
        ).decode()

        context = ssl._create_unverified_context()
        errors = {"malformed": 0, "conversion": 0}
        state = load_state()

        cycle = 0

        print("\n=== OPSX CONTINUOUS BOTSV3 REPLAY ===")
        print("Customer indexes: Aster, Cedar, Nova")
        print("Original dataset: READ ONLY")
        print("Press Ctrl+C to stop after the current operation.\n")

        while not stop:
            if args.cycles and cycle >= args.cycles:
                break

            cycle += 1
            queued = pending_count()
            staged = 0
            duplicates = 0
            skipped = 0

            if (queued < args.max_pending and
                state["window"] < len(state["windows"])):
                capacity = args.max_pending - queued
                staged, duplicates, skipped = stage_events(
                    state, min(args.stage, capacity)
                )

            queued = pending_count()

            print(
                f"\nCycle {cycle}: "
                f"staged={staged}, duplicates={duplicates}, "
                f"unassigned={skipped}, queued={queued}",
                flush=True
            )

            if queued and not stop:
                run(
                    min(args.deliver, queued),
                    args.batch,
                    args.delay
                )

            remaining = pending_count()

            print(
                f"Pending={remaining} | "
                f"Source progress={state['window']+1}/"
                f"{len(state['windows'])} | "
                f"Malformed export rows={errors['malformed']}",
                flush=True
            )

            if (state["window"] >= len(state["windows"])
                and remaining == 0):
                print("Original mapped source replay complete.")
                break

            if not stop:
                time.sleep(args.interval)

        print("\nStream stopped. Replay state preserved.")
        print("Remaining queue:", pending_count())
        print("Malformed export rows:", errors["malformed"])
        print("Conversion errors:", errors["conversion"])


if __name__ == "__main__":
    main()
