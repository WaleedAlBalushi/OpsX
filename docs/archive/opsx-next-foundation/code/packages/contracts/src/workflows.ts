// Names shared by the API (starts workflows) and the worker (runs them). Changing one is a breaking change for
// running workflows: add a new name instead.

export const PLATFORM_TASK_QUEUE = "opsx-platform";

/** Only the discovery worker polls this queue; only it holds the AWS base identity. */
export const DISCOVERY_TASK_QUEUE = "opsx-discovery";

/**
 * Only the operations worker polls this queue; only it can assume Operator roles (changes). Kept apart from discovery
 * so a long collection cycle never delays a change, and the reverse.
 */
export const OPERATIONS_TASK_QUEUE = "opsx-operations";

/** Backup and recovery (Phase 4): the only worker with the artifact store and the exports volume. */
export const MOBILITY_TASK_QUEUE = "opsx-mobility";

export const WORKFLOWS = {
  chainVerification: "chainVerification",
  awsDiscovery: "awsDiscovery",
  awsDoctor: "awsDoctor",
  operationPreview: "operationPreview",
  operationRun: "operationRun",
  operatorCheck: "operatorCheck",
  recoveryPointVerify: "recoveryPointVerify",
  recoveryPointCopy: "recoveryPointCopy",
} as const;

/** One recovery point (tenant context included). */
export interface RpRef {
  orgId: string;
  tenantId: string;
  recoveryPointId: string;
}

/** One operation (tenant context included). */
export interface OpRef {
  orgId: string;
  tenantId: string;
  operationId: string;
}
export const operationWorkflowId = (operationId: string) => `operation-${operationId}`;
/** An approval or rejection was recorded: the workflow re-reads the approvals. */
export const DECIDED_SIGNAL = "decided";
/** The requester or an approver cancelled before anything was sent. */
export const CANCEL_SIGNAL = "cancel";
/** The kill switch was turned off. */
export const RESUME_SIGNAL = "resume";

export interface PreviewInput {
  ref: ConnRef;
  region: string;
  resourceType: string;
  resourceId: string;
  action: string;
  input: Record<string, unknown>;
}
export type PreviewOutput =
  | {
      ok: true;
      live: Record<string, unknown>;
      stateHash: string;
      plan: { changes: { field: string; from: unknown; to: unknown }[]; warnings: string[]; cost: string };
      tags: Record<string, string>;
      name: string | null;
    }
  | { ok: false; problem: string };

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
