import type { InvestigationData } from "./Investigation";
import { WhyDetails } from "./Why";

// Issues · Why?  Primary question: "Why is this not Healthy, what did OpsX already check, and what next?"
// Owner APIs: GET /api/issues/:id, GET /api/issues/:id/volume. Same page for every kind of finding.

export type IssueData = Data;
interface Data {
  issue: {
    id: string;
    title: string;
    condition: string;
    evidence: string;
    explanation: string;
    detail: Parameters<typeof WhyDetails>[0]["detail"];
    investigation: (InvestigationData & { next?: string[] }) | null;
    opened_at: string;
    last_seen_at: string;
    closed_at: string | null;
    notified_at: string | null;
    acknowledged_at: string | null;
    healthy_streak: number;
    customer_id: string | null;
    customer_name: string | null;
    customer_status: string | null;
    connection_id: string | null;
    connection_name: string | null;
    timezone: string | null;
    kind: string | null;
    subject: string | null;
    expected_value: number | null;
    late_minutes: number | null;
    unit: string | null;
  };
  label: string;
  history: Array<{
    evaluated_at: string;
    condition: string;
    silent_minutes: number | null;
    used_mib: number | null;
  }>;
  sameCause: number;
  situation: {
    id: string;
    title: string;
    condition: string;
    root_issue_id: string | null;
    summary: string | null;
    cause: string | null;
    members: number;
    closed_at: string | null;
    seen_before?: unknown;
  } | null;
  lastEvent: string | null;
  firstFailed: string | null;
  impact: Array<{ who: string; effect: string; note: string }>;
  map: CauseMapData;
  changes: Array<{
    id: string;
    title: string;
    status: string;
    requested_at: string;
  }>;
  events: Array<{
    at: string;
    actor_label: string;
    action: string;
    detail: { from?: number | null; to?: number; kind?: string } | null;
  }>;
}
type MapNode = {
  label: string;
  detail: string;
  tone: "bad" | "warn" | "ok" | "muted";
  source?: string;
};
interface CauseMapData {
  cause: MapNode[];
  server: (MapNode & { id: string }) | null;
  carries: MapNode[];
  harmed: Array<MapNode & { id: string; effect: string }>;
}

