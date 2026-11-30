# OpsX information architecture restructure: proposal

Status: **agreed by the owner on 30 Nov ("Agree, start S1")**. S1 is built (progress row IA-S1 in `V3_PROGRESS.md`). Written 30 Nov 2026 from the real repository
(`web/src/app/nav.ts`, `web/src/main.tsx`, the object pages) at `1e6f7e5`. No Phase 5 work is part of this.

Goal (owner): one connected SOC engineering platform. *Open a customer → understand its environment → find a problem →
investigate → reach the right infrastructure, logs and files → collect evidence → take an approved action → verify.*
Customer-specific work belongs with the customer; cross-customer work belongs in shared workspaces.

---

## 1. What the audit found

Today: **10 sections, 27 sidebar entries, 41 views (tabs), 74 live routes, 56 `/classic` routes.**

The platform is organised by **feature** (Telemetry, Splunk, Configuration, Server files, Map, AWS…). An engineer
working on one customer's problem crosses 4–6 sections. Four structural problems cause most of the noise:

1. **No server workspace.** The same machine appears in five places, each with its own picker:

   | Place | URL |
   |---|---|
   | Splunk environment page | `/infrastructure/:id`: Overview, Performance, Health & queues, Control |
   | EC2 Resource 360° | `/aws/resource/:rowId` |
   | Registered servers | `/workflows/servers` |
   | Configuration Explorer targets | `/splunk/config` |
   | Server files targets | `/servers/files` |

   Nothing ties them together, though the data does: `servers` carries `aws_instance_id`, `splunk_host` and
   `customer_id`, and the config targets carry `serverId` and `instanceId`.
2. **The customer page is a hub that sends you away.** Customer 360°'s Telemetry and AWS tabs are redirects to the
   global pages (`/telemetry?customer=…`, `/aws?customer=…`). Splunk, files, configuration, changes and problems have
   no place in it at all.
3. **The same job in several places.**

   | Job | Where it appears today |
   |---|---|
   | Two file explorers | Configuration (Explorer, Effective, Changes, Access) and Server files (Explorer, Access), on the same servers |
   | Changes and events | What changed, Activity log, Change history (filter), Operations queue, AWS Explore changes, AWS Security changes |
   | Diagrams | Map has 6 views (Fleet, Architecture, Telemetry flow, Impact, Dependencies, AWS network); Customer 360° has Topology and the data path; Resource 360° has its own map |
   | "Access" set-up | Five places (Search studio › Access, Configuration › Access, Server files › Access, Automation › Access with 3 views, Settings › Connections). Splunk control set-up sits on the environment page |
4. **Customer-specific detail presented as global lists.**
   - The Telemetry Matrix, History, Volume, Blind spots, Delivery check, Ingestion detail and Baselines are all
     per-customer questions, but live in global sections with a customer filter.
   - Delivery check is a page, though it's an action on one source.

## 2. The model: three kinds of workspace

| Kind | What it is | Examples |
|---|---|---|
| **Customer workspace** | Everything about one customer, with shared infrastructure clearly marked "Shared" | Aster Finance: its environment, telemetry, problems, changes, map, evidence |
| **Object workspaces** (opened from a customer or a fleet list, keep the customer in the breadcrumb) | One server, one Splunk environment, one AWS resource, one investigation | `opsx-splunk-01`: health, Splunk, files, logs, actions |
| **Shared workspaces** | Work that is genuinely cross-customer | Shift board, problem queue, fleet infrastructure, Search Studio, change and approval queue, automation, reports, settings |

Rule for every capability: if its first question names one customer or one server, it lives in that workspace. If it
compares customers or acts on many, it stays shared and opens the object when you pick one.

## 3. Proposed navigation

**Sidebar: 8 sections, 14 entries (today 10 sections, 27 entries).**

