# Backend guide

The server package: one code base, five processes. For every file see [the module reference](module-reference.md); for every route [the API reference](../api/reference.md).

## 1. Where to start reading

| You want to know | Open |
|---|---|
| How a request is checked | [auth/guard.ts](../../server/src/auth/guard.ts), then [validate.ts](../../server/src/validate.ts) |
| How health is decided | [assurance/checks.ts](../../server/src/assurance/checks.ts), called by [runner.ts](../../server/src/assurance/runner.ts) |
| How problems are grouped | [assurance/situations.ts](../../server/src/assurance/situations.ts), stored by [correlate.ts](../../server/src/assurance/correlate.ts) |
| How something is changed | [operations/policy.ts](../../server/src/operations/policy.ts), [run.ts](../../server/src/operations/run.ts), [operator.ts](../../server/src/operator.ts) |
| How a server is reached | [execution/adapters.ts](../../server/src/execution/adapters.ts) |

## 2. One request, step by step

<!-- diagram: backend/request-lifecycle -->
```mermaid
%% Purpose: what happens to one request, and where it can be refused.
sequenceDiagram
  autonumber
  actor U as Browser
  participant N as nginx (web)
  participant G as AuthGuard
  participant R as ChangeRecorder
  participant H as Controller
  participant D as PostgreSQL
  U->>N: POST /api/… with cookie and X-OpsX-Request: 1
  N->>G: proxied
  alt write without the header
    G-->>U: 403 Missing request header
  end
  G->>D: session by SHA-256 of the cookie, then the user
  alt no session, expired or disabled
    G-->>U: 401 Sign in required
  else temporary password, wrong role, or customer not in scope
    G-->>U: 403 with the reason
  end
  G->>R: request with user, role, customer scope
  R->>H: handler runs
  H->>H: validate.ts checks every field
  H->>D: change and audit entry
  H-->>R: result or error
  R->>D: writes a generic audit entry only if the handler wrote none
  R-->>U: JSON, and X-OpsX-Change with the audit id
```

<sub>Source: [request-lifecycle.mmd](../diagrams/backend/request-lifecycle.mmd) · [SVG](../diagrams/backend/request-lifecycle.svg)</sub>
<!-- /diagram -->

- **Deny by default.** A route without a decorator needs a signed-in user. Roles come from `@Roles()`, customer scope from `@CustomerScope()`.
- **Validation** is a handful of small functions (`text`, `req`, `oneOf`, `int`, `bool`, `uuid`, `username`, `email`) that throw a 400 with a sentence a person can act on.
- **Body size** is 100 kB, except generated reports (1 MB) and change attachments (10 MB). Both are set in [main.ts](../../server/src/main.ts).
- **Every write is recorded.** A handler writes its own audit entry with before and after. If it doesn't, the [change recorder](../../server/src/change-recorder.ts) writes a generic one, also when the request failed. Secrets are removed by `redact()`.
- **Errors** are Nest exceptions; anything unexpected becomes a 500 without internals in the answer.

## 3. The worker

<!-- diagram: backend/worker-cycle -->
```mermaid
%% Purpose: the worker's loop: what runs each round and how often. One failing job never stops the others. The heartbeat is not in the round: it runs every 30 s on its own timer (heartbeat.ts).
flowchart TB
  start(["Round starts<br/>30 s after the last one ended"])
  subgraph every["Every round"]
    hb["expired sessions"]
    sit["situations: correlate, notify"]
  end
  subgraph fast["About every minute"]
    sil["silence checks<br/>Critical and High sources"]
    chg["change verification"]
    act["activity log copy"]
  end
  subgraph five["Every 5 minutes"]
    chk["all other checks"]
    awsc["AWS conditions"]
    health["Splunk health, resources,<br/>forwarders, scheduler"]
    blind["blind periods searched again"]
  end
  subgraph slow["Slower"]
    disc["discovery, every 6 h<br/>skips a Splunk that isn't answering"]
    daily["daily: retention, monthly KPIs"]
  end
  rec["recovery tick, every 10 s:<br/>jobs, schedules, upkeep"]
  done(["worker_cycles row:<br/>duration and failed jobs"])
  start --> hb --> chk --> sil --> awsc --> health --> sit --> disc --> blind --> daily --> chg --> act --> rec --> done
  done -.-> start
```

<sub>Source: [worker-cycle.mmd](../diagrams/backend/worker-cycle.mmd) · [SVG](../diagrams/backend/worker-cycle.svg)</sub>
<!-- /diagram -->

[worker.ts](../../server/src/worker.ts) runs its jobs one after another, then waits 30 seconds (`OPSX_WORKER_INTERVAL_MS`). `due(name, interval)` decides whether a job runs this round.

