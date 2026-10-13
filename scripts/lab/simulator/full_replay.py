import argparse
import base64
import getpass
import json
import os
import ssl
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from replay import convert
from pipeline import enqueue

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "full_checkpoint.json"
SPOOL = ROOT / "full_window.jsonl"
TLS = ssl._create_unverified_context()  # Local lab only

parser = argparse.ArgumentParser()
parser.add_argument("--limit", type=int, default=1000)
parser.add_argument("--batch", type=int, default=100)
parser.add_argument("--delay", type=float, default=1)
args = parser.parse_args()

if args.limit < 0 or args.batch < 1 or args.delay < 0:
    parser.error("Invalid replay settings")

username = input("Splunk username [admin]: ") or "admin"
password = getpass.getpass("Splunk password: ")
auth = base64.b64encode(f"{username}:{password}".encode()).decode()


def search(query):
    request = Request(
        "https://localhost:8089/services/search/v2/jobs/export",
        data=urlencode({
            "search": query,
            "output_mode": "json",
            "earliest_time": "0",
            "latest_time": "now",
        }).encode(),
        headers={"Authorization": f"Basic {auth}"},
    )
    with urlopen(request, context=TLS, timeout=600) as response:
        for raw in response:
            if raw.strip():
                item = json.loads(raw.decode("utf-8", errors="replace"))
                if "result" in item:
                    yield item["result"]


def checkpoint(window, offset):
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"window": window, "offset": offset}))
    os.replace(tmp, STATE)


# Find time windows containing original events.
windows = sorted({
    int(float(row["window_epoch"]))
    for row in search(
        "| tstats count where index=botsv3 by _time span=1h | eval window_epoch=_time+0 | table window_epoch"
    )
})

state = json.loads(STATE.read_text()) if STATE.exists() else {
    "window": 0, "offset": 0
}

sent = 0

for wi in range(state["window"], len(windows)):
    start = windows[wi]
    end = start + 3600

    if not SPOOL.exists():
        tmp = SPOOL.with_suffix(".tmp")
        try:
            with tmp.open("w") as file:
                query = (
                    f"search index=botsv3 earliest={start} latest={end} "
                    "| sort 0 _time "
                    "| fields _time host source sourcetype _raw _bkt _cd"
                )
                for row in search(query):
                    if "_raw" in row:
                        file.write(json.dumps(row) + "\n")
            os.replace(tmp, SPOOL)
        finally:
            tmp.unlink(missing_ok=True)

    offset = state["offset"] if wi == state["window"] else 0
    batch = []
    position = offset

    with SPOOL.open() as file:
        for _ in range(offset):
            next(file, None)

        for line in file:
            batch.append(convert(json.loads(line)))
            position += 1

            if len(batch) >= args.batch:
                enqueue(batch)
                sent += len(batch)
                batch.clear()
                checkpoint(wi, position)
                print(f"Queued this run: {sent}", flush=True)
                time.sleep(args.delay)

            if args.limit and sent + len(batch) >= args.limit:
                break

    if batch:
        enqueue(batch)
        sent += len(batch)
        checkpoint(wi, position)
        print(f"Queued this run: {sent}", flush=True)

    if args.limit and sent >= args.limit:
        break

    checkpoint(wi + 1, 0)
    SPOOL.unlink(missing_ok=True)

print(f"Replay checkpoint saved. Rows queued: {sent}")
print("Resume by running the same command again.")