| Section | Entries | Question it answers |
|---|---|---|
| **Home** | Shift board | What needs me now, across every customer? |
| **Customers** | Customers → customer workspace | What did we promise each customer, and is it delivered? |
| **Problems** | Queue · Maintenance | What is wrong across the fleet, and who is on it? |
| **Infrastructure** | Servers · Splunk · AWS · Fleet map · Backup & DR | What do we run, for whom, and is it healthy? |
| **Search** | Search Studio | What does the data say, across one or many Splunks? |
| **Changes** | Approvals & operations · Timeline | What is changing, is it approved, did it work? |
| **Automation** | Workflows · Playbooks | What runs by itself, and did it work? |
| **Reports** | Reports · KPIs | What can we prove for a period? |

Settings moves to the bottom of the rail (gear icon), with Connections, Integrations & access, Users, Audit, Platform
health and Lab. My account stays in the user menu.

### Customer workspace: `/customers/:id/<section>`

One header band:
- the customer's state, mode (live / onboarding) and open problems;
- one section row.

**Sections:**

| Section | Holds | Replaces |
|---|---|---|
| **Overview** | Promise vs evidence per service, open problems, last changes, ingestion today | Customer 360° Overview |
| **Environment** | The customer's servers, Splunk environments and AWS resources as one list (shared ones marked); click opens the object workspace | Splunk tab, AWS redirect, parts of Topology |
| **Telemetry** | Sources (with Matrix, History, Volume & quality, Blind spots as view modes of one list), Ingestion & licence, Baselines; Delivery check as a button on a source | Global Telemetry views, Ingestion detail, Baselines, Customer 360° Setup |
| **Problems** | This customer's alarms and situations, each opening its investigation | Queue filtered |
| **Changes** | Change requests, operations and the timeline for this customer | Changes filtered, Activity filtered |
| **Map** | One layered diagram (architecture, telemetry flow, impact as layers) | Map › Architecture, Telemetry flow, Impact; Customer 360° Topology |
| **Evidence** | Evidence collected in this customer's investigations, and the service report | Customer 360° Evidence, Reports per customer |

### Server workspace: `/servers/:id/<section>` (new)

Reached from a customer's Environment, Customers › Servers (All customers), an investigation, or Resource 360°. The breadcrumb is
*Customer › Environment › server*, or *Customers › Servers › server* when shared.

| Section | Holds | When shown |
|---|---|---|
| **Overview** | Health, CPU / memory / disk, EC2 facts, which customers use it, open problems | Always |
| **Splunk** | Service state (live), Start / Restart / Stop through approvals, operation progress, performance, health & queues | When the server hosts a connected Splunk |
| **Files** | **One File Explorer**: the filesystem (file reader), and for Splunk paths the configuration features: btool Effective, setting meanings from `.spec`, related `splunkd.log`, compare, metadata, search, **Save as evidence** | File reader and/or Splunk config reader set up |
| **Logs** | `splunkd.log` diagnostics and the recent service log | Splunk hosted |
| **Activity** | Changes, operations and audit events on this server | Always |

The two readers stay separate on the server (different users and scopes, ADR-0014/0015). The UI picks which reader
answers each path. Editing stays deferred and off.

The **Splunk environment** (a Splunk REST connection, possibly several servers) keeps a small object page:
- health, scheduled searches, forwarders and licence;
- each server listed, linking to its server workspace.

## 4. Capability by capability

**Who uses each one:**
- E = engineer on shift
- L = SOC lead
- A = admin

