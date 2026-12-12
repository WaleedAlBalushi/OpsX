#!/usr/bin/env python3
"""UI fixtures, step 2 (TEST DATA ONLY, throwaway stack): backups for the items the recovery workspace lists.

Reads the workspace JSON on stdin and prints SQL: one S3 repository per saved item, its backups (recovery_packages),
jobs (one running, one failed), and 14 days of S3 measurements. A spread of states: saved, being checked, with gaps,
failed, out of date, saving and never saved, so every view has something to show.
"""
import json
import sys
import uuid

w = json.load(sys.stdin)
NO_CUSTOMER = "00000000-0000-0000-0000-000000000000"
servers = {s["id"]: s for s in w["servers"]}
customer_of = {
    "5e000000-0000-4000-8000-0000000000a1": "a5000000-0000-4000-8000-000000000001",
    "5e000000-0000-4000-8000-0000000000c1": "c3000000-0000-4000-8000-000000000002",
    "5e000000-0000-4000-8000-0000000000c2": "c3000000-0000-4000-8000-000000000002",
}
PATTERN = ["saved", "saved", "gaps", "saved", "failed", "none", "stale", "saving", "checking", "saved"]


def q(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


out = ["BEGIN;", "INSERT INTO recovery_stores (name, kind, builtin) VALUES ('S3 (opsx-backups-fixture-eun1)', 's3', 's3') ON CONFLICT DO NOTHING;"]
store = "(SELECT id FROM recovery_stores WHERE builtin = 's3')"
user = "(SELECT id FROM users ORDER BY created_at LIMIT 1)"
for i, it in enumerate(w["items"]):
    kind = PATTERN[i % len(PATTERN)]
    if kind == "none":
        continue
    sid = None if it["serverId"] == "opsx" else it["serverId"]
    sname = "OpsX" if sid is None else servers[sid]["name"]
    size = it["size"] or 1_500_000_000
    repo = str(uuid.uuid5(uuid.NAMESPACE_URL, f"repo/{it['serverId']}/{it['key']}"))
    s3 = int(size * (0.55 + (i % 4) * 0.12))
    out.append(
        "INSERT INTO backup_repos (id, server_id, scope_server, app_key, customer_id, app_slug, bucket, region, password_sealed, initialized_at, stored_bytes, s3_bytes, s3_objects, measured_at) "
        f"VALUES ({q(repo)}, {q(sid)}, {('(SELECT id FROM servers LIMIT 1)' if sid is None else 'NULL')}, {q(it['key'])}, {q(customer_of.get(sid or '', NO_CUSTOMER))}, {q('fx-' + str(i))}, "
        f"'opsx-backups-fixture-eun1', 'eu-north-1', 'fixture-not-a-real-password', now() - interval '30 days', {int(s3 * 0.93)}, {s3}, {200 + i * 37}, now() - interval '5 hours') ON CONFLICT DO NOTHING;"
    )
    for d in range(14, 0, -1):
        out.append(f"INSERT INTO backup_storage_samples (day, repo_id, s3_bytes, s3_objects) VALUES (CURRENT_DATE - {d}, {q(repo)}, {int(s3 * (0.7 + 0.3 * (14 - d) / 14))}, {150 + i * 30}) ON CONFLICT DO NOTHING;")
    n = 3 if kind != "stale" else 2
    for k in range(n):
        age_h = (4 + 24 * k) if kind != "stale" else (96 + 24 * k)
        latest = k == 0
        complete = not (latest and kind == "gaps")
        ok = None if (latest and kind == "checking") else True
        comps = [{"name": it["name"][:60], "adapter": "files", "bytes": size, "complete": complete, "checks": 4, "checksPassed": 4 if complete else 3,
                  "completeness": {"checks": [{"name": "Indexes copied", "ok": True, "detail": "all"}] + ([] if complete else [{"name": "Hot buckets", "ok": False, "detail": "2 hot buckets were rolling; copied on the next run"}])}}]
        out.append(
            "INSERT INTO recovery_packages (id, server_id, server_name, store_id, name, state, bytes, files, index, index_sha256, components, created_at, integrity_at, integrity_ok, integrity_detail, repo_id, data_added, duration_seconds, backup_type, target_key) "
            f"VALUES (gen_random_uuid(), {q(sid)}, {q(sname)}, {store}, {q(f'opsx-recovery-fixture-{i}-{k}')}, 'complete', {size}, {1200 + i * 11}, '{{}}', 'fixture', {q(json.dumps(comps))}::jsonb, "
            f"now() - interval '{age_h} hours', now() - interval '{max(age_h - 1, 0)} hours', {('NULL' if ok is None else 'true')}, {q('every file read back intact' if ok else None)}, {q(repo)}, {int(size * 0.04)}, {120 + i * 45}, 'complete', {q(it['key'])});"
        )
    if kind in ("failed", "saving"):
        state = "failed" if kind == "failed" else "running"
        progress = None if kind == "failed" else json.dumps({"stage": "Uploading to S3", "component": it["name"][:40], "bytesIn": int(size * 0.42), "bytesTotal": size, "rate": 48_000_000})
        err = "restic: unable to open repository at s3:opsx-backups-fixture-eun1: Access Denied (the writer role lost s3:PutObject)" if kind == "failed" else None
        out.append(
            "INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, state, progress, error, requested_by, requested_at, decided_by, decided_at, started_at, finished_at, target_key) "
            f"VALUES ('export', {q(sid)}, {q(sname)}, {store}, {q(json.dumps({'apps': [it['key']]}))}::jsonb, '{{}}', 'low', {q('Back up now: ' + it['name'][:80])}, {q(state)}, {q(progress)}::jsonb, {q(err)}, {user}, "
            f"now() - interval '50 minutes', {user}, now() - interval '50 minutes', now() - interval '48 minutes', {('now() - interval ' + q('40 minutes')) if kind == 'failed' else 'NULL'}, {q(it['key'])});"
        )
out.append("COMMIT;")
print("\n".join(out))
