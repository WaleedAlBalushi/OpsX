# OpsX BOTSv3 Lab: One-Command Start

**New command (from OpsX repository root):**

```bash
./scripts/lab/opsx-lab.sh
```

The command checks local prerequisites, starts the existing `opsx-splunk` Docker container if stopped, starts the OpsX API/database/worker and Vite dashboard, runs pipeline and assurance publishers in the background, and launches BOTSv3 replay after a normal, one-time interactive Splunk username/password prompt. It attempts to open `http://localhost:5173/simulation-lab` in your browser.

Credentials are sent to the detached replay process through an anonymous pipe. They are not written to disk or included in command-line arguments or environment variables. The original `~/splunk-lab/simulator/full_replay.py` is reused as-is.

## Everyday commands

```bash
./scripts/lab/opsx-lab.sh          # start the simulation (or reuse already-running processes)
./scripts/lab/opsx-lab.sh status   # view simulated customer queue state and service health
./scripts/lab/opsx-lab.sh logs     # view the latest replay, pipeline and assurance logs
./scripts/lab/opsx-lab.sh stop     # stop simulator processes; keep the OpsX platform online
```

To show a controlled transport backlog for Cedar Logistics:

```bash
./scripts/lab/opsx-lab.sh pause "Cedar Logistics"
./scripts/lab/opsx-lab.sh status
./scripts/lab/opsx-lab.sh resume "Cedar Logistics"
```

The pause/resume actions change the **simulated SQLite transport queue**, not a real customer VPN. Allow up to a couple of minutes for worker evaluation and ticket transitions. Verify the backlog is actually growing: an exhausted replay source may have no pending events.

## One-time prerequisites

- Docker/Compose, Node/npm, Python 3, curl and local OpsX dependencies.
- Existing `opsx-splunk` container configured with REST API bound to host localhost:8089 and BOTSv3 index loaded.
- `~/splunk-lab/simulator/{pipeline.py,replay.py,full_replay.py}` and `~/splunk-lab/secrets/hec-token` from the local lab.
- Database and frontend dependencies as described in `docs/deployment/DEPLOYMENT.md`.

**The GitHub repository alone does not install or generate the external Splunk lab.** The launcher prints actionable errors instead of pretending otherwise.

No tmux is needed; managed processes run as background sessions. Runtime files/logs are stored under `${XDG_RUNTIME_DIR:-/tmp}/opsx-$USER/simulation`, not inside the repository. The old managed tmux sessions are gracefully retired on the first new launch, but the SQLite database, pending queue, spool, and replay checkpoints are **not removed**. The process manager does not knowingly stop independently started processes.

`sim stop` stops only the simulator. It deliberately keeps the OpsX API, frontend and PostgreSQL running for investigation; use `./opsx.sh stop` separately when you want to stop the core platform. It does not erase the PostgreSQL volume or reset the replay checkpoint. If authentication to Splunk fails, use `./scripts/lab/opsx-lab.sh logs` and then run `./scripts/lab/opsx-lab.sh` again; credentials are not cached.

## Lab and security boundaries

This is **only for the isolated local BOTSv3 demo**. It does not certify Splunk indexing (HEC accepted vs indexed must be distinguished). The external Splunk lab code contains local TLS verification exceptions; never reuse it for production infrastructure. Do not commit HEC tokens, Splunk passwords, original BOTSv3 data files or local replay state.