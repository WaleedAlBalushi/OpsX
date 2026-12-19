// Universal onboarding (Phase 8, ADR-0018), the pure part: the stages, what a step may answer, and how an enrollment's
// state follows from its steps. The runner (runner.ts) only stores what these functions decide.

export const STAGES = ["discover", "identify", "plan", "authorize", "install", "configure", "connect", "verify", "monitor"] as const;
export type Stage = (typeof STAGES)[number];
export type StepState = "pending" | "running" | "done" | "unavailable" | "needs_you" | "failed";
export type EnrollmentState = "awaiting_approval" | "running" | "needs_you" | "active" | "failed" | "cancelled";

/** What a person must do, said exactly. */
export interface Help {
  why: string;
  where: string;
  command?: string;
  instructions?: string[];
  /** The card with the one connection command (ADR-0021); the page fetches the command itself. */
  connect?: boolean;
  /** The card that asks who a server belongs to (ADR-0023). `suggested`: a customer id, or null. */
  owner?: { suggested: string | null; askControl: boolean };
}

export type StepResult =
  | { state: "done"; detail: string; evidence?: Record<string, unknown>; facts?: Record<string, unknown> }
  /** Not possible here, with the reason. The enrollment goes on without it and never shows it as working. */
  | { state: "unavailable"; detail: string; facts?: Record<string, unknown> }
  | { state: "needs_you"; detail: string; help: Help; facts?: Record<string, unknown>; ms?: number }
  /** Something else is still working (the script, another enrollment). Not an attempt, so it never runs out. */
  | { state: "wait"; detail: string; ms?: number; facts?: Record<string, unknown> }
  /** Try again later by itself: a timeout, a throttled call, an answer that isn't certain. */
  | { state: "retry"; detail: string };

export const MAX_ATTEMPTS = 5;
/** How often a step waiting for a person is checked again. */
export const CHECK_MS = 30_000;
/** Back-off between automatic attempts: 5 s, 15 s, 45 s, 2 min. */
export const retryMs = (attempt: number): number => [5_000, 15_000, 45_000, 120_000][Math.min(Math.max(attempt, 1), 4) - 1]!;

export interface StepRow {
  key: string;
  state: StepState;
  attempts: number;
}

/** The step's next row state. A retry past the limit is a failure with its last reason, never a success. */
export function afterStep(row: Pick<StepRow, "attempts">, r: StepResult): { state: StepState; attempts: number; waitMs: number } {
  if (r.state === "done" || r.state === "unavailable") return { state: r.state, attempts: row.attempts + 1, waitMs: 0 };
  if (r.state === "needs_you") return { state: "needs_you", attempts: 0, waitMs: r.ms ?? CHECK_MS };
  if (r.state === "wait") return { state: "running", attempts: 0, waitMs: r.ms ?? 5_000 };
  const attempts = row.attempts + 1;
  return attempts >= MAX_ATTEMPTS ? { state: "failed", attempts, waitMs: 0 } : { state: "pending", attempts, waitMs: retryMs(attempts) };
}

const SETTLED = new Set<StepState>(["done", "unavailable"]);

/** The first step still to do, in order. Nothing after a step that waits or failed runs. */
export const nextStep = <T extends StepRow>(steps: T[]): T | null => steps.find((s) => !SETTLED.has(s.state)) ?? null;

/** What the whole enrollment is, from its steps. `active` needs at least one step that really worked. */
export function enrollmentState(steps: StepRow[]): Exclude<EnrollmentState, "awaiting_approval" | "cancelled"> {
  const n = nextStep(steps);
  if (!n) return steps.some((s) => s.state === "done" && s.key.startsWith("verify:")) ? "active" : "failed";
  return n.state === "needs_you" ? "needs_you" : n.state === "failed" ? "failed" : "running";
}

/** "4 of 5 capabilities": an enrollment is never a plain green tick when a part isn't available. */
export function summaryOf(steps: Array<Pick<StepRow, "key" | "state">>): { verified: number; total: number } {
  const v = steps.filter((s) => s.key.startsWith("verify:"));
  return { verified: v.filter((s) => s.state === "done").length, total: v.length };
}

/** A child's part of a session's stage is over: every such step is settled, or the child itself has ended. */
export function childPast(child: { state: EnrollmentState; steps: Array<{ stage: string; state: StepState }> }, stages: Stage[]): boolean {
  return ["active", "failed", "cancelled"].includes(child.state) || child.steps.filter((s) => (stages as string[]).includes(s.stage)).every((s) => SETTLED.has(s.state));
}

const MOVES: Record<EnrollmentState, EnrollmentState[]> = {
  awaiting_approval: ["running", "cancelled"],
  running: ["running", "needs_you", "active", "failed", "cancelled"],
  needs_you: ["needs_you", "running", "active", "failed", "cancelled"],
  failed: ["running", "cancelled"],
  active: ["running", "cancelled"],
  cancelled: [],
};
export const canMove = (from: EnrollmentState, to: EnrollmentState): boolean => MOVES[from].includes(to);
