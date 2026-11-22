// Names shared by the API (starts workflows) and the worker (runs them). Changing one is a breaking change for
// running workflows: add a new name instead.

export const PLATFORM_TASK_QUEUE = "opsx-platform";

export const WORKFLOWS = {
  chainVerification: "chainVerification",
} as const;

export interface ChainVerificationInput {
  orgId: string;
  /** verification_runs.id */
  runId: string;
  /** Events read and checked per activity call. */
  batchSize: number;
  /** Durable pause between batches (Temporal timer) to limit database load. 0 = none. */
  pauseMs: number;
}

export interface ChainVerificationResult {
  chains: number;
  eventsChecked: number;
  broken: { tenantId: string | null; badEventId: string | null; checked: number }[];
}
