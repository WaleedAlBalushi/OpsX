// Monitoring states: the one place that says what state a monitored thing is in. Pure, tested.
// Discovery alone never makes something expected: a person decides. Unknown is never counted as healthy.

export const STALE_MINUTES = 15;

export type MonitoringState =
  | "undecided" // Discovered, nobody decided whether to monitor it.
  | "proposed" // Proposed by OpsX, waiting for approval.
  | "no_check" // Approved, but no working check result.
  | "not_reporting" // Configured, and not reporting correctly.
  | "cannot_evaluate" // Evidence is missing, stale or unavailable.
  | "reporting"; // Reporting correctly with fresh evidence.

export const STATE_ORDER: MonitoringState[] = [
  "not_reporting",
  "cannot_evaluate",
  "no_check",
  "proposed",
  "undecided",
  "reporting",
];

export function monitoringState(
  item: {
    status: string;
    condition: string | null;
    evaluatedAt: Date | string | null;
  },
  now = new Date(),
): MonitoringState {
  if (item.status === "proposed") return "proposed";
  if (!item.condition || !item.evaluatedAt) return "no_check";
  const age = now.getTime() - new Date(item.evaluatedAt).getTime();
  if (age > STALE_MINUTES * 60_000 || item.condition === "unknown")
    return "cannot_evaluate";
  return item.condition === "healthy" ? "reporting" : "not_reporting";
}
