# Integration audit and secure transition (Gate 0 revision, 2026-11-23)

Owner direction: reuse the proven integration logic, use real responses only, and **don't assume credentials or
connections transfer between branches.** This file records what connects today (read from `main`'s code and dated
lab notes, not from the live server, which was not touched) and how each connection reaches the unified platform.

Confidence: **HIGH** = read in code; **MEDIUM** = from dated lab notes; **UNKNOWN** = needs the owner.

## 1. What `main` connects to today

| Connection kind (`connection_kind`) | How it authenticates | Where the secret lives | Lab state | Confidence |
|---|---|---|---|---|
| `splunk` | REST on 8089, **Splunk authentication token** (bearer), never a password. Doctor: DNS → network → TLS → token → identity and roles → "can this account change Splunk?" (warns on write capabilities) | Token sealed in `secrets` (AES-256-GCM, `OPSX_MASTER_KEY` from `deploy/.env`); certificate **pinned by SHA-256 fingerprint** (`connections.tls_fingerprint`); the token is not sent until the certificate is trusted | Splunk 01 (Aster Finance) and Splunk 02 (central monitor) connected; user `opsx_reader`, roles `opsx_license_reader` + `user` (27 Oct note) | HIGH code / MEDIUM lab |
| `aws` (read) | `auth_mode = default_chain`: the **EC2 instance role** of the OpsX server (IMDSv2, hop limit 2 for containers); or `assume_role` with role ARN + external ID | Nothing stored for `default_chain`; ARN and external ID sealed for `assume_role` | One lab account, Region eu-north-1, `default_chain`; policy `deploy/aws/OpsX-EC2-Role-policy.json` | HIGH / MEDIUM |
| `aws_billing` | Same identity; Cost Explorer capped at 20 requests a day | — | Live cost seen 18 Nov | HIGH / MEDIUM |
| `aws_change` (routine tier) | Separate role `OpsX-Operator-Routine`, assumed only by the `operator` process, session `opsx-op-<n>` | Role ARN + external ID sealed | Operation `opsx-op-2` matched in CloudTrail (18 Nov) | HIGH / MEDIUM |
| `aws_ssm`, `ssh` | SSM `SendCommand` with an allow-listed document; SSH with a private key and host check | Private key sealed | **UNKNOWN** whether configured on the server | HIGH / UNKNOWN |
| `slack` | Incoming webhook (only `https://hooks.slack.com/…` accepted) | Webhook URL sealed | **UNKNOWN** | HIGH / UNKNOWN |
| `email`, personal mailboxes | SMTP / OAuth apps per user | Sealed | **UNKNOWN** | HIGH / UNKNOWN |
| `http` (API integrations) | Per package | Sealed | **UNKNOWN** | HIGH / UNKNOWN |

Other secrets: Ed25519 key for delivery proofs, derived from `OPSX_MASTER_KEY` with HKDF (never stored).

## 2. What `opsx-next` has

| | State |
|---|---|
| AWS read | Base identity (SDK default chain: SSO profile or instance role) → `sts:AssumeRole` into **`OpsX-ReadOnly`** with a per-connection external ID. No direct `default_chain` mode. Ledger and budgets per account. Never reached AWS |
| AWS change | `OpsX-Operator-Routine` / `OpsX-Operator-Modify` roles from templates, session `opsx-op-<n>` |
| Splunk | Not built |
| Secrets | Keyring with key IDs (`seal` / `open`), rotation; separate key per deployment |
| Ports, project | Compose project `opsx-next`: web 5280, DB 5441, Temporal UI 8233. `main`: web 5180, DB 5440. No clash (MEDIUM: defaults only) |

## 3. Transition rules

1. **Nothing is copied from `main`'s database secrets or `.env`.** No master key, ciphertext or token moves between
   systems. Each system gets its own credentials so either can be revoked without touching the other.
2. **`main` stays unchanged and live** until the unified platform passes the same journeys on the same lab.
3. **Read-only first.** The unified platform connects to the lab read-only; its first write (Gate 4) is on a throwaway
   lab resource, approved through the operation engine.
4. A provider is shown as **Connected** only after its doctor passes in the unified platform. Until then the page says
   "Connected in OpsX (current) · not yet in OpsX Next" with the step that's missing.
5. Every connection records, as evidence: who added it, the doctor result, the identity AWS or Splunk reported, and
   the certificate fingerprint.

## 4. Per connection: how it moves

| Connection | Steps (owner does the ones marked *owner*) | AWS / Splunk change needed? |
|---|---|---|
| Splunk 01, Splunk 02 | 1. *Owner* creates a **new token** for `opsx_reader` (or a new reader user with the same two roles) named for OpsX Next. 2. Add the connection in OpsX Next; doctor shows the certificate fingerprint; *owner* pins it after comparing with Splunk's own certificate. 3. Doctor confirms identity, roles, no write capability. 4. Discovery runs, but the **approved baseline is imported** from `main` (step 5), not re-learned | A new token only (Splunk, not AWS) |
| Baselines, agreements, allowances, tag rules, customers | 5. One-off **read-only export** from `main` (SQL `COPY … TO` of named tables, run by the *owner* on the server) → import tool maps them into the tenant model, recorded as evidence with the export's SHA-256 | None |
| AWS read (lab account) | Option A (recommended for the lab): port `main`'s **`default_chain` mode** so OpsX Next reads with the same instance role. Zero AWS change. Option B (for customer accounts): deploy `OpsX-ReadOnly` with an external ID; the instance role needs `sts:AssumeRole` on it | A: none · B: IAM change (owner) |
| AWS cost | Both systems share Cost Explorer's 20-requests-a-day cap: OpsX Next stays **off Cost Explorer** while `main` is live, and shows "Not collected: `main` holds the daily budget" | None |
| AWS change (operations) | **Name clash:** both use the role name `OpsX-Operator-Routine` and session `opsx-op-<n>` in the same account. OpsX Next must use `OpsXNext-Operator-Routine` / `-Modify` and session `opsxn-op-<n>` while both run, so CloudTrail matching stays unambiguous and `main`'s role is never overwritten | New roles at Gate 4 (owner approval) |
| SSM / SSH, Slack, email, HTTP | Re-added by the *owner* with new keys or webhooks when their gate ports the feature | Per feature |
| Activity and evidence history | `main`'s chain stays verifiable in `main`. OpsX Next starts its chain with a **genesis event** recording `main`'s chain head hash and export hash. History is linked, never rewritten | None |

## 5. Load on the lab while both run

| Risk | Mitigation |
|---|---|
| Two systems run the same Splunk searches every 5 min on Splunk 01 (already shows IOWait warnings) | OpsX Next reads at 15 min with concurrency 1 during validation; both show their search cost |
| Two collectors call AWS APIs | OpsX Next's ledger caps calls; adaptive polling; Cost Explorer off (above) |
| Server memory: OpsX Next adds Temporal + 5 workers | **UNKNOWN**: the server's instance size. Check `free -h` before starting (owner) |

## 6. What the owner needs to confirm

1. Which of `slack`, `email`, `aws_ssm`, `ssh`, `http` are configured on the server today (a list of connection names
   and kinds is enough; no secrets).
2. Option A (instance role, no AWS change) for the lab account.
3. New Splunk token(s) for OpsX Next, issued by you.
4. The operator role names for the parallel period.
5. The server's size (for running both stacks).