| Capability (today) | Who | Belongs to | Global or customer | Duplicate today | Proposed home | First view / on demand |
|---|---|---|---|---|---|---|
| Shift board `/` | E, L | Fleet | Global | Problems queue (part) | Home | Worst problems, waiting approvals / detail on click |
| Problem queue, situations | E, L | Customer + fleet | Both | AWS investigations list, AWS Security › Investigations | Problems (fleet), Customer › Problems | Ranked queue / investigation page |
| Investigation page | E | Customer, server | Customer | none | Object page; gains a **Related** panel (§6) | Hypothesis, evidence / logs, files on demand |
| Customer 360° | E, L | Customer | Customer | redirects to Telemetry, AWS | Customer workspace | Promise vs evidence / sections |
| Telemetry sources and views | E | Customer | Customer | global + customer filter | Customer › Telemetry; global stays as a **fleet summary** only | Sources not reporting / matrix, history as modes |
| Delivery check | E | Source | Contextual action | Problems and Telemetry | Button on a source | — |
| Ingestion overview | L | Fleet | Global | Customer detail page | Infrastructure › Splunk (licence, fleet) and Customer › Telemetry › Ingestion | Allowance per customer / days, hours |
| Baselines | E, L | Customer | Customer | Telemetry and Customer Setup | Customer › Telemetry › Baselines | Decisions waiting / versions |
| Splunk environments, performance, diagnostics, scheduled searches, forwarders | E | Splunk environment, server | Both | environment page tabs | Customers › Splunk (fleet list, All customers) → environment page → server workspace | Health / queues, logs on demand |
| Splunk Control | E, L | Server | Server | — | Server › Splunk | Live state / actions |
| Configuration Explorer + Server files | E | Server | Server | two explorers | Server › Files (one explorer) | Tree + file / Effective, meanings, logs on demand |
| Search Studio | E | Many Splunks | Global | — | Search (one item, its 5 views as modes in one tool) | Search box / library, runs, macros in a side panel |
| AWS command center, explore, security, cost, accounts | E, L, A | AWS account (shared) | Global | Map › AWS network, investigations | Infrastructure › AWS; per resource: Resource 360° | Account state / detail |
| Resource 360° | E | AWS resource | Object | Server page (for EC2) | EC2 instance: same page as the server workspace when registered; other resources keep Resource 360° | — |
| Map (6 views) | E, L | Customer, fleet | Both | Customer topology, Resource map | Customer › Map (layers); Infrastructure › Fleet map; AWS network in Infrastructure › AWS | Problems on the map / layers |
| Dependencies | E | Resource | Contextual | Map view | "Depends on / used by" on server and resource pages | — |
| Change requests, Operations | E, L | Customer, server | Both | Activity, What changed | Changes › Approvals & operations; Customer › Changes; Server › Activity | Waiting for me / history |
| What changed + Activity log | E, L | Fleet | Global | each other, AWS changes | Changes › **Timeline** (one stream, filters by source and customer) | Last 24 h / filters |
| Workflows, runs, playbooks | E, L | Fleet | Global | Runs as own entry | Automation › Workflows (runs inside), Playbooks | — |
| Automation access (servers, commands, APIs) | A | Fleet | Global | four other Access views | Settings › **Integrations & access** | — |
| Reports, KPIs | L | Customer / fleet | Both | Customer Evidence | Reports (fleet); Customer › Evidence (per customer) | — |
| Connections, users, audit, platform, lab | A | Platform | Global | — | Settings | — |

## 5. Capabilities to merge, move or turn into actions

**Merge:**
- Configuration Explorer + Server files → **Server › Files**.
- What changed + Activity log + change history → **Changes › Timeline**.
- Map's 6 views → **one map with layers**, in three places (customer, fleet, AWS).
- Runs & approvals → inside Workflows.
- The five Access set-ups and Splunk control set-up → **Settings › Integrations & access**, with a guided server
  onboarding.

**Move into the customer:** Telemetry views, Ingestion detail, Baselines, customer topology, customer problems,
changes and evidence.

**Move into the server:** Splunk control, Splunk environment performance and health tabs (per server), both explorers,
`splunkd.log` diagnostics, server-level activity.

**Stay global:**
- Home, Problems queue, Infrastructure fleet lists, AWS account, Search Studio.
- The approvals and operations queue, Timeline, Automation, Reports, Settings.
- A fleet Telemetry summary and the fleet ingestion and licence view.

**Become contextual actions:**

| Action | Where it appears |
|---|---|
| Delivery check | On a source |
| Search this in Search Studio | Customer, server and source; carries the customer and its Splunks |
| Open files at this path | Investigation, server |
| Save as evidence | Files, logs, Effective |
| Request a change / operation | Server, resource |
| Run playbook | Problem |
| Dependencies | Server, resource |

**Search from context:** opening Search Studio from Aster selects Aster's Splunks. Others can be added explicitly, and
role access is unchanged.

## 6. Investigation ↔ evidence workflow

