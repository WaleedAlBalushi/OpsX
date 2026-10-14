import argparse
import base64
import getpass
import hashlib
import json
import os
import ssl
import subprocess
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path.home() / "splunk-lab/simulator"
CACHE = ROOT / "events.jsonl"
STATE = ROOT / "checkpoint.json"
TOKEN = Path.home() / "splunk-lab/secrets/hec-token"

CUSTOMERS = ["Aster Finance", "Cedar Logistics", "Nova Retail"]
TLS = ssl._create_unverified_context()  # Local Splunk lab only


def prepare(limit):
    if CACHE.exists():
        print("Using existing snapshot:", CACHE)
        return

    user = input("Splunk username [admin]: ") or "admin"
    password = getpass.getpass("Splunk password: ")

    # Representative sample across hosts and source types.
    query = (
        "search index=botsv3 earliest=0 latest=now "
        f"| head {limit} "
        "| fields _time host source sourcetype _raw _bkt _cd"
    )

    auth = base64.b64encode(f"{user}:{password}".encode()).decode()
    request = Request(
        "https://localhost:8089/services/search/v2/jobs/export",
        data=urlencode({
            "search": query,
            "output_mode": "json"
        }).encode(),
        headers={"Authorization": f"Basic {auth}"},
    )

    count = 0
    temp = CACHE.with_suffix(".tmp")

    try:
        with urlopen(request, context=TLS, timeout=180) as response:
            with temp.open("w") as file:
                for line in response:
                    item = json.loads(
                        line.decode("utf-8", errors="replace")
                    )
                    row = item.get("result")

                    if row and "_raw" in row:
                        file.write(json.dumps(row) + "\n")
                        count += 1

        if count == 0:
            raise RuntimeError("No BOTSv3 events returned")

        os.replace(temp, CACHE)
    finally:
        temp.unlink(missing_ok=True)

    print(f"Prepared {count} original BOTSv3 events")


def convert(row):
    original_host = str(row.get("host", "unknown"))
    digest = hashlib.sha256(original_host.encode()).hexdigest()
    customer = CUSTOMERS[int(digest[:8], 16) % len(CUSTOMERS)]

    event_id = hashlib.sha256(
        json.dumps(row, sort_keys=True).encode()
    ).hexdigest()

    return {
        "index": "opsx_sim_live",
        "time": time.time(),
        "host": f"sim-{digest[:10]}",
        "source": "opsx:simulator",
        "sourcetype": "_json",
        "event": {
            "simulation": True,
            "customer": customer,
            "asset_id": f"asset-{digest[:12]}",
            "event_id": event_id,
            "original_host": original_host,
            "original_time": row.get("_time"),
            "original_source": row.get("source"),
            "original_sourcetype": row.get("sourcetype"),
            "original_raw": row["_raw"]
        }
    }


def send(events):
    token = TOKEN.read_text().strip()

    if not token:
        raise RuntimeError("HEC token is empty")

    payload = "".join(json.dumps(e) for e in events)

    result = subprocess.run(
        [
            "docker", "exec", "-i", "opsx-splunk",
            "sh", "-c",
            'read -r TOKEN; curl -skS '
            'https://127.0.0.1:8088/services/collector/event '
            '-H "Authorization: Splunk $TOKEN" '
            '-H "Content-Type: application/json" '
            '--data-binary @-'
        ],
        input=token + "\n" + payload,
        text=True,
        capture_output=True,
    )

    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip())

    reply = json.loads(result.stdout)

    if reply.get("code") != 0:
        raise RuntimeError(f"HEC rejected events: {reply}")


def save_checkpoint(position):
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps({"position": position}))
    os.replace(temp, STATE)


def run(batch_size, interval):
    if not CACHE.exists():
        raise RuntimeError("Prepare the source snapshot first")

    rows = [
        json.loads(line)
        for line in CACHE.read_text().splitlines()
        if line.strip()
    ]

    position = (
        json.loads(STATE.read_text())["position"]
        if STATE.exists() else 0
    )

    print(f"Total: {len(rows)} | Starting from: {position}")

    while position < len(rows):
        batch = rows[position:position + batch_size]
        events = [convert(row) for row in batch]

        send(events)

        position += len(batch)
        save_checkpoint(position)

        print(f"Replayed: {position}/{len(rows)}", flush=True)

        if position < len(rows):
            time.sleep(interval)

    print("Replay complete!")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare", type=int)
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--batch", type=int, default=20)
    parser.add_argument("--interval", type=float, default=1)
    args = parser.parse_args()

    if args.prepare is not None:
        if not 1 <= args.prepare <= 50000:
            parser.error("--prepare must be 1 to 1000")
        prepare(args.prepare)

    if args.run:
        if not 1 <= args.batch <= 100 or args.interval < 0:
            parser.error("Invalid batch size or interval")
        run(args.batch, args.interval)


if __name__ == "__main__":
    main()
