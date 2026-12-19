# Product charter

**Why OpsX exists.** Engineers at an MSP run SOC and infrastructure services for 20+ customers across Splunk
Enterprise (on AWS or on-prem), Splunk Cloud, Microsoft Sentinel/Azure, AWS and Linux/Windows servers. OpsX answers,
for every customer and every managed service: what is expected, what is configured, what is actually happening, what
needs attention, what can we safely do, and what evidence proves the result.

**One journey.** Identify → Understand → Investigate → Decide → Act → Verify → Report.

**Personas.**

| Persona | Needs |
|---|---|
| Shift engineer (L1/L2) | What needs me now; a case explained in seconds; the next check; safe actions |
| Senior engineer (L3) | Raw evidence on demand; cross-provider context; change previews |
| Approver / SOC lead | Clear previews, risk, who requested, one-click decisions with a note |
| Customer-facing lead | Customer 360°, agreement vs reality, signed reports |
| Platform admin | Connections, users, roles, kill switch, OpsX's own health |

**Success criteria (targets).** Top problem and customer found in ≤ 30 s; evidence reached in ≤ 2 interactions from
a case; a 50-alarm case summarized by default; missing, denied or stale evidence never shown as healthy; usable at
960 px; tenant isolation tested; one live recovery, one live authorized change, one rejected corrupted backup and
one verified restore.

**Non-goals.** Vendor-named tabs as the main navigation; more pages of equal-weight cards; automatic destructive
response to an unverified finding; AI-written explanations presented as evidence; copying other products' look.
