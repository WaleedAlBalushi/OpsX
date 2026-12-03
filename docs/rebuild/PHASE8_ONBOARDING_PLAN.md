# Phase 8 — Universal onboarding and multi-cloud: implementation plan

Status: **approved 2 Dec 2026** ("work on it, make the best decisions"), and being built. Written against commit `f9758aa`.
**Changed while building (the ADRs win over this text):**
- **The whole Connect page:** the owner's clarification of 2 Dec 2026 replaced the "choose what to connect" wizard with one button
  and one command (ADR-0021). §4.2's separate adapters stay, internally.
- **D2/D3:** no release-signing key. The installers sit inside SSM documents whose content the AWS administrator fixes; OpsX can
  only start them (ADR-0018).
- **§4.3/§4.4:** no `draft`, `command_ready` or `expired` state, and no enrollment token: nothing calls OpsX back, so there is no
  credential to steal. The AWS script holds no secret.
- **§4.2:** `OpsX-Discover` wasn't split off; export words are still refused by the agent itself.
- **§6.5:** the API doesn't refuse to start over the old bypass variable. Compose no longer passes it, and `opsxctl doctor` says
  to delete the line.
- **D7:** no browser test tool added (a new dependency is the owner's call).
- **Built:** M0, M1 (customer scope: engine and customers page; other pages refuse limited users until declared), M2, M3, M4
  without *Adopt*, M5, M6, M7 first slice. **Not built:** M8 (outside AWS), the rest of M7, M9 (the lab).
Server paths are under `server/src/` unless written in full. Sizes are in working sessions and are rough (LOW confidence).

**Goal:** from OpsX, choose *Connect environment*, run one generated command in the target, and OpsX does the rest, asking
for help only when it truly needs it. First: AWS and Splunk Enterprise, fully automated. Then the SIEM and cloud interfaces
that later providers plug into.

---

## 1. Three facts that shape the design

1. **OpsX can't give itself permissions, and must not.** Creating IAM roles and SSM documents needs an administrator.
   So the AWS command runs in **AWS CloudShell, with your own sign-in**. Your authority creates the roles once; OpsX never
   holds an admin credential.
2. **OpsX usually can't be called back.** It's bound to `127.0.0.1` behind a tunnel (`deploy/docker-compose.yml`), and it
   has no public route a server could call. So progress returns in one of three ways:

   | Return path | Used for | Needs |
   |---|---|---|
   | **Poll** (default) | AWS accounts and SSM-managed servers: OpsX retries the new role until it works | Nothing inbound |
   | **Callback** | Servers outside AWS that can reach OpsX | The enrollment gateway (§6.4), off by default |
   | **Paste back** | Isolated servers | The command prints one encrypted line to paste into OpsX |

3. **Automating installs must not turn OpsX into a root shell.** Today a compromised OpsX can only send allow-listed words
   to servers. An "install over SSM" channel could break that. §6.2 is how it doesn't: servers accept only **release-signed**
   bundles, and the signing key never lives in OpsX.

## 2. Roadmap consolidation

One official roadmap, `docs/ROADMAP.md` §5, with one numbering. The older files stay as history, each with a first line
that says what replaced it. Nothing is deleted.

| Phase | Name | State |
|---|---|---|
| 1 | Navigation and base UI | Implemented; R19 recheck open |
| 2 | Splunk Control Center | Accepted on the lab (core) |
| 3 | Search Studio and macros | Implemented; acceptance open |
| 4 | Configuration and file explorers | Read-only on the lab; editing switched off |
| 5 | AWS workspace and cloud cost | Implemented; acceptance open |
| 6 | Recovery and export | P6.1 approved, P6.2 built, never run on the lab. **Paused** while 8 runs |
| 7 | Functionality, usability, investigation exports and redaction | Planned, after 8 |
| **8** | **Universal onboarding and integration** | **Now** |

**Where each older requirement goes** (the part that must not be lost):

| Source | Requirement | New home |
|---|---|---|
| `docs/rebuild/MASTER_PLAN.md` phases 0–4 | Journeys, shared domain, first SOC journey, AWS on the case | 1–5 (built), gaps listed in 7 |
| same, phase 5 | Sentinel, Azure, Splunk Cloud adapters | 8 (interfaces now, adapters later) |
| same, phase 6 | App-consistent backup, isolated restore, cross-Linux move | 6 |
| same, phase 7 | 20+ tenants, 1,000+ alarms, partial permissions, onboarding docs | 7; onboarding part → 8 |
| `docs/rebuild/PHASES_2_5.md` | Phases 2–6 scope and shared systems | 2–6; its "Phase 6 postponed" text is out of date |
| `docs/planning/OPSX_INVESTIGATION_UX_REDESIGN_BACKLOG.md` | Triage queue, situation workspace, acceptance criteria | 7 |
| `docs/rebuild/FEATURE_PARITY.md` 2.14 | Case export (printable proof) | 7, with redaction |
| `opsx-next` branch, phases 4–5, 7 | Go agent, cross-OS migration, drills with RPO/RTO | 6 (as requirements; that code isn't merged) |
| same, phase 8 | Windows agent, Azure connector, penetration and load tests | 8-later for connectors; tests → 7 |
| `OPEN_ISSUES.md` R21 | Set-up takes too many steps | 8 |
| `OPEN_ISSUES.md` R26 | No second factor | 7, before real customers |
| `docs/CLOUD_OPERATIONS_PLAN.md`, `REDESIGN_PLAN.md`, `AWS_ACCOUNT_INTELLIGENCE_PLAN.md` | Open items | Listed in the new roadmap's backlog, each with its source |

## 3. What we reuse

| Existing part | File | Role in Phase 8 |
|---|---|---|
| Operations engine: policy, approval, run, verify, audit | `operations/{policy,run,store}.ts`, `operator.ts` | Authorizes sensitive enrollments; `operator` hosts the runner |
| SSH and SSM adapters, host-key pinning | `execution/adapters.ts:84`, `:269`, `execution/run.ts` | Every step that touches a server |
| SSM document recognition | `execution/ssm-documents.ts` | Verifies created documents, word for word |
| Installers and their generated commands | `deploy/{splunk-control,server-files,recovery}/install.sh`, `operations/splunkctl-install.ts`, `server-files/install.ts`, `recovery/install.ts` | Called by the new orchestrator, not rewritten |
| Server discovery | `deploy/recovery/recover.py` (`discover`) | The Discover and Identify steps |
| Connection Doctor | `setup/doctor.ts:98`, `connectors/splunk.ts:143`, `aws/doctor.ts:94` | The Verify step |
| Splunk discovery and baseline proposals | `assurance/discovery.ts:124`, `:1018` | The Monitor step |
| Generated IAM policies | `aws/policy.ts:29`, `aws/billing.ts:849`, `operations/catalog.ts:382`, `:408` | Content of the CloudFormation template |
| Secrets, signing, audit | `security/secretbox.ts`, `security/proof-signing.ts`, `audit.ts` | Tokens, keys, history |
| Customer selector | `web/src/scope.tsx`, `web/src/scope-url.ts` | The model for the cloud and account selectors |

## 4. The onboarding engine

### 4.1 What the user does

```
Connect environment
  1. What?      AWS account · Linux server · Splunk Enterprise          (others listed as "not available yet")
  2. Who?       customer, environment (production / staging / test / lab)
  3. Allow      tick capabilities. Read-only ones are ticked; sensitive ones are not.
  4. Run        one command, with a copy button, its expiry and what it will change
  5. Watch      live pipeline; "Needs you" cards with the exact command
```

**Choices come before the command.** The command then carries an authorized plan, so it works even where the target can't
talk back.

### 4.2 What "one server enrollment" replaces

Today: five channels, each with its own document, connection, binding and set-up page. After: **one enrollment, with
capabilities underneath**. The separate documents, users and SSH keys stay, because they are the security boundary. Users
just stop handling them.

| Capability | Default | Channel kept separate | Sensitive? |
|---|---|---|---|
| Discover | on | `OpsX-RecoveryExport` | no (metadata only) |
| Files (read) | on | `OpsX-FileRead` | no |
| Splunk configuration (read) | on if Splunk | `OpsX-SplunkConfig` | no |
| Diagnostics for workflows | off | `OpsX-Diagnostic` | yes |
| Splunk service control | off | `OpsX-SplunkControl` | **yes** |
| Splunk configuration apply | off, and Phase 4 editing stays switched off | `OpsX-SplunkConfigApply` | **yes** |
| Recovery export | off until Phase 6 builds it | `OpsX-RecoveryExport` | **yes** |

Discover and recovery export share one document today, so IAM can't tell them apart. M4 splits them
(`OpsX-Discover` with only `info`, `discover` and `inventory`).

A sensitive capability needs an approval operation (`server.enroll`, always approved by someone else). Admin Override
follows ADR-0013 and is never allowed in production.

### 4.3 State machine

```
draft ─► awaiting_approval ─► command_ready ─► running ─► active
  │            │ rejected          │ expired     │  ▲
  └────────────┴──► cancelled      └──► expired  ├──┴─ needs_you   (resumes after its check passes)
                                                 └──► failed       (retry continues at the failed step)
```

| From | Event | To |
|---|---|---|
| `draft` | submitted, nothing sensitive | `command_ready` |
| `draft` | submitted, something sensitive | `awaiting_approval` |
| `awaiting_approval` | approved by another person / rejected | `command_ready` / `cancelled` |
| `command_ready` | first evidence from the target | `running` |
| `command_ready` | 60 minutes pass | `expired` (a new command is one click; the choices are kept) |
| `running` | a step can't go on without a person | `needs_you` |
| `needs_you` | the step's own check passes (retried every 30 s), or *Check now* | `running` |
| `running` | a step fails 5 times, with back-off | `failed` |
| `failed` | *Retry* | `running`, at the failed step |
| `running` | every allowed capability is verified, or marked unavailable with its reason | `active` |

**Pipeline steps** are rows under one enrollment: `discover`, `identify`, `plan`, `authorize`, `install`, `configure`,
`connect`, `verify`, `monitor`. Install, configure, connect and verify have one row **per capability**, so one failure never
hides the others. An enrollment with a failed capability shows "Connected, 4 of 5", never a plain green tick.

**Rules for every step**
- **Check, act if missing, verify.** A step first looks for what it would create. That is what makes a second run safe.
- **Deterministic names**, for example `OpsX-ReadOnly-<instance>`, and a tag with the OpsX instance id. Something with the
  same name but without that tag is never changed: the step stops at `needs_you`.
- **One runner per enrollment** (a database lease with a heartbeat, as operations have). After a crash the next runner
  re-checks the current step instead of assuming its result.
- **Uncertain is not success.** A timeout after sending a command becomes "unknown, checking", then a read-back.

### 4.4 Database (additive migrations)

```sql
-- 1. <date>_enrollments.sql
CREATE TABLE enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('cloud_account', 'server', 'siem')),
  provider TEXT NOT NULL,                        -- 'aws' | 'linux' | 'splunk_enterprise' (adapter registry key)
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'staging', 'test', 'lab')),
  parent_id UUID REFERENCES enrollments(id) ON DELETE SET NULL,     -- a server enrolled through its cloud account
  server_id UUID REFERENCES servers(id) ON DELETE SET NULL,
  capabilities TEXT[] NOT NULL,                  -- what was asked for and authorized
  state TEXT NOT NULL,                           -- CHECK with the states of §4.3
  return_path TEXT NOT NULL CHECK (return_path IN ('poll', 'callback', 'paste')),
  facts JSONB, plan JSONB,
  operation_id UUID REFERENCES operations(id) ON DELETE SET NULL,   -- the approval, when one was needed
  token_hash TEXT UNIQUE, token_expires_at TIMESTAMPTZ, token_used_at TIMESTAMPTZ,
  sealed_key_id UUID REFERENCES secrets(id) ON DELETE SET NULL,     -- one-time key the target encrypts answers with
  lease_until TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE enrollment_steps (
  id BIGSERIAL PRIMARY KEY,
  enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  step TEXT NOT NULL, capability TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'done', 'skipped', 'needs_you', 'failed', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 0, next_try_at TIMESTAMPTZ,
  detail TEXT, evidence JSONB, help JSONB,       -- help = { why, command | instructions, check }
  started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ,
  UNIQUE (enrollment_id, step, capability)       -- a repeated run updates the row, never adds one
);
ALTER TABLE connections ADD COLUMN enrollment_id UUID REFERENCES enrollments(id) ON DELETE SET NULL;
-- operations.target_kind allows only 'aws' and 'splunk' today (202612081000_splunk_control.sql:8): widen it for approvals.
ALTER TABLE operations DROP CONSTRAINT operations_target_kind_check,
  ADD CONSTRAINT operations_target_kind_check CHECK (target_kind IN ('aws', 'splunk', 'server'));

-- 2. <date>_server_capabilities.sql: a VIEW, so there is no second copy of the truth
CREATE VIEW server_capabilities AS      -- server_id, capability, connection_id, enabled, set_up_in
  SELECT ... FROM splunk_controls UNION ALL ... splunk_config_access (reader, applier)
  UNION ALL ... server_file_access UNION ALL ... recovery_agents;

-- 3. <date>_user_customer_scope.sql
ALTER TABLE users ADD COLUMN customer_scope TEXT NOT NULL DEFAULT 'all' CHECK (customer_scope IN ('all', 'list'));
CREATE TABLE user_customers (user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE, PRIMARY KEY (user_id, customer_id));

-- 4. Only with each later adapter: ALTER TYPE connection_kind ADD VALUE 'splunk_cloud' | 'sentinel' | 'azure' | 'gcp'
```

**Existing data:** no table is renamed and no row is rewritten. Existing connections keep `enrollment_id = NULL` and keep
working. An optional **Adopt** action (M4) groups a server's current channels under one enrollment without touching the
server. Every existing user stays on `customer_scope = 'all'`, so nobody loses access. Rollback: drop the new objects.

### 4.5 API

| Route | Who | Does |
|---|---|---|
| `GET /enrollments/catalog` | engineer + | Adapters, their capabilities, and what's "not available yet" |
| `POST /enrollments` | admin | Creates one; returns whether approval is needed |
| `POST /enrollments/:id/command` | admin | Issues the command. Shown once, expires, audited |
| `GET /enrollments`, `GET /enrollments/:id` | engineer +, within their customers | State, steps, help |
| `POST /enrollments/:id/{check,retry,cancel}` | admin | Check now, retry, cancel |
| `POST /enrollments/:id/result` | admin | Paste-back of the encrypted line |
| `POST /enrollments/:id/capabilities` | admin | Add or remove a capability later (approval if sensitive) |
| `POST /enroll/v1/report` | **the target, with its token** | Callback. Served only by the gateway (§6.4) |

`opsxctl enroll list | show | retry` uses the same API. That needs sign-in from the CLI, which it doesn't have today, so it
comes last.

### 4.6 Files

| New | Purpose |
|---|---|
| `onboarding/{types,state,registry,runner,token,command,onboarding.controller}.ts` | Engine; `state.ts` is pure and fully unit-tested |
| `onboarding/adapters/{aws-account,linux-server,splunk-enterprise}.ts` | The three first adapters |
| `deploy/enroll/opsx-enroll` | On-server orchestrator: probe → verify signature → existing installers → report |
| `deploy/enroll/aws-connect.sh`, `deploy/enroll/opsx-account.yaml`, `opsx-region.yaml` | CloudShell command and CloudFormation templates |
| `web/src/app/pages/Connect.tsx` (`/connect`, `/connect/:id`) | Wizard and live pipeline |

| Changed | Why |
|---|---|
| `operator.ts` | Starts the runner |
| `setup/connections.controller.ts:173`, `:290`, `:406` | `usageProblem`, update and delete use the view (§6.5) |
| `execution/ssm-documents.ts` | `OpsX-Discover`, `OpsX-Install` |
| `operations/{types,policy,store}.ts` | Target kind `server`, action `server.enroll` |
| `main.ts`, `web/src/main.tsx`, `web/src/app/nav.ts` | Registration |
| `web/src/app/pages/{Connections,ServerFiles,Recovery,SplunkControl,AccessHub}.tsx` | Set-up forms move under "Advanced"; the main button opens `/connect` |

```ts
// onboarding/types.ts
export interface OnboardingAdapter {
  provider: string; kind: "cloud_account" | "server" | "siem"; label: string;
  available: boolean;                                   // false = listed as "not available yet", can't be started
  capabilities: CapabilitySpec[];                       // { id, label, sensitive, default, needs[] }
  command(e: Enrollment): GeneratedCommand;             // text, expiry, where to run it, what it changes
  steps(e: Enrollment, facts: Facts | null): StepSpec[];
}
export interface StepSpec {
  step: PipelineStep; capability?: string;
  check(c: StepCtx): Promise<StepResult>;               // read-only: is it already done?
  act?(c: StepCtx): Promise<StepResult>;                // only when check says it's missing; safe to repeat
}
export type StepResult =
  | { state: "done"; evidence: Evidence } | { state: "missing" } | { state: "unavailable"; why: string }
  | { state: "needs_you"; why: string; help: Help } | { state: "retry"; why: string } | { state: "unknown"; why: string };
```

## 5. The three first journeys

### 5.1 AWS account (poll)

1. Choose the customer, Regions and capabilities: inventory, security, cost, server access, and the change tiers (off).
2. Copy the command, open **CloudShell** in that account, run it. It prints what it will create and asks for `yes`.
3. It creates one CloudFormation stack for IAM and one per Region for the SSM documents. Content comes from the generators
   in §3, so the policies are the ones OpsX already produces. Each role trusts only OpsX's role, with a random external id.
4. OpsX tries the new role every 30 s. When it works: save the account, run `runAwsDoctor`, queue the first read, show
   coverage. A refused read becomes a `needs_you` card with the cause (IAM, SCP, service off).

- **Re-run:** CloudFormation updates the same stack or reports no change. **Undo:** delete the stacks.
- **Documents made by hand earlier:** if the content matches they are kept and not put in the stack; if it differs,
  `needs_you` shows the difference.
- **OpsX's own role** needs `sts:AssumeRole` on the new roles. In the same account, the template adds that one policy to
  the role you name. In another account the card gives a second short command.

### 5.2 Linux server

**In AWS:** open the account's server list, tick servers, *Enroll*. **No command on the server.** OpsX sends the signed
bundle through `OpsX-Install` to instances you tagged `opsx-enroll=allowed` (the CloudShell command offers to tag them, so
the permission stays yours in AWS). Then it checks each capability.

**Elsewhere:** one command, run with `sudo`. It probes, verifies the bundle, installs, and reports by callback or paste-back.
OpsX generates one SSH key per capability and sends only public keys. The server reports its **own** SSH host key inside
the encrypted answer, so OpsX pins it without the manual *Trust* step. OpsX must be able to reach port 22.

### 5.3 Splunk Enterprise

Runs as part of a server enrollment when discovery finds Splunk, on the host or in a container.

| Today, by hand | Automated |
|---|---|
| Find how Splunk runs | Discovery plus the existing detection in `deploy/splunk-control/install.sh` |
| Create the role, user and token | The server script calls Splunk's local REST API |
| Compare the certificate fingerprint | The script reads it on the server itself; OpsX pins that value |
| Add connection, Doctor, discovery | The runner |
| Baseline | Proposed automatically. **Approval stays human** (core rule) |

**One human step stays:** Splunk needs an administrator to create users and tokens. The script asks for the Splunk admin
login **in the server's terminal** (hidden input, used once against `localhost`, never stored, never sent to OpsX). For
servers enrolled over SSM, a `needs_you` card gives the one command to run there.

- The new token is encrypted on the server with the enrollment's one-time public key before it goes anywhere. **No secret is
  ever printed into SSM output**, which AWS keeps in the command history.
- If token authentication is off, the card asks before switching it on, because it's a Splunk-wide setting.
- Expiry: 90 days as today. OpsX warns 14 days before and offers a renewal command. Self-renewal would need one more
  Splunk capability (`edit_tokens_own`), so it's decision D6.

## 6. Security model

### 6.1 Enrollment credentials
256-bit random, stored hashed, single use, 60 minutes. Bound to one enrollment, its capabilities and its customer. A token can
only report facts and fetch its own plan; it can't read anything in OpsX. A wrong, expired or reused token is refused, and
audited without the token value. Cancelling kills it at once.

### 6.2 Signed installers
- A **release key** (ECDSA P-256) that **you** keep offline signs each bundle. OpsX ships the bundle, the signature and the
  public key, and never the private key.
- `OpsX-Install` and the pasted command carry the public key. They verify the signature before running anything, and refuse
  a bundle older than the one installed.
- **How it travels over SSM:** today's 12 agent files are 153 KB, 43 KB compressed, about 58 KB as text. OpsX sends that in
  numbered parts of at most 3,800 characters (about 16 for everything, fewer per capability), as `OpsX-SplunkConfigApply`
  already does. The server joins them, checks the hash, then the signature. Nothing runs before both pass.
- **Result:** someone who takes over OpsX can, at most, reinstall official agents on servers you allowed. They can't run
  their own code as root through this channel.
- P-256 rather than the existing Ed25519 proof key, because older OpenSSL versions on servers can verify it (to confirm
  on each lab OS in M2).

### 6.3 Separate permissions stay separate
One document, user or key per capability, as today. **Known limit, stated plainly:** all OpsX containers share the EC2
instance role, so AWS can't tell `api` from `operator`. Separate assumable roles (`OpsX-SSM-Read`, `OpsX-SSM-Act`) give a
clean audit trail and an off switch, but not isolation from a fully compromised host.

### 6.4 Enrollment gateway (only for callback)
A separate listener in the `web` container that serves **only** `/enroll/v1/*`, over TLS, on an address you choose. Off by
default. `opsxctl` generates its certificate and the command pins its public key. The OpsX UI and API stay on localhost.
Request size and rate limits apply.

### 6.5 The risks from the assessment

| Risk | Change |
|---|---|
| Customer scope | `user_customers`. Each route declares `@CustomerScope("customer" \| "global" \| "filtered")`. A user limited to some customers gets **403 on any route not yet declared**, so a forgotten route fails closed. A test lists every undeclared route |
| Development bypass (R14) | Delete `auth/dev-login.ts`, its test, the two call sites in `auth/guard.ts`, the field in `auth/auth.controller.ts:185`, `web/src/api.ts`, the banner in `web/src/app/AppShell.tsx`, `web/src/app/pages/Admin.tsx:455`, and the compose line. The API refuses to start if the variable is still set, so nobody believes it works |
| Connection dependencies | Edit and delete read `server_capabilities`. Delete answers 409 with the list of what uses it. Today several foreign keys cascade, so deleting a connection silently removes a server's set-up. This also covers recovery, which I missed in P6.2 |
| No MFA (R26) | Not solved here. Enrolling with a sensitive capability asks for the password again (`auth/credentials.ts`) |

### 6.6 Never
No bypass of IAM, SCPs, Splunk roles or OpsX approvals. No stored cloud admin keys. No automatic approval of baselines. No
install on a server that isn't tagged or where nobody ran the command.

## 7. SIEM interface

```ts
// siem/types.ts
export const SIEM_CAPABILITIES = ["search", "ingestion", "health", "configuration", "service_control", "infrastructure"] as const;
export type CapabilityState =
  | { state: "ready"; verifiedAt: string } | { state: "not_set_up"; next: string } | { state: "denied"; why: string }
  | { state: "not_supported"; why: string } | { state: "unknown"; why: string };
export interface SiemAdapter {
  kind: string; label: string; hosting: "self_hosted" | "vendor_cloud"; available: boolean;
  capabilities(c: SiemConnection): Promise<Record<SiemCapability, CapabilityState>>;
  doctor(c: SiemConnection): Promise<Check[]>;
  discover(c: SiemConnection): Promise<Discovery>;
  reads: {                                                // normalized answers; a missing read = not supported
    sourceActivity?(...): Promise<Result<SourceActivity[]>>;
    ingestionUsage?(...): Promise<Result<Usage>>;
    health?(...): Promise<Result<HealthReport>>;
    search?(...): Promise<Result<SearchRows>>;
  };
}
```

| | Splunk Enterprise | Splunk Cloud | Microsoft Sentinel |
|---|---|---|---|
| Search | yes | REST, if allowed on port 8089 | Log Analytics query API |
| Ingestion | yes | yes, by search | yes, by query |
| Health | health report, `_internal` | partial | SentinelHealth table (**to verify**) |
| Configuration | files and `btool` | ACS API only | ARM API, read-only |
| Service control | yes, approved | **not supported** | **not supported** |
| Infrastructure access | yes | **not supported** | **not supported** |
| Server agent | yes | never | never |
| In Phase 8 | **built** | interface only | interface only |

**Moving the existing code, without changing behaviour**
1. `siem/splunk/adapter.ts` wraps today's `connectors/splunk.ts`, `splunk-reads.ts` and `blindspots.ts`. These files don't move.
2. The assurance core goes first: `assurance/{runner,discovery}.ts`, `worker.ts`. It asks the registry, not `kind = 'splunk'`.
3. Then the shared pages: `platform`, `topology`, `views`, `workspaces`, `charts`, `service`, `situations`, `search`,
   `console`, `changes` controllers, and `workflows/targets.ts`.
4. **Truly Splunk-only code keeps its name:** Search Studio, `splunk-config/`, `splunk-control`, macros, and the Splunk
   workflow node. A generic wrapper there would be a fiction.
5. A **ratchet test** counts `kind = 'splunk'` outside the Splunk folders (48 lines today, some of them legitimate) and fails
   if the number rises.

**Proof of no regression:** before step 2, record each read's output from the existing fixtures. After every step, the
results must be identical.

## 8. Cloud workspace

**Infrastructure › Cloud** replaces Infrastructure › AWS.

```
Infrastructure › Cloud                                        [ + Add cloud provider ]
[ AWS ▾ ]  [ All accounts ▾ ]                     ← two selectors, like the customer selector
Overview · Resources · Security · Cost · Accounts             ← tabs come from the provider's capabilities
```

- **Selectors** live in the address (`?cloud=aws&account=<id>`), copied from `web/src/scope.tsx`, so links and *Back* work.
  They appear only on cloud pages. The customer filter keeps working next to them.
- **AWS pages keep their `/aws/...` addresses.** About 266 link strings in 36 web files point there, plus emails and saved
  links. `/cloud` opens the selected provider's home. Moving every address is risk with no user benefit (decision D4).
- **Today one account is picked per page.** The shared account selector replaces the separate ones in Security, Accounts
  and the map. A page that can't combine accounts says so and asks you to pick one.
- **Azure and Google Cloud** appear under *Add cloud provider* as "Not available yet". No pages, no numbers, no sample data.

```ts
// cloud/types.ts
export interface CloudProvider {
  id: "aws" | "azure" | "gcp"; label: string; available: boolean;
  capabilities: Partial<Record<"inventory" | "topology" | "security" | "cost" | "identity" | "operations" | "recovery", { home: string }>>;
  accounts(): Promise<CloudAccount[]>;       // { id, provider, name, externalId, customerIds, state, lastRead }
  doctor(accountId: string): Promise<Check[]>;
  collectors?: Collector[];                  // the existing contract, aws/collectors/types.ts
}
```

`cloud/aws.ts` wraps `aws/inventory.ts`, `aws/doctor.ts` and `COLLECTORS`. `GET /cloud/providers` and `GET /cloud/accounts`
are new. **The `aws_*` tables stay as they are.** A shared resource table is designed when a second provider brings real
data; designing it now would be a guess.

## 9. Milestones

| # | Delivers | Depends on | Size |
|---|---|---|---|
| **M0** | One roadmap; ADR-0018 (enrollment), 0019 (SIEM), 0020 (cloud); recorded Splunk outputs | your approval | 1 |
| **M1** | Security first: bypass removed, dependency guard, customer scope (fails closed) | M0 | 2–3 |
| **M2** | Engine: tables, state machine, runner, tokens, signed bundles, `/connect` live page | M1 | 3–4 |
| **M3** | **AWS account in one command** | M2 | 2–3 |
| **M4** | **Servers through SSM with no command on the server**; `OpsX-Discover` split; Adopt | M3 | 3 |
| **M5** | **Splunk Enterprise automated** | M4 | 2–3 |
| **M6** | Cloud workspace: rename, selectors, provider registry | M3 | 2 |
| **M7** | SIEM interface and the move of the assurance core | M5 | 3–4 |
| **M8** | Servers outside AWS: gateway, callback, paste-back | M4 | 2–3 |
| **M9** | Full lab acceptance, docs, old set-up forms removed after you accept | all | 2 |
| Later | Splunk Cloud → Sentinel → Azure → Google Cloud, **one approval each** | M6, M7 | — |

**The fastest relief for lab testing is M0 → M5** (about 13–17 sessions). M6–M8 don't block it. Each milestone ends with its
tests, one smoke run, a lab check, and a push **only after your OK**.

## 10. Tests

### Automated
- **State machine:** every transition in §4.3, and every impossible one refused.
- **Repeat and crash:** kill the runner inside each step; run the same enrollment three times. Exactly one of each
  connection, binding and document must exist.
- **Tokens:** wrong, expired, reused, cancelled, another enrollment's.
- **Bundles:** changed byte, wrong key, older version: each refused before anything runs.
- **Secrets:** a planted test token must never appear in the API, database text columns, audit log, or captured SSM output.
- **Templates:** generated IAM equals `policyDocument`/`tierPolicy`; no `*` action; trust limited to one role and external id.
- **Scope:** for every route, a user limited to customer A never receives customer B's id. Undeclared routes answer 403.
- **Dependencies:** editing or deleting a connection in use is refused, for all channels.
- **Regression:** the recorded Splunk outputs (§7), the 312 existing smoke checks, all unit tests, the ratchet.
- **Installers:** the real bundle on throwaway Ubuntu, Debian and Rocky containers, twice each.
- **Browser:** wizard, `needs_you`, retry and phone width. A test runner was declined in Q13, so these stay manual unless you
  change that (D7).

### Real lab (new AWS account)

| Test | Pass when |
|---|---|
| **L1** AWS account from zero | One CloudShell command; coverage shown; no other console step. Minutes and clicks recorded |
| **L2** Run L1 again, then delete one document and run again | Nothing duplicated; only the missing document returns |
| **L3** Enroll the Splunk server over SSM | No command on the server except the Splunk admin prompt |
| **L4** Splunk results | Doctor passes; certificate pinned from the server; indexes found; proposals waiting for your approval |
| **L5** Interrupt: restart the OpsX containers during install | Continues by itself; one of everything |
| **L6** Missing permission: remove one IAM action first | `needs_you` with the exact fix; continues after you fix it |
| **L7** Sensitive capability | A second person must approve; a viewer, an engineer and a limited user are refused; all audited |
| **L8** Server outside AWS | Works by paste-back with the gateway off |
| **L9** Nothing broke | Control, Search Studio, configuration, files, cost and operations work for an older, hand-made connection |
| **L10** Undo | Deleting the stacks and uninstalling leaves no OpsX role, document, user or key |

**Success measure:** today's manual steps per Splunk server on AWS, counted from the runbooks at M0, against L1 + L3. Target:
**one command per AWS account, one prompt per Splunk.**

## 11. Risks and limits

- **The new channel can install software as root.** It's the largest new trust. Signing, tags, approval and audit limit it;
  they don't remove it. You can leave `OpsX-Install` out of the stack and run the command on each server instead (D2).
- **Organization policies (SCPs) can block the stack.** OpsX reports it; only your organization's admin can fix it. Four AWS
  reads in the old lab account were blocked that way.
- **Splunk in a container** works for control and configuration reading today. Creating the role and token there must be
  proven in M5.
- **Windows:** not in Phase 8. The `servers` table allows it; no agent exists.
- **Cost:** I expect no new charge for the roles, stacks and SSM documents (MEDIUM; I'll check AWS pricing in M3 and show
  you before anything is created). Lab servers cost what they cost today.
- **Size estimates are rough.** M2 and M7 are the least certain.

## 12. Decisions for your approval

| # | Decision | Recommendation |
|---|---|---|
| **D1** | AWS set-up by CloudFormation, run by you in CloudShell | Yes. Reviewable, repeatable, removable |
| **D2** | `OpsX-Install`: install agents over SSM on tagged servers | Yes, with release signing. The alternative is one command per server |
| **D3** | You keep an offline release-signing key | Yes. Without it, D2 should be **no** |
| **D4** | Keep `/aws/...` addresses; the menu says Cloud | Yes |
| **D5** | Enrollment gateway for servers outside AWS | Build in M8, off by default |
| **D6** | Let `opsx_reader` renew its own token (`edit_tokens_own`) | Not at first; warn 14 days before |
| **D7** | Add a browser test runner (Playwright, a new dev dependency; declined in Q13) | Reconsider: "Page not found" after sign-in got past every automated test |
| **D8** | Remove the development sign-in bypass (R14) | Yes, in M1 |
| **D9** | Pause Phase 6 after P6.2 | Yes; discovery is reused here |
| **D10** | Start with M0–M5, and review before M6 | Yes |

## Sources (2 Dec 2026; search summaries, MEDIUM; full pages read before each milestone)

- Splunk tokens: creating one for another user needs `edit_tokens_all`; token authentication must be on.
  <https://help.splunk.com/en/splunk-enterprise/administer/manage-users-and-security/10.6/authenticate-into-the-splunk-platform-with-tokens/create-authentication-tokens>
- Splunk Cloud: REST on 8089 is closed by default and opened through the ACS `search-api` allow list; only the search tier.
  <https://help.splunk.com/en/splunk-cloud-platform/administer/admin-config-service-manual/10.8/administer-splunk-cloud-platform-using-the-admin-config-service-acs-api>
- AWS Run Command: `ssm:SendCommand` limited by document and by instance tag.
  <https://docs.aws.amazon.com/systems-manager/latest/userguide/run-command-setting-up.html>
- CloudFormation `AWS::SSM::Document`.
  <https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-ssm-document.html>
- Azure Monitor Log Analytics API: app registration plus Reader on the workspace. SentinelHealth access **not confirmed**.
  <https://learn.microsoft.com/en-us/AZURE/AZURE-MONITOR/logs/api/access-api>
