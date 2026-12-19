# Reports and exports (final improvements part 6)

**Report** is in the header of every page with evidence, and Ctrl+P opens it too. It reads the page you are on, shows
the finished A4 pages, and gives them as PDF, PNG, CSV, a signed file, or to a manager. No page to leave, nothing to
collect by hand.

## Use it
1. Open what you want to report: a customer, a source, a problem, a filtered table, the matrix. Set filters and period first.
2. **Report** (or Ctrl+P). Change the title, leave out sections, add a note.
3. Choose who it is for:
   - **Engineers**: everything on the page, with technical detail. Secrets are always hidden.
   - **Customer**: only inside one customer. Searches and commands, other customers, staff names, OpsX's own servers, AWS
     identifiers, addresses and file paths are taken out by the server. The panel says how much was left out. Read it
     before you send it: the server knows names and patterns, not what a sentence means.
4. **Print or save as PDF**, **PNG** (the page you are looking at), **CSV** (every table and chart of the report),
   **Signed file** (verifies with OpenSSL, without OpsX), **To manager** (they open the same recorded report).

What you export is recorded first: it gets a number (`RPT-00012`), a SHA-256 fingerprint and an Ed25519 signature with
the same key as delivery proofs, and an activity-log entry (`report.generated`). It is listed under **Reports › Made from
your pages**: your own, or all of their customers' for a SOC lead or admin.

| For | Use |
|---|---|
| A manager, a customer, an audit | PDF |
| A ticket or a slide | PNG |
| Your own analysis | CSV (from the report, or the table's own Export) |
| Proof nobody changed it | Signed file, or a delivery check's Signed proof |

## What a document always says
Customer, resource, period and time zone, when and by whom, filters, the answer with its state, the evidence, how to
read the states, and its fingerprint. Findings are marked **Confirmed**, **Suspected, not confirmed** or **Not
available**; a cause is never stated as confirmed unless an engineer confirmed it. Every state has a shape as well as a
colour, and bars have patterns, so a greyscale print reads the same. Nothing depends on the browser's "background
graphics" setting.

## Coverage (checked on test data, 12 Dec 2026)
| Area | Report | Holds more than the open tab |
|---|---|---|
| Home | Operations summary | all customers and paths, not the first six |
| Customer: Overview, Environment, Telemetry (all 8 views), Problems, Changes, Map, Evidence | yes | |
| Server; Splunk: Overview, Health, Performance, Control, Diagnostics, Configuration | yes | |
| Fleet: Customers, Servers, Splunk, Server performance, Scheduled searches, Diagnostics, Forwarders | yes | every row, not the first page |
| Telemetry: Sources, Matrix, History, Volume & quality, Blind spots, Delivery check | yes | |
| One host, index or log type | Source report | all its views: log types, history, volume, alarms, related |
| A source, a problem, an AWS condition or a map box in a side panel | Report in the panel | |
| Alarm; situation | Alarm / Problem report | situation: all its views, findings first |
| Delivery check | its own document (verdict, periods, searches, signature) | |
| Ingestion & licence, Capacity, Baselines | yes | |
| AWS: Overview, Resources, Security, Cost, Accounts, one resource | yes | |
| Maps: customer, fleet, flow | the whole diagram, not the part on the screen, plus its boxes and links as tables | |
| Recovery: coverage, storage, schedules, activity, settings | yes | |
| Change history, one change, Workflows, Runs & approvals | yes | |
| Reports workspace documents | yes, same document system | |

Not offered: Settings pages, Add connection, My account (nothing but forms).

## How it works
`web/src/app/report/`: `source.ts` (how a page gives its data: `useBlock`, `useReportFacts`, `useAllTabs`, `capAll`),
`capture.ts` (reads the page into a document), `model.ts` (the document, page breaks, CSV), `figures.tsx` (charts for
paper), `paper.tsx` + `report.css` (the pages), `snapshot.ts` (diagrams and PNG), `generate.tsx` (the preview).
Server: `assurance/report-clean.ts` (what may be in a copy), `report-documents.controller.ts` (`/api/reports/documents`),
table `report_documents`.

A new page needs nothing to have a report. To make it better:
- a new chart or diagram: `const data = useBlock(() => ({ k: "bars", … }))` and `ref={data}`;
- what only the page knows (resource, findings, period): `useReportFacts({ … })`;
- a list that stops at N: `.slice(0, capAll(n))`; views of one object: `useAllTabs()`;
- never on paper: `data-no-report`; engineers only: `data-internal`.

## Limits
- A report holds at most 1,000 rows a table and 900 kB; above that it says so, and CSV holds the filtered table.
- It shows what the page has read. A live search that failed is reported as unread, not hidden.
- Page size is A4. Reports are kept until someone deletes them in the database; there is no clean-up job yet.
