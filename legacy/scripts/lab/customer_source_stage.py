#!/usr/bin/env python3
"""Stage original BOTSv3 events into the customer replay queue."""

import argparse
import base64
import getpass
import hashlib
import json
import os
import shutil
import sqlite3
import ssl
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from botsv3_customer_converter import load_mapping, convert
from customer_replay import connect

os.umask(0o077)

ROOT = Path.home() / "splunk-lab/simulator"
STATE = ROOT / "customer_source_minute_checkpoint.json"
SPOOL = ROOT / "customer_source_minute_window.jsonl"
CONFIG = Path(__file__).parent / "config/botsv3-customers.json"

parser = argparse.ArgumentParser()
parser.add_argument("--limit", type=int, default=3000)
args = parser.parse_args()

if args.limit <= 0:
    parser.error("--limit must be positive")

free = shutil.disk_usage(ROOT).free
if free < 5 * 1024**3:
    raise SystemExit(
        "Less than 5 GB free on the WSL source filesystem."
    )

mapping = load_mapping()
config_hash = hashlib.sha256(CONFIG.read_bytes()).hexdigest()

username = input("Splunk username [admin]: ").strip() or "admin"
password = getpass.getpass("Splunk password: ")

auth = base64.b64encode(
    f"{username}:{password}".encode()
).decode()

ctx = ssl._create_unverified_context()  # Local lab only


bad_export_rows = 0

def search(query):
    global bad_export_rows
    req = Request(
        "https://localhost:8089/services/search/v2/jobs/export",
        data=urlencode({
            "search": query,
            "output_mode": "json",
            "earliest_time": "0",
            "latest_time": "now"
        }).encode(),
        headers={"Authorization": f"Basic {auth}"}
    )

    with urlopen(req, context=ctx, timeout=900) as response:
        for line in response:
            if not line.strip():
                continue

            try:
                item = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                bad_export_rows += 1
                if bad_export_rows <= 3:
                    print(
                        "[WARN] Skipped malformed export record.",
                        flush=True
                    )
                continue

            if "result" in item:
                yield item["result"]


def save(state):
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps(state, indent=2))
    temp.replace(STATE)


if STATE.exists():
    state = json.loads(STATE.read_text())

    if state.get("config_hash") != config_hash:
        raise SystemExit(
            "Customer mapping changed. Review checkpoint before continuing."
        )

else:
    print("Discovering original BOTSv3 time windows...", flush=True)

    windows = sorted({
        int(float(row["window_epoch"]))
        for row in search(
            "| tstats count where index=botsv3 earliest=0 "
            "by _time span=1m "
            "| eval window_epoch=_time+0 "
            "| table window_epoch"
        )
    })

    if not windows:
        raise SystemExit("No original BOTSv3 events found.")

    state = {
        "windows": windows,
        "window": 0,
        "offset": 0,
        "config_hash": config_hash
    }
    save(state)

print("Source windows:", len(state["windows"]))
print("Starting window:", state["window"] + 1)
print("Starting offset:", state["offset"])

staged = 0
skipped = 0
duplicates = 0

# Exclude the three previously verified smoke-test events.
smoke_ids = set()
smoke_customers = set()
cache = ROOT / "events.jsonl"

if cache.exists():
    with cache.open() as f:
        for line in f:
            if not line.strip():
                continue
            event = convert(json.loads(line), mapping)
            if event and event["customer"] not in smoke_customers:
                smoke_customers.add(event["customer"])
                smoke_ids.add(event["event_id"])
            if len(smoke_customers) == 3:
                break

for wi in range(state["window"], len(state["windows"])):
    start = state["windows"][wi]
    end = start + 60

    if not SPOOL.exists():
        print(
            f"Fetching source window {wi+1}/{len(state['windows'])}...",
            flush=True
        )

        temp = SPOOL.with_suffix(".tmp")

        try:
            count = 0
            query = (
                f"search index=botsv3 earliest={start} latest={end} "
                "| sort 0 _time _bkt _cd "
                "| fields _time host source sourcetype _raw _bkt _cd"
            )

            with temp.open("w") as output:
                for row in search(query):
                    if "_raw" in row:
                        output.write(json.dumps(row) + "\n")
                        count += 1

            if count == 0:
                raise RuntimeError(
                    "Source window unexpectedly returned zero events."
                )

            temp.replace(SPOOL)

        finally:
            temp.unlink(missing_ok=True)

    offset = state["offset"] if wi == state["window"] else 0
    position = offset

    with connect() as db, SPOOL.open() as source:
        for _ in range(offset):
            if not source.readline():
                raise RuntimeError("Checkpoint exceeds source window.")

        for line in source:
            position += 1
            event = convert(json.loads(line), mapping)

            if event is None or event["event_id"] in smoke_ids:
                skipped += 1
            else:
                hec = event["hec"]

                result = db.execute("""
                    INSERT OR IGNORE INTO events
                    (event_id,customer,host,idx,payload,queued_at)
                    VALUES (?,?,?,?,?,strftime('%s','now'))
                """, (
                    event["event_id"],
                    event["customer"],
                    hec["host"],
                    hec["index"],
                    json.dumps(hec, ensure_ascii=False)
                ))

                if result.rowcount:
                    staged += 1
                else:
                    duplicates += 1

            if position % 250 == 0 or staged >= args.limit:
                db.commit()
                state["window"] = wi
                state["offset"] = position
                save(state)

            if staged >= args.limit:
                break

        db.commit()
        state["window"] = wi
        state["offset"] = position
        save(state)

    if staged >= args.limit:
        break

    # Window fully processed. Retire spool only after DB commit.
    SPOOL.unlink()
    state["window"] = wi + 1
    state["offset"] = 0
    save(state)

print("\n=== FULL-SOURCE STAGING RESULTS ===")
print("New events staged:", staged)
print("Unassigned/incomplete skipped:", skipped)
print("Already staged:", duplicates)
print("Source window progress:", state["window"] + 1)
print("Source offset:", state["offset"])
print("Original BOTSv3 index: unchanged")
print("No events sent to HEC during staging")

print("Malformed export records skipped:", bad_export_rows)
