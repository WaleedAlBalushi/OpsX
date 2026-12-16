# Navigation and where things live

**Source of truth:** [web/src/app/nav.ts](../../web/src/app/nav.ts). Its test ([nav.test.ts](../../web/src/app/nav.test.ts)) fails when a route has no home, an entry has no route, a tab repeats a sidebar entry, or a redirect leads nowhere. The generated table of every address: [route-reference.md](route-reference.md).

<!-- diagram: frontend/navigation-map -->
```mermaid
%% Purpose: the navigation registry (web/src/app/nav.ts) on one landscape page: OpsX, its nine sections in sidebar order with the question each answers, and under each section its pages in registry order (address, then its tabs). ° not in the sidebar: opened from a tab row, search or a link. Roles in brackets; leads = SOC lead and admin.
flowchart TB
  opsx["OpsX<br/>Sections in sidebar order, each with its pages below (name, address, tabs)<br/>° not in the sidebar: opened from a tab row, search or a link · leads = SOC lead and admin"]:::root

  home["Home<br/>What needs me now,<br/>across every customer?"]:::section
  cust["Customers<br/>What did we promise<br/>each customer, and<br/>is it delivered?"]:::section
  search["Search<br/>What does the data say,<br/>in one or many Splunks?"]:::section
  prob["Problems<br/>What is wrong across<br/>the fleet, why, and<br/>is it fixed?"]:::section
  infra["Infrastructure<br/>What runs in the cloud,<br/>how is it connected,<br/>and can we recover it?"]:::section
  chg["Changes<br/>What changed, who did it,<br/>and did it work?"]:::section
  auto["Automation<br/>What runs by itself,<br/>and did it work?"]:::section
  rep["Reports<br/>What can we prove<br/>for a period?"]:::section
  set["Settings<br/>Connections, people<br/>and the platform itself"]:::section

  h1["Shift board<br/>/"]

  c1["Customers<br/>/customers"]
  c2["Servers °<br/>/servers"]
  c3["Splunk °<br/>/splunk<br/>Environments<br/>Server performance<br/>Scheduled searches<br/>Forwarders"]
  c4["Telemetry °<br/>/telemetry<br/>Overview · Blind spots<br/>Volume & quality"]
  c5["Ingestion & licence °<br/>/ingestion<br/>All customers<br/>Capacity warnings"]
  c6["Baselines °<br/>/connections/baselines"]

  q1["Search studio<br/>/splunk/search<br/>Search · Library · Macros<br/>Runs · Access"]

  p1["Queue<br/>/issues"]
  p2["Situations & maintenance<br/>/issues/situations"]
  p3["AWS problems °<br/>/aws/investigate"]

  i1["Cloud<br/>/aws<br/>Overview · Resources<br/>Security · Cost · Accounts"]
  i2["Fleet map<br/>/topology<br/>Fleet · Architecture<br/>Telemetry flow · Impact<br/>Dependencies · AWS network"]
  i3["Recovery & Portability<br/>/recovery"]

  g1["Change history<br/>/changes"]
  g2["Change requests °<br/>/changes/requests<br/>filter: Waiting for a decision<br/>Scheduled · Decided"]
  g3["Operations queue °<br/>/aws/operations"]

  a1["Workflows<br/>/workflows<br/>Workflows · Runs & approvals"]

  r1["Reports<br/>/reports"]

  s1["Add connection<br/>/connect · not viewers"]
  s2["Connections<br/>/connections<br/>Onboarding & doctor<br/>Manage · Notifications<br/>Integrations"]
  s3["Integrations & access<br/>/settings/access"]
  s4["Automation access<br/>/workflows/servers<br/>Servers & access<br/>Allowed commands<br/>API integrations"]
  s5["Automatic investigations<br/>/settings/playbooks"]
  s6["Splunk configuration access °<br/>/splunk/config/access"]
  s7["Server file access °<br/>/servers/files/access"]
  s8["Users & roles<br/>/admin/users · admin"]
  s9["Email sign-in<br/>/admin/email · admin"]
  s10["Audit log<br/>/admin/audit · leads"]
  s11["Platform health<br/>/admin/platform · leads"]
  s12["Lab & scenarios<br/>/lab"]
  s13["My account °<br/>/account"]

  opsx --> home & cust & search & prob & infra & chg & auto & rep & set
  home --- h1
  cust --- c1 --- c2 --- c3 --- c4 --- c5 --- c6
  search --- q1
  prob --- p1 --- p2 --- p3
  infra --- i1 --- i2 --- i3
  chg --- g1 --- g2 --- g3
  auto --- a1
  rep --- r1
  set --- s1 --- s2 --- s3 --- s4 --- s5 --- s6 --- s7
  set --- s8 --- s9 --- s10 --- s11 --- s12 --- s13

  classDef root fill:#0b7a75,stroke:#0b7a75,color:#ffffff
  classDef section fill:#e6f3f2,stroke:#0b7a75
```

