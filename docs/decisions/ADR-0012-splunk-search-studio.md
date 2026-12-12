# ADR-0012: Splunk Search Studio and macros (Phase 3)

Status: Accepted (28 Nov 2026, Developer 2). Builds on ADR-0010 (operations engine) and ADR-0011 (Splunk service control).

## Question

How do engineers keep reusable, parameterised SPL in OpsX, run one approved search against several self-hosted Splunk
deployments with the results kept apart, and see and change Splunk's own search macros, without weakening the
read-only connector or the approval rules?

## Decision

**Home.** Platforms › **Search studio** (`/splunk/search`), its own sidebar item under Platforms, because it outgrew one
view of the Splunk item. Views: Search · Library · Macros · Runs · Access. Investigations open it with the situation's
Splunk preselected (`?connection=…&situation=…`); runs started that way are listed on the situation.

**Library (OpsX searches).** `spl_searches` and immutable `spl_search_versions`. Every save is a new version. A version
is a draft until a SOC lead or admin approves it, and that can't be the person who wrote that version. Only an
**approved** version runs on more than one Splunk at once. A draft or ad-hoc SPL runs on one Splunk at a time.
OpsX-only **shortcuts** (`kind = 'shortcut'`) are text snippets inserted into the editor. They are labelled "OpsX shortcut"
everywhere and never look like Splunk macros.

**Parameters.** `{{name}}` in the SPL. Declared types: `text` (inserted as a quoted SPL string, `"` and `\` escaped),
`token` (bare: letters, digits and `_ . : * - /`, at most 100), `number`, `choice` (one of the declared options). Values are
checked before substitution, and every `{{…}}` must be declared. The substituted SPL then goes through the same checks
as ad-hoc SPL.

**Macros are expanded by OpsX, per target.** OpsX reads the target's macros (`/servicesNS/-/-/configs/conf-macros`, read
token), replaces every backtick macro outside quotes using Splunk's rules (`name` or `name(n)` stanza; positional or
`name=value` arguments; `$arg$` replaced everywhere), recursing up to 10 levels and detecting cycles. Then it runs the
**expanded** SPL, so exactly what was checked is what runs. Refused: eval-based macros (`iseval`), disabled macros,
unknown macros, and macros defined differently in two apps that are both visible (ambiguous). Splunk's `validation`
expression is not evaluated by OpsX; the run records a warning when a macro had one. Each run records every macro it
used (app, owner, a hash of its definition). That hash is the "macro version".

**Checks before anything runs** (reuse `workflows/spl.ts`): Splunk's own parser plus the read-command allow-list at
every subsearch level. Role and policy: engineers can't use the heavy commands (`join`, `transaction`, `append`,
`appendcols`, `appendpipe`, `union`, `cluster`, `predict`, `geostats`); SOC leads and admins can. Time range: relative
only, at most 24 h for engineers and 7 days for SOC leads and admins.

**Per-target permission, separate from viewing.** `splunk_search_access.run_roles` per Splunk connection. It's empty by
default, so nobody can run searches there until an admin allows roles. Seeing results needs the same permission (or
being the requester). Viewers never run searches.

**Runs.** One `spl_runs` row per target in a batch. Async Splunk job (`POST search/jobs`, `exec_mode=normal`,
`max_time`, `max_count`, `timeout=300`). OpsX polls `search/jobs/{sid}` (`isDone`, `isFailed`, `dispatchState`,
`resultCount`, `runDuration`, `messages`) and reads `search/v2/jobs/{sid}/results` (falling back to v1 on 404). Cancel and
timeout use `search/jobs/{sid}/control` `action=cancel`. Limits: 2 searches at once per Splunk (separate from workflow
and monitoring searches), at most 10 targets per batch, 120 s per search, at most 5,000 rows kept. Results over 1 MB are
cut, and the run says so. Results are kept 7 days, then cleared (the run record stays). Recorded per run: target, time
range, search and version or ad-hoc SPL, parameters, expanded SPL, macros used, commands, state, Splunk's result count,
rows kept, duration, error, and when it was read (freshness). States: queued, running, done, failed, refused, timeout,
cancelled, interrupted. A run whose API process stopped is shown as **interrupted**, never done. The job's own
`max_time` stops it on Splunk.

**This isn't federated search.** OpsX sends the same search to each Splunk separately and shows each result on its own,
labelled with that Splunk. Nothing is merged or joined across environments.

**Native macro changes go through the operations engine** (ADR-0010/0011): create, update the definition/arguments,
disable, enable. **No delete.** Actions `splunk.macro.{create,update,disable,enable}`, `target_kind = 'splunk'`,
`resource_id` = the Splunk connection. All are in `ALWAYS_APPROVE` (a macro feeds scheduled searches and alerts).
Production raises the risk one level. The preview pins the stanza's current state (a hash of definition, args, iseval,
validation, errormsg, description, disabled, or "absent" for create). The operator re-reads it with the write token,
refuses if it changed, POSTs to `/servicesNS/{owner}/{app}/configs/conf-macros[/{stanza}]`, then reads it back with
the **read** token and compares every field. A mismatch or a lost answer is "unknown", never "succeeded". Macros keep
Splunk's ownership: an update goes to the macro's own owner/app namespace, and a create goes to `nobody/{app}` (shared
in that app). Permissions (ACL) are shown, not changed.

**The write token is separate and off by default.** Splunk documents that adding a stanza through
`configs/conf-{file}` requires `admin_all_objects` (REST reference 9.4, configuration endpoints). That is far more than the
read connector has, so it's never the connector's token. An admin stores a separate token per Splunk on the Access view
(encrypted, never returned). Without it, macros are read-only in OpsX. Whether to store one at all is the owner's
decision (OPEN_ISSUES Q10).

## Verified sources

- Splunk REST reference 9.4, search endpoints (help.splunk.com): `search/jobs` (`exec_mode` normal|blocking|oneshot,
  `max_count`, `max_time`, `timeout`, returns `sid`); `search/jobs/{sid}` fields `isDone`, `isFailed`, `dispatchState`,
  `resultCount`, `runDuration`, `messages`; `search/jobs/{sid}/control` `action=cancel`; `search/v2/jobs/{sid}/results`
  (v1 deprecated since 9.0.1); `search/parser` `parse_only`, `reload_macros`.
- Splunk REST reference 9.4, configuration endpoints: `configs/conf-{file}` POST "Requires admin_all_objects capability";
  `configs/conf-{file}/{stanza}` POST updates keys.
- `macros.conf` spec 9.4: `name(<numargs>)` stanzas, `args` list, `$arg$` replaced globally, `iseval`, `validation`,
  `errormsg`, `description`, named arguments, macros not expanded inside quotes.
- Splunk Python SDK `client.py`: `PATH_MACROS = "configs/conf-macros/"`.
- Not verified (MEDIUM): that a read-only role can list `configs/conf-macros` (if it can't, the Macros view shows
  Splunk's refusal); that creating in `servicesNS/nobody/{app}` gives app-level sharing.

## Not done (later or never)

Changing macro permissions (ACL); deleting macros; Splunk saved-search (report/alert) editing; scheduling OpsX
searches; merging results across environments; eval-based macro expansion.
