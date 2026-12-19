# D6–D8 · Workload mobility engine, Splunk adapter, OS compatibility matrix

Status: **proposal for approval.** Nothing here exists in old OpsX except an AWS-level portability assessment.
Vendor facts marked **(verify)** must be confirmed against the vendor documentation for the exact versions involved
before the step that relies on them is built. That check is part of the step's definition of done.

## D6 · Migration engine architecture

### 1. Principle

Success = **the application works on the destination**, proven by application-specific validation. Copying files
is one step among twelve. When OpsX cannot prove compatibility, it says *why* and proposes a supported alternative.
It never declares universal compatibility.

### 2. Execution channels into an OS

AWS APIs cannot see inside an OS. OpsX uses, in order of preference:

| Channel | Where | How | Trust |
|---|---|---|---|
| **SSM Run Command** | EC2 or hybrid-activated servers with the SSM agent | Signed OpsX capability documents; output to the artifact store | IAM role + instance profile; no inbound ports |
| **opsx-agent** (Go) | On-prem, other clouds, servers without SSM | Outbound mTLS to the agent gateway; pulls signed jobs | Per-agent certificate bound to tenant + host; enrolment token single-use |
| SSH / WinRM (fallback, read-only discovery only) | Legacy hosts | Allow-listed commands via the ported shell-free tokenizer | Short-lived credentials from the vault |

**Capabilities, not commands.** The agent executes only *capabilities*: versioned, signed bundles (for example
`splunk.discover@1`, `fs.snapshot_dir@1`, `service.stop@1`) with typed inputs. No arbitrary shell. Each capability
declares whether it is read-only or mutating; mutating capabilities require an approved operation ID in the job,
which the gateway verifies.

### 3. Adapter interface

```ts
interface WorkloadAdapter {
  id: "splunk-enterprise";              // one adapter per application
  versions: SemverRange;                // application versions this adapter supports
  detect(host: HostFacts): Promise<Detection | null>;
  discover(ctx: Ctx): Promise<AppInventory>;            // version, apps, configs, data dirs, services, ports, deps
  assess(src: AppInventory, target: TargetFacts): CompatReport;   // pure; blockers, warnings, transforms
  plan(src, target, opts): MigrationPlan;               // ordered steps, each with verify + rollback
  backup(ctx, plan): Promise<RecoveryPointRef>;         // application-consistent
  package(ctx, rp): Promise<ManifestRef>;               // manifest + artifacts (no plaintext secrets)
  prepare(ctx, target, plan): Promise<void>;            // install dependencies, users, dirs, firewall
  restore(ctx, manifest, target): Promise<void>;        // install compatible release, restore, transform
  validate(ctx, target, criteria): Promise<ValidationReport>;   // Verified | Partially verified | Failed
  cutover(ctx, plan): Promise<void>;                     // workload-specific (forwarder repointing, DNS)
  rollback(ctx, plan): Promise<void>;
}
```

The engine provides the rest for every adapter: host fact collection (OS, arch, kernel, init system, disks, users,
ports, firewall, scheduled tasks, certificates by reference), transfer, encryption, checksums, Temporal workflow,
approvals, evidence and UI.

### 4. Pipeline

```mermaid
flowchart LR
  D[Discover source] --> A[Assess compatibility]
  A -->|blockers| X[Explain + alternatives]
  A --> P[Plan] --> AP{{Approve plan}}
  AP --> RP[Pre-migration recovery point]
  RP --> PK[Package + manifest]
  PK --> TR[Encrypted, resumable transfer]
  TR --> PR[Prepare target]
  PR --> RS[Restore / rebuild + transform]
  RS --> V[Validate]
  V -->|Failed| RB[Rollback / fix-forward]
  V -->|Verified| CA{{Approve cutover}}
  CA --> FS[Final sync] --> CO[Cutover] --> VV[Verify in production]
  VV --> RW[Rollback window: source preserved]
  RW --> C[Close with evidence pack]
```

Gates (`{{ }}`) are human approvals with MFA re-check. Validation **Partially verified** cannot pass the cutover gate
without an explicit, recorded risk acceptance by an approver who is not the requester.

### 5. Migration manifest (versioned, signed)

```jsonc
{
  "schema": "opsx.manifest/v1",
  "id": "mf_…", "tenantId": "…", "createdAt": "…", "createdBy": "workflow:mig_…",
  "application": { "adapter": "splunk-enterprise", "version": "9.x.y", "build": "…", "role": "standalone-indexer" },
  "source": { "os": "amzn", "osVersion": "2023", "arch": "x86_64", "kernel": "6.1…", "init": "systemd", "host": "res_…" },
  "targetRequirements": { "os": ["ubuntu>=22.04"], "arch": "x86_64", "minDiskGiB": 600, "ports": [8000, 8089, 9997] },
  "inventory": [ { "path": "etc/apps/…", "kind": "config", "bytes": 1234, "sha256": "…", "artifact": "art_…", "chunk": 0 } ],
  "data": { "indexes": [ { "name": "main", "buckets": 412, "bytes": 0, "state": "warm+cold, hot rolled" } ] },
  "dependencies": [ { "kind": "package", "name": "…", "required": true } ],
  "secrets": [ { "ref": "vault://t/<tenant>/mig_…/splunk.secret", "purpose": "decrypt Splunk-encrypted config values", "transport": "separate, KEK-wrapped" } ],
  "consistency": { "method": "service stopped | hot buckets rolled", "capturedAt": "…", "sourceStateHash": "…" },
  "transforms": [ { "id": "paths.linux-to-linux", "files": ["…/inputs.conf"] } ],
  "restoreSteps": ["install", "restore-config", "restore-data", "transform", "permissions", "service", "start"],
  "verification": [ { "id": "service.running" }, { "id": "indexes.present", "expected": ["main", "…"] }, { "id": "search.historical", "spl": "…" } ],
  "rollback": { "sourcePreservedUntil": "…", "sourceSnapshot": "rp_…", "steps": ["…"] },
  "signature": { "kid": "…", "alg": "Ed25519", "sig": "…" }
}
```

