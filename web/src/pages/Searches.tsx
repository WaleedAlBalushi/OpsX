import { Heading } from "../console/ui";
import { Topbar } from "../kit";
import { INFRA_TABS } from "./Infrastructure";
import { ScheduledSearches } from "./Telemetry";

// SIEM & Infrastructure · Scheduled Searches. Execution reliability only: a search that runs is not proof its
// detection logic is correct. Owner API: GET /api/telemetry/scheduled-searches.
export function SearchesPage() {
  return (
    <>
      <Topbar
        crumbs={["SIEM & Infrastructure", "Scheduled Searches"]}
        tabs={INFRA_TABS}
      />
      <Heading
        title="Scheduled searches"
        sub="Did each approved search run on time and without errors? This checks execution, not whether the detection is correct."
      />
      <ScheduledSearches />
    </>
  );
}
