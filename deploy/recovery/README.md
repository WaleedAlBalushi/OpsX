# Recovery agent

`opsx-recover` discovers what a server holds and backs it up straight to S3. It accepts only plans signed by this OpsX and writes only to the bucket named in its settings.

| File | Does |
|---|---|
| `opsx-recover`, `recover.py` | The agent: `info`, `discover`, `inventory`, `prepare`, `start`, `status`, `cancel`, `cleanup`, `renew` |
| `install.sh` | Installs it, writes `/etc/opsx/recovery.conf` |
| `OpsX-RecoveryExport.ssm.json` | The SSM document |
| `opsx-restore`, `README-RESTORE.md` | For packages made before S3 backups. Newer ones are read with Restic |
| `test-recover.sh`, `test-s3.sh`, `test-opsx-flow.sh` | Refusals; against an S3 gateway; end to end through OpsX |

Guide: [recovery.md](../../docs/operations/recovery.md). How it works: [docs/recovery](../../docs/recovery/README.md).