On every investigation (alarm or situation), a **Related** panel shows, for the affected customer:
- the affected server: link to its workspace;
- its Splunk configuration places that can explain this kind of problem: the existing `config-hints.ts`, opened
  directly in Server › Files or Effective;
- related logs: `splunkd.log` filtered by the components involved;
- recent changes on that server: Timeline filtered;
- service status: Splunk control's last state, refreshing.

All are worded as leads ("may explain"), never as a cause.

Evidence keeps today's guarantees: OpsX re-reads on the server, stores it immutably with its hash, audited,
secrets masked on the server. It gains:
- **customer** and **server** on each record, shown on the evidence card;
- log excerpts as a third kind, besides file and effective view. This needs a small additive migration.

## 7. Compatibility (nothing is lost)

- **URLs:** every live and `/classic` address keeps working. Old addresses redirect to their new home with the query
  kept, through the existing `REDIRECTS` mechanism and `nav.test.ts`. Examples:

  | Old | New |
  |---|---|
  | `/telemetry?customer=X` | `/customers/X/telemetry` |
  | `/splunk/config?target=…` | `/servers/:id/files?…` |
  | `/servers/files?server=…` | `/servers/:id/files` |
  | `/infrastructure/:id?tab=control` | `/servers/:sid/splunk` |
  | `/topology/architecture?customer=X` | `/customers/X/map` |
  | `/issues/changed`, `/activity` | `/changes/timeline` |

  Deep links from emails (change decisions) don't change.
- **APIs:** unchanged. This is a UI and navigation restructure. The only server additions: one "server workspace"
  read that joins what the server registry already links, the evidence fields in §6, and live status polling (§8, S6).
- **Security:** RBAC per route and per action, approvals, Admin Override rules, audit and the readers' safeguards stay
  exactly as they are. Unified screens call the same endpoints with the same role checks.
- **Customer context:** carried in the URL (`/customers/:id/…`), so Back, reload and shared links keep it.

## 8. Implementation plan (ordered by impact; each stage pushed, then checked by the owner on the lab)

| Stage | What | Why first |
|---|---|---|
| **S1. Skeleton** | New sidebar (8 sections), customer workspace and server workspace shells with their section rows, redirects for every old address, breadcrumbs carrying customer → server | Every later stage plugs into it; this is where most navigation noise goes |
| **S2. Server workspace** | Overview, Splunk (control and health moved in), **one File Explorer** (both readers, Splunk features on Splunk paths), Logs, Activity | The owner's two concrete pains: Splunk control and files outside the customer context |
| **S3. Customer workspace** | Environment list (shared marked), Telemetry (sources with view modes, ingestion, baselines, delivery check as an action), Problems, Changes, Map (one layered map), Evidence | Makes the customer the centre |
| **S4. Investigation workflow** | Related panel; evidence with customer and server; log excerpts as evidence (**implemented 30 Nov**, lab check pending) | Connects monitoring, investigation, files and evidence |
| **S5. Shared workspaces** | Changes › Timeline merge; Search Studio as one tool with context from customer and server; Infrastructure fleet lists; Settings › Integrations & access | Removes the remaining duplicates |
| **S6. Phase 2 UX** | Splunk service state and operation progress refresh by themselves (short polling of OpsX's stored state; the operator already records each step); guided server onboarding (each step checked; anything touching IAM or AWS stays a step the owner does) | Owner feedback on Phase 2 |
| **S7. Visual pass** | One header band per workspace, fewer cards, full / half / small screens | After structure settles |

Nothing is removed in S1–S7: old pages stay under `/classic` until the owner accepts the new structure (milestone 10).

## 9. Decisions needed before S1

1. **Approve the 8-section sidebar** (§3), or say what to move.
2. **Server workspace keyed by OpsX's server registry** (`servers`, Settings › Integrations & access › Servers): a
   machine is registered once, and Splunk environments, EC2 resources and both readers link to it. Agreed?
3. **Telemetry:** detail inside the customer, and a fleet summary page kept global. Agreed?
4. **One Integrations & access area in Settings** for all set-ups (connections, readers, Splunk control, automation
   access), with the guided onboarding in S6. Agreed?
