# Frontend guide

A React 19 single-page app, built by Vite, served by nginx. Every address: [route-reference.md](route-reference.md). Every file: [component-reference.md](component-reference.md). Look and behaviour: [design-language.md](design-language.md). Where things live and why: [navigation.md](navigation.md).

## 1. Structure

<!-- diagram: frontend/structure -->
```mermaid
%% Purpose: the layers of the web app and which may use which.
flowchart TB
  main["main.tsx<br/>routes, sign-in gate"]
  shell["app/AppShell.tsx<br/>sidebar, header, context bar"]
  nav["app/nav.ts<br/>the one navigation registry"]
  pages["app/pages/*<br/>one file per workspace"]
  kit["Design system: page, workspace, status,<br/>table, matrix, charts, panel"]
  old["pages/*, console/*<br/>first-generation parts still embedded"]
  report["app/report/*<br/>reads a page into a document"]
  state["State: auth, scope, portfolio,<br/>problems-context"]
  api["api.ts<br/>fetch, errors, change note"]
  ui["components/ui<br/>Radix base components"]
  main --> shell --> pages
  nav --> shell & main
  pages --> kit --> ui
  pages --> old
  pages --> state --> api
  report --> pages
  shell --> report
```

<sub>Source: [structure.mmd](../diagrams/frontend/structure.mmd) · [SVG](../diagrams/frontend/structure.svg)</sub>
<!-- /diagram -->

| Layer | Files | Rule |
|---|---|---|
| Entry | [main.tsx](../../web/src/main.tsx) | Routes, the sign-in gate, forwarding of old addresses |
| Shell | [AppShell.tsx](../../web/src/app/AppShell.tsx) | Sidebar, header, *Back to*, search, report host |
| Registry | [nav.ts](../../web/src/app/nav.ts) | The only place that knows sections, tabs, breadcrumbs, redirects. A test keeps it and the routes in step |
| Pages | `app/pages/*` | One file per workspace. The header comment names its question and its API |
| Design system | `app/page.tsx`, `workspace.tsx`, `status.tsx`, `table.tsx`, `matrix.tsx`, `charts.tsx`, `panel.tsx` | Pages compose these; they don't invent their own |
| Base components | `components/ui/*` | shadcn/ui on Radix: focus, keyboard, dialogs |
| First generation | `pages/*`, `console/*` | Larger parts still embedded by new pages: the operation drawer, change forms, workflow editor, AWS map |

## 2. Getting data

<!-- diagram: frontend/data-flow -->
```mermaid
%% Purpose: how data reaches a page, and the states every page must have.
sequenceDiagram
  autonumber
  participant P as Page
  participant L as useLoad
  participant A as api.ts
  participant S as API
  P->>L: load function and its dependencies
  L-->>P: loading: skeleton, same size as the content
  L->>A: api.get
  A->>S: fetch, cookie sent by the browser
  alt 200
    S-->>A: JSON
    A-->>P: data: or empty, stale or not connected, each said in words
  else 401
    A-->>P: back to sign-in, the address is remembered
  else other error
    A-->>P: the API's own sentence, with Retry
  end
  P->>A: write: adds X-OpsX-Request: 1
  S-->>A: X-OpsX-Change: audit id
  A-->>P: note: recorded, Send to manager
```

<sub>Source: [data-flow.mmd](../diagrams/frontend/data-flow.mmd) · [SVG](../diagrams/frontend/data-flow.svg)</sub>
<!-- /diagram -->

- `useLoad(load, deps)` in [ui.tsx](../../web/src/ui.tsx) is the one way to load: it gives `data`, `error`, `loading` and `reload`, and ignores answers that arrive after the page moved on.
- [api.ts](../../web/src/api.ts) adds the write header, turns an error into the API's own sentence, and announces recorded changes, which is where the *Send to manager* note comes from.
- There is no global store. State lives where it is used; four contexts are shared:

| Context | Holds |
|---|---|
| `auth.tsx` | Who is signed in, role, stage |
| `scope.tsx` | Chosen customer, time window, refresh |
| `portfolio.tsx` | Customers and their state, for pickers and cards |
| `problems-context.tsx` | One count of open problems for every place that shows it |

- **The address is state.** Customer, window, view, filters and open panels are in the URL, so a link shows what you saw and *Back* works.

## 3. Customer context

<!-- diagram: frontend/global-vs-customer -->
```mermaid
%% Purpose: why the same thing never has two pages: global views summarize, the customer's workspace holds the detail.
flowchart LR
  subgraph g["Across all customers"]
    g1["Servers"]
    g2["Splunk"]
    g3["Telemetry"]
    g4["Ingestion & licence"]
    g5["Baselines"]
    g6["Problems, Change history, Recovery<br/>filtered by customer"]
  end
  pick["A row names its customer"]
  subgraph one["That customer's workspace"]
    c1["environment/server/:rid"]
    c2["environment/splunk/:rid"]
    c3["telemetry"]
    c4["telemetry?mode=ingestion"]
    c5["telemetry?mode=baselines"]
  end
  sh["Shared, internal and unassigned<br/>/servers/:id, /splunk/:id"]
  back["Back to … keeps where you came from"]
  g1 & g2 & g3 & g4 & g5 --> pick
  pick --> c1 & c2 & c3 & c4 & c5
  pick -.->|"no single customer"| sh
  one --> back --> g
```

