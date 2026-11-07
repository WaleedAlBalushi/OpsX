---
name: opsx-r1-telemetry-assurance
description: "R1 Advanced Telemetry Assurance (host + log type) pushed 2026-11-04 (7f97be7), all 5 cases passed"
metadata:
  node_type: memory
  type: project
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-04T18:54:15.173Z
---

R1 pushed 2026-11-04 as 7f97be7 (rebuild/v2 = main). Vision = 40 ideas; roadmap R1–R10 in docs/ROADMAP.md; shift brief/handover removed by decision; next candidates R2 Search Scheduler Health (needs SOC team), R3 known problems.

Open item: the AWS lab simulator has no "stop one log type of one host" option; the user must say which script runs there before it is added (user approved adding only that capability).

**Why:** user approved R1 with corrections (four states; Broken = all security log types missing; event-driven never judged by silence; probable shared cause, never proof). **How to apply:** see [[opsx-test-data-only-in-throwaway]], [[opsx-discuss-before-building]].

R2 Scheduled Search Health pushed 2026-11-05 as cdbb7f2: execution only; disabled approved search = Broken alarm; failures from splunk_search_messages (scheduler logs failed runs as success); per-search only on a customer's own Splunk. Real skips not reproduced live — run the scheduler scenario on the lab.

2026-11-05: user put R2 ownership on hold ('belongs to detection engineering?') — recorded in ROADMAP 'Waiting for a decision'; no more R2 work until discussed.

2026-11-05: R3 Known Problem Matching pushed: cause = side (customer/ours/undetermined) + list + note; Seen before same customer only. Key user view: SOC engineers own what reaches us and our side, not customer endpoints.

2026-11-05: AWS lab simulator is ~/opsx-lab/aster_replay.py (run by simulator.sh in tmux 'aster-live'); added skip check + replay_control.py (stop/resume HOST [SOURCETYPE]); backup aster_replay.py.before-control. Open item closed.

2026-11-05: R4 Step A (editable service catalog: services→packages→customer agreements, two-level approval with named contract owner, manual confirmation, migration of old packages) built, NOT pushed. Next: Step B (Expected→Configured→Observed).
