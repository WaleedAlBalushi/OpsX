# ADR-0026: Environment-wide recovery (discovery, coverage, policies, OpsX itself, migration preparation)

- Status: accepted (owner, 9 Dec 2026, Phase 6 final requirements)
- Extends: ADR-0016 (agent, S3 + Restic, amendments 4–5). Nothing in the storage architecture changes.

## Context

The owner's real test (Cedar 10.2 GB backup) showed that the recovery page was organised around "customer → application"
and covered only applications the agent recognised. It missed: Splunk in containers (Aster), OpsX itself, discovered
folders and scripts, unknown services; it called a backup complete while hot buckets and Splunk's embedded PostgreSQL were
missing; retention could remove the last usable backup; storage showed 0 B and a repository check failed with no reason.
The owner wants one system that covers the whole connected environment, grows with it without code changes, and prepares
(not performs) a move to another provider.

## Decision

1. **The agent reports facts, OpsX classifies.** Discovery (agent 0.5.0) adds raw facts: long-running processes (exe,
   user, working folder, ports), systemd units with their files and folders, mounts with size and use. OpsX turns every
   server's inventory into one flat list of **resources** (server, disk, application, database, container, compose project,
   volume, image, service, directory, scheduled task, secret, OpsX itself) with: what it is, where it runs, what it
   depends on, its data and configuration paths, size, how it can be backed up (method + consistency + downtime),
   whether it is protected, whether it can move and what it needs. A pure, unit-tested function; no AI.
2. **Signatures are data.** Recognising a program (e.g. "mysqld = MySQL, dump with mysqldump") comes from a signature
   catalog: built-in defaults plus signatures an admin adds in OpsX (`recovery_signatures`). Anything unmatched is still
   listed as *unrecognised*, with its limits and, where safe, the generic file method. Nothing is hidden or called protected
   without a backup that covers it.
3. **Targets.** A backup still runs per *target* on one server (an application, a compose project, a container, a
   directory, all of Docker). A resource is protected through the target that covers it. Resources without a safe method
   (a database engine with no dump tool) are listed with the reason and a maintenance option, never backed up silently as
   live files.
4. **Policies have a scope.** A policy covers a target, a server, a set of servers, a customer, servers without a customer,
   or the whole environment, with a filter (backup type, kinds, directories yes/no). Each run expands the scope against the
   newest discovery: new eligible resources are protected under the approval already given; anything needing more (secrets,
   downtime, a method that is not routine) is listed as "needs approval" and not run. Schedules: interval, daily, weekly,
   monthly, at given times and days, in a time zone; pause, resume, run now; retries with a limit; failure notices to
   Slack and the audit log.
5. **Six separate results per backup**: run finished, data stored (S3), complete (every part the plan named is in it, with a
   reason per missing part), integrity verified (read back, SHA-256), restore tested (recorded by an engineer with
   evidence), migration ready (destination requirements known). None implies another.
6. **Retention never removes the last usable backup.** A backup counts as usable only when complete and verified;
   older ones are removed only once enough newer usable ones exist.
7. **Consistency rules.** Splunk: hot buckets are included by default (copied live; Splunk repairs a hot bucket at start;
   labelled crash-consistent), warm/cold are immutable; a stopped two-pass copy is a separate, approved maintenance option.
   Leaving hot buckets out makes the backup incomplete. Splunk's embedded PostgreSQL and other recognised databases are
   dumped with their own tools; if that fails the backup is incomplete with the reason. Disabled or never-written indexes
   have nothing on disk and are reported so, not as missing.
8. **OpsX protects itself** without an agent: the worker dumps OpsX's database (pg_dump) and a deployment description
   into its own Restic repository (`repos/<nil customer>/<installation id>/opsx-self/`), and escrows the master key and the
   repository password to the recovery keys. A new OpsX can be rebuilt from the bucket and a recovery key alone.
9. **Migration preparation, not migration.** OpsX produces an environment manifest: every server and resource, versions,
   dependencies, disks, network and firewall facts, cloud inventory (network, security groups, IAM as reference), the backup
   snapshots that hold each part (by id: no data copied again), destination requirements, exclusions, unsupported items and
   per-part restore instructions. It is stored encrypted in OpsX's own repository and can be downloaded. Engineers restore.
10. **Storage measurement** comes from S3 itself (object sizes per repository prefix), after each backup and in upkeep;
    Restic statistics are extra detail. Upkeep never checks a repository while a backup writes to it, and a failed check
    keeps Restic's error lines, a plain reason and an action.

## Consequences

- The recovery page answers "what exists, what is protected, what isn't and why" for the environment, not per customer.
- No IAM change: OpsX's own repository uses the existing writer role with its installation id as the server tag.
- Old `recovery_schedules` become scoped policies (one target each); their approvals carry over.
- Not in scope now: automatic restore or migration, other storage providers (the storage interface stays one module),
  application-aware methods beyond the ones listed (they can be added as signatures with a generic method meanwhile).

## Amendment 1 (2026-12-09): one workspace, simpler rules

Real AWS testing showed the design worked but was hard to use and left gaps (2 of 56 parts protected, an environment
policy covering 4 targets, folders left out, OpsX's own backup never run, Splunk's PostgreSQL not dumped, verification
reading 12 GB back through OpsX). Decisions:

1. **One workspace, one tree:** Everything › customer / Internal / Shared / Unassigned › server › Applications,
   Databases, Configuration, Containers and volumes, Files and directories. Checkboxes at every level; two actions, *Back
   up now* and *Save schedule*; *Retrieve*. The six-section page, the resources/policies/manifest views and the
   /recovery/environment, /recovery/policies*, /recovery/environment/manifest* and /recovery/apps/backup APIs are
   removed. New: /recovery/workspace, /recovery/backup, /recovery/schedules*, /recovery/retrieve,
   /recovery/servers/:id/paths.
2. **Selection replaces scopes.** A schedule stores what was ticked ({all, groups, servers, targets, exclude, opsx});
   a ticked parent stays live, so new servers and items are covered without a new approval. Groups come from the customer,
   else the server's ownership/scope tag. Existing policies were converted (migration 202612281000). Folders are
   always included; OpsX's agent folders and /opt/containerd never are. Users may add paths per server.
3. **Routine work needs no approval.** Back up now and schedules by an engineer start at once. Secrets need a SOC lead or
   admin and their password once; downtime is approved each time and never scheduled; retrieval, download and deletion
   keep the password check. One status per item (Not saved, Scheduled, Saving, Saved, Being checked, Gaps, Failed, Out of
   date).
4. **Folders as native Restic snapshots** (agent 0.6.0) instead of tar inside a snapshot: unchanged files aren't read
   again, paths and permissions are kept, unreadable files are named. Each backup stores SERVER.md/server.json (OS,
   packages, services, users, network, firewall) as reference. Splunk's embedded PostgreSQL logs in with its .pgpass.
5. **Checking without a bottleneck:** dumps up to 1 GiB are read back (SHA-256); folders and larger files are checked from
   Restic's listing; upkeep's check re-reads a rotating 1/30 of the data.
6. **Retrieval replaces the manifest and migration step:** one command for any selection, run on the destination; it
   restores each item into <server>/<item>/ and writes RETRIEVAL.md. The environment description (ENVIRONMENT.md,
   environment.json) is part of OpsX's own backup. No destination choice, no wizard.
7. The environment_manifests table stays (history) but nothing writes to it.
