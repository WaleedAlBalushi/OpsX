// Workflow Studio core types (docs/automation/workflow-studio.md). The engine depends only on these; every node type is a
// module that implements NodeType, so new integrations never change the engine.

// ADR-0009 capability classes. "change" (class 3) can't be registered until ADR-0010 is accepted.
export type NodeClass =
  "trigger" | "logic" | "internal" | "diagnostic" | "change";

export type FieldKind =
  | "text"
  | "textarea"
  | "spl"
  | "number"
  | "boolean"
  | "select"
  | "connection"
  | "expression"
  | "jsonata"
  | "code";

// A form field the editor renders for a node's configuration. Values may contain {{ expressions }} where allowed.
export interface Field {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  default?: unknown;
  options?: Array<{ value: string; label: string }>;
  connectionKind?: string;
  help?: string;
  expressions?: boolean;
  // Passed to the node exactly as written (no references or expressions filled in), e.g. a Transform's expression.
  raw?: boolean;
  min?: number;
  max?: number;
}

export interface TargetRef {
  key: string;
  type: string;
  name: string;
  customerId: string | null;
  customerName: string | null;
  attrs: Record<string, unknown>;
}

export type RunMode = "dry_run" | "test" | "run";

export interface NodeContext {
  mode: RunMode;
  config: Record<string, unknown>; // already resolved: expressions replaced by values
  input: unknown; // output of the active predecessor(s)
  // Everything a reference or expression can read: params, target, input, item, loop, run, nodes.<id>.output.
  scope: Record<string, unknown>;
  target: TargetRef | null;
  params: Record<string, unknown>;
  runId: string;
  workflowId: string;
  signal: AbortSignal;
  limits: Limits;
  log: (line: string) => void;
  // Who started the run (role decides what policies allow), and asking a person: resolves when approved, throws
  // when rejected or expired, and pauses the step (the run waits) while nobody has decided.
  startedBy: { id: string | null; role: string | null };
  approval: (
    reason: string,
    request: Record<string, unknown>,
  ) => Promise<{ by: string; note: string; at: string }>;
}

export interface NodeResult {
  port?: string; // which output port is active (logic nodes); default "out"
  output: unknown;
  // Evidence the step produced, shown in history (the exact search, what was read, what was skipped and why).
  evidence?: Record<string, unknown>;
}

export interface NodeType {
  type: string; // e.g. "splunk.search"
  version: number;
  title: string;
  category:
    | "Triggers"
    | "Targets & loops"
    | "Servers"
    | "Integrations"
    | "Logic & data"
    | "OpsX"
    | "Splunk"
    | "AWS"
    | "Output";
  class: NodeClass;
  description: string;
  fields: Field[];
  ports?: string[]; // output ports; default ["out"]
  // Which target types it can work on; empty = doesn't need a target.
  targets?: string[];
  // Safe to run again after a runner restart (reads and pure logic are; anything with an effect isn't).
  retrySafe: boolean;
  validate?: (config: Record<string, unknown>) => string[];
  // What it would do, without reading or changing anything.
  dryRun: (ctx: NodeContext) => Promise<NodeResult> | NodeResult;
  execute: (ctx: NodeContext) => Promise<NodeResult>;
}

export interface WfNode {
  id: string;
  type: string; // "splunk.search@1"
  name?: string;
  config?: Record<string, unknown>;
  onError?: "stop" | "continue";
  retries?: number;
  timeoutSec?: number;
}
export interface WfEdge {
  from: string;
  port?: string;
  to: string;
}

export type TargetSpec =
  | { mode: "none" }
  | { mode: "one" | "many"; type: string; keys: string[] }
  | { mode: "all"; type: string }
  | { mode: "customer"; type: string; customerId: string }
  | { mode: "filter"; type: string; where: TargetFilter }
  | { mode: "input"; type: string };

export interface TargetFilter {
  customerId?: string;
  environment?: string;
  os?: string;
  region?: string;
  state?: string;
  nameContains?: string;
  tag?: { key: string; value: string };
}

export interface Param {
  name: string;
  type: "string" | "number" | "boolean";
  default?: string | number | boolean;
  label?: string;
}

export interface Definition {
  schema: 1;
  params: Param[];
  targets: TargetSpec;
  nodes: WfNode[];
  edges: WfEdge[];
  layout?: Record<string, [number, number]>;
}

export interface Limits {
  maxRuns: number;
  maxParallelTargets: number;
  maxTargets: number;
  maxOutputBytes: number;
  nodeTimeoutSec: number;
  runTimeoutSec: number;
  splunkConcurrency: number;
  splunkMaxResults: number;
  splunkMaxSeconds: number;
  splunkMaxWindowHours: number;
  retentionDays: number;
  execTimeoutSec: number; // one remote command, at most
  execMaxOutputBytes: number; // stdout + stderr kept per command
  execConcurrency: number; // remote commands at once in the runner (one per server always)
  approvalHours: number; // a request nobody decided expires after this
}

export const DEFAULT_LIMITS: Limits = {
  maxRuns: 4,
  maxParallelTargets: 10,
  maxTargets: 200,
  maxOutputBytes: 256 * 1024,
  nodeTimeoutSec: 60,
  runTimeoutSec: 900,
  splunkConcurrency: 2,
  splunkMaxResults: 10_000,
  splunkMaxSeconds: 60,
  splunkMaxWindowHours: 24,
  retentionDays: 90,
  execTimeoutSec: 60,
  execMaxOutputBytes: 64 * 1024,
  execConcurrency: 10,
  approvalHours: 24,
};
