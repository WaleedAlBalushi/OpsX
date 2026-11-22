// Names shared by the API (starts workflows) and the worker (runs them). Changing one is a breaking change for
// running workflows: add a new name instead.

export const PLATFORM_TASK_QUEUE = "opsx-platform";

/** Only the discovery worker polls this queue; only it holds the AWS base identity. */
export const DISCOVERY_TASK_QUEUE = "opsx-discovery";

export const WORKFLOWS = {
  chainVerification: "chainVerification",
  awsDiscovery: "awsDiscovery",
  awsDoctor: "awsDoctor",
} as const;

/** Which AWS connection a discovery workflow or activity works on (tenant context included). */
export interface ConnRef {
  orgId: string;
  tenantId: string;
  connectionId: string;
}

export const awsDiscoveryWorkflowId = (connectionId: string) => `aws-discovery-${connectionId}`;
export const REFRESH_SIGNAL = "refresh";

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