Rules: no plaintext secrets, ever. Secrets travel through the key service as separately wrapped items referenced by
`ref`. Artifacts are chunked (64 MiB), each chunk with its SHA-256, encrypted with a per-migration data key. The
manifest signature covers the inventory and checksums, so tampering or corruption is detected before restore.

### 6. Failure and cancellation semantics

| Step | If it fails | If cancelled |
|---|---|---|
| Discover / assess / plan | Retry; no side effects | Clean stop |
| Recovery point | Retry; failure blocks the migration | Partial point marked incomplete |
| Package / transfer | Resume from last verified chunk | Artifacts kept until retention; marked incomplete |
| Prepare / restore (target only) | Retry idempotent steps; else tear down target (compensation) | Tear down target |
| Validate | Report evidence; no automatic retry of the restore | — |
| Cutover | Automatic return to the source path if verification fails within the window | Only through rollback |

**The source is never modified before cutover**, except for read-only discovery and, where the adapter requires it,
an approved, time-boxed stop for a consistent recovery point.

## D7 · Splunk Enterprise adapter specification

### 1. Scope (first release)

| In scope | Out of scope (first release; each listed in the compatibility report) |
|---|---|
| Standalone Splunk Enterprise (indexer + search head on one host) | Indexer clusters, search head clusters (need cluster-aware procedures) |
| Heavy forwarder | Splunk Cloud |
| Same Splunk version on source and target (upgrade as a separate, later step) | Version upgrade during migration |
| Linux → Linux, same CPU architecture | Linux ↔ Windows data migration (assessment only until proven, see D8) |

### 2. Discovery (read-only, capability `splunk.discover@1`)

| Item | How | Notes |
|---|---|---|
| Version, build, arch | `$SPLUNK_HOME/bin/splunk version`, `splunk.version` file | |
| Server role | `server.conf`, `distsearch.conf`, `outputs.conf`, REST `/services/server/info` | Detect cluster membership → out of scope |
| Apps | `etc/apps/*`, `app.conf`, REST `/services/apps/local` | Mark Splunkbase vs custom apps |
| Configs | `btool <conf> list --debug` for each conf type | Effective config with file of origin |
| Indexes | REST `/services/data/indexes` (paths, sizes, bucket counts, frozen settings) | `homePath`, `coldPath`, `thawedPath`, volumes |
| Inputs | `inputs.conf` effective; monitored paths existence on source | Paths become transform candidates |
| Forwarders | REST `/services/deployment/server/clients`, receiving port, recent `tcpin_connections` | Needed for cutover planning |
| Users / auth | `etc/passwd` presence, `authentication.conf` (LDAP/SAML) **by reference only** | Never read password hashes into OpsX |
| Certificates | `server.conf`/`web.conf`/`inputs.conf` SSL settings → file paths, subject, expiry | Private keys never leave the host except inside the encrypted package |
| Licence | REST `/services/licenser/*` | Licence files are tenant secrets |
| Service | systemd unit / init script / boot-start user | |
| Data integrity setting | `enableDataIntegrityControl` per index | Determines integrity check method |
| Disk / growth | Index sizes, free space, ingest rate (last 7 days) | Sizing for target |

### 3. Compatibility rules (assessment, pure function)

Blockers: different CPU architecture; target OS/version not on Splunk's supported list for that Splunk version
**(verify)**; insufficient disk (data × 1.2 + 20 GiB); cluster role; ports unavailable on target; missing licence
for the target host where licence is host-bound. Warnings: monitored input paths absent on target; apps with
compiled binaries; scripted inputs depending on OS tools; certificates with host-specific SANs; custom `SPLUNK_DB`.

### 4. Backup and consistency (vendor-supported method, (verify) per version)

1. Pre-checks: free space, service health, no running long searches flagged as critical.
2. **Configuration**: archive `$SPLUNK_HOME/etc` (consistent while running for most files; final copy taken stopped).
3. **Index data**: roll hot buckets to warm (REST `roll-hot-buckets` per index) and copy warm/cold buckets while
   running (**phase 1, bulk**). Final sync with **Splunk stopped** copies only the buckets changed since
   (**phase 2, short downtime**). OpsX never copies hot buckets of a running indexer.
