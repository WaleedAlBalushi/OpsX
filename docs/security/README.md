# Security architecture

What protects OpsX and the systems it reads, what each control is for, and what isn't protected. Threats and answers: [threat model](threat-model.md).

## 1. Principles

1. **Least privilege, per purpose.** Reading, controlling and changing use different credentials, documents and programs.
2. **Deny by default.** A route, an action or a command that nobody allowed is refused.
3. **The side that holds the data enforces the rule.** Paths, secrets and rights are checked on the customer's server, not only in OpsX.
4. **Nobody approves their own request.** One narrow, recorded exception: [Admin Override](#7-operational-safeguards).
5. **Say what isn't proven.** An action without a read-back is *unknown*, never *succeeded*.

## 2. Signing in

<!-- diagram: security/sign-in -->
```mermaid
%% Purpose: signing in, the lock, and what the browser holds afterwards.
sequenceDiagram
  autonumber
  actor P as Person
  participant A as API /auth
  participant D as Database
  P->>A: POST /auth/login username, password
  A->>D: find the user (lower case)
  alt unknown username
    A->>A: verify against a dummy hash, so the time is the same
    A-->>P: 401 Username or password is wrong
  else locked
    A-->>P: 401 Account locked, try again after 15 minutes
  else wrong password
    A->>D: failed_attempts + 1, atomically
    Note over A,D: the 5th failure sets locked_until = now + 15 min
    A-->>P: 401 Username or password is wrong
  else right password
    A->>D: reset the counter, only if nothing locked it meanwhile
    A->>D: store SHA-256 of a random 32-byte token, 8 h
    A-->>P: cookie opsx_session: HttpOnly, SameSite=Strict
    Note over P,A: a temporary password allows only choosing a new one
  end
```

<sub>Source: [sign-in.mmd](../diagrams/security/sign-in.mmd) · [SVG](../diagrams/security/sign-in.svg)</sub>
<!-- /diagram -->

| Control | Value | Protects against |
|---|---|---|
| Password hash | scrypt, N = 16384, r = 8, p = 1, 16-byte salt ([password.ts](../../server/src/security/password.ts)) | A stolen database |
| Minimum length | 12 characters | Guessing |
| Lock | 5 wrong passwords lock the account for 15 minutes, counted in the database ([credentials.ts](../../server/src/auth/credentials.ts)) | Guessing, also in parallel |
| Same answer and time for an unknown username | dummy hash | Finding out which accounts exist |
| Session | Random 32 bytes; only the SHA-256 is stored; 8 hours | A stolen database, forgotten sessions |
| Cookie | `HttpOnly`, `SameSite=Strict`, `Secure` when `OPSX_COOKIE_SECURE=true` | Script access, cross-site requests |
| Temporary password | Set by an admin, shown once; only lets the person choose their own | A shared password staying in use |
| First admin | From localhost or a tunnel directly; elsewhere only with the one-time link of `opsxctl setup-link` | Someone else claiming a new installation |

The same check and the same counter are used when a password confirms a sensitive step, such as a critical approval, deleting a backup or disconnecting an environment.

## 3. Roles

| Role | May |
|---|---|
| Viewer | Read every page that isn't restricted |
| Engineer | Investigate, request operations and changes, run searches, write workflows, set levels with a reason |
| SOC lead | All of that, approve others' requests, approve baselines, manage customers |
| Admin | Everything above, plus users, connections, set-up, policies |

The role of every route is in [the API reference](../api/reference.md).

<!-- diagram: security/authorization -->
```mermaid
%% Purpose: the checks between a request and its handler, in order.
flowchart TB
  r(["Request"])
  w{"Write method?"}
  h{"X-OpsX-Request: 1?"}
  p{"Route marked @Public?"}
  s{"Valid session,<br/>user not disabled?"}
  t{"Temporary password<br/>still set?"}
  ro{"Role in @Roles?"}
  sc{"Account limited<br/>to some customers?"}
  d{"Route declared<br/>@CustomerScope?"}
  own{"Customer in the<br/>person's list?"}
  ok(["Handler runs"])
  no1["403 Missing request header"]
  no2["401 Sign in required"]
  no3["403 Finish signing in first"]
  rec["A refused write is recorded:<br/>request.denied"]
  no4["403 Your role does not allow this"]
  no5["403 Not available to limited accounts"]
  no6["403 Your account doesn't include this customer"]
  r --> w
  w -->|"yes"| h
  w -->|"no"| p
  h -->|"no"| no1
  h -->|"yes"| p
  p -->|"yes"| ok
  p -->|"no"| s
  s -->|"no"| no2
  s -->|"yes"| t
  t -->|"yes, and not @AnyStage"| no3
  t -->|"no"| ro
  ro -->|"no"| no4
  ro -->|"yes, or no roles named"| sc
  sc -->|"no"| ok
  sc -->|"yes"| d
  d -->|"no: fails closed"| no5
  d -->|"global or filtered"| ok
  d -->|"a route parameter"| own
  own -->|"no"| no6
  own -->|"yes"| ok
  no4 -.-> rec
  no5 -.-> rec
  no6 -.-> rec
  classDef stop fill:#fdeceb,stroke:#b42318
  classDef go fill:#e6f3f2,stroke:#0b7a75
  class no1,no2,no3,no4,no5,no6 stop
  class ok go
```

<sub>Source: [authorization.mmd](../diagrams/security/authorization.mmd) · [SVG](../diagrams/security/authorization.svg)</sub>
<!-- /diagram -->

## 4. Customer isolation

<!-- diagram: security/customer-isolation -->
```mermaid
%% Purpose: the layers that keep one customer's data away from another's reader.
flowchart LR
  subgraph who["Who asks"]
    all["Account that sees all customers<br/>(every admin)"]
    lim["Account limited to a list<br/>user_customers"]
  end
  guard["Guard: scopeProblem()<br/>undeclared route = refused"]
  filt["Filtered handlers:<br/>customer_id = ANY(allowed)"]
  data[("Rows carry customer_id")]
  subgraph out["What leaves OpsX"]
    share["Send to manager:<br/>only people who may see that customer"]
    repi["Internal report:<br/>secrets hidden"]
    repc["Customer copy:<br/>other customers, staff, searches,<br/>AWS ids, addresses and paths removed"]
  end
  all --> data
  lim --> guard --> filt --> data
  data --> share
  data --> repi
  data --> repc
```

<sub>Source: [customer-isolation.mmd](../diagrams/security/customer-isolation.mmd) · [SVG](../diagrams/security/customer-isolation.svg)</sub>
<!-- /diagram -->

- An account sees all customers, or a list (`users.customer_scope`, `user_customers`). An admin always sees all.
- The rule **fails closed**: a limited account is refused on every route that hasn't declared how it keeps customers apart ([customer-scope.ts](../../server/src/auth/customer-scope.ts)). So a forgotten route can't leak.
- Sending a change or a report checks that the receiver may see that customer.
- A customer copy of a report is cleaned **on the server** ([report-clean.ts](../../server/src/assurance/report-clean.ts)).

**Limit:** only 27 of 433 routes declare a scope today, so a limited account can use few pages. It is safe, but not yet comfortable.

## 5. Credentials and secrets

<!-- diagram: security/secret-management -->
```mermaid
%% Purpose: every kind of secret, where it lives, and what never holds it.
flowchart LR
  subgraph server["On the OpsX server"]
    env["deploy/.env, mode 600<br/>master key, database password, setup token"]
    subgraph dbs["PostgreSQL, sealed with the master key"]
      c1["Splunk tokens, SSH keys, HTTP and SMTP credentials"]
      c2["AWS role ARNs and external ids"]
      c3["Mailbox refresh tokens, app passwords"]
      c4["Restic repository passwords"]
    end
    hash["Password hashes (scrypt) and session hashes (SHA-256)<br/>not reversible"]
  end
  subgraph never["Never in OpsX"]
    n1["Splunk admin password"]
    n2["AWS administrator credentials"]
    n3["Recovery private keys"]
    n4["Backup content"]
  end
  subgraph masked["Hidden before they arrive"]
    m1["Secret values in server files and Splunk configuration<br/>masked by the program on the server"]
    m2["Secrets in audit, evidence and reports<br/>removed by redact() and report-clean"]
  end
  env -.->|"opens"| dbs
```

<sub>Source: [secret-management.mmd](../diagrams/security/secret-management.mmd) · [SVG](../diagrams/security/secret-management.svg)</sub>
<!-- /diagram -->

<!-- diagram: security/credential-lifecycle -->
```mermaid
%% Purpose: the life of a stored credential, from typing to deletion.
flowchart LR
  type["Admin types a token or key<br/>over the session"]
  seal["seal(): AES-256-GCM<br/>random 12-byte IV"]
  row[("secrets row<br/>v1:iv:tag:ciphertext")]
  ref["connections.secret_id<br/>only the id"]
  open["open() in the process<br/>that makes the call"]
  use["Used in one request<br/>header, key or assume-role"]
  api["API answers<br/>has_secret: true, never the value"]
  edit["Edited: a new sealed value<br/>replaces it"]
  gone["Connection deleted:<br/>the secret goes with it"]
  mk["Master key<br/>OPSX_MASTER_KEY, 32 bytes"]
  type --> seal --> row --> open --> use
  row --> ref --> api
  row --> edit --> row
  row --> gone
  mk -.-> seal
  mk -.-> open
```

<sub>Source: [credential-lifecycle.mmd](../diagrams/security/credential-lifecycle.mmd) · [SVG](../diagrams/security/credential-lifecycle.svg)</sub>
<!-- /diagram -->

- **Encryption at rest:** AES-256-GCM with a random IV per value ([secretbox.ts](../../server/src/security/secretbox.ts)). The master key is 32 bytes in `deploy/.env`, never in the database. A changed byte makes decryption fail.
- **The API never returns a secret.** It answers `has_secret: true`.
- **Losing the master key** means losing every stored credential. Keep a copy outside the server.
- **Changing the master key** isn't supported by a command; it needs every secret entered again.

## 6. Reaching other systems

| Target | Credential | Can do | Can't do |
|---|---|---|---|
| Splunk | Token of `opsx_reader` | Search, read health and licence | Change anything |
| Splunk macros | A separate token, optional | Write macros, through an approved operation | Be used for anything else |
| Servers | One SSH key or SSM document per program. Commands: a fixed read-only list on the server | Start exactly that program | Open a shell, forward ports (except `127.0.0.1:8089` where set up) |
| AWS, reading | Instance role or AssumeRole with external id | Describe, List, Get metadata | Read objects, secrets or data; change anything |
| AWS, changing | A change role per tier | The catalogued actions of that tier, in the account's Regions | Delete, except test volumes OpsX tagged; touch IAM |
| S3 | A one-hour session | One application's repository | Reach another application; delete (writer session) |

Details: [AWS roles and trust](../integrations/aws.md#3-sign-in-roles-and-trust), [SSH and SSM](../integrations/ssh-and-ssm.md).

**Transport.** Splunk's certificate fingerprint is pinned: once an admin trusts it, only that certificate is accepted, and OpsX never sends a token before. SSH host keys are pinned the same way.

**Outgoing HTTP from workflows** goes only to the host of an approved connection. The address is resolved once and checked; loopback, link-local (cloud metadata) and multicast are always refused, private ranges unless an admin allowed them. This stops a workflow from reaching internal services (SSRF).

## 7. Operational safeguards

<!-- diagram: security/operational-safeguards -->
```mermaid
%% Purpose: the safeguards an action passes before it can change anything.
flowchart TB
  a["1 · Catalog<br/>only known, typed actions exist;<br/>never stop or reboot OpsX's own server"]
  b["2 · Preview<br/>current state, impact, risk, state hash"]
  c["3 · Policy<br/>no rule = denied; deny beats approve beats allow"]
  d["4 · Approval<br/>high risk: one other person<br/>critical: two, each with their password"]
  e["5 · Production<br/>one risk level higher;<br/>Splunk stop and restart need a change request"]
  f["6 · Operator recheck<br/>policy, role, set-up, override, state hash"]
  g["7 · One at a time per target<br/>own change role or fixed program"]
  h["8 · Read-back<br/>succeeded only when seen; else failed or unknown"]
  i["9 · Record<br/>audit, activity log, change history"]
  kill["Kill switch<br/>pauses every operation"]
  a --> b --> c --> d --> e --> f --> g --> h --> i
  kill -.-> f
  classDef k fill:#fdeceb,stroke:#b42318
  class kill k
```

<sub>Source: [operational-safeguards.mmd](../diagrams/security/operational-safeguards.mmd) · [SVG](../diagrams/security/operational-safeguards.svg)</sub>
<!-- /diagram -->

- **OpsX's own server** is never stopped, rebooted or resized through OpsX, whoever asks and whatever a policy allows. Two independent signs identify it: the session name of its AWS sign-in and the instance ID noted by `opsxctl`.
- **Separation of duties.** The requester can't approve; a database trigger on `operation_approvals` refuses it even if the application had a fault.
- **Admin Override** ([ADR-0013](../decisions/ADR-0013-admin-override.md)): an admin may authorize their own operation only in permitted non-production environments, never for critical risk, with a reason. It is recorded as an override, not an approval, and checked again before the operator acts.
- **Workflow approvals and change requests** have no override at all.
- **The kill switch** (`POST /api/aws/operations/settings`) pauses every operation and every new connection.
- **Commands** are split into arguments by OpsX; any character a shell treats specially is refused. The arguments must match an approved pattern.

## 8. Audit and evidence

| Record | Integrity |
|---|---|
| `audit_log` | Append-only: triggers refuse updates, deletes and `TRUNCATE` |
| `record_changes` | Written by the database for every changed configuration row, with before, after and who. Append-only |
| `activity_events` | Hash chain: each row holds the SHA-256 of the one before it. Checked on the page and by `opsxctl activity-verify`. Kept 365 days |
| Situation evidence | OpsX reads the file or log again itself and stores the content with its SHA-256 |
| Delivery proofs, reports | Canonical JSON, SHA-256 fingerprint, Ed25519 signature |

<!-- diagram: security/evidence-signature -->
```mermaid
%% Purpose: how a proof or report is signed, and how anyone checks it without OpsX.
sequenceDiagram
  participant O as OpsX API
  participant K as Signing key
  participant D as Database
  participant V as Anyone with OpenSSL
  O->>O: canonical(answer): keys sorted, stable JSON
  O->>O: fingerprint = SHA-256 of that text
  K->>K: Ed25519 key derived from the master key
  O->>K: sign the canonical text
  K-->>O: signature and key id
  O->>D: store answer, fingerprint, signature, key id
  O-->>V: signed file: text, signature, public key
  V->>V: openssl pkeyutl -verify -rawin
  alt one character changed
    V-->>V: Signature Verification Failure
  else unchanged
    V-->>V: Signature Verified Successfully
  end
```

<sub>Source: [evidence-signature.mmd](../diagrams/security/evidence-signature.mmd) · [SVG](../diagrams/security/evidence-signature.svg)</sub>
<!-- /diagram -->

The signing key is derived from the master key with HKDF ([proof-signing.ts](../../server/src/security/proof-signing.ts)). Someone who can change only the database can't sign an altered proof. How to check a file: [reports](../operations/reports.md).

How a change is recorded, what is seen outside OpsX and who sees what: [audit and change history](audit.md). Every route and table: [coverage](audit-coverage.md).

## 9. Backups

<!-- diagram: security/backup-encryption -->
```mermaid
%% Purpose: the keys of a backup: who can read it, and how it opens without OpsX.
flowchart TB
  subgraph owner["Recovery key owner, offline"]
    priv["age private key<br/>AGE-SECRET-KEY-…"]
  end
  subgraph opsx["OpsX"]
    pub["age public key"]
    pw["Random password<br/>per repository, sealed"]
    pwfile["Encrypts the password<br/>to every active public key"]
  end
  subgraph s3["S3 bucket, versioned"]
    esc["escrow/…/application.age"]
    repo[("Restic repository<br/>AES-256, authenticated")]
  end
  server["Agent on the server<br/>encrypts before upload"]
  pub --> pwfile
  pw --> pwfile --> esc
  pw -->|"sealed to the agent's key, one job"| server --> repo
  priv -.->|"opens"| esc -.->|"gives the password"| repo
```

<sub>Source: [backup-encryption.mmd](../diagrams/security/backup-encryption.mmd) · [SVG](../diagrams/security/backup-encryption.svg)</sub>
<!-- /diagram -->

Data is encrypted on the customer's server before it leaves. OpsX keeps only public recovery keys. Full description: [recovery](../recovery/README.md#6-encryption-and-recovery-keys).

## 10. The web app

nginx sends a content security policy (`script-src 'self'`, no inline styles or scripts), `X-Content-Type-Options`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. API answers are `no-store`. A link saved before sign-in must be a path inside OpsX.

## 11. Checking the repository for secrets

Before each push the diff is scanned. On 12 December 2026 all 409 commits of every branch were scanned with gitleaks 8.30.1: 19 hits, each one an invented test value, a search pattern or a public fingerprint. No real credential was found. One AWS account number (an identifier, not a secret) was in old documents and a comment; it was removed from the tree and remains in history.

## 12. Known limits

| Limit | Consequence | Until then |
|---|---|---|
| **No second factor** ([ADR-0017](../decisions/ADR-0017-username-sign-in.md), the owner's decision) | A stolen password signs in, also for an approver | Keep OpsX on localhost or a private network |
| **Customer scope is declared on few routes** | Limited accounts can use little | Give access only to people who may see every customer |
| **TLS is left to a proxy or tunnel** | Plain HTTP between browser and OpsX | Use the tunnel, or a TLS proxy with `OPSX_COOKIE_SECURE=true` |
| **No master key rotation** | A leaked key means entering every secret again | Protect `deploy/.env` |
| **Everyone on the server with Docker rights** can read the database and the key | Server access equals OpsX access | Restrict the server |
| **No external penetration test** | Unknown gaps | Do one before production use |
