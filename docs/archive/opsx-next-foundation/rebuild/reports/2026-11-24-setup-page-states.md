# Setup page: show the command as code, and say when the API is down (pipeline demo)

Class: U · Status: Locally Verified · Branch: `rebuild/unified-soc-platform` @ `825bc16` + uncommitted · Developer 1

## 1. Requirements
- C1: The setup page footer shows `cli/opsxctl init` as code, with no literal backticks.
- C2: When `/api/v1/auth/state` fails, the page says the API isn't answering and offers a retry. Before this
  change it showed the form, which could only fail on submit.

Must not change: the setup form and its fields, and the redirect to `/login` when setup is done.

## 2. Investigation
- Map §12: `apps/web/src/pages/auth.tsx` (`SetupPage`).
- Reuses `DataState kind="error"` (`components/opsx/data-state.tsx`) and `AuthCard`.
- No API, database or test changes; `apps/web` has no unit tests yet.

## 3. Design
- `footer` becomes a node containing a `<code>` element.
- An `if (state.error)` branch renders `DataState` with `onRetry={state.refetch}` inside the same card.

## 4. Implementation
- `apps/web/src/pages/auth.tsx`.
- `apps/web/vite.config.ts`: `OPSX_DEV_API` lets Vite use the local stack's API, for browser checks.

## 5–6. Checks
- `scripts/check.sh` quick: PASS (secrets, format, typecheck, unit 126/126). Summary in `.pipeline/20261124T034323Z-quick.md`.
- `scripts/check.sh full`: PASS (build, integration 75/75, audit 0 vulnerabilities). Summary in
  `.pipeline/20261124T033829Z-full.md`. That run covered all of today's changes except the final `auth.tsx` edit.

## 7. Security
Not applicable: no new endpoint, data, input or secret. The error text comes from `messageOf()` (HTTP status only).

## 8. Browser (built-in browser, Vite on `:5281` against the local stack at `:5280`)

| Check | Result |
|---|---|
| Footer at 1440 px and 960 px | Text "printed by cli/opsxctl init", no backtick, `<code class="font-mono">` element; no horizontal scroll |
| Normal load | `GET /api/v1/auth/state` 200; no console errors; form unchanged |
| API down (`web-dev-api-down`, Vite proxying to a closed port) | "The OpsX API isn't answering · Request failed (502) · Try again" |
| Try again | Sends new requests, shows "Loading…", then the error again |
| Console in the API-down test | Only the expected 502 responses |

## 9. Server
Not needed by itself: it ships with the next server package.

## 10. Acceptance
C1 and C2 are met with the evidence above. The owner's acceptance is pending.
