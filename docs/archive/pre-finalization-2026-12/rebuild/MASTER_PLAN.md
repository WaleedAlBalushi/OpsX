# Master plan (from the owner's "OpsX Unified Rebuild" plan, 23 Nov 2026)

> **History.** The official phase list is `docs/ROADMAP.md` §5 (2 Dec 2026); it says where each requirement here went.

Vertical slices, one gate at a time; each gate ends with a demonstrated user task and evidence.

| Gate | Builds | Done when |
|---|---|---|
| **0** Freeze and reconcile | SHAs, tests on both branches, feature register, base recommendation, domain model, design system, prototypes, handoff files; revision: parity matrix, integration transition, 7 boards, decisions | **Revision delivered 23 Nov, awaiting owner approval.** Revised gate order: `DECISIONS_FOR_APPROVAL.md` §C |
| **1** User journeys and visual standard | Prototype iterations; task tests with 2 new engineers; owner signs off one design system | Owner sign-off |
| **2** Shared domain and evidence flow | Unified IDs and envelopes; status/freshness/coverage model; case and evidence inspector; port `main` assurance + Splunk with tests; validate on the BOTSv3 lab | Expected vs configured vs observed shown for a lab customer |
| **3** First complete SOC journey | Missing log type on a host: group alarms, investigate Splunk path, confidence, next action, 3 healthy checks, exported proof; 2 lab customers isolated | The journey works end to end in the lab |
| **4** AWS / infrastructure on the same case | AWS and on-prem context in the case; CloudTrail, health, topology, gaps; one live change on a throwaway lab resource | approve → execute → verify → audit, live |
| **5** Provider expansion | Sentinel/Azure and Splunk Cloud adapters in the same workspaces | Real coverage with stated permission limits |
| **6** Recovery and mobility | Live app-consistent Splunk backup, isolated restore, cross-Linux migration and rollback | Verified restore, corrupted backup rejected |
| **7** Scale, safety, polish | 20+ lab tenants, 1,000+ alarms, partial permissions, concurrent operators; docs; onboarding | No production deployment without owner and security approval |

## Decisions needed (owner)

1. Accept `opsx-next` as the foundation with `main`'s SOC core ported (Gate 0 §5)?
2. SOC-first: Gates 2–3 before any more AWS-only features?
3. The eight-workspace navigation (as information architecture, labels can change)?
4. Which environment and which users may take part in UX and live integration tests?
5. Which customer expectations and thresholds are contractual (not learned from logs)?
6. Early scope for Sentinel/Azure and Splunk Cloud, given permissions and API limits?
7. Developer 1 / Developer 2 with one protected integration branch and no direct commits to `main`?
8. The minimum role and approval matrix before any further write operation (current draft: D9 §2 in `docs/04`)?