4. Integrity: per-bucket SHA-256 in the manifest; where data integrity control is enabled, Splunk's own
   `check-integrity` on the target **(verify)**.
5. `splunk.secret`: required to decrypt Splunk-encrypted values in `.conf` files. Transported as a **separate
   wrapped secret** (manifest `secrets[]`), restored with mode 0400, owner = Splunk user. Never in the archive.

### 5. Restore and rebuild (target)

1. Create Splunk service user/group; directories with correct ownership.
2. Install **the same Splunk version and build** from a checksum-verified installer (`.tgz` or `.deb`) stored in the
   tenant's artifact store.
3. Restore `etc/` and `splunk.secret`; apply transforms (paths, hostnames in `server.conf` `serverName`,
   `inputs.conf` `host`, certificate paths); show each transform as a diff in the plan.
4. Restore buckets to their configured paths; verify checksums.
5. Recreate the service (`splunk enable boot-start -systemd-managed 1 -user <user>` **(verify flags per version)**).
6. Start; wait for `splunkd` health.

### 6. Validation (`ValidationReport`)

| Check | Method | Pass rule |
|---|---|---|
| Service running and healthy | systemd state; REST `/services/server/health/splunkd` | green or yellow with explained reason |
| Indexes present | REST `/services/data/indexes` | every index in manifest present, same paths class |
| Historical data readable | `\| tstats count where index=<idx> by _time span=1d` over the source's range, compared with counts captured at backup | per-index totals match (tolerance 0 for frozen ranges) |
| Saved searches | REST `/services/saved/searches` count and names; dispatch 3 sampled searches | all present; sampled ones run without error |
| Dashboards | REST `/servicesNS/-/-/data/ui/views` | all present; render check of sampled views |
| Inputs functional | test event to a monitored path / HEC token in a validation index | received within 60 s |
| Forwarder connectivity | receiving port listening; `tcpin_connections` after cutover | expected forwarders connected |
| Authentication | login with a validation account (created and deleted by OpsX), LDAP/SAML bind test where configured | success |
| Errors | `index=_internal log_level=ERROR` since start, grouped (old splunkd patterns module) | no new error patterns vs source baseline |
| Licence | licenser REST | valid, not in violation |

Result: **Verified** (all pass), **Partially verified** (non-critical failures, each listed), **Failed** (any
critical failure: service, indexes, historical data, auth). "Process started" alone is never Verified.

### 7. Cutover (no split-brain, no duplicate ingestion)

1. Freeze configuration changes on the source (announced window).
2. Forwarders: `useACK=true` is confirmed **before** cutover so events buffer during the window **(verify)**.
3. Stop source Splunk → final bucket sync → start target → validation (subset) → repoint forwarders (deployment
   server `outputs.conf` or DNS record swap, chosen in the plan).
4. Source stays **stopped, not deleted**, with its pre-migration recovery point, for the agreed rollback window.
5. Rollback = repoint forwarders back, start source. Data indexed on the target during the window is listed in the
   rollback report (it is not automatically merged back).

## D8 · Operating-system compatibility matrix (Splunk adapter)

States: **Supported** (built and proven on the lab) · **Planned** (in roadmap, not yet proven) · **Assessment
only** (OpsX explains, does not execute) · **Not supported** (with reason). Today, every row is *planned* or worse;
the matrix is updated only from recorded lab evidence.

| Source → Target | Same arch | Status target | Phase | Notes |
|---|---|---|---|---|
| Amazon Linux 2023 → Ubuntu 22.04/24.04 | x86_64 | **Planned → Supported** | 5 | First proof path (brief §12.3) |
| Amazon Linux 2 → Ubuntu 22.04/24.04 | x86_64 | Planned | 5 | AL2 end of support: confirm dates **(verify)** |
| RHEL/Rocky 8–9 ↔ Ubuntu 22.04/24.04 | x86_64 | Planned | 8 | |
| Any Linux → same Linux (rehost to new server / on-prem) | x86_64 | Planned | 5 | Simplest case; used for restore drills |
| Linux x86_64 → Linux arm64 (Graviton) | different | Assessment only | 8 | Requires Splunk support for the arm64 target version **(verify)**; bucket portability across arch must be proven |
| Linux → Windows Server 2019/2022 | x86_64 | **Assessment only** | 8 | Config transforms are large (paths, services, scripted inputs); bucket portability across OS must be proven in lab before any execution |
| Windows Server → Linux | x86_64 | Assessment only | 8 | Same; WinEventLog inputs cannot run on Linux: forwarders must collect them |
| AWS EC2 → on-prem (Linux) | x86_64 | Planned | 5 | Same as rehost; transfer via agent |
| On-prem → AWS EC2 | x86_64 | Planned | 5 | |
| AWS → Azure VM | x86_64 | Planned (rehost) | 8 | Needs Azure environment connector |
| Indexer / search-head clusters | — | Not supported (first release) | 8+ | Cluster procedures differ |
| Splunk version upgrade during migration | — | Not supported | — | Upgrade separately, before or after |

Windows Server is treated as the OS; PowerShell is only the automation interface the agent uses on it.
