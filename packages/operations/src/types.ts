import { createHash } from "node:crypto";
import { canonical } from "@opsx/crypto";

// Types shared by every catalog action. Ported from OpsX v2 `operations/types.ts` (ADR-0010 rule 2), trimmed to what
// Phase 3 offers: the routine tier and instance resize (owner decision, docs/phase3-plan.md).

export type Risk = "low" | "medium" | "high" | "critical";
/** Tiers keep the blast radius small: each is its own IAM role in the customer account. */
export type Tier = "routine" | "modify";
export const TIERS: readonly Tier[] = ["routine", "modify"];

export interface Target {
  resourceType: string;
  resourceId: string;
  name: string | null;
  region: string;
}

export interface InstanceLive {
  state: string | null;
  type: string | null;
  zone?: string | null;
  tags: Record<string, string>;
}
export interface VolumeLive {
  state: string | null;
  sizeGiB: number | null;
  attachedTo: string | null;
  tags: Record<string, string>;
}
export interface SnapshotLive {
  id: string;
  state: string | null;
  progress: string | null;
}
export interface ImageLive {
  id: string;
  state: string | null;
  name: string | null;
}

/**
 * What an action may do against AWS. Reads use the read-only role; writes use the Operator role of the action's tier.
 * The real port is `aws-port.ts`; tests use a fake.
 */
export interface Ec2Port {
  region: string;
  instance(id: string): Promise<InstanceLive | null>;
  instanceStatusOk(id: string): Promise<boolean | null>;
  volume(id: string): Promise<VolumeLive | null>;
  snapshot(id: string): Promise<SnapshotLive | null>;
  snapshotByTag(key: string, value: string): Promise<SnapshotLive | null>;
  image(id: string): Promise<ImageLive | null>;
  imageByTag(key: string, value: string): Promise<ImageLive | null>;
  start(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  reboot(id: string): Promise<void>;
  createTags(id: string, tags: Record<string, string>): Promise<void>;
  createSnapshot(volumeId: string, description: string, tags: Record<string, string>): Promise<string>;
  modifyInstanceType(id: string, type: string): Promise<void>;
  createImage(instanceId: string, name: string, noReboot: boolean, tags: Record<string, string>): Promise<string>;
}

export interface Change {
  field: string;
  from: unknown;
  to: unknown;
}
export interface Plan {
  changes: Change[];
  warnings: string[];
  cost: string;
}
export interface Verify {
  done: boolean;
  ok: boolean;
  observed: Record<string, unknown>;
  note?: string;
}
export type Live = Record<string, unknown>;
export type Input = Record<string, unknown>;

/** Input fields the UI draws for an action (no per-action UI code). */
export interface Field {
  key: string;
  label: string;
  type: "text" | "number" | "select" | "bool" | "tags";
  options?: string[];
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface ActionDef {
  id: string;
  label: string;
  resourceTypes: string[];
  tier: Tier;
  risk: Risk;
  /** Risk that depends on the input (an image with a reboot is riskier than one without). */
  riskOf?: (input: Input) => Risk;
  iam: string[];
  fields: Field[];
  /** Safe to send again after a timeout or network error (the second call can't do more than the first). */
  retrySafe: boolean;
  timeoutMs: number;
  pollMs: number;
  inputProblem(input: Input): string | null;
  read(p: Ec2Port, t: Target, input: Input): Promise<Live | null>;
  precondition(live: Live, input: Input): string | null;
  plan(live: Live, input: Input, t: Target): Plan;
  /** `opKey` tags what the action creates, so a retry finds it instead of creating a second one. */
  execute(p: Ec2Port, t: Target, input: Input, opKey: string): Promise<Record<string, unknown>>;
  verify(
    p: Ec2Port,
    t: Target,
    input: Input,
    result: Record<string, unknown>,
    sinceMs: number,
    nowMs: number,
  ): Promise<Verify>;
}

export const stateHash = (live: Live): string => createHash("sha256").update(canonical(live)).digest("hex");
export const MINUTE = 60_000;

/** Every key must be known. */
export function onlyKeys(input: Input, keys: string[]): string | null {
  const extra = Object.keys(input).filter((k) => !keys.includes(k));
  return extra.length ? `Unknown input: ${extra.join(", ")}.` : null;
}
export const gone = (what: string): Verify => ({
  done: true,
  ok: false,
  observed: {},
  note: `The ${what} is no longer found.`,
});
