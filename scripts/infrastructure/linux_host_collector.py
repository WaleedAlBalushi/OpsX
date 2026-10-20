#!/usr/bin/env python3
"""Read actual Linux host metrics and publish to local OpsX lab DB."""

import argparse
import json
import re
import shutil
import socket
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

def cpu_times():
    with open("/proc/stat", encoding="utf-8") as file:
        numbers = [
            int(x) for x in file.readline().split()[1:]
        ]

    idle = numbers[3] + (numbers[4] if len(numbers) > 4 else 0)
    return sum(numbers), idle

def cpu_usage():
    total1, idle1 = cpu_times()
    time.sleep(1)
    total2, idle2 = cpu_times()

    total = total2 - total1
    idle = idle2 - idle1

    if total <= 0:
        raise RuntimeError("CPU counters did not advance")

    return round(max(0, min(100, 100 * (1 - idle / total))), 2)

def memory_usage():
    values = {}

    with open("/proc/meminfo", encoding="utf-8") as file:
        for line in file:
            key, value = line.split(":", 1)
            values[key] = int(value.strip().split()[0])

    total = values["MemTotal"]
    available = values["MemAvailable"]

    if total <= 0:
        raise RuntimeError("Invalid Linux memory information")

    return round(100 * (total - available) / total, 2)

def disk_usage():
    disk = shutil.disk_usage("/")

    if disk.total <= 0:
        raise RuntimeError("Invalid filesystem capacity")

    return round(100 * disk.used / disk.total, 2)

def uptime():
    with open("/proc/uptime", encoding="utf-8") as file:
        return int(float(file.readline().split()[0]))

def collect():
    hostname = socket.gethostname()

    key = "lab-wsl-" + re.sub(
        r"[^a-z0-9-]", "-", hostname.lower()
    )

    return {
        "server_key": key,
        "hostname": hostname,
        "display_name": f"{hostname} (WSL Ubuntu)",
        "cpu_pct": cpu_usage(),
        "memory_pct": memory_usage(),
        "disk_pct": disk_usage(),
        "uptime_seconds": uptime(),
    }

SQL = r"""
WITH input AS (
  SELECT :'payload'::jsonb AS data
),
server AS (
  INSERT INTO monitored_servers (
    server_key, hostname, display_name, platform,
    scope, collector_type
  )
  SELECT
    data->>'server_key',
    data->>'hostname',
    data->>'display_name',
    'LINUX',
    'LAB',
    'LOCAL_LINUX_PROCFS'
  FROM input
  ON CONFLICT (server_key) DO UPDATE SET
    hostname = EXCLUDED.hostname,
    updated_at = NOW()
  RETURNING id
)
INSERT INTO monitored_server_samples (
  server_id,
  cpu_pct,
  memory_pct,
  disk_pct,
  uptime_seconds,
  evidence_source
)
SELECT
  server.id,
  (input.data->>'cpu_pct')::numeric,
  (input.data->>'memory_pct')::numeric,
  (input.data->>'disk_pct')::numeric,
  (input.data->>'uptime_seconds')::bigint,
  'LINUX_PROCFS_LOCAL'
FROM server
CROSS JOIN input;
"""

def publish(sample):
    result = subprocess.run(
        [
            "docker", "compose", "exec", "-T",
            "postgres", "psql", "-X", "-q",
            "-v", "ON_ERROR_STOP=1",
            "-v", "payload=" + json.dumps(sample),
            "-U", "opsx", "-d", "opsx",
        ],
        input=SQL,
        text=True,
        cwd=ROOT,
        capture_output=True,
        timeout=30,
    )

    if result.returncode:
        raise RuntimeError(
            result.stderr.strip() or "Database publication failed"
        )

def run_once():
    sample = collect()
    publish(sample)

    print(
        f"[REAL HOST] {sample['hostname']} | "
        f"CPU {sample['cpu_pct']}% | "
        f"RAM {sample['memory_pct']}% | "
        f"Disk {sample['disk_pct']}% | "
        f"Uptime {sample['uptime_seconds']}s",
        flush=True,
    )

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--loop", action="store_true",
        help="Continue collection every 60 seconds"
    )
    args = parser.parse_args()

    while True:
        try:
            run_once()
        except Exception as error:
            print(f"[COLLECTOR ERROR] {error}", flush=True)
            if not args.loop:
                raise

        if not args.loop:
            break

        time.sleep(60)

if __name__ == "__main__":
    main()
