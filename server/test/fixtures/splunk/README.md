# Splunk fixtures

Hand-written in the shape of Splunk's REST answers (`output_mode=json`). No secrets, no customer data.
Replace each file with a recorded lab response (token and customer values removed) once recorded.

| File | Request |
|---|---|
| `current-context.json` | `GET /services/authentication/current-context?output_mode=json` |
| `current-context-admin.json` | same, for an over-privileged account |
| `search-internal-count.json` | oneshot `| tstats count where index=_internal` |
| `search-by-index.json` | oneshot `| tstats count max(_time) as last_time where index=* by index` |
| `search-empty.json` | oneshot search with no results |
