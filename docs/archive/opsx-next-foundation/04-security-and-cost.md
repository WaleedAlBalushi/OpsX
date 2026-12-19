# D9–D10 · Security and permissions model, AWS API usage and cost model

## D9 · Security and permissions model

### 1. OpsX roles (bindings are org-wide or per tenant)

| Role | Can | Cannot |
|---|---|---|
| Viewer | Read everything in scope, export evidence | Preview or request changes |
| Engineer | Preview, request operations, start backups/restore tests in non-production, run read-only playbooks | Approve anything |
| Approver (SOC Lead) | Approve/reject requests in scope | Approve own requests, or approve twice for one operation |
| Security Admin | Manage operation policies, connection tiers, IAM-class approvals | Execute operations alone |
| Tenant Admin | Manage the tenant's environments, connections and user bindings | Grant roles above their own, or cross tenants |
| Platform Admin | Org settings, users, kill switch, key rotation | Approve or execute changes **unless also bound as Approver/Engineer** (admin ≠ operator) |
| Break-glass | Sealed, dual-control account for OpsX outage recovery | Daily use (every use alerts all admins) |

Default deny. Authorization = role binding ∧ tenant scope ∧ connection tier exists ∧ policy rule
(action, resource type, account, Region, environment, risk).

### 2. Approval matrix (separate from authorization)

| Risk \ environment | non-production | production / unknown |
|---|---|---|
| low (tag, snapshot, create image) | 0 | 0 |
| medium (start/stop/reboot, resize) | 0 | **1** |
| high (security-group change, volume detach, restore over existing) | 1 | 2 |
| critical (delete, IAM, open to 0.0.0.0/0, disable logging, DR failover, production cutover) | 2 | 2 + Security Admin |

- Environment comes from an approved tag rule; **no tag = production** (safe default). This closes gap G3 in D1.
- Critical approvals: MFA re-check at approval time, typing the resource name, preview re-run immediately before
  execution, approvals expire after 24 h.
- Requester ≠ approver, enforced in the database (check constraint + RLS), not only in the UI.

### 3. AWS identities per customer account

| Role | Used by | Policy | Default |
|---|---|---|---|
| `OpsX-ReadOnly` | worker-discovery | Generated least privilege (Describe/List/Get metadata; no data reads: no `s3:GetObject`, `secretsmanager:GetSecretValue`, `kms:Decrypt`, `logs:GetLogEvents`) | On |
| `OpsX-Billing` | worker-discovery (cost) | `ce:*Get*`, `budgets:View*` in the payer account | Optional |
| `OpsX-Operator-T1` routine | worker-operations | start/stop/reboot/tags/snapshot/image | Off until an admin creates it |
| `OpsX-Operator-T2` modify | worker-operations | resize, volumes, SG rules | Off |
| `OpsX-Operator-T3` build | worker-operations / mobility | create/restore/delete, CloudFormation | Off |
| `OpsX-Backup` | worker-mobility | snapshots, copies, AWS Backup jobs, KMS grant for OpsX keys only | Off |
| `OpsX-IAM` | worker-operations | IAM changes | **Not offered by default** |

All roles: trust only the OpsX control-plane principal, require `sts:ExternalId` (per tenant, random), session name
`opsx-<op|mig|bk>-<id>` for CloudTrail correlation, max session 1 h.

**OpsX never weakens its own controls.** Every operator role carries an explicit Deny on
`iam:*` for `arn:aws:iam::*:role/OpsX-*` and `arn:aws:iam::*:policy/OpsX-*`, plus Deny on
`cloudtrail:StopLogging|DeleteTrail|UpdateTrail`. In OpsX, the policy engine rejects any operation whose target is
an OpsX control role or an OpsX connection, whatever the policy rules say, and the API refuses a policy change that
would allow it. Changes to OpsX's own roles are done by the customer's administrators outside OpsX; OpsX shows the
required JSON and verifies the result.

### 4. Agent security

- Enrolment: single-use, tenant-bound token (15 min) → agent generates key pair → gateway issues a short-lived
  client certificate (7 days, auto-renew) bound to `(tenant, host id)`.
- Outbound only (443 to the gateway); no listening port on the server.
- Jobs are signed by the control plane (Ed25519); the agent verifies the signature, the capability's own signature
  and, for mutating capabilities, an approved operation ID. Unknown capability = refused.
- Runs as a dedicated service account; privilege elevation per capability (sudo rules / Windows service rights
  generated from the capability list), not blanket root/SYSTEM.
- Agent binaries and capability bundles are signed and reproducible; the agent refuses unsigned updates.
- Revocation: certificate revoked in the gateway takes effect on the next request.

### 5. Data protection

| Data | At rest | In transit |
|---|---|---|
| Database | Disk encryption + sealed secret columns (`v2:<kid>:…` AES-256-GCM, per-tenant data keys) | TLS |
| Artifacts (backups, packages) | Per-artifact data key, wrapped by tenant key in KMS/Vault; S3 SSE-KMS as second layer; Object Lock (governance) optional per tenant | TLS 1.2+; agent mTLS |
| Secrets in migration | Never in archives; separately wrapped items referenced by manifest | Same |
| Audit/evidence | Append-only table + per-tenant hash chain; hourly chain head to an Object Lock bucket | — |

Logging rule: secrets, tokens, request bodies of credential endpoints and agent job payloads marked `sensitive` are
never logged. A CI test greps structured logs from the integration suite for known test secrets.

### 6. Threat model (top items)

