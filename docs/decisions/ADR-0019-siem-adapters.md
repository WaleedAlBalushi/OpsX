# ADR-0019: SIEM adapters

Status: accepted (2 Dec 2026). First slice built.

1. A SIEM is an **adapter** (`server/src/siem/adapters.ts`) that says, per connection, whether search, ingestion, health,
   configuration, service control and infrastructure access are **ready, not set up, denied, not supported or unknown**. It
   answers from what OpsX verified, never from a guess. `GET /api/siem/connections`.
2. **Built:** Splunk Enterprise. **Described, claiming nothing:** Splunk Cloud, Microsoft Sentinel. Vendor-hosted SIEMs will
   use their APIs and never a server agent.
3. Shared code asks `siemKinds()` which connections are SIEMs. Moved so far: the worker's discovery loop and the health
   loop. A **ratchet test** stops new `kind = 'splunk'` lines in shared code; the number may only go down.
4. Search Studio, configuration, service control and macros stay Splunk code. A generic layer over them would be a fiction.
5. **Next (not built):** normalized reads (source activity, usage, health) so checks can run on a second SIEM. They come with
   that SIEM, when there is real data to design them against.
