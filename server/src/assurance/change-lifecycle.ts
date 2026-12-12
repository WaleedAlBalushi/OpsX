// Change Management lifecycle (docs/automation/change-management.md C1). Pure rules shared by the API, the worker and the
// tests: which action is allowed from which status, who may take it, and where a change is listed.
//
//   Draft → Submitted → Approved | Rejected | Returned for changes (→ Submitted again)
//   Approved → Scheduled (window) → Implemented (the person records what was done; OpsX executes nothing)
//   Implemented → Verified | Verification failed (→ Implemented again) → Closed
//   Cancelled from Draft, Submitted, Returned, Approved or Scheduled.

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
  | "done"; // old rows before C1 (migrated to implemented / verified)

export const LABEL: Record<Status, string> = {
  draft: "Draft",
  requested: "Submitted",
  changes_requested: "Returned for changes",
  approved: "Approved",
  scheduled: "Scheduled",
  rejected: "Rejected",
  implemented: "Implemented",
  verified: "Verified",
  verification_failed: "Verification failed",
  cancelled: "Cancelled",
  closed: "Closed",
  done: "Implemented",
};

export type Action =
  | "edit"
  | "submit"
  | "approve"
  | "reject"
  | "return"
  | "resubmit"
  | "schedule"
  | "implement"
  | "verify_ok"
  | "verify_failed"
  | "reimplement"
  | "cancel"
  | "close";

const FROM: Record<Action, Status[]> = {
  edit: ["draft", "changes_requested"],
  submit: ["draft"],
  approve: ["requested"],
  reject: ["requested"],
  return: ["requested"],
  resubmit: ["changes_requested"],
  schedule: ["approved", "scheduled"],
  implement: ["approved", "scheduled"],
  verify_ok: ["implemented"],
  verify_failed: ["implemented"],
  reimplement: ["verification_failed"],
  cancel: ["draft", "requested", "changes_requested", "approved", "scheduled"],
  close: ["implemented", "verified", "verification_failed"],
};

export function nextStatus(
  action: Action,
  from: Status,
  hasWindow = false,
): Status | null {
  if (!FROM[action].includes(from)) return null;
  switch (action) {
    case "edit":
      return from;
    case "submit":
    case "resubmit":
      return "requested";
    case "approve":
      return hasWindow ? "scheduled" : "approved";
    case "reject":
      return "rejected";
    case "return":
      return "changes_requested";
    case "schedule":
      return "scheduled";
    case "implement":
    case "reimplement":
      return "implemented";
    case "verify_ok":
      return "verified";
    case "verify_failed":
      return "verification_failed";
    case "cancel":
      return "cancelled";
    case "close":
      return "closed";
  }
}

export interface Actor {
  id: string;
  role: string;
}
const lead = (a: Actor) => a.role === "admin" || a.role === "soc_lead";

// Why this person may not take this action, or null. Separation of duties: nobody decides their own request.
export function whoProblem(
  action: Action,
  actor: Actor,
  requestedBy: string | null,
): string | null {
  const own = requestedBy === actor.id;
  if (actor.role === "viewer")
    return "Viewers can read changes but not change them.";
  switch (action) {
    case "edit":
    case "submit":
    case "resubmit":
      return own ? null : "Only the person who wrote the request can do this.";
    case "approve":
    case "reject":
    case "return":
      if (!lead(actor)) return "Only a SOC lead or admin decides.";
      return own
        ? "You cannot decide your own request; another SOC lead or admin does."
        : null;
    case "verify_ok":
    case "verify_failed":
      return "Verification is done by OpsX from evidence, not by a person.";
    default:
      return own || lead(actor)
        ? null
        : "Only the requester, a SOC lead or an admin can do this.";
  }
}

// Notes required for decisions a reader must understand later.
export const NOTE_REQUIRED: Partial<Record<Action, string>> = {
  reject: "Say why it is rejected.",
  return: "Say what must change.",
  implement: "Say what was done.",
  close: "Say why it is closed.",
};
export const noteRequired = (action: Action, from: Status) =>
  action === "cancel" ? from !== "draft" : !!NOTE_REQUIRED[action];

// Workspace section a change is listed in.
export type Section = "pending" | "drafts" | "scheduled" | "history";
export function sectionOf(s: Status): Section {
  if (s === "requested") return "pending";
  if (s === "draft" || s === "changes_requested") return "drafts";
  if (
    s === "approved" ||
    s === "scheduled" ||
    s === "implemented" ||
    s === "verification_failed" ||
    s === "done"
  )
    return "scheduled";
  return "history";
}

// The stage word older screens and reports read (kept so nothing that uses GET /changes breaks).
export function legacyStage(
  s: Status,
  windowStart: string | null,
  windowEnd: string | null,
  now = Date.now(),
) {
  if (s === "requested" || s === "draft") return "waiting";
  if (s === "changes_requested") return "changes_requested";
  if (s === "rejected" || s === "cancelled") return "rejected";
  if (s === "approved" || s === "scheduled") {
    const a = windowStart ? Date.parse(windowStart) : null;
    const b = windowEnd ? Date.parse(windowEnd) : null;
    return a !== null && b !== null && now >= a && now <= b
      ? "window"
      : "scheduled";
  }
  if (s === "implemented" || s === "verification_failed" || s === "done")
    return "verifying";
  return "closed";
}
