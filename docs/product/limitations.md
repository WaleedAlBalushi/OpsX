# Limitations and next steps

Honest and complete as of release 3.1.0 (13 December 2026).

## 1. Not production-proven

| Area | State |
|---|---|
| Real customers | None. Lab systems and simulated customers only |
| Complete environment move | **Not tested.** Backups are verified and readable without OpsX; moving a whole environment is a separate test phase |
| Security test by others | Not done |
| High availability | None: one server |

## 2. Security

- No second factor and no single sign-on ([ADR-0017](../decisions/ADR-0017-username-sign-in.md)).
- Accounts limited to some customers can use only a few pages; the others refuse them.
- No change of the master key without entering every secret again.
- TLS must come from a proxy or tunnel.

## 3. Coverage

| Not covered | Notes |
|---|---|
| Splunk Cloud | Reads only |
| Microsoft Sentinel, Azure, Google Cloud | Not built |
| Windows servers | Monitored through Splunk; no agents, no backup |
| HEC input health | Its data is watched, the input isn't |
| Event categories inside a log type | Not watched |
| Network flows in AWS | Not read; "reachable" means configured |
| MongoDB, Elasticsearch, Kafka backups | Files only |

## 4. Product

- Workflows start by hand only.
- No scheduled operations.
- Splunk configuration changes are built but switched off, and not tried on a real server.
- Reports: A4, at most 1,000 rows per table and 900 kB; kept until deleted.
- A customer copy of a report must be read before it is sent.

- CloudTrail entries and AWS checks name a customer by tag rule or dedicated account only; a registered server's customer counts on its page and for operations, not there yet.

## 5. Open on the lab

| Item | Who |
|---|---|
| `license_read` for the Splunk role on both lab servers; without it licence capacity is a blind spot | Owner |
| `billing:GetCredits` on the billing role; without it remaining credits are "unavailable" | Owner |
| A cost allocation tag, activated in the Billing console; until then cost in shared accounts stays shared | Owner |
| Which customer `opsx-splunk-02` belongs to: the AWS account and the Splunk connection say different things. OpsX shows it as unassigned until a tag rule or the server's registration decides | Owner |
| Lab scenarios run again after the latest changes | Engineer |
| The AWS account is being moved: connections must be made again in the new one | Owner |

## 6. Technical debt

| Item | Consequence |
|---|---|
| First-generation web parts (`web/src/pages`, `web/src/console`) | Two styles of code; new work belongs in `app/` |
| Large files: `AwsControl.tsx`, `SplunkConfig.tsx`, `splunk-reads.ts` | Harder to review |
| One web bundle | Slower first load |
| 14 unused tables | Noise in the schema |
| 25 API routes without a page | Kept on purpose, listed in [the API guide](../api/README.md#6-who-uses-which-route) |
| No linter configuration | `tsc` strict with unused checks is the gate |

## 7. Where it could go

In the order that would help most: a second factor and single sign-on; customer scope on every route; workflows that start on a schedule or problem; a tested environment move; Splunk configuration changes after a lab test; Sentinel as the second SIEM; Windows servers.
