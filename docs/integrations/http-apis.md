# HTTP APIs in workflows

A workflow can read another system's API without code, through an **integration package**: a file that describes the sign-in and the operations.

1. An admin adds an HTTP connection: host, port, TLS, credentials.
2. An admin imports a package ([integrations.ts](../../server/src/execution/integrations.ts) checks it).
3. A SOC lead or admin other than the importer approves it. Each operation becomes a node in the editor.

| Guard | Rule ([http-api.ts](../../server/src/execution/http-api.ts)) |
|---|---|
| Where it goes | Always the connection's host. A workflow gives a path, never an address |
| Address | Resolved once, checked, then used: the name can't point elsewhere a moment later |
| Refused always | Loopback, link-local (cloud metadata), unspecified, multicast |
| Private addresses | Only if the admin allowed them on that connection |
| Methods | GET, and POST if the package declares it read-only. PUT, PATCH and DELETE never |
| Path values | One safe segment each |
| Answer | Limited in size and time; credentials never appear in the run |

Limits: no streaming, no file upload, no OAuth sign-in flows.
