# 2026-11-23 · Phase 4a: the backup engine

Status: **built and checked on a throwaway stack** (a labelled fixture recovery point made from files inside the
container; no customer server or AWS account touched). Taking a backup *from a server* is 4b (SSM channel).

## Built

| Area | Delivered |
|---|---|
| `packages/backup` | 64 MiB chunks; AES-256-GCM with a per-recovery-point data key wrapped by the OpsX keyring; each chunk's position bound into its encryption (swapped chunks fail); SHA-256 of plain and stored bytes; manifest `opsx.manifest/v1` signed with the organization's Ed25519 key; verification that names the file and chunk for a missing, changed or corrupted chunk and catches a tampered or foreign-signed manifest; copy to another store, then checked there; a built-in tar writer (ustar + pax for long paths) |
| Stores | Interface with a local-disk driver (atomic writes, keys can't escape the root) and an S3 driver (written, **not yet tested against a real bucket**) |
| Schema `0007_backup` | Signing keys (private key sealed), destinations (folder / S3), workloads, recovery points (**backed up, integrity checked, restore-tested and verified kept separate**), copies; RLS forced |
| `worker-mobility` (queue `opsx-mobility`) | The only container with the artifact store and the exports folder. Integrity check (every chunk decrypted and hashed) and copy-then-check, both recorded as evidence |
| API `/backup` | Overview, recovery point detail, integrity check, copy to a destination, **download as .tar** (signature checked first, every chunk checked while streaming; a bad chunk aborts the download; recorded), destinations and workloads (Tenant Admin), "back up now" refused honestly until 4b |
| Backup & Recovery page | KPIs (backed up / integrity checked / restore-tested / copies verified), recovery points, destinations (folder on the OpsX host or S3 bucket), workloads; a recovery point's four states, files, integrity problems, copies, manifest evidence, *Check integrity*, *Copy*, *Download .tar* |

Owner direction implemented: backups can be **downloaded** and **sent where you choose**. A folder destination is a
folder under the exports volume, which can be bound to any host folder with `OPSX_EXPORT_DIR` in `deploy/.env`.

## Verified

Unit 126/126 (7 new), integration 75/75 (8 new: record, integrity, a corrupted chunk named, copy checked at the
destination, tenant isolation; API: who may download, the `.tar` extracted by the system's `tar` to identical files,
a corrupted chunk aborts the download, destinations, honest refusals), smoke 32/32, browser on the throwaway stack:
integrity check and copy ran for real through Temporal on `worker-mobility`, the download returned a valid `.tar`,
no overflow at phone width.

## Next

- 4b: SSM channel and Splunk discover/backup (needs the AWS connection in OpsX Next: see the note below).
- 4c: restore rehearsal on an isolated instance → **Verified**.
- 4d: Go agent for on-prem servers.

**Note:** OpsX Next itself isn't connected to AWS yet (no organization set up on the dev stack, no AWS sign-in on this
host). The connection that exists is in the old OpsX platform and doesn't carry over.
