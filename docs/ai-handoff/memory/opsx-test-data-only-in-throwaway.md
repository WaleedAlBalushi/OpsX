---
name: opsx-test-data-only-in-throwaway
description: "Test/generated data may be used only to verify OpsX on throwaway stacks; never shipped into OpsX, the lab or ~/splunk-lab"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-04T17:32:48.054Z
---

Generated test sources (e.g. fw01–fw03 HEC senders) are fine **only** to check that a feature works, on a temporary Splunk + throwaway OpsX stack that is deleted afterwards. Never make OpsX run with them, never leave test scripts or test data in ~/splunk-lab or the real lab, never name test hosts in product texts (lab scenarios, docs as instructions).

**Why:** the user said (2026-11-04) more real servers will be added later and everything OpsX runs on must be real. Extends [[opsx-no-fake-data]].

**How to apply:** keep test helpers in the scratchpad; product scenarios describe real lab hosts generically; say clearly in reports which checks ran on throwaway test data.