<sub>Source: [navigation-map.mmd](../diagrams/frontend/navigation-map.mmd) · [SVG](../diagrams/frontend/navigation-map.svg)</sub>
<!-- /diagram -->

## 1. Rules

1. **One home per thing.** A resource has one address, from wherever you open it.
2. **The sidebar holds destinations**, not features. Settings are at the bottom.
3. **Tabs are views of the same thing.** A tab never repeats a sidebar entry.
4. **Global pages summarise and compare; the customer's workspace holds the detail.**
5. **Old addresses forward** and keep their filters.
6. **The breadcrumb names the object:** *Customers › Aster Finance › Environment › aster-splunk*.

## 2. Inside a customer

<!-- diagram: frontend/customer-workspace -->
```mermaid
%% Purpose: the hierarchy inside one customer, with its addresses.
flowchart TB
  c["/customers/:id<br/>Overview"]
  env["environment<br/>servers and Splunk"]
  tel["telemetry"]
  prob["problems"]
  chg["changes"]
  map["map"]
  evi["evidence"]
  set["setup"]
  srv["environment/server/:rid<br/>Overview, Files, Splunk, Commands…"]
  spl["environment/splunk/:rid<br/>Overview, Performance,<br/>Control, Diagnostics, Configuration"]
  modes["?mode= sources, matrix, history, volume,<br/>blindspots, delivery, ingestion, baselines"]
  src["/telemetry/source/:customer/:type/:name<br/>one host, index or log type"]
  c --> env & tel & prob & chg & map & evi & set
  env --> srv & spl
  tel --> modes --> src
```

<sub>Source: [customer-workspace.mmd](../diagrams/frontend/customer-workspace.mmd) · [SVG](../diagrams/frontend/customer-workspace.svg)</sub>
<!-- /diagram -->

## 3. Whose resource decides its address

| Resource | Opens at |
|---|---|
| A customer's server or Splunk | `/customers/:id/environment/server\|splunk/:rid` |
| Shared, internal or unassigned | `/servers/:id`, `/splunk/:id` |
| A resource opened under the wrong customer | Forwards to its real home |

| From a summary across customers | Opens |
|---|---|
| Ingestion & licence, Capacity warnings | `/customers/:id/telemetry?mode=ingestion` |
| Telemetry: Matrix, History, Delivery buttons | `/customers/:id/telemetry?mode=matrix\|history\|delivery` |
| Volume & quality, Blind spots, Baselines | `/customers/:id/telemetry?mode=volume\|blindspots\|baselines` |
| Server performance, Scheduled searches, Forwarders | `/customers/:id/environment` |

A link from a summary carries where it came from, so the page offers *Back to Ingestion & licence · all customers*.

## 4. What each workspace is for

| Workspace | Question | Used for |
|---|---|---|
| Home | What needs me now, across every customer? | The start of a shift |
| Customers | What did we promise each customer, and is it delivered? | Everything about one customer, and comparisons |
| Search | What does the data say, in one or many Splunks? | SPL with parameters, library, macros |
| Problems | What is wrong across the fleet, why, and is it fixed? | The queue, situations, maintenance |
| Cloud | What runs in AWS, is it exposed, what does it cost? | Inventory, security, cost |
| Fleet map | How is it connected, and what would a failure reach? | Maps and impact |
| Recovery & Portability | What is backed up, and can we use it? | Backups |
| Change history | What changed, who did it, and did it work? | Accountability, sending to a manager |
| Workflows | What diagnosis do we repeat? | Building and running workflows |
| Reports | What can we prove for a period? | Documents |
| Settings | Connections, people and OpsX itself | Admins |

## 5. Header filters

The customer filter narrows a list; it never moves you into a customer. It is shown only on lists split by customer. The time window is shown only where a page uses it. Both lists are explicit in `headerControls()`, so a new page starts without filters instead of inheriting them silently.

## 6. More than 24 customers

Lists of customers and Splunks start as a table above 24 rows; cards stay one click away.
