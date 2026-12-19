<div align="center">

# OpsX

### SOC Engineering Operational Assurance

**For every customer and every managed service: are we delivering what we promised, and what evidence proves it?**

Self-hosted · Evidence first · Rules, not guesses · Nothing changes without approval

[What it does](#what-it-does) · [Architecture](#architecture) · [Quick start](#quick-start) · [Documentation](#documentation) · [Limits](#known-limits)

</div>

---

A SOC promises its customers that their logs arrive, their detections run and their systems are watched. OpsX checks that promise every few minutes. When something is missing it says **what, why, who is affected and what to do next**, and keeps the proof.

![Home: what needs attention now, across every customer](docs/images/home.png)

<sub>All pictures show invented test data.</sub>

## The problem

| What happens | What it costs |
|---|---|
| A firewall stops sending logs on Tuesday; someone notices on Friday | Three days without detections, while everyone believes the customer is protected |
| "Did you receive our logs on the 12th?" | An hour of searching, and an answer without proof |
| "It looks fine again" | It breaks again, and nobody knows when it really recovered |
| Something was changed | Nobody can say by whom, or whether it worked |

More: [what OpsX is for](docs/product/README.md).

## What it does

| | |
|---|---|
| **Telemetry assurance** | Every index, host and log type against its approved rhythm. Late, silent, too little, wrong time |
| **Delivery proof** | "Did we receive it?" answered with a signed document |
| **Problems with a cause** | Alarms with one cause become one situation, investigated automatically |
| **Verified recovery** | Closed only after three healthy checks in a row |
| **Splunk** | Health, performance, diagnostics, search on many Splunks, configuration, service control |
| **Ingestion & licence** | Today against the contract, explained by source |
| **AWS** | Inventory, exposure, cost, maps; start, stop and reboot an instance from its page, after approval |
| **Change history** | Every change recorded by itself, before and after, in a tamper-evident log |
| **Recovery & Portability** | Encrypted backups straight to S3, checked, readable without OpsX |
| **Reports** | Any page as a numbered, signed A4 document, with a cleaned copy for customers |

<table><tr>
<td width="50%"><img src="docs/images/matrix.png" alt="Host and log type matrix"><br><sub>Which log type is missing on which host</sub></td>
<td width="50%"><img src="docs/images/problem.png" alt="A problem with its cause"><br><sub>A problem with its probable cause and evidence</sub></td>
</tr><tr>
<td><img src="docs/images/aws-security.png" alt="AWS security findings"><br><sub>AWS findings, one per root cause</sub></td>
<td><img src="docs/images/recovery.png" alt="Recovery and Portability"><br><sub>What is protected, and what isn't</sub></td>
</tr></table>

## Rules it never breaks

```text
NO DATA          ≠  HEALTHY             missing evidence is Unknown, never green
OPSX CAN'T READ  ≠  CUSTOMER IS DOWN
ACKNOWLEDGED     ≠  RECOVERED           only fresh evidence closes a problem
A PROBABLE CAUSE ≠  A CONFIRMED CAUSE   a person confirms it
ACCEPTED         ≠  SUCCEEDED           a change counts when it was seen
```

No AI decides health. Every verdict is a rule in the code, with a test: [engineering logic](docs/engineering/README.md).

## Architecture

[![Master architecture diagram](docs/diagrams/architecture/opsx-master-architecture.svg)](docs/diagrams/architecture/opsx-master-architecture.svg)

One server, Docker Compose, five backend processes that meet only in PostgreSQL. **Only one of them, the operator, can change anything**, and only after approval.

| Part | Technology |
|---|---|
| Web | React 19, TypeScript, Vite, Tailwind 4, Radix |
| API and processes | Node.js 22, NestJS 12, TypeScript |
| Database | PostgreSQL 17, plain SQL |
| Integrations | Splunk REST, AWS SDK v3, SSH, AWS Systems Manager |
| Backups | Restic, age, S3 |

Details: [system architecture](docs/architecture/README.md) · everything in one document: **[Master Technical Guide](docs/OPSX-MASTER-TECHNICAL-GUIDE.md)**.

## Quick start

You need Linux (or WSL 2), Docker with Compose, git, openssl and curl.

```bash
git clone https://github.com/WaleedAlBalushi/OpsX.git && cd OpsX
cli/opsxctl init       # creates deploy/.env with new secrets
cli/opsxctl start      # builds, migrates, starts, waits until healthy
cli/opsxctl url        # http://127.0.0.1:5180
```

1. Open it on the same machine or through a tunnel, and create the first admin.
2. Copy `OPSX_MASTER_KEY` from `deploy/.env` to a safe place. Stored credentials can't be opened without it.
3. Click **Add connection**, copy the one command, and run it in AWS CloudShell or on a server. It shows everything it would change and asks first.
4. Approve the expectations OpsX proposes. The first verdicts appear within five minutes.

[Deployment guide](docs/deployment/README.md) · [Connect an environment](docs/operations/connect-environment.md)

## How engineers use it

1. **Start of the shift:** *Home* shows what is open, what is new and what OpsX can't see.
2. **A problem:** its page says what happened, the probable cause, what was ruled out and the next check, with every search used.
3. **A change:** preview, approval by someone else, execution, read-back. It lands in *Change history* and can be sent to a manager.
4. **A question from a customer:** a delivery check or a report answers it with a signature.

[Operations guide](docs/operations/README.md)

## Security in short

- Reading, controlling and changing use separate credentials, and fixed programs on servers. There is no remote shell.
- Every route is denied unless a role allows it. Nobody approves their own request; the database enforces it.
- Secrets are sealed with AES-256-GCM. The key isn't in the database, and no secret is ever returned.
- Evidence is hash-chained and signed with Ed25519; anyone can check it with OpenSSL.
- OpsX listens on localhost. **Don't expose it to the internet: there is no second factor yet.**

[Security architecture](docs/security/README.md) · [Threat model](docs/security/threat-model.md) · [Reporting a problem](SECURITY.md)

## Backup and recovery

Data goes encrypted from the server straight to your S3 bucket. The recovery key stays with you; OpsX never has it. With the bucket, the key and Restic you can read every backup **without OpsX**: [independent recovery](docs/recovery/independent-recovery.md).

A complete move of an environment has **not** been tested yet.

## Repository

```text
cli/       opsxctl: install, start, update, health, backup
deploy/    docker-compose, the programs for servers, the connection command, test scripts
docs/      all documentation, diagrams, and the tools that generate references
server/    API and background processes (NestJS), database migrations
test/      test data for throwaway installations
web/       the web app (React)
```

Each folder has its own README. Where to change what: [CODE_MAP.md](docs/CODE_MAP.md).

## Tests

```bash
cd server && npm ci && npx tsc --noEmit && npx vitest run
cd web && npm ci && npm run build && npm test
bash deploy/smoke-test.sh          # a whole throwaway installation, about 10 minutes
node docs/tools/check.mjs          # documentation: links, diagrams, generated references
```

What each one proves, what isn't tested, and the results of this release: [testing](docs/testing/README.md).

## Documentation

| Read | If you want |
|---|---|
| **[Master Technical Guide](docs/OPSX-MASTER-TECHNICAL-GUIDE.md)** | The whole project, from purpose to operation, in one document |
| [Documentation index](docs/README.md) | Everything, by reader |
| [What OpsX is for](docs/product/README.md) | Purpose, users, words |
| [Engineering logic](docs/engineering/README.md) | How each conclusion is reached |
| [Architecture](docs/architecture/README.md), [backend](docs/backend/README.md), [frontend](docs/frontend/README.md), [database](docs/database/README.md) | How it is built |
| [API](docs/api/README.md) | 433 routes, OpenAPI |
| [Integrations](docs/integrations/README.md) | Splunk, AWS, SSH, SSM, S3, email |
| [Operations](docs/operations/README.md) | Guides for daily work |
| [Diagrams](docs/diagrams/README.md) | All of them, with their sources |
| [Decisions](docs/decisions/README.md) | Why it is the way it is |
| [Coverage](docs/COVERAGE.md) | What is documented, drawn and tested |

## Known limits

Built and used in a lab with simulated customers. Not yet proven in production. No second factor, no high availability, Splunk Enterprise and AWS only. The full list: [limitations and next steps](docs/product/limitations.md).

## Maintenance

`main` is the one branch and always the latest verified state. Releases are tags: [CHANGELOG.md](CHANGELOG.md). How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md). Earlier generations are kept in [archive tags](docs/HISTORY.md#archive); all their documents and code are also on `main` in [docs/archive](docs/archive/README.md).

This repository is private. No licence to use or distribute it is granted.
