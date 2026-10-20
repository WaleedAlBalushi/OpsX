#!/usr/bin/env python3
"""OpsX multi-server Linux monitoring over read-only SSH."""

import argparse
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import time
from pathlib import Path

from linux_host_collector import publish

CONFIG = Path.home() / "opsx-remote-targets.json"

# Executed remotely without root privileges.
# Reads Linux CPU, memory, disk and uptime information only.
REMOTE_CODE = r"""
import json
import shutil
import socket
import time

def cpu():
    def counters():
        with open("/proc/stat") as f:
            values = [int(x) for x in f.readline().split()[1:]]
        idle = values[3] + (values[4] if len(values) > 4 else 0)
        return sum(values), idle

    total1, idle1 = counters()
    time.sleep(1)
    total2, idle2 = counters()

    delta = total2 - total1
    if delta <= 0:
        raise RuntimeError("CPU counters unavailable")

    return round(
        max(0, min(100, 100 * (1 - (idle2 - idle1) / delta))),
        2
    )

def memory():
    values = {}
    with open("/proc/meminfo") as f:
        for line in f:
            key, value = line.split(":", 1)
            values[key] = int(value.strip().split()[0])

    return round(
        (values["MemTotal"] - values["MemAvailable"])
        / values["MemTotal"] * 100,
        2
    )

disk = shutil.disk_usage("/")

with open("/proc/uptime") as f:
    uptime = int(float(f.readline().split()[0]))

print(json.dumps({
    "hostname": socket.gethostname(),
    "cpu_pct": cpu(),
    "memory_pct": memory(),
    "disk_pct": round(disk.used / disk.total * 100, 2),
    "uptime_seconds": uptime
}))
"""

def load_targets():
    if not CONFIG.exists():
        return []

    data = json.loads(CONFIG.read_text())
    targets = data.get("targets", [])

    if not isinstance(targets, list):
        raise ValueError("Invalid remote target configuration")

    return targets

def save_targets(targets):
    CONFIG.parent.mkdir(parents=True, exist_ok=True)

    temp = CONFIG.with_name(CONFIG.name + ".tmp")
    temp.write_text(
        json.dumps({"targets": targets}, indent=2) + "\n"
    )
    temp.chmod(0o600)
    temp.replace(CONFIG)

def server_key(host, port):
    digest = hashlib.sha256(
        f"{host.lower()}:{port}".encode()
    ).hexdigest()[:16]

    return "linux-ssh-" + digest

def validate_target(target):
    host = target["host"]
    user = target["user"]
    port = int(target["port"])
    key = Path(target["identity_file"]).expanduser()

    if not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9.-]{0,252}", host
    ):
        raise ValueError("Invalid hostname or IPv4 address")

    if not re.fullmatch(
        r"[A-Za-z_][A-Za-z0-9_.-]{0,63}", user
    ):
        raise ValueError("Invalid SSH username")

    if not 1 <= port <= 65535:
        raise ValueError("Invalid SSH port")

    if not key.is_file():
        raise ValueError(f"SSH identity file not found: {key}")

    return key

def collect(target):
    key = validate_target(target)

    command = [
        "ssh",
        "-o", "BatchMode=yes",
        "-o", "PasswordAuthentication=no",
        "-o", "KbdInteractiveAuthentication=no",
        "-o", "StrictHostKeyChecking=yes",
        "-o", "IdentitiesOnly=yes",
        "-o", "ClearAllForwardings=yes",
        "-o", "ConnectTimeout=8",
        "-o", "ConnectionAttempts=1",
        "-i", str(key),
        "-p", str(target["port"]),
        f'{target["user"]}@{target["host"]}',
        "python3 -c " + shlex.quote(REMOTE_CODE),
    ]

    result = subprocess.run(
        command,
        capture_output=True,
        text=True,
        timeout=25,
    )

    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.strip() or "SSH collection failed"
        )

    metrics = json.loads(result.stdout.strip())

    required = (
        "hostname", "cpu_pct", "memory_pct",
        "disk_pct", "uptime_seconds"
    )

    if any(key not in metrics for key in required):
        raise ValueError("Remote server returned incomplete data")

    for name in ("cpu_pct", "memory_pct", "disk_pct"):
        value = metrics[name]

        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not 0 <= value <= 100
        ):
            raise ValueError(f"Invalid remote metric: {name}")

    if (
        not isinstance(metrics["uptime_seconds"], int)
        or metrics["uptime_seconds"] < 0
    ):
        raise ValueError("Invalid uptime measurement")

    return {
        "server_key": server_key(
            target["host"], target["port"]
        ),
        "hostname": metrics["hostname"],
        "display_name": target["name"],
        "cpu_pct": metrics["cpu_pct"],
        "memory_pct": metrics["memory_pct"],
        "disk_pct": metrics["disk_pct"],
        "uptime_seconds": metrics["uptime_seconds"],
    }

def collect_all():
    targets = load_targets()

    for target in targets:
        try:
            sample = collect(target)
            publish(sample)

            print(
                f"[SSH HOST] {sample['display_name']} | "
                f"CPU {sample['cpu_pct']}% | "
                f"RAM {sample['memory_pct']}% | "
                f"Disk {sample['disk_pct']}%",
                flush=True,
            )

        except Exception as error:
            print(
                f"[COLLECTION FAILED] "
                f"{target.get('name', 'unknown')}: {error}",
                flush=True,
            )

    return len(targets)

def register(args):
    target = {
        "name": args.name,
        "host": args.host,
        "user": args.user,
        "port": args.port,
        "identity_file": str(
            Path(args.key).expanduser().resolve()
        ),
    }

    # Verify SSH and metric collection BEFORE registration.
    sample = collect(target)

    # Save first evidence; failure prevents registration.
    publish(sample)

    targets = load_targets()
    targets = [
        old for old in targets
        if server_key(old["host"], old["port"])
        != sample["server_key"]
    ]
    targets.append(target)

    save_targets(targets)

    print(f"Registered: {args.name}")
    print(f"Actual hostname: {sample['hostname']}")
    print(f"CPU: {sample['cpu_pct']}%")
    print(f"RAM: {sample['memory_pct']}%")
    print(f"Disk: {sample['disk_pct']}%")
    print("First real measurement saved in OpsX.")

def main():
    parser = argparse.ArgumentParser(
        description="OpsX Linux SSH monitoring"
    )
    sub = parser.add_subparsers(
        dest="command", required=True
    )

    add = sub.add_parser("register")
    add.add_argument("--name", required=True)
    add.add_argument("--host", required=True)
    add.add_argument("--user", required=True)
    add.add_argument("--key", required=True)
    add.add_argument("--port", type=int, default=22)

    sub.add_parser("status")
    sub.add_parser("once")
    sub.add_parser("loop")

    args = parser.parse_args()

    if args.command == "register":
        register(args)

    elif args.command == "status":
        targets = load_targets()
        print(f"Registered remote Linux servers: {len(targets)}")

        for target in targets:
            print(
                f" - {target['name']} "
                f"({target['host']}:{target['port']})"
            )

    elif args.command == "once":
        collect_all()

    elif args.command == "loop":
        print("OpsX remote Linux collection started.", flush=True)

        while True:
            started = time.monotonic()
            collect_all()

            time.sleep(
                max(1, 60 - (time.monotonic() - started))
            )

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"OpsX SSH monitoring error: {error}")
        sys.exit(1)
