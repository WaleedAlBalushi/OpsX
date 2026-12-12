# Splunk

How OpsX connects to Splunk, what it reads, and how it changes something. Set-up for a person: [splunk-setup.md](../operations/splunk-setup.md).

<!-- diagram: integrations/splunk -->
```mermaid
%% Purpose: every way OpsX touches a Splunk, with its own credential and limit.
flowchart LR
  subgraph opsx["OpsX"]
    reads["Checks and discovery"]
    studio["Search Studio"]
    macro["Macro changes<br/>operation"]
    cfg["Configuration and files"]
    ctl["Service control<br/>operation"]
  end
  subgraph rest["Splunk REST 8089"]
    ro["opsx_reader token<br/>search, list_health, license_read"]
    mt["Macro token, optional<br/>admin_all_objects"]
  end
  subgraph srv["The Splunk server"]
    conf["opsx-splunkconf<br/>as the Splunk user, read-only"]
    app["opsx-splunkconf-apply<br/>local .conf only"]
    wrap["opsx-splunkctl<br/>status, start, stop, restart, logs"]
  end
  reads & studio --> ro
  macro ==>|"after approval"| mt
  cfg --> conf
  cfg ==>|"after approval"| app
  ctl ==>|"after approval"| wrap
  ro --> idx[("Indexes, _internal,<br/>_introspection")]
```

<sub>Source: [splunk.mmd](../diagrams/integrations/splunk.mmd) · [SVG](../diagrams/integrations/splunk.svg)</sub>
<!-- /diagram -->

## 1. Connection

| | |
|---|---|
| Protocol | HTTPS REST on the management port, default 8089 ([splunk.ts](../../server/src/connectors/splunk.ts)) |
| Sign-in | `Authorization: Bearer <token>` of the user `opsx_reader` |
| Certificate | Trusted by its SHA-256 fingerprint. Without trust the token is never sent |
| Through SSH | Where 8089 isn't open: one forward to `127.0.0.1:8089` over the server's own SSH connection ([tunnel.ts](../../server/src/execution/tunnel.ts)). The pinned certificate is still checked |
| Limits | 5 s to connect, 30 s to read, 5 MB per answer, 2 retries when it couldn't be reached |

The role inherits `user` and needs `search`, `list_health` and `license_read`, the customer's indexes, `_internal` and `_introspection`. The Doctor warns when the role can do more than that, such as `admin`.

Each failure has a kind: `auth_failed`, `permission_denied`, `timeout`, `unreachable`, `untrusted_certificate`, `unavailable`, `bad_response`. All of them mean *OpsX can't read*, never *the customer is down*.

## 2. What is collected

| What | How often | Where from |
|---|---|---|
| Newest event per index, host, log type | 1 to 5 min | `tstats` |
| Volume per hour | 1 search per index and hour | `tstats … span=1h` |
| Indexing delay and wrong timestamps | 5 min | `_indextime − _time` |
| Licence usage | 5 min | `_internal`, `license_usage.log`, `type=Usage` |
| Health report | 5 min | `/services/server/health/splunkd/details` |
| CPU, memory, disk | 5 min | `_introspection` |
| Forwarder connections, blocked queues, throughput | 5 min | `metrics.log` |
| Scheduler runs and errors | 5 min | `scheduler`, `splunk_search_messages` |
| Discovery: indexes, hosts, log types, rhythm, searches, licence | 6 h | `tstats` and REST |
| 14 days of host and log type history | once a day | `tstats … by index host sourcetype _time` |

## 3. Important searches

All of them are in [splunk-reads.ts](../../server/src/connectors/splunk-reads.ts). Index names must match `[A-Za-z0-9_-]+`; host and log type names never reach a search string unless they contain no quote or backslash.

**Is a source alive?**
```spl
| tstats max(_time) as last_time where index="network" by host sourcetype
```
`tstats` reads only index metadata. It is fast, and cheap for the customer's Splunk. One search answers for every host and log type of an index.

**How much was used today?**
```spl
index=_internal source=*license_usage.log* type=Usage idx=network earliest=@d | stats sum(b) as bytes latest(_time) as newest
```
This is Splunk's own accounting, the same numbers its licence counts. `newest` shows whether the log itself is current.

**How late do events arrive?**
```spl
index=network _index_earliest=-60m | eval delay=_indextime-_time | stats perc95(delay) count(eval(delay<-300)) as future
```
Selecting by index time finds events that are late; selecting by event time would miss them.

**Did a search really succeed?** The scheduler log says `status=success` even when the search ended with an error, so OpsX joins it by `sid` with `splunk_search_messages log_level=ERROR`.

*The searches above are shortened for reading; the code adds limits and filters.*

## 4. Search Studio

