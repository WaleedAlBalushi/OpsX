# Current OpsX Diagrams and Their Meanings

**2026-10-14.** Mermaid diagrams are **reference architecture drawings**. They are not automatic network discovery; labels distinguish simulated from observed.

## 1. Runtime/data processing

```mermaid
flowchart LR
  User[Engineer Browser] --> UI[React Workspace]
  UI --> API[NestJS API]
  API <--> DB[(PostgreSQL)]
  Worker[NestJS Worker] --> Connector[Connector Registry]
  Connector --> Splunk[Splunk Lab REST API]
  Connector --> Mock[Mock Provider]
  Worker --> Rule[Deterministic Evaluators]
  Rule --> DB
  LabMonitor[Local Docker Monitor] --> DB
```

Backend API/worker use the same application codebase but separate runtime processes. Lab helper processes may run outside Compose.

## 2. Logical customer service assurance

```mermaid
flowchart LR
  Source[Source / Host] --> Collector[Collector]
  Collector --> Transport[Transport / VPN]
  Transport --> SIEM[SIEM / Indexer]
  SIEM --> Processing[Processing / Diagnostics]
```

This flow is a **modeled service baseline**. Edges should reflect explicitly configured dependencies; they do not establish real packets, tunnel health, indexing or service continuity.

## 3. Separate BOTSv3 scenario

```mermaid
flowchart LR
  Historical[Historical BOTSv3 Records] --> Convert[Re-time / Synthetic Customer Assignment]
  Convert --> CQueue[Simulated Collector Queue]
  CQueue --> TQueue[Simulated Transport Queue]
  TQueue --> HEC[Splunk HEC Delivery]
  CQueue --> Publisher[Queue Assurance Publisher]
  TQueue --> Publisher
  Publisher --> DB[(OpsX PostgreSQL)]
  DB --> Issue[Assurance and Ticket UI]
```

HEC acknowledgement does **not** imply searchable indexed events. The simulated Transport is **not a physical VPN tunnel**. Synthetic customers are not actual customer tenancy.

## 4. Interactive investigation flow

```mermaid
flowchart TD
  Overview[Overview] --> Customer[Customer]
  Customer --> Service[Service Investigation]
  Service --> Device[Device Investigation]
  Overview --> Tickets[Customer Issues]
  Service --> Tickets
  Device --> Tickets
  Tickets --> Device
  Tickets --> Service
  Service --> Evidence[Expected vs Actual / Troubleshooting]
  Platform[Infrastructure Command Center] --> Internal[Internal Issues]
  SIEM[SIEM Analytics] --> Diag[Platform Diagnostics]
  Lab[Simulation Lab] --> Timeline[Queue / Failure / Recovery Timeline]
```

A human should be able to move from an alarm to a specific scope in two or three clicks, and back to the originating ticket or service.

## 5. Evidence and issue lifecycle

```mermaid
flowchart LR
  Baseline[Required Baseline] --> Evaluate[Deterministic Evaluation]
  Obs[Observation / Event] --> Evaluate
  Health[Integration Health / Freshness] --> Evaluate
  Evaluate --> Result[Status + Confidence + Evidence]
  Result --> Sync[Issue Synchronizer]
  Sync --> Issue[(Issue Record)]
  Issue --> History[Events / Episodes / Notes]
  Result --> API[NestJS Read APIs]
  History --> API
```

`UNKNOWN` cannot silently resolve an existing issue. Human ticket write actions require future authenticated identities.

## Diagram maintenance

Each diagram must be reviewed when a data path or relationship changes. Keep model edges distinct from observed edges, no guessed arrows, label the scope (customer, shared SIEM, local lab). The UI rules in `../../ui/DESIGN_SYSTEM.md` are the mandatory visual spec.