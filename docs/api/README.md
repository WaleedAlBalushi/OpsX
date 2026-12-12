# API guide

One REST API serves the web app, `opsxctl` and scripts. Every route with its inputs, answer and errors: [reference.md](reference.md). Machine-readable: [openapi.json](openapi.json) (OpenAPI 3.1).

## 1. Conventions

| | |
|---|---|
| Base | `http://127.0.0.1:5180/api` by default (`cli/opsxctl url`) |
| Format | JSON, UTF-8, times as ISO 8601 in UTC |
| Reads | `GET`, never change anything |
| Writes | `POST`, `PUT`, `PATCH`, `DELETE` **with the header `X-OpsX-Request: 1`** |
| Size | 100 kB; reports 1 MB; attachments 10 MB |
| Ids | UUIDs; a wrong one is 400 "Invalid id." |
| Caching | `no-store` |

## 2. Signing in

```bash
curl -c jar -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' \
  -d '{"username":"ada","password":"<password>"}' http://127.0.0.1:5180/api/auth/login
curl -b jar http://127.0.0.1:5180/api/auth/me
```

The session is the cookie `opsx_session`, valid for 8 hours. There are no API tokens; a script signs in with its own account.

## 3. Errors

```json
{ "statusCode": 400, "message": "Say why (at least 5 characters).", "error": "Bad Request" }
```

| Status | Meaning |
|---|---|
| 400 | An input is wrong; the message says which |
| 401 | Not signed in, or the session ended |
| 403 | The header is missing, the role or the customer isn't allowed, or the password must be changed first |
| 404 | It doesn't exist, **or you may not know that it does** |
| 409 | The state changed, or something still depends on it |
| 502, 503 | The system behind it didn't answer |
| 500 | A fault in OpsX: `cli/opsxctl logs api` |

## 4. Examples

Values are invented.

**What is wrong now?**
```bash
curl -b jar 'http://127.0.0.1:5180/api/situations'
```
```json
{ "situations": [ { "id": "…", "title": "fw01 not reporting", "condition": "broken", "customer": "Aster Finance", "issues": 3, "opened_at": "2026-12-12T08:51:00Z" } ], "resolved": [] }
```

**Did we receive it?**
```bash
curl -b jar -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' \
  -d '{"customerId":"…","kind":"host","subject":"fw01","from":"2026-12-11T00:00:00Z","to":"2026-12-12T00:00:00Z"}' \
  http://127.0.0.1:5180/api/delivery
```

**Check the activity log**
```bash
curl -b jar http://127.0.0.1:5180/api/activity/verify
```

## 5. Recorded changes

The answer to a write carries `X-OpsX-Change: <audit id>`. That id opens the change in *Change history* and can be shared with a manager.

## 6. Who uses which route

*Used by* in the reference is found by searching the repository. 25 routes are **API only**: they work and are tested or documented, but no page calls them. Examples: `PUT /workflows/settings`, `POST /recovery/retrieve`, `GET /aws/compare`.

## 7. Stability

There is no version in the path. The web app and the API are released together. A script should pin a release tag and read [CHANGELOG.md](../../CHANGELOG.md) before updating.
