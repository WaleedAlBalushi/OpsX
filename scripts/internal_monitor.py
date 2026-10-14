import argparse
import base64
import json
import re
import subprocess
import time

TARGETS = [
    "opsx-api-1",
    "opsx-worker-1",
    "opsx-postgres-1",
    "opsx-splunk",
]

def command(args):
    return subprocess.run(
        args, text=True, capture_output=True,
        check=True, timeout=45
    ).stdout


def memory_bytes(value):
    match = re.match(
        r"([\d.]+)\s*(B|KiB|MiB|GiB|TiB|kB|MB|GB|TB)",
        value.strip(), re.I
    )
    if not match:
        return None

    amount = float(match.group(1))
    unit = match.group(2)

    factors = {
        "B": 1, "KiB": 1024, "MiB": 1024**2,
        "GiB": 1024**3, "TiB": 1024**4,
        "kB": 1000, "MB": 1000**2,
        "GB": 1000**3, "TB": 1000**4,
    }
    return int(amount * factors[unit])


def collect():
    rows = []
    running_names = []

    for name in TARGETS:
        try:
            state = json.loads(command([
                "docker", "inspect",
                "--format", "{{json .State}}", name
            ]))

            running = bool(state.get("Running"))
            health = state.get("Health", {}).get(
                "Status", "NO_HEALTHCHECK"
            ).upper()

            if not running:
                health = "STOPPED"
            else:
                running_names.append(name)

            container_id = command([
                "docker", "inspect",
                "--format", "{{.Id}}", name
            ]).strip()

        except subprocess.CalledProcessError:
            running = False
            health = "NOT_FOUND"
            container_id = None

        rows.append({
            "asset_key": name,
            "running": running,
            "health_status": health,
            "cpu_pct": None,
            "memory_used_bytes": None,
            "memory_limit_bytes": None,
            "container_id": container_id,
        })

    if running_names:
        output = command([
            "docker", "stats", "--no-stream",
            "--format", "{{json .}}",
            *running_names
        ])

        stats = {}
        for line in output.splitlines():
            if line.strip():
                item = json.loads(line)
                stats[item["Name"]] = item

        for row in rows:
            item = stats.get(row["asset_key"])
            if not item:
                continue

            row["cpu_pct"] = float(
                item["CPUPerc"].replace("%", "").strip()
            )

            parts = item["MemUsage"].split("/")
            if len(parts) == 2:
                row["memory_used_bytes"] = memory_bytes(parts[0])
                row["memory_limit_bytes"] = memory_bytes(parts[1])

    return rows


def store(rows):
    payload = base64.b64encode(
        json.dumps(rows).encode()
    ).decode()

    sql = f"""
    INSERT INTO internal_asset_samples (
        asset_key, running, health_status, cpu_pct,
        memory_used_bytes, memory_limit_bytes, container_id
    )
    SELECT
        x.asset_key, x.running, x.health_status,
        x.cpu_pct, x.memory_used_bytes,
        x.memory_limit_bytes, x.container_id
    FROM jsonb_to_recordset(
        convert_from(decode('{payload}', 'base64'), 'UTF8')::jsonb
    ) AS x(
        asset_key TEXT,
        running BOOLEAN,
        health_status TEXT,
        cpu_pct NUMERIC,
        memory_used_bytes BIGINT,
        memory_limit_bytes BIGINT,
        container_id TEXT
    );
    """

    command([
        "docker", "exec", "-i",
        "opsx-postgres-1",
        "psql", "-v", "ON_ERROR_STOP=1",
        "-U", "opsx", "-d", "opsx",
        "-c", sql
    ])


def cycle():
    rows = collect()
    store(rows)

    print(f"\nCollected: {time.strftime('%H:%M:%S')}")
    for row in rows:
        cpu = row["cpu_pct"]
        ram = row["memory_used_bytes"]

        cpu_text = f"{cpu:.2f}%" if cpu is not None else "N/A"
        ram_text = f"{ram / 1024**3:.2f} GiB" if ram is not None else "N/A"

        print(
            f'{row["asset_key"]}: '
            f'{row["health_status"]} | '
            f'CPU {cpu_text} | RAM {ram_text}',
            flush=True
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()

    while True:
        cycle()

        if not args.watch:
            break

        time.sleep(60)
