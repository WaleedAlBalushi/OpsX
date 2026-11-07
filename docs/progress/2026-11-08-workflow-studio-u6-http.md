# 2026-11-08 · Workflow Studio U6: HTTP requests and integration packages

Fifth step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in §10). A new system's API can be described as a
package and used in workflows without code.

## What changed
- Migration `202611171000_integration_packages.sql`. `server/src/execution/`: `http-api.ts` (guards, client),
  `integrations.ts` (manifest, requests), `api.ts` (connections, Doctor, packages), `packages.controller.ts`.
- Nodes `http.request@1`, `integration.action@1` (`server/src/workflows/nodes/http.ts`); the catalog lists each
  approved operation as its own entry.
- HTTP API settings in Setup › Connections; Workflow Studio › API integrations page; palette and forms for package
  operations.

## Verified (throwaway stack + throwaway API `opsx-v2-check-api`, go-httpbin v2.15.0; test data only)
- Doctor: private address refused until allowed; `169.254.169.254` refused even with private allowed; bearer
  accepted (`/bearer` 200); missing header name refused.
- HTTP request: query (with `{{= }}`) and a custom header sent; 418 failed only its step; a redirect to the metadata
  address returned as 302, not followed; a workflow's own `Authorization` refused; a connection reserved for a
  package refused.
- Packages: a DELETE operation refused (ADR-0009); the importer couldn't approve; after approval (another approver
  simulated on the throwaway database) three operations appeared in the palette; runs: output expression
  ("Sample Slide Show"), path + enum query, POST search with a typed body (`limit: 50` from `{{= 25 * 2 }}`);
  `../admin` refused by the pattern; a connection not set up for the package refused; calls in the audit log.
- Server tests pass (unit: manifest rules, request building, address / path / header guards), web 13, builds clean;
  API integrations, Connections and the workflow page without errors or sideways scrolling at 390 and 1440 px.

## Notes
- Not built: pagination, OAuth client credentials, mTLS; editing an existing connection's settings (create a new one).
