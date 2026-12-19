# Splunk connector

OpsX reads Splunk Enterprise through its REST API (management port, default 8089) with an authentication token.
It only sends `GET` requests and searches. It never writes to Splunk.

## Splunk side (one-time, per Splunk server)
| Item | Setting |
|---|---|
| Role | Dedicated, e.g. `opsx_reader`. Inherit **`user`** only — never `admin`, `sc_admin` or `power` |
| Capabilities | `search` (from `user`), **`list_health`**, **`license_read`** (licensed volume, ADR-0025) |
| Searchable indexes | The customer index(es), **`_internal`**, `_introspection` |
| User | `opsx_reader`, with only that role |
| Token | Settings → Tokens, user `opsx_reader`, audience `OpsX`, expiry 90 days. One token per Splunk server, not shared with other tools |
| Network | Inbound TCP 8089 from the OpsX server only |

## OpsX side
Connections → Add connection: type **Splunk (REST)**, host = IP/hostname (no URL), port 8089, username `opsx_reader`,
token in *Password / token*, TLS on. Customer = the customer this Splunk belongs to, or empty for a shared server.

## Connection Doctor
| Step | What it does | Fails / warns when |
|---|---|---|
| DNS, Network | Resolve, open TCP | Name or port unreachable |
| TLS | Reads the certificate (validity, trust, SHA-256 fingerprint) | Expired; not trusted and not pinned (warn); pinned but changed (fail) |
| Login | `GET /services/authentication/current-context` | Token rejected; token belongs to another user (warn) |
| Permission | Capabilities from the login answer; `| tstats count where index=_internal` (last 15 min) | No `search` (fail); no `list_health` or `license_read`, `_internal` not readable, or admin-level access (warn). For OpsX's own role the Doctor shows the one-line fix command |
| Test query | `| tstats count max(_time) as last_time where index=* by index` (last 24 h) | No events visible (warn) |

Between Doctor runs, the 5-minute health check also reads the licence. If Splunk refuses it (403), a connection the
Doctor passed turns **Partly** with the step "Licence permission"; it goes back to OK only when the Doctor runs again
and passes.

## Certificates
Splunk's management port uses a self-signed certificate by default. OpsX **never sends the token to a certificate it
does not trust.** For a self-signed certificate an admin pins it once:
1. Run the Connection Doctor. The TLS step shows the certificate's SHA-256 fingerprint.
2. On the Splunk server itself, print the real fingerprint and compare:
   `openssl s_client -connect 127.0.0.1:8089 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256`
3. If they match, click **Trust this certificate**. OpsX re-reads the certificate and refuses if it changed meanwhile.

After that, only that exact certificate is accepted. A renewed certificate shows as **"Certificate changed"** (fail)
until an admin uses **Forget certificate** and trusts the new one. Both actions are audited.

## Discovery (read-only)
*Run discovery* on a verified Splunk connection (also automatic every 6 h) stores what it finds as facts:

| Fact | How | Notes |
|---|---|---|
| Index activity and rhythm | `| tstats count where index=* by index _time span=1m` over 24 h, then the largest gap per index | Only indexes the role can search |
| Index settings | `GET /services/data/indexes` | Retention (`frozenTimePeriodInSecs`), size, oldest/newest event. If the role cannot read it, the step warns and retention can be entered manually |
| Central monitor records | `search index=* source=opsx_license_usage | dedup customer_index` over 24 h | The lab's API-based ingestion monitor (Server 02) — **not** a Splunk License Manager. Fields used: `customer`, `customer_index`, `plan_mib`, `used_mib`, `usage_percent`, `collection_status`, `assurance_status`, `day_utc`. Units MiB, day = UTC |

Discovery also learns **hosts and sourcetypes** per index (same 1-minute rhythm search, `by index host` and
`by index sourcetype`). Values are kept only when printable and ≤ 200 characters; they never reach a search string
(checks filter them in OpsX).

Every 5 minutes OpsX reads the **health report** (`GET /services/server/health/splunkd/details`, needs `list_health`)
of every tested Splunk connection. Without `list_health` the result is Unknown with "permission denied" and the fix.
The response shape is walked generically (features → leaf features with `health` and `reasons`); it is **not yet
recorded from the lab**.

With the health report OpsX also reads **server resources** from `_introspection` (`component=Hostwide` for CPU and
memory, `component=Partitions` for disk), last 30 min. The role must be able to search `_introspection`.

Checks also read `index=_internal source=*license_usage.log* type=Usage` (sum of `b` for the index, and the newest
entry for freshness) from the customer's local midnight to now on the customer's
own Splunk. This is the measurement of daily ingestion. Index names are validated (`[A-Za-z0-9_-]`) before they
are placed, quoted, in any search.

## Limits and failure handling
Connect timeout 5 s, read timeout 30 s, 2 retries with backoff (only when unreachable or timed out), answers capped at
5 MB. Failures are typed (`auth_failed`, `permission_denied`, `timeout`, `unreachable`, `untrusted_certificate`, `unavailable` (HTTP 503 — Splunk refused, its message is shown),
`bad_response`) and mean **the integration failed** — never that the customer is down.

## Verification status
- Request/response handling, typed errors, timeouts and pinning: tested (`server/src/connectors/*.test.ts`,
  self-signed HTTPS check). Fixtures in `server/test/fixtures/splunk/` are hand-written in Splunk's documented JSON shape
  and must be replaced by recorded lab answers.
- Against the AWS lab Splunk 10.6 servers: Connection Doctor verified on both servers (2026-10-27).
  Discovery searches: verified end to end against fake Splunk servers using the recorded Server 02 record;
  first run against the lab pending.