| Threat | Control |
|---|---|
| Cross-tenant data access by a bug | RLS + 404-on-foreign-ID + cross-tenant CI suite |
| Compromised engineer account | MFA, approvals by another person, production default, kill switch, session binding |
| Compromised control plane | Change roles off by default, tiered, short sessions; external ID per tenant; agent only runs signed capabilities |
| Malicious or corrupted package | Signed manifest + per-chunk SHA-256 verified before restore |
| Command injection | No shell: capability inputs are typed; legacy commands use the ported shell-free tokenizer |
| OpsX escalating itself | Explicit IAM Deny on OpsX-* + policy-engine hard block |
| Audit tampering | Hash chain + external Object Lock anchor + `opsxctl evidence verify` |

## D10 · AWS API usage and cost model

### 1. The previous audit, re-checked

Source: cost audit in the previous engineering session (code-level, 2026-11-19). Its conclusion: **about $8–25 per
account per month** direct, plus indirect CloudTrail-driven costs. I re-derived the call counts independently:

| Audit assumption | Re-check | Verdict |
|---|---|---|
| `GetMetricData` ≈ $0.35 per instance-month (4 metrics × every 5 min) | 4 × 12 × 24 × 30 = 34,560 metrics × $0.01/1,000 = $0.346. GetMetricData is outside the CloudWatch API free tier **(verify current pricing page)** | **Confirmed** |
| Cost Explorer $4.20–6.00 / month | 14 requests/day × 30 × $0.01 = $4.20; cap 20/day = $6.00 | **Confirmed** |
| ~1.8 M CloudTrail management events / month at all-Region default | Per empty Region: alarms 8,640 + LookupEvents 8,640 + ~20 collectors ≈ 80 k ⇒ ≈ 97 k; × 16 empty Regions ≈ 1.55 M; + active Region ≈ 115 k + AssumeRole ≈ 50 k ⇒ ≈ 1.75 M | **Confirmed in order of magnitude**; 92 % of it comes from **empty Regions** |
| Second trail copy ≈ $37 / month | 1.8 M × $2.00/100 k = $36 | **Conditional**: only if the customer has an extra trail that logs *read* management events. Write-only trails are unaffected |
| GuardDuty ≈ $7 / month | GuardDuty analyses management events independently of trail settings; ≈ $4/M events at tier 1 **(verify per Region)** | **Confirmed as order of magnitude** |
| AWS Health fails every 15 min without Business support | Health API requires a Business/Enterprise support plan | **Confirmed**: wasteful; fix below |
| Data transfer figures | Response sizes not measured | **Unverified** (LOW): must be measured by the ledger |

### 2. Design changes in OpsX Next

| # | Change | Effect |
|---|---|---|
| C1 | STS credentials cached per `(tenant, account, role)` for 55 min, shared across Regions | AssumeRole events ≈ 50 k → ≈ 800 / month |
| C2 | **Region activity classes**: *active* (has modelled resources or recent writes), *quiet*, *empty*. Empty Regions: collectors every 12 h, CloudTrail poll every 30 min, alarms only if alarms exist | Removes most of the 1.55 M empty-Region events |
| C3 | Adaptive collector intervals: shorten after a CloudTrail write or an open issue; lengthen when nothing changed for N cycles (bounded 15 min – 6 h) | Fewer reads in stable accounts |
| C4 | Metrics every 15 min requesting the last 3 five-minute points (same metric count per request); 5 min only for resources with an open issue or tagged critical; status checks (free) stay at 5 min | GetMetricData ÷ 3 |
| C5 | Prefer customer CloudWatch alarm *state* over pulling raw metrics when alarms exist | Fewer metrics requested |
| C6 | Cost Explorer: 1 scheduled refresh/day (+ manual, counted); hard cap stays configurable | ≈ $2.10 / month |
| C7 | Denied / not-subscribed APIs back off 24 h → 7 days, re-probe on policy change or doctor run | Health and denied calls stop repeating |
| C8 | **API call ledger**: every call recorded `(tenant, account, region, service, operation, pages, est_cost)`, daily budgets per account, UI shows calls, estimated $ and estimated CloudTrail events | Measured, not guessed |
| C9 | Optional push feed (customer-approved EventBridge → SQS) replaces CloudTrail polling | Near-real-time, fewer reads; creates customer resources ⇒ explicit approval |

### 3. Estimates after the changes (labelled estimates; Phase 2 must measure them)

| Scenario | Old direct | New direct (est.) | Old CloudTrail events | New events (est.) |
|---|---|---|---|---|
| 1 Region, 10 instances, billing connected | $8–10 | ≈ $3.25 (metrics $1.15 + CE $2.10) | ~0.17 M | ~40 k |
| All 17 Regions, 1 active, 50 instances, billing | $22–24 | ≈ $7.90 (metrics $5.75 + CE $2.10) | ~1.8 M | ~110 k |

Indirect, for a customer with GuardDuty in the second scenario: ≈ $7 → ≈ $0.45 / month (estimate).

**Target (Phase 2 acceptance):** measured direct cost ≤ $5 per account-month at 10 instances / 1 Region, and
≤ 150 k OpsX-generated management events per account-month at default scope, with no loss of the monitoring
guarantees in D11 (status every 5 min, changes visible ≤ 15 min in active Regions, ≤ 35 min in empty ones).

### 4. Cost categories shown separately in the UI

1. **Direct API charges** (GetMetricData, Cost Explorer, KMS, S3 requests): from the ledger.
2. **Indirect logging charges** (trail copies, CloudTrail Lake, GuardDuty, SIEM ingest): estimated from the event
   count and the services the account has enabled; always labelled estimate.
3. **Data transfer** (cross-Region, NAT, agent transfers, backup copies): measured where possible, else estimated.
4. **Resources OpsX creates** (snapshots, AMIs, copies, test instances, restore drills): previewed before each
   operation and attributed afterwards by tag `opsx:operation`.