<sub>Source: [global-vs-customer.mmd](../diagrams/frontend/global-vs-customer.mmd) · [SVG](../diagrams/frontend/global-vs-customer.svg)</sub>
<!-- /diagram -->

The header's customer filter appears only on lists that are split by customer; `headerControls()` in `nav.ts` names them. Inside a customer's workspace the address decides, not the filter.

## 4. States

Every page has all of them, in words:

| State | Shows |
|---|---|
| Loading | A skeleton as large as the content, so nothing jumps |
| Empty | Why it is empty and what would fill it |
| Stale | The data, with its age; the state counts as Unknown |
| Not connected | What to connect, and where |
| Error | The API's sentence and *Retry* |
| Not allowed | The control isn't offered; the API refuses as well |

**Hiding a button is comfort, not security.** The API checks every role itself.

## 5. Status, colour, charts

One shape and one word per state, so colour is never the only sign ([status.tsx](../../web/src/app/status.tsx)): ● Healthy, ▲ Degraded, ◆ Broken, dashed ○ Unknown. Tokens for light and dark are in `app.css` and `styles.css`.

- Charts are plain SVG or canvas ([charts.tsx](../../web/src/app/charts.tsx), [TimeChart.tsx](../../web/src/console/TimeChart.tsx)). A missing value is a gap, never zero.
- The matrix ([matrix.tsx](../../web/src/app/matrix.tsx)) draws on canvas, so hundreds of hosts by dozens of log types stay fast. Each state has its own mark.
- Maps use React Flow with ELK for layout, loaded only when a map opens.

## 6. Motion

[motion.ts](../../web/src/app/motion.ts): the shell and the tab row you stay on keep still; content arrives in 200 ms from the side you moved to; the highlight of the chosen tab, filter, time window or sidebar entry slides to its new place in 200 ms, and starts from where it is when you choose again quickly. A choice made with the keyboard doesn't move. Nothing waits for an animation. With *reduced motion* only a short fade is left. The one selected look and the logo: [design language](design-language.md#where-you-are-one-selected-look).

## 7. Widths

<!-- diagram: frontend/responsive -->
```mermaid
%% Purpose: what changes with the width of the window.
flowchart LR
  w1["1280 px and more<br/>sidebar open, side panel beside the list"]
  w2["768 to 1279 px<br/>figures wrap, wide rows drop columns,<br/>tables scroll inside their own box"]
  w3["Below 768 px<br/>sidebar as a drawer, one column,<br/>tab rows scroll sideways"]
  rule["The page itself never scrolls sideways"]
  w1 --> w2 --> w3
  rule -.- w2
```

<sub>Source: [responsive.mmd](../diagrams/frontend/responsive.mmd) · [SVG](../diagrams/frontend/responsive.svg)</sub>
<!-- /diagram -->

## 8. Reports and printing

`app/report/` reads the open page into a document ([capture.ts](../../web/src/app/report/capture.ts)), lays it out on A4 pages ([model.ts](../../web/src/app/report/model.ts), [paper.tsx](../../web/src/app/report/paper.tsx)) and exports PDF, PNG, CSV and a signed file. While it reads, tables show every row. Adding a page to it: [reports.md](../operations/reports.md).

## 9. Resources link to each other

<!-- diagram: frontend/canonical-resources -->
```mermaid
%% Purpose: one address per resource, and how related resources link to each other.
flowchart LR
  cust["Customer"]
  splunk["Splunk"]
  server["Server"]
  aws["AWS resource<br/>/aws/resource/:id"]
  source["Data source"]
  problem["Problem<br/>/issues/:id"]
  sit["Situation<br/>/issues/situations/:id"]
  app["Saved item<br/>/recovery"]
  change["Change"]
  cust --- splunk & server
  server ---|"hosts"| splunk
  server ---|"EC2 instance id"| aws
  splunk --- source
  source --- problem --- sit
  sit ---|"evidence, related"| server
  aws ---|"AWS condition"| problem
  server --- app
  change --- server
  change --- problem
```

<sub>Source: [canonical-resources.mmd](../diagrams/frontend/canonical-resources.mmd) · [SVG](../diagrams/frontend/canonical-resources.svg)</sub>
<!-- /diagram -->

## 10. Security in the browser

No token is readable by scripts. nginx sends a content security policy without inline code or styles, so styles are set through `element.style`, never as a `style` attribute in markup that is inserted.

## 11. Working on it

```bash
cd web && npm ci
npm run dev        # Vite; proxies /api (vite.config.ts)
npm run build      # types, then the bundle
npm test           # 132 tests of pure logic
```

Recipes: [CODE_MAP.md](../CODE_MAP.md#recipes). Before a new page: the checklist in [design-language.md](design-language.md#11-applying-this-to-a-page-checklist).

## 12. Limits

- One bundle of about 2.5 MB, without code splitting by route.
- No automated browser tests in the repository (the owner's decision); see [testing](../testing/README.md).
- First-generation parts are styled by their own CSS under `.legacy`.
