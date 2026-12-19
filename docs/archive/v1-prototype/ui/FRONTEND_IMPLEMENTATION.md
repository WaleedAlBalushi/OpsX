# Frontend Implementation and Extension Guide

**Reference:** merged React 19 / TypeScript 7 / Vite 8 implementation. Libraries: React Router 7, `@xyflow/react`, Recharts 3 and `lucide-react`. Source: `frontend/src/`.

## Architectural ownership

- `main.tsx`: app mount and global CSS (`styles.css`, `pipeline.css`, `theme.css`).
- `Workspace.tsx`: one `BrowserRouter`, global shell, navigation, route table, Change Approval entry and responsive sidebar.
- `workspace.css`: shared shell tokens, page frame, sidebar, toolbar and breakpoints.
- `lib/api.ts`: `getJson<T>(path,signal)` fetches `/api${path}`; `vite.config.ts` rewrites `/api` to the local API port 3000.
- `components/*.tsx`: domain pages; current feature CSS files provide screen-level styles pending shared token consolidation.

## UI data-flow lifecycle

```mermaid
flowchart LR
  Route[React Router URL] --> Scope[Customer / Service / Device Scope]
  Scope --> Fetch[API getJson with AbortSignal]
  Fetch --> Shape[Typed response + defensive validation]
  Shape --> View[Summary + chart/diagram + inspector]
  View --> Drill[Select item or navigate to next scope]
  Drill --> Route
```

Current pages typically set up a 30-second UI refresh interval. Keep interval cleanup, `AbortController` cancellation on scope change/unmount, fetch error labels and stale/partial response display. Do not fire a new request on each render or silently retry forever.

## Route extension process

1. Decide whether the feature belongs to an existing detail tab or a new independent workspace using `DESIGN_SYSTEM.md`.
2. Use an existing `getJson` endpoint or agree a typed canonical backend response first; no direct Splunk/SQL calls from browser.
3. Build a focused component under `frontend/src/components/`; keep it small enough to reason about and split list/chart/inspector subcomponents when necessary.
4. Reuse shell, status, chart and panel conventions; avoid new arbitrary CSS namespaces.
5. Provide back links and route-level deep-link support; update sidebar only when an independent top-level operational purpose is justified.
6. Test browser refresh on deep route, light/dark, mobile, unknown/stale, empty, loading and server failure, then `npm run build`.
7. Update `ui/UI.md`, `ui/DESIGN_SYSTEM.md` (for new reusable interaction), `api/API.md` if needed, and product feature matrix.

## Interpretation of React Flow and Recharts

**React Flow**: service topology (`ServiceWorkspace`) is populated from actual configured `topology.nodes` and `topology.edges`; a `DEPENDS_ON` graph direction is transformed for left-to-right display. Internal architecture (`InfrastructureCommandCenter`) is a documented fixed/reference diagram of four lab services. **Neither** is automatic link discovery. Panel inspector is the only place for full node details.

**Recharts**: device history is bounded to 24h per metric/mount; platform/SIEM/lab charts are sampled to the latest value per 5-minute bucket over six hours. Preserve null/missing readings; provide tooltip labels, units, explicit range and provenance. SIEM license is a rolling 24h quantity repeatedly measured, not per-five-minute throughput. Lab delivered counter is cumulative HEC submissions, not verified indexed events.

## Practical examples and pitfalls

- The `/customer-issues` list returns **`{ summary, issues }`**, not an array; don't forget destructuring.
- A recent assurance evaluation timestamp is not evidence freshness; inspect `observedAt`/confidence and label accurately.
- Do not use nested browser routers inside pages; the shell already owns routing.
- Do not call the frontend-only approval flow "approved change execution".
- Keep user-selected customer ID, environment ID and service ID together when linking to contextual service routes.
- Internal issue tickets and customer issue tickets have different APIs and UI owners.
- Avoid unbounded `.map` of large metrics/events lists; add API pagination, sampling and search rather than rendering thousands of cards.
- Full page CSS currently mixes global legacy button overrides and feature-level styles; test both themes and inspect CSS specificity.

## Performance and accessibility

The recent user-reported build succeeded but emitted a >500kB chunk warning (~922kB minified JS). Future improvement: lazy-load large routes and the React Flow/Recharts modules, measure real bundle/chunk loading, and retest route transitions. Do not hide the warning by increasing threshold alone. Make interactive nodes keyboard-usable (a gap in custom diagram interactions), use labeled controls, show state in text and preserve visible focus.

## Suggested incremental shared component refactor (planned)

Extract `PageHeader`, `MetricStrip`, `StatusBadge`, `EvidenceDrawer`, `EmptyState`, `ChartPanel`, `DiagramPanel`, `InvestigationLink`; move repeated color/spacing semantics to CSS tokens; retire hidden legacy topbars; remove unused components only after import graph and route tests. This is a proposed improvement, **not already implemented**.