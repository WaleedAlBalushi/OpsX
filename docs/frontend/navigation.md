# Navigation and where things live

**Source of truth:** [web/src/app/nav.ts](../../web/src/app/nav.ts). Its test ([nav.test.ts](../../web/src/app/nav.test.ts)) fails when a route has no home, an entry has no route, a tab repeats a sidebar entry, or a redirect leads nowhere. The generated table of every address: [route-reference.md](route-reference.md).

<!-- diagram: frontend/navigation-map -->
```mermaid
%% Purpose: every destination of the sidebar and the views below it.
flowchart LR
  root["OpsX"]
  subgraph ws["Workspace"]
    home["Home"]
    cust["Customers<br/>Customers · Servers · Splunk · Telemetry ·<br/>Ingestion & licence · Baselines"]
    search["Search<br/>Search · Library · Macros · Runs · Access"]
  end
  subgraph pr["Problems"]
    queue["Queue"]
    sit["Situations & maintenance"]
  end
  subgraph inf["Infrastructure"]
    cloud["Cloud<br/>Overview · Resources · Security ·<br/>Cost · Accounts"]
    map["Fleet map<br/>Fleet · Architecture · Flow · Impact ·<br/>Dependencies · AWS network"]
    rec["Recovery & Portability<br/>Environment · Storage · Schedules ·<br/>Activity · Settings"]
  end
  subgraph oth["Changes, automation, reporting"]
    chg["Change history"]
    wf["Workflows<br/>Workflows · Runs & approvals"]
    rep["Reports"]
  end
  subgraph set["Settings"]
    s1["Add connection · Connections"]
    s2["Integrations & access · Automation access ·<br/>Automatic investigations"]
    s3["Users · Email sign-in · Audit log ·<br/>Platform health · Lab"]
  end
  root --> ws & pr & inf & oth & set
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
  spl["environment/splunk/:rid<br/>Overview, Performance, Health,<br/>Control, Diagnostics, Configuration"]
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
