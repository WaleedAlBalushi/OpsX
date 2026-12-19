# Documentation

**New here?** Read the [Master Technical Guide](OPSX-MASTER-TECHNICAL-GUIDE.md). It explains the whole project in one document.

## By reader

| You are | Start with | Then |
|---|---|---|
| Deciding whether OpsX helps | [What OpsX is for](product/README.md) | [Limitations](product/limitations.md) |
| SOC engineer | [A day with OpsX](operations/README.md#a-day-with-opsx) | [Engineering logic](engineering/README.md), [assurance checks](engineering/assurance-checks.md) |
| Installing or running it | [Deployment](deployment/README.md) | [Operations guides](operations/README.md) |
| Responsible for security | [Security architecture](security/README.md) | [Threat model](security/threat-model.md) |
| Developer | [Code map](CODE_MAP.md) | [Architecture](architecture/README.md), [backend](backend/README.md), [frontend](frontend/README.md), [database](database/README.md) |
| Writing a script | [API guide](api/README.md) | [Reference](api/reference.md), [OpenAPI](api/openapi.json) |
| Recovering data | [Without OpsX](recovery/independent-recovery.md) | [Recovery](recovery/README.md) |

## Everything

| Area | Guide | References |
|---|---|---|
| Product | [Purpose, users, words](product/README.md) | [Limitations and next steps](product/limitations.md) |
| Architecture | [System architecture](architecture/README.md) | [Master diagram](diagrams/architecture/opsx-master-architecture.svg), [decisions](decisions/README.md) |
| Frontend | [Guide](frontend/README.md), [navigation](frontend/navigation.md), [design language](frontend/design-language.md) | [Routes](frontend/route-reference.md), [components](frontend/component-reference.md) |
| Backend | [Guide](backend/README.md) | [Modules](backend/module-reference.md) |
| Database | [Guide](database/README.md) | [Schema](database/schema-reference.md) |
| API | [Guide](api/README.md) | [433 routes](api/reference.md), [openapi.json](api/openapi.json) |
| Integrations | [Overview](integrations/README.md), [Splunk](integrations/splunk.md), [AWS](integrations/aws.md), [SSH and SSM](integrations/ssh-and-ssm.md), [email](integrations/email.md), [HTTP](integrations/http-apis.md) | |
| Engineering logic | [How OpsX decides](engineering/README.md) | [Every check](engineering/assurance-checks.md) |
| Security | [Architecture](security/README.md), [threat model](security/threat-model.md), [audit](security/audit.md) | [What is recorded](security/audit-coverage.md) |
| Automation and change | [Overview](automation/README.md), [operations](automation/operations.md), [workflows](automation/workflow-studio.md), [change requests](automation/change-management.md), [change history](automation/change-tracking.md) | |
| Recovery | [Guide](recovery/README.md), [without OpsX](recovery/independent-recovery.md) | |
| Deployment | [Install, update, roll back](deployment/README.md) | |
| Operations | [Guides for daily work](operations/README.md) | |
| Testing | [What is tested and how](testing/README.md) | [Results of the release](testing/results.md) |
| Diagrams | [Index](diagrams/README.md) | |
| Project | [History and archive](HISTORY.md), [coverage](COVERAGE.md), [code map](CODE_MAP.md) | [How the documents are made](tools/README.md), [earlier documents](archive/README.md) |

## Conventions

- *Generated* documents say so at the top and are never edited by hand.
- Examples use invented names: Aster Finance, Cedar Logistics, `fw01`, account `111122223333`.
- "Not tested" and "unknown" are written where they are true.
