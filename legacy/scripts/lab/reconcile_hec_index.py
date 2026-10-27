import json
import re
import sqlite3
import ssl
import subprocess
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

DB = Path.home() / "splunk-lab/simulator/customer_replay.sqlite3"
INDEXES = {
    "opsx_aster": "Aster Finance",
    "opsx_cedar": "Cedar Logistics",
    "opsx_nova": "Nova Retail",
}
SAMPLE_SIZE = 20
NOW = datetime.now(timezone.utc)

def parse_time(value):
    try:
        if isinstance(value, (float, int)):
            return datetime.fromtimestamp(value, timezone.utc)
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except (ValueError, TypeError, OverflowError):
        return None

def load_samples():
    if not DB.is_file():
        raise RuntimeError(f"Replay database not found: {DB}")

    connection = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row

    try:
        columns = {
            row[1] for row in
            connection.execute("PRAGMA table_info(events)")
        }
        required = {"idx", "payload", "event_id", "accepted_at"}
        if not required.issubset(columns):
            raise RuntimeError(
                f"Replay schema differs. Available columns: {sorted(columns)}"
            )

        rows = connection.execute("""
            SELECT idx, event_id, payload, accepted_at
            FROM events
            WHERE accepted_at IS NOT NULL
            ORDER BY accepted_at DESC
            LIMIT 15000
        """).fetchall()

        samples = defaultdict(list)
        unverified = defaultdict(int)

        for row in rows:
            index = row["idx"]
            if index not in INDEXES:
                continue

            accepted = parse_time(row["accepted_at"])
            if accepted is None:
                continue

            age = (NOW - accepted).total_seconds()
            if age < 120 or age > 86400:
                continue

            try:
                payload = json.loads(row["payload"])
                fields = payload.get("fields", {})
                event_id = fields.get("opsx_event_id")
            except (ValueError, TypeError, AttributeError):
                event_id = None

            # Only verify IDs explicitly present in the HEC payload.
            if (
                not isinstance(event_id, str)
                or not re.fullmatch(r"[a-fA-F0-9]{64}", event_id)
                or event_id != row["event_id"]
            ):
                unverified[index] += 1
                continue

            if len(samples[index]) < SAMPLE_SIZE:
                if event_id not in samples[index]:
                    samples[index].append(event_id)

        return samples, unverified
    finally:
        connection.close()

def get_password():
    command = [
        "docker", "compose", "exec", "-T", "worker",
        "sh", "-c",
        'if [ -r /run/secrets/opsx-splunk-password ]; then '
        'cat /run/secrets/opsx-splunk-password; '
        'elif [ -n "${SPLUNK_LAB_PASSWORD:-}" ]; then '
        'printf %s "$SPLUNK_LAB_PASSWORD"; '
        'else exit 1; fi'
    ]

    result = subprocess.run(
        command,
        cwd=Path.home() / "OpsX",
        capture_output=True,
        check=False,
    )

    if result.returncode != 0 or not result.stdout.strip():
        raise RuntimeError(
            "Could not access the configured Splunk lab credential."
        )

    return result.stdout.decode().strip()

def splunk_search(search, password):
    import base64

    url = "https://127.0.0.1:8089/services/search/jobs/export"
    body = urllib.parse.urlencode({
        "search": search,
        "output_mode": "json",
    }).encode()

    auth = base64.b64encode(
        f"admin:{password}".encode()
    ).decode()

    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Basic {auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )

    # Local Docker Splunk lab uses a self-signed certificate.
    context = ssl._create_unverified_context()

    with urllib.request.urlopen(
        request, context=context, timeout=60
    ) as response:
        results = []
        for line in response:
            if not line.strip():
                continue
            record = json.loads(line)
            if "result" in record:
                results.append(record["result"])
        return results

def main():
    samples, unverified = load_samples()

    print("\n=== OPSX END-TO-END INGESTION VERIFICATION ===")
    print("Replay SQLite: READ ONLY")
    print("Splunk REST: READ ONLY")
    print("Sample: up to 20 HEC-accepted events per index\n")

    password = get_password()
    total_sampled = 0
    total_matched = 0

    for index, customer in INDEXES.items():
        event_ids = samples.get(index, [])

        print(f"{customer} ({index})")

        if not event_ids:
            print("  No eligible accepted events to verify.")
            print(f"  Unverifiable payloads: {unverified[index]}\n")
            continue

        conditions = " OR ".join(
            f'opsx_event_id="{event_id}"'
            for event_id in event_ids
        )

        search = (
            f"search index={index} earliest=-24h latest=now "
            f"({conditions}) "
            "| stats count by opsx_event_id"
        )

        rows = splunk_search(search, password)
        matched = {
            row["opsx_event_id"]
            for row in rows
            if row.get("opsx_event_id") in event_ids
            and int(row.get("count", 0)) > 0
        }

        total_sampled += len(event_ids)
        total_matched += len(matched)

        print(f"  Accepted event IDs sampled: {len(event_ids)}")
        print(f"  Confirmed searchable:       {len(matched)}")
        print(f"  Not yet confirmed:          {len(event_ids) - len(matched)}")
        print(f"  Unverifiable payloads:      {unverified[index]}\n")

    print(
        f"TOTAL: {total_matched}/{total_sampled} "
        "sampled accepted event IDs confirmed searchable"
    )
    print(
        "Unmatched IDs are not proof of dropped events; "
        "field extraction, search visibility and timing require investigation."
    )

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Verification unavailable: {error}")
        raise SystemExit(1)
