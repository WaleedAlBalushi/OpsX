---
name: opsx-ui-page
description: Use when building or changing an OpsX frontend page, component, chart or diagram — layout, states, theme tokens, navigation or accessibility. Not for backend-only work.
---

# OpsX UI page

The rules are in `docs/frontend/design-language.md`, the parts in `web/src/app/ds.tsx`, `page.tsx` and `workspace.tsx`. Use them; don't invent new styles.

## Before coding
1. Name the page's **one primary question** and its owner API endpoint.
2. Find the closest existing page in `web/src/app/pages` and reuse its layout.
3. Give it one home in `web/src/app/nav.ts`. A resource never gets a second page (`docs/frontend/navigation.md`).

## Rules
- Status first, short; "Why? →" opens the detail. Deep evidence goes in tabs or detail pages.
- **States required:** loading, empty ("No customers yet → Add customer"), error, stale, not connected, partial data. An empty page must never look Healthy.
- **Theme tokens only** (light + dark). No hard-coded colours.
- Status = icon/label + colour, never colour alone.
- Charts: unit, window and aggregation labelled; gaps for missing data; no invented points.
- Diagrams: relationship type, direction and evidence limits; dashed = not confirmed.
- Accessibility: real `<button>`/`<a>`/`<label>`, keyboard reachable, 4.5:1 contrast, works at phone width.
- Max ~4 KPIs at the top. No duplicate titles, no raw JSON on overview pages.

## Done when
- [ ] All states implemented and checked
- [ ] Light and dark checked
- [ ] No console or TypeScript errors
- [ ] Route checked manually
