# OpsX future architecture

**Status:** direction updated 2026-11-06. AWS Operations is now its own workspace, on the shared assurance model. The
design is in `docs/AWS_OPERATIONS_DESIGN.md`. **No AWS connector is built, and none starts until that design is approved.**

The priority stays the same: make OpsX excellent at automatically checking each customer's dedicated Splunk,
detecting hidden failures, supporting investigations and reducing SOC Engineering workload. AWS details below come
from general knowledge and must be confirmed in a security design before any build.

## One platform

OpsX has one assurance engine. Every integration adds evidence to it.

```text
Approved expectation → Evidence → Result → Issue → Investigation → Verified recovery → Report
                          ▲
       Splunk (today) · AWS read-only (future) · Collector and VPN (future, when evidence exists)
```

AWS Operations has its own main tab, because knowing what exists in AWS is a different job from running Splunk. It still
adds no separate issue engine, health definition, inventory or workflow. OpsX never changes an AWS resource.

## Customers and environments

Each Beyon customer has a dedicated Splunk. OpsX monitors them centrally. A customer can also have an AWS account, a
Region or an on-premises site. A customer without AWS still gets full Splunk assurance. Shared resources stay possible,
but they are never assumed.

OpsX can run on AWS or on-premises, which is Beyon's decision. It needs an approved private path to each source.

## What each integration can monitor

| Source | Can tell us | Cannot tell us | Requires |
|---|---|---|---|
| **Splunk search data** | Hosts, indexes, log types, event and indexed time, volume | Whether a silent device is powered on | Read-only search |
| **Splunk diagnostics** | Health report, queues, scheduler, `_internal` errors, licence, forwarder connections where exposed | Whether a detection is correct, or the state of the host OS beyond what Splunk reports | Read-only role with health access |
| **EC2 metrics and status** | Instance state, status checks, CPU, network, disk activity | Memory, disk space, whether Splunk is running | Read-only AWS role |
| **CloudWatch Agent metrics** | Memory, disk space used | Anything if the agent is missing | Agent installed and approved |
| **EBS metrics** | Volume attachment, size, performance | Filesystem space used inside the volume | Read-only AWS role |
| **AWS VPN metrics** | Tunnel state of AWS-managed VPNs | Non-AWS VPNs, or whether logs are flowing through the tunnel | AWS-managed VPN in an approved account |
| **Person-recorded configuration** | That a collector or VPN exists | Its health | An engineer records it |

A missing measurement stays **Unknown** or **Not available**, with the reason. It is never estimated or shown as healthy.

## Correlating evidence

Each source answers its own question. A conclusion needs evidence that supports it.

| Evidence | OpsX may say | OpsX must not say |
|---|---|---|
| EC2 healthy, Splunk failing | The instance is healthy and Splunk's problem remains open | Splunk is healthy |
| EC2 failed, telemetry stopped at the same time | Instance failure is a **probable** explanation, with both timestamps | Instance failure is the confirmed cause |
| Telemetry stopped, EC2 healthy | The instance is not shown as the cause, and the cause stays open | The source is at fault |
| AWS evidence unavailable | Infrastructure health is unknown | The server is down |
| Several instances unhealthy in a Region | N resources are affected | A Region outage, unless official provider evidence says so |

A cause is confirmed only by a person or by direct evidence of that cause. Timing alone never proves it.

## Topology

The topology has two views, because a log's route and a resource's relationships are different things.

**1. Log flow: how data travels**

```text
Source → Forwarder or collector → VPN or transport → Splunk ingestion → Index
```

Only the route that exists for that source is shown. A stage with no evidence is marked as such.

**2. Relationships: how resources relate**

```text
Host        sends       Log type
Host        reports to  Index (a host may report to several)
Log type    stored in   Index
Index       stored on   Splunk server
Splunk      runs on     Server, EC2 instance or on-premises host
EC2         uses        EBS volume
EC2         located in  Region
Customer    owns        Splunk environment
Search      reads       Index
```

These are typed links, not a single parent-child tree. A failure follows only the links that really carry that impact.

| Label | Meaning |
|---|---|
| Monitored | Live evidence with a timestamp |
| Observed | Seen in evidence, not approved |
| Configured | Recorded by a person, health unknown |
| Inferred | Suggested by behaviour, not confirmed |

## Geographic map

A view inside AWS Operations, Accounts & Regions. For each Region or site it shows registered servers, Splunk
environments, health, last evidence time, affected customers, open issues and possible impact, with links to the
topology and the issue. Resources appear only when known. It needs real AWS evidence first.

## Security and reliability

- Read-only access, limited to approved accounts and Regions, with temporary credentials and audited setup.
- One failed source never stops the others. If AWS is down, Splunk checks continue.
- A failed read means integration failed and Unknown, never an outage.
- OpsX limits its own reads so it doesn't load Splunk or AWS.

## Order

1. Validate the connected Splunk (`docs/runbooks/validation-single-splunk.md`).
2. Fix what validation proves is wrong.
3. Connect the second customer Splunk.
4. Each later step needs a proven need, real evidence, a security design and approval: AWS evidence, topology with
   AWS, collector and VPN, then the map.
