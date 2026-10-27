"""BOTSv3 customer-scoped replay conversion. No data writes."""
import hashlib
import json
import time
from pathlib import Path

CONFIG = Path(__file__).parent / "config/botsv3-customers.json"


def load_mapping():
    config = json.loads(CONFIG.read_text())
    mapping = {}

    for customer in config["customers"]:
        for host in customer["hosts"]:
            key = host.strip().casefold()
            if key in mapping:
                raise ValueError(f"Duplicate host assignment: {host}")

            mapping[key] = {
                "customer": customer["name"],
                "index": customer["index"],
            }

    return mapping


def convert(row, mapping, replay_time=None):
    host = str(row.get("host") or "").strip()
    assignment = mapping.get(host.casefold())

    if assignment is None:
        return None

    required = ("_raw", "_time", "source", "sourcetype")
    if any(row.get(key) is None for key in required):
        return None

    event_id = hashlib.sha256(
        json.dumps(row, sort_keys=True).encode()
    ).hexdigest()

    return {
        "customer": assignment["customer"],
        "event_id": event_id,
        "hec": {
            "index": assignment["index"],
            "host": host,
            "source": row["source"],
            "sourcetype": row["sourcetype"],
            "time": replay_time if replay_time is not None else time.time(),
            "event": row["_raw"],
            "fields": {
                "opsx_dataset": "BOTSv3",
                "opsx_replay": "true",
                "opsx_original_time": str(row["_time"]),
                "opsx_event_id": event_id
            }
        }
    }