<!-- diagram: integrations/splunk-search-execution -->
```mermaid
%% Purpose: what a person's search goes through before and while it runs.
sequenceDiagram
  autonumber
  actor E as Engineer
  participant A as Search Studio API
  participant S as Splunk
  participant D as Database
  E->>A: SPL, parameters, window, Splunks (at most 10)
  A->>A: each {{parameter}} checked and quoted
  A->>S: read this Splunk's own macros
  A->>A: expand macros (depth 10), then check every command
  alt a command isn't on the allow-list, or too heavy for the role
    A-->>E: refused, with the command named
  end
  A->>D: spl_runs row per Splunk (at most 2 running each)
  A->>S: asynchronous job: 120 s, 5,000 rows
  loop every 1.5 s
    A->>S: job state
  end
  S-->>A: results
  A->>D: rows up to 1 MB, kept 7 days, SPL hash
  A-->>E: one result per Splunk, never mixed
```

<sub>Source: [splunk-search-execution.mmd](../diagrams/integrations/splunk-search-execution.mmd) · [SVG](../diagrams/integrations/splunk-search-execution.svg)</sub>
<!-- /diagram -->

- **Safety** is an allow-list of commands ([spl.ts](../../server/src/workflows/spl.ts)), not a list of forbidden ones. Anything that writes, sends or runs a script isn't on it.
- **Parameters** (`{{host}}`) are typed and quoted. A value can't close the quote or add a command.
- **Macros** are expanded by OpsX with that Splunk's own definitions, so what is checked is what runs.
- **Heavy commands** (`join`, `transaction`, `append`…) need a SOC lead or admin.
- **Library:** versions, parameters, approval by someone other than the author.
- **Limits:** 2 searches per Splunk, 10 Splunks per run, 120 s, 5,000 rows, 1 MB, results kept 7 days.

Guide: [search-studio.md](../operations/search-studio.md), [ADR-0012](../decisions/ADR-0012-splunk-search-studio.md).

## 5. Configuration and files

<!-- diagram: integrations/configuration-access -->
```mermaid
%% Purpose: reading a Splunk configuration file safely, then changing it only with approval.
sequenceDiagram
  autonumber
  actor E as Engineer
  participant A as OpsX API
  participant R as Reader on the server
  participant O as Operator
  participant P as Apply step on the server
  E->>A: open etc/apps/x/local/inputs.conf
  A->>A: path rules, role on this Splunk
  A->>R: read (as the Splunk user)
  R->>R: real path inside the allowed folders? secrets masked
  R-->>A: content, SHA-256
  A-->>E: file, effective settings from btool, meaning from .spec
  opt a change, where editing is switched on
    E->>A: draft, refused if it holds a secret
    A->>A: lint, diff, risk, approval
    O->>P: stage, then apply if the SHA-256 is still the approved one
    P->>P: backup, atomic write, btool check
    O->>R: read back and compare
    O-->>E: succeeded, failed or unknown
  end
```

<sub>Source: [configuration-access.mmd](../diagrams/integrations/configuration-access.mmd) · [SVG](../diagrams/integrations/configuration-access.svg)</sub>
<!-- /diagram -->

- **Reader:** allowed folders below `$SPLUNK_HOME` only, symbolic links followed and checked, `splunk.secret`, `passwords.conf` and key folders never shown, secret values replaced by `********` on the server.
- **Effective settings** come from `btool --debug`, with the file each setting is from.
- **What a setting means** comes from that Splunk's own `.spec` file. Without an entry OpsX says so.
- **Changes** are off unless an admin installs the apply step. Only `etc/system/local/*.conf` and `etc/apps/*/local/*.conf`, up to 512 KB, never with a secret.

Guide: [splunk-config.md](../operations/splunk-config.md), [ADR-0014](../decisions/ADR-0014-splunk-config-explorer.md).

## 6. Service control

Status, logs, start, stop and restart go through one root-owned program with fixed words. Start, stop and restart are [operations](../automation/operations.md): previewed, approved, executed by the operator, and only called successful after OpsX has read the service **and** Splunk's REST answer. A restart needs a new start time or process id.

Guide: [splunk-control.md](../operations/splunk-control.md), [ADR-0011](../decisions/ADR-0011-splunk-service-control.md).

## 7. How it connects to the rest

| Feature | Uses Splunk for |
|---|---|
| Baselines, checks, problems | All of section 2 |
| Delivery checks | Counts by event time and index time |
| Automatic investigations | Up to a dozen small searches per problem |
| Workflows | Saved searches, as a step |
| Server workspace | CPU, memory and disk of the host Splunk runs on |
| Backups | Indexes, configuration and Splunk's own PostgreSQL, through the recovery agent |

## 8. Limits

- Splunk Enterprise on Linux. Splunk Cloud: REST reads only.
- HEC inputs aren't checked by themselves; their data is, like any other.
- Private searches of other users can't be seen by a read-only account.
- Forwarders are known by their connections, not managed.
- Tested against Splunk Enterprise 9.4 and 10. Test fixtures are written by hand in Splunk's documented shape.
