import { Tag, type DeckTone } from "../console/deck";

// Change Management shared parts (docs/CHANGE_MANAGEMENT_PLAN.md): tabs, types, status words and the lifecycle track.

export const CHANGE_TABS = (
  on: "new" | "pending" | "scheduled" | "history" | null,
) => [
  { label: "New change request", to: "/changes/new", active: on === "new" },
  { label: "Pending approvals", to: "/changes", active: on === "pending" },
  {
    label: "Approved & scheduled",
    to: "/changes/scheduled",
    active: on === "scheduled",
  },
  { label: "Change history", to: "/changes/history", active: on === "history" },
];

export type Status =
  | "draft"
  | "requested"
  | "changes_requested"
  | "approved"
  | "scheduled"
  | "rejected"
  | "implemented"
  | "verified"
  | "verification_failed"
  | "cancelled"
  | "closed"
  | "done";

export interface Target {
  kind: string;
  ref?: string;
  name: string;
  customer?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  state?: string | null;
  detail?: Record<string, unknown>;
  picked_at?: string;
}

export interface ChangeRow {
  id: string;
  number: number;
  title: string;
  reason: string;
  status: Status;
  label: string;
  section: "pending" | "drafts" | "scheduled" | "history";
  change_type: string | null;
  risk: "low" | "medium" | "high" | null;
  environment: string;
  customer_id: string | null;
  customer_name: string | null;
  window_start: string | null;
  window_end: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
  submitted_at: string | null;
  updated_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  approver_name: string | null;
  done_at: string | null;
  issue_id: string | null;
  issue_title: string | null;
  suppress_alerts: boolean;
  targets: Target[];
}

export const ref = (n: number) => `CHG-${String(n).padStart(3, "0")}`;

export const STATUS_TONE: Record<Status, DeckTone> = {
  draft: "unk",
  requested: "warn",
  changes_requested: "warn",
  approved: "info",
  scheduled: "info",
  rejected: "bad",
  implemented: "info",
  verified: "ok",
  verification_failed: "bad",
  cancelled: "unk",
  closed: "ok",
  done: "info",
};

export function StatusTag({ s, label }: { s: Status; label: string }) {
  return <Tag tone={STATUS_TONE[s] ?? "unk"}>{label}</Tag>;
}

export const RISK_TONE: Record<string, DeckTone> = {
  low: "ok",
  medium: "warn",
  high: "bad",
};
export const KIND_WORD: Record<string, string> = {
  customer: "Customer",
  splunk_environment: "Splunk environment",
  server: "Server",
  host: "Host",
  index: "Index",
  aws_instance: "EC2 instance",
  aws_resource: "AWS resource",
  service: "Service",
};

export const fmt = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString([], {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
export const windowText = (a: string | null, b: string | null) =>
  a && b
    ? `${fmt(a)} → ${new Date(b).toLocaleString([], { hour: "2-digit", minute: "2-digit", day: a.slice(0, 10) === b.slice(0, 10) ? undefined : "2-digit", month: a.slice(0, 10) === b.slice(0, 10) ? undefined : "short" })}`
    : "no window yet";

// The lifecycle as a row of steps; the current one is marked, a branch (returned, rejected, cancelled, failed) said.
const STEPS: Array<{ key: string; label: string; at: Status[] }> = [
  { key: "draft", label: "Draft", at: ["draft"] },
  {
    key: "submitted",
    label: "Submitted",
    at: ["requested", "changes_requested"],
  },
  { key: "approved", label: "Approved", at: ["approved", "rejected"] },
  { key: "scheduled", label: "Scheduled", at: ["scheduled"] },
  {
    key: "implemented",
    label: "Implemented",
    at: ["implemented", "done", "verification_failed"],
  },
  { key: "verified", label: "Verified", at: ["verified"] },
  { key: "closed", label: "Closed", at: ["closed"] },
];
// `verified`: whether OpsX actually verified it; a change closed without that never shows Verified as done.
export function Track({
  s,
  verified = s === "verified",
}: {
  s: Status;
  verified?: boolean;
}) {
  const at = s === "cancelled" ? -1 : STEPS.findIndex((x) => x.at.includes(s));
  const branch: Partial<Record<Status, string>> = {
    changes_requested: "returned for changes",
    rejected: "rejected",
    verification_failed: "verification failed",
    cancelled: "cancelled",
  };
  return (
    <ol className="cm-track" aria-label="Lifecycle">
      {STEPS.map((x, i) => {
        const skipped = x.key === "verified" && i < at && !verified;
        return (
          <li
            key={x.key}
            className={
              skipped
                ? "skip"
                : i < at
                  ? "done"
                  : i === at
                    ? `now${branch[s] ? " branch" : ""}`
                    : ""
            }
          >
            <span>{x.label}</span>
            {skipped && <em>not verified</em>}
            {i === at && branch[s] && <em>{branch[s]}</em>}
          </li>
        );
      })}
      {s === "cancelled" && (
        <li className="now branch">
          <span>Cancelled</span>
        </li>
      )}
    </ol>
  );
}
