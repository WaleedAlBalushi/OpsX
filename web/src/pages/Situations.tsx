import { type SeenBeforeData } from "./Known";

// Issues · Situations. Primary question: "Which problems share one cause, and who is handling them?"
// Owner API: GET /api/situations (grouped by the worker; one situation = one probable root cause).
// Details on /issues/situations/:id (SituationDetail.tsx). Acknowledged ≠ recovered.

export interface ChainLink {
  issueId: string;
  title: string;
  level: string;
  levelLabel: string;
  condition: string;
  openedAt: string;
  explanation: string;
  link: string | null;
}
export interface Analysis {
  level?: string;
  summary?: string;
  chain?: ChainLink[];
  potential?: {
    total: number;
    why: string;
    top: Array<{ itemId: string; what: string; note: string }>;
  };
  impact?: string[];
  ruledOut?: Array<{ name: string; detail: string }>;
  changes?: Array<{ title: string; when: string; note: string }>;
  // The probable cause in words, what supports it, and what OpsX cannot see. Confirmed only by an engineer.
  cause?: string;
  evidence?: string[];
  unknown?: string[];
  // How it closed: every alarm recovered (3 healthy checks), checks no longer watched, or removed with a connection.
  closedBy?: "verified" | "not_watched" | "removed";
  // R3: past verified situations with a confirmed cause that look like this one.
  seenBefore?: SeenBeforeData;
}
export interface Situation {
  id: string;
  title: string;
  condition: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_id: string | null;
  connection_name: string | null;
  opened_at: string;
  closed_at: string | null;
  root_issue_id: string | null;
  root_level: string | null;
  analysis: Analysis;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  cause: string | null;
  cause_side?: string | null;
  cause_note?: string | null;
  cause_by_name?: string | null;
  cause_at?: string | null;
  members: Array<{
    id: string;
    title: string;
    condition: string;
    opened_at: string;
    closed_at: string | null;
    pinned: boolean;
  }>;
  open: number;
  notes: Array<{ text: string; created_at: string; author: string | null }>;
}

export const ref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;
export const who = (s: {
  customer_name: string | null;
  connection_name: string | null;
  analysis?: Analysis;
}) =>
  s.customer_name ??
  (s.analysis?.level === "opsx"
    ? "OpsX side"
    : `Shared · ${s.connection_name ?? "server"}`);
export const LEVEL_LABEL: Record<string, string> = {
  opsx: "OpsX itself",
  access: "OpsX access",
  server: "Splunk server",
  forwarder: "Forwarder",
  source: "Source",
  signal: "Volume or quality",
  allowance: "Licence allowance",
};

