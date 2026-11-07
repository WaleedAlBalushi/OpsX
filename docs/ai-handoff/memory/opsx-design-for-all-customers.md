---
name: opsx-design-for-all-customers
description: The lab is only sample data for testing OpsX; design every rule to fit any customer size and data shape, not the lab
metadata:
  type: feedback
---
The AWS lab and BOTSv3 replay are samples for testing OpsX, not a real environment. Don't tune OpsX to them or spend effort analysing lab quirks. Every rule must fit customers with little data, a lot of data, and different rhythms.

**Why:** the user said on 2026-11-06 that the goal is upgrading OpsX for production customers, whose data will differ from each other.

**How to apply:** turn each finding into a general product rule. No fixed cut-off that suits one data shape. Use the lab only to prove a feature works. See [[opsx-final-direction-2026-11-06]].
