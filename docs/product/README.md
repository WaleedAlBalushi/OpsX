# What OpsX is for

## 1. The problem

A SOC that runs many customers' Splunk servers promises each of them visibility. But nobody sees at once when part of that visibility is gone.

| Today | What it costs |
|---|---|
| A customer's firewall stops sending on Tuesday; someone notices on Friday | Three days without detections, while everyone believes the customer is protected |
| "Did you receive our logs on the 12th?" | An hour of searching, and an answer without proof |
| "No data" is checked step by step: forwarder, network, queues, licence, time | Hours, and the result depends on who is on shift |
| "Fixed", because it looked fine once | It breaks again, and nobody knows when it really recovered |
| A change was made somewhere | Nobody can say by whom, or what it did |
| "We have backups" | Nobody has tried one |

## 2. What OpsX does

For every customer and every managed service it answers: **are we delivering what we promised, and what evidence proves it?**

1. It learns what each customer's systems look like.
2. A person approves what is expected.
3. It compares the two every few minutes.
4. It explains what is wrong, with probable cause and evidence.
5. It helps to fix it under control, and proves that it is fixed.
6. It keeps the proof.

## 3. Who uses it

| Person | Uses it for |
|---|---|
| SOC engineer | The shift, investigations, requests, searches, backups |
| SOC lead | Approvals, baselines, reports, priorities |
| Admin | Connections, people, set-up |
| Viewer: manager, auditor | Reading state, history and reports |
| Customer | Receives reports. Customers don't sign in |

## 4. What a SOC engineer is responsible for, and where OpsX helps

| Responsibility | In OpsX |
|---|---|
| Data arrives, complete and on time | Telemetry, Blind spots, Delivery check |
| Splunk is healthy | Splunk workspace: health, performance, diagnostics, control |
| Scheduled searches run | Scheduled searches |
| Usage stays in the contract | Ingestion & licence |
| Servers and cloud are known, safe and affordable | Servers, Cloud, Fleet map |
| Problems are found, explained, fixed and proven | Problems, situations, investigations |
| Changes are controlled and visible | Operations, Change history |
| Data can be brought back | Recovery & Portability |
| It can be shown to others | Reports |

## 5. Words

| Word | Meaning |
|---|---|
| **Expectation** | One measurable promise: "fw01 sends at least every 10 minutes" |
| **Baseline** | All approved expectations of a customer, with versions |
| **Check** | The comparison of one expectation with evidence |
| **Condition** | Healthy, Degraded, Broken or Unknown |
| **Evidence quality** | Whether the answer can be trusted |
| **Problem** | An expectation that isn't Healthy, with its history |
| **Situation** | Problems that share one probable cause |
| **Investigation, playbook** | The automatic read-only questions OpsX asks when a problem opens |
| **Operation** | A change OpsX makes after approval |
| **Change request** | Work a person does, with approval and verification |
| **Blind spot** | Something OpsX can't vouch for |
| **Verified recovery** | Three healthy checks in a row |

## 6. What OpsX isn't

Not a SIEM (it reads Splunk, it doesn't store customers' events), not a ticket system, not a tool that repairs things by itself, not a cloud service.

## 7. Where it runs

On one Linux server with Docker, inside your own network. It can watch Splunk Enterprise and Linux servers anywhere it can reach, and AWS accounts. See [deployment](../deployment/README.md).

## 8. How far it is

OpsX is a complete lab product. It was built and used with lab systems and simulated customers, not yet with real ones. What is open: [limitations and next steps](limitations.md).