| Job | Every | What it does |
|---|---|---|
| `expire-sessions` | round | Deletes ended sessions |
| `assurance-checks` | 5 min | Allowance, volume, quality, log types, scheduled searches |
| `silence-checks` | 1 min | Reporting checks; Critical and High sources each minute, the others every 5 |
| `aws-checks` | 5 min | AWS conditions from stored AWS records |
| `splunk-health` | 5 min | Health report, server resources, forwarders, search scheduler |
| `situations` | round | Groups problems, closes situations, sends notifications |
| `discovery` | 6 h | Reads every tested Splunk and proposes expectations |
| `blind-recheck` | 5 min | After a recovery: did the missing data arrive late or never? |
| `kpi-snapshots` | 1 day | Freezes last month's figures |
| `results-retention`, `change-retention`, `activity-retention` | 1 day | See [retention](../database/README.md#5-retention) |
| `change-verification` | 1 min | Verifies implemented changes |
| `activity-log` | 1 min | Copies new activity into the hash chain |
| `recovery` | 10 s | Follows backup jobs, starts due schedules, does upkeep |

- **The heartbeat is not part of the round.** [heartbeat.ts](../../server/src/heartbeat.ts) writes it every 30 seconds on its
  own timer, so a long round (discovery after a start, a slow Splunk) doesn't make `/api/health` say `degraded`. Degraded
  means no heartbeat for 90 seconds: the worker is stopped or stuck. A round that falls behind shows in `worker_cycles` and
  the slow-round log line.
- **A failing job never stops the others.** Its error goes to the log and is counted in `worker_cycles`, which Platform health shows.
- **A dead Splunk doesn't stall the round.** After a failed read, its checks are skipped for 10 minutes and its discovery waits.
- **Slow rounds** log which job took 10 seconds or more.

## 4. The other processes

| Process | Loop | Claims work by |
|---|---|---|
| `aws-collector` | Every cycle plans the collectors that are due per account and Region, runs at most 3 at once (`OPSX_AWS_CONCURRENCY`) | `aws_coverage.last_attempt` and `aws_refresh_requests` |
| `workflow-runner` | Takes queued runs, keeps a heartbeat, resumes after a restart | `workflow_runs.status`, `runner_id` |
| `operator` | Takes approved operations, then one step of each connection being made | `operations.status`, a lease on `enrollments` |

## 5. Modules

| Module | Responsibility | Needs | Guide |
|---|---|---|---|
| `auth`, `admin`, `security` | Sign-in, roles, sealing, signing | database | [security](../security/README.md) |
| `assurance` | Baselines, checks, problems, situations, playbooks, reports, change requests | connectors | [engineering logic](../engineering/README.md) |
| `connectors` | HTTP client and every Splunk read | security | [Splunk](../integrations/splunk.md) |
| `aws` | Discovery, security, cost, topology | aws/client | [AWS](../integrations/aws.md) |
| `operations` | Catalog, policy, execution, verification | execution, aws | [operations](../automation/operations.md) |
| `execution` | SSH and SSM adapters, allowed commands, HTTP packages | security | [SSH and SSM](../integrations/ssh-and-ssm.md) |
| `onboarding` | One command connects an account or a server | execution, aws, recovery | [connect an environment](../operations/connect-environment.md) |
| `recovery` | Discovery, backups, schedules, verification | execution, aws | [recovery](../recovery/README.md) |
| `search-studio`, `splunk-config`, `server-files` | Searches, configuration, files | connectors, execution, operations | [Splunk](../integrations/splunk.md) |
| `workflows` | Graph, engine, nodes, approvals | execution, connectors | [Workflow Studio](../automation/workflow-studio.md) |
| `activity`, `change-recorder` | Activity log, change history, sharing | database | [change tracking](../automation/change-tracking.md) |

## 6. Failures, retries and timeouts

| Call | Timeout | Retry | When it fails |
|---|---|---|---|
| Splunk REST | 5 s connect, 30 s read | 2, only if it couldn't be reached or timed out | Typed failure (`auth_failed`, `permission_denied`, `timeout`, `unreachable`, `untrusted_certificate`, `unavailable`, `bad_response`); the check is Unknown, never Broken |
| AWS | Bounded per request, also enforced by the client | The SDK's, for reads | Coverage row says why; nothing is marked gone |
| AWS writes | same | None by itself; per action only if repeating can't do more | 4xx = refused, nothing happened; 5xx or no answer = read back, else Unknown |
| SSH, SSM | Per command | None | Typed error shown with the fix |
| Email | Per message | None | Written to `notification_log` as failed |
| Connection steps | Per step | 5 s, 15 s, 45 s, 2 min, then Failed | A person sees the reason and *Retry* |

## 7. Performance

- Checks that need the same data share one search: one search per index and hour for volume, one per Splunk for parsing warnings.
- Pages read stored results, not Splunk, unless they are marked live.
- `cached()` in [charts.controller.ts](../../server/src/assurance/charts.controller.ts) keeps expensive live reads for a short time.
- With 52 customers in the test data the portfolio answers in about 0.25 s and the fleet views in about 0.1 s (see [test results](../testing/README.md)).

## 8. Adding to the backend

Step-by-step recipes (a route, a check, an AWS service, a workflow node, an operation, a migration) are in [CODE_MAP.md](../CODE_MAP.md#recipes).
