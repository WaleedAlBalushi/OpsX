# Documentation tools

Plain Node scripts, no extra packages. They read the repository and write into `docs/`. Nothing here runs in the product.

| Script | Writes | From |
|---|---|---|
| `api.mjs` | `api/reference.md`, `api/openapi.json` | Controllers, through the TypeScript compiler |
| `modules.mjs` | `backend/module-reference.md`, `frontend/component-reference.md` | File headers, exports and their comments |
| `routes.mjs` | `frontend/route-reference.md` | `main.tsx`, `nav.ts` |
| `database.mjs <container>` | `database/schema-reference.md`, `diagrams/database/*.mmd` | The catalog of a database built by the migrations |
| `diagrams.mjs` | The diagram blocks in documents, the SVG files, `diagrams/README.md` | `diagrams/**/*.mmd` |
| `coverage.mjs` | `COVERAGE.md` | All of the above |
| `audit.mjs` | `security/audit-coverage.md`; fails when a writing route or table has no decision | Controllers, `request-context.ts`, `audit-decisions.json` |
| `check.mjs` | Nothing; fails on a broken link, a stale generated file or an unused diagram | |

Run `npm ci` in `server` and `web` first: the scripts use TypeScript and ELK from there.

```bash
node docs/tools/api.mjs && node docs/tools/modules.mjs && node docs/tools/routes.mjs && node docs/tools/audit.mjs
node docs/tools/diagrams.mjs && node docs/tools/coverage.mjs && node docs/tools/check.mjs
```

## Diagrams

Sources are Mermaid, which GitHub draws in the documents. `render.mjs` draws the SVG files itself. It reads the part of Mermaid used here and refuses everything else, so it also checks the syntax.

| Kind | Allowed |
|---|---|
| `flowchart LR\|TB` | `id["text"]`, `("…")`, `(["…"])`, `[("…")]`, `{"…"}`, `{{"…"}}`, `<br/>`, nested `subgraph id["title"]`, `-->`, `-.->`, `==>`, `---`, `<-->`, labels `-->|"text"|`, `classDef`, `class` |
| `sequenceDiagram` | `participant x as …`, `actor`, `->>`, `-->>`, `-x`, notes, `alt`, `opt`, `loop`, `par`, `autonumber`. No semicolon in a text: Mermaid ends the line there |
| `stateDiagram-v2` | `state "…" as x`, `x --> y: text`, `[*]`, `note right of x: …` |
| `erDiagram` | Written by `database.mjs` |

The first line of each source says what the diagram is for. To use one, put this pair into a document and run `diagrams.mjs`:

```text
<!-- diagram: security/sign-in -->
```mermaid
%% Purpose: signing in, the lock, and what the browser holds afterwards.
sequenceDiagram
  autonumber
  actor P as Person
  participant A as API /auth
  participant D as Database
  P->>A: POST /auth/login username, password
  A->>D: find the user (lower case)
  alt unknown username
    A->>A: verify against a dummy hash, so the time is the same
    A-->>P: 401 Username or password is wrong
  else locked
    A-->>P: 401 Account locked, try again after 15 minutes
  else wrong password
    A->>D: failed_attempts + 1, atomically
    Note over A,D: the 5th failure sets locked_until = now + 15 min
    A-->>P: 401 Username or password is wrong
  else right password
    A->>D: reset the counter, only if nothing locked it meanwhile
    A->>D: store SHA-256 of a random 32-byte token, 8 h
    A-->>P: cookie opsx_session: HttpOnly, SameSite=Strict
    Note over P,A: a temporary password allows only choosing a new one
  end
```

<sub>Source: [sign-in.mmd](../diagrams/security/sign-in.mmd) · [SVG](../diagrams/security/sign-in.svg)</sub>
<!-- /diagram -->
```
