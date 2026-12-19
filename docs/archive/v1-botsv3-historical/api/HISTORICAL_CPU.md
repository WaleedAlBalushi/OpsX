# Historical CPU API

GET /historical/cpu

Summarizes stored cpu_active_pct observations marked mode=historical,
grouped by integration and mapped resource.

Demo sample thresholds: warning >=70 and <90; critical >=90.
These are sample classifications, not sustained-load findings,
current component health, or root-cause conclusions.
No matching observations returns availability=NO_DATA and hosts=[].

The current BOTSv3 lab contains 596 CPU observations.
Its integration stays disabled for scheduled polling.
The lab connector retrieves at most 1000 recent historical CPU events.
The API summarizes stored records, not a guaranteed complete source dataset.

Import identity uses integration, metric, and the eventId metadata field.
Do not deduplicate by host and timestamp: distinct events can share both.
Event IDs refer to the current Splunk index; reindexing requires reconciliation.
