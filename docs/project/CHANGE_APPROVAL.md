# OpsX Change Approval — Prototype Status and Open Decisions

**Current (2026-10-14): FRONTEND-ONLY PROTOTYPE, not a persisted or authenticated approval system.** The workflow originated from SOC Engineering feedback that management approval context can be more valuable than standalone reporting.

## Demonstrated flow

```mermaid
flowchart LR
  Request[Proposed Change Request] --> Review[Impact / Current Assurance Review]
  Review --> Decision[Approve / Reject / Request Changes]
```

Shell toolbar launches `ChangeApprovalWizard.tsx`. The form accepts change title, owner/team, target component, planned change window and expected impact. Existing read APIs `/assurance` and `/impact/:componentId` provide modeled exposure and current assurance context; users can step through a decision. **Current choices are React UI state**: no approval tables, authenticated approver, official authorization or audited durable decision record is confirmed in code.

## Semantic guardrails

A proposed approval does not override a Critical health finding or make an unhealthy service Healthy. The calculated impact is *potential* configured dependency exposure, not certainty of outage. Do not trigger remediation, firewall/VPN changes, SIEM commands or customer service modifications from the prototype.

## Questions that must be approved before implementation

- Does OpsX own change approvals or embed/link an existing ITSM workflow?
- Which engineer/team submits, approves, rejects or requests changes? Multiple approvals?
- Authoritative request/change identifier, state model and retention?
- Customer scoping and separation of duties? Time zone and change windows?
- Required audit actor/time/reason/signature/notifications?
- Whether approved change context may annotate incident investigations, without suppressing assurance?
- Integration authentication, API scopes, error handling and rollback requirements?

## Acceptance path if added to scope

Agree data/authorization model and ADR -> create migrations/controller/service -> enforce validated role/scoped authorization and full audit -> integrate existing ITSM if selected -> UI review against Design System -> tests for policy, race conditions, duplicate changes and audit events. Until then label button/flow as development prototype in internal demos.