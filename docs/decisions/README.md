# Architecture decisions

Why OpsX is built the way it is. One record per lasting decision; a record isn't rewritten when things change: an amendment or a new record is added. Some records name documents that are now in the [archive](../HISTORY.md#archive).

| Record | Decision | In one sentence | Status |
|---|---|---|---|
| [ADR-0001](ADR-0001-initial-application-architecture.md) | Initial Application Architecture | One TypeScript code base with a separate worker, so checks never wait for a page | Accepted |
| [ADR-0002](ADR-0002-postgresql-primary-datastore.md) | PostgreSQL as Primary Persistent Datastore | One database for data and queues; transactions and triggers enforce the rules | Implemented; acceptance not recorded |
| [ADR-0003](ADR-0003-deterministic-assurance.md) | Deterministic and Explainable MVP Assurance | Rules decide health, never a model: an answer must be explainable and repeatable | Accepted |
| [ADR-0004](ADR-0004-mock-first-read-only-integrations.md) | Mock-First and Read-Only MVP Integrations | Start with read-only access. History: the mock adapters it mentions are gone; controlled writes came later ([amendment](ADR-0004-mock-first-read-only-integrations.md#amendment-19-december-2026-controlled-write-operations)) | Accepted, amended |
| [ADR-0005](ADR-0005-universal-integration-layer.md) | Universal Integration Layer | A vendor is a connector plus a mapping; the rest of OpsX speaks its own words | Accepted |
| [ADR-0006](ADR-0006-self-hosted-organization-neutral-platform.md) | Self-Hosted, Organization-Neutral Platform | Runs in your own network and knows no particular organisation | Accepted |
| [ADR-0007](ADR-0007-log-pipeline-assurance-first-reference-domain.md) | Log Pipeline Assurance as the First Reference Domain | Log delivery is the first promise to prove, because every detection depends on it | Accepted |
| [ADR-0008](ADR-0008-investigation-first-ui.md) | Investigation-first UI and Evidence-bound Visualizations | Pages start from the problem, not from the data | Implemented with known exceptions; acceptance not recorded |
| [ADR-0009](ADR-0009-operational-control-capability-classes.md) | Operational Control with Three Capability Classes | Workflows may read and note, never change; a change needs an operation | Accepted |
| [ADR-0010](ADR-0010-external-change-operations.md) | External Change Operations | One catalogued, approved and verified way to change AWS | Accepted |
| [ADR-0011](ADR-0011-splunk-service-control.md) | Splunk service control through the operations engine and a fixed server-side wrapper | Splunk service control through one fixed program | Implemented; no separate acceptance note |
| [ADR-0012](ADR-0012-splunk-search-studio.md) | Splunk Search Studio and macros (Phase 3) | Searches are checked by an allow-list and macros expanded by OpsX itself | Accepted |
| [ADR-0013](ADR-0013-admin-override.md) | Admin Override for an admin's own operations in permitted environments | An admin alone in a lab may authorize their own request, visibly, never in production | Accepted |
| [ADR-0014](ADR-0014-splunk-config-explorer.md) | Splunk Configuration Explorer (Phase 4) | Configuration is read as the Splunk user, with secrets hidden on the server | Accepted |
| [ADR-0015](ADR-0015-server-file-explorer.md) | Server File Explorer (any registered server, read-only) | Files on any server through an unprivileged reader | Accepted |
| [ADR-0016](ADR-0016-server-recovery-packages.md) | Server recovery packages (Phase 6: export, restore, disaster recovery) | Backups straight from the server to S3 with Restic; keys escrowed to people | Accepted |
| [ADR-0017](ADR-0017-username-sign-in.md) | Sign in with username and password; no MFA; no typed setup token | Username and password, no second factor (lab decision, to be revisited) | Accepted |
| [ADR-0018](ADR-0018-universal-onboarding.md) | Universal onboarding (Connect environment) | Connecting is a list of steps that can stop, wait and continue | Accepted |
| [ADR-0019](ADR-0019-siem-adapters.md) | SIEM adapters | SIEMs behind one adapter interface; Splunk is the only one built | Accepted |
| [ADR-0020](ADR-0020-cloud-providers.md) | Infrastructure › Cloud and provider adapters | Cloud providers behind one selector; AWS is the only one built | Accepted |
| [ADR-0021](ADR-0021-one-connection-command.md) | One button, one command | One command finds and connects everything, with the person's own rights | Accepted |
| [ADR-0022](ADR-0022-disconnect-environment.md) | Disconnect environment | Disconnecting removes exactly what connecting made, after showing it | Accepted |
| [ADR-0023](ADR-0023-environments-and-service-control.md) | Ownership, service control and environments | Connections are shown as environments with capabilities and an owner | Accepted |
| [ADR-0024](ADR-0024-short-signed-command.md) | A short command and a signed bundle | The command is short, signed and valid for an hour | Accepted |
| [ADR-0025](ADR-0025-customer-allowance.md) | Customer ingestion allowance, Splunk licence and index allowances | The contract's daily total, Splunk's licence and index limits stay apart | Accepted |
| [ADR-0026](ADR-0026-environment-recovery.md) | Environment-wide recovery (discovery, coverage, policies, OpsX itself, migration preparation) | The whole environment is discovered, backed up and described; OpsX restores nothing | Accepted |
| [ADR-0027](ADR-0027-automatic-access-and-accountability.md) | Commands, AWS management and a history the database writes | The connection sets up commands and change roles; PostgreSQL triggers record every configuration change | Accepted |

## Writing one

Write a record when a decision is hard to undo, when people will ask why, or when a security rule gets an exception. Use the next number, and say: context, decision, consequences, what was rejected. Add it to this table.
