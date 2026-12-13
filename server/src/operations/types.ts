import { createHash } from "node:crypto";
import { canonical } from "../activity/ingest";

// Types shared by every catalog action (catalog.ts assembles them). See ADR-0010 rule 2.

export type Risk = "low" | "medium" | "high" | "critical";
// Tiers keep the blast radius small: each is its own IAM role.
export type Tier = "routine" | "modify" | "build";
export const TIERS: Tier[] = ["routine", "modify", "build"];

export interface Target {
  resource_type: string;
  resource_id: string;
  name: string | null;
  region: string;
  tags: Record<string, string>;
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
  device?: string | null;
  zone?: string | null;
  volumeType?: string | null;
  iops?: number | null;
  throughput?: number | null;
  encrypted?: boolean | null;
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
  encrypted: boolean;
}
export interface SgRule {
  protocol: string; // tcp | udp | icmp | -1
  from: number | null;
  to: number | null;
  cidr: string; // one IPv4 or IPv6 range
}
export interface StackLive {
  id: string;
  status: string;
}
export interface ChangeSetLive {
  status: string | null;
  execStatus: string | null;
  reason: string | null;
  changes: Array<{
    action: string | null;
    logicalId: string | null;
    type: string | null;
    replacement: string | null;
  }>;
}

// What an action may do against AWS. The real one (aws-port.ts) wraps the SDK clients; tests use a fake.
export interface Ec2Port {
  region: string;
  inRegion(region: string): Ec2Port;
  instance(id: string): Promise<InstanceLive | null>;
  instanceStatusOk(id: string): Promise<boolean | null>;
  volume(id: string): Promise<VolumeLive | null>;
  volumeModification(
    id: string,
  ): Promise<{
    state: string | null;
    size: number | null;
    type: string | null;
  } | null>;
  securityGroup(
    id: string,
  ): Promise<{ vpcId: string | null; ingress: SgRule[] } | null>;
  snapshot(id: string): Promise<SnapshotLive | null>;
  snapshotByTag(key: string, value: string): Promise<SnapshotLive | null>;
  image(id: string): Promise<ImageLive | null>;
  imageByTag(key: string, value: string): Promise<ImageLive | null>;
  imageSharedWith(id: string): Promise<string[]>;
  start(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  reboot(id: string): Promise<void>;
  createTags(id: string, tags: Record<string, string>): Promise<void>;
  createSnapshot(
    volumeId: string,
    description: string,
    tags: Record<string, string>,
  ): Promise<string>;
  modifyInstanceType(id: string, type: string): Promise<void>;
  modifyVolume(
    id: string,
    m: { size?: number; type?: string; iops?: number; throughput?: number },
  ): Promise<void>;
  attachVolume(
    volumeId: string,
    instanceId: string,
    device: string,
  ): Promise<void>;
  detachVolume(volumeId: string): Promise<void>;
  authorizeIngress(
    groupId: string,
    r: SgRule & { description?: string },
  ): Promise<void>;
  revokeIngress(groupId: string, r: SgRule): Promise<void>;
  createImage(
    instanceId: string,
    name: string,
    noReboot: boolean,
    tags: Record<string, string>,
  ): Promise<string>;
  restoreTestVolume(
    snapshotId: string,
    zone: string,
    token: string,
    tags: Record<string, string>,
  ): Promise<{ volumeId: string; availableAfterMs: number }>;
  copySnapshot(
    sourceId: string,
    sourceRegion: string,
    description: string,
    tags: Record<string, string>,
  ): Promise<string>;
  copyImage(
    sourceId: string,
    sourceRegion: string,
    name: string,
    token: string,
  ): Promise<string>;
  shareImage(imageId: string, accountId: string): Promise<void>;
  stack(name: string): Promise<StackLive | null>;
  createChangeSet(
    stack: string,
    changeSet: string,
    body: string,
    params: Record<string, string>,
    create: boolean,
    roleArn: string | null,
    token: string,
  ): Promise<void>;
  changeSet(stack: string, changeSet: string): Promise<ChangeSetLive | null>;
  executeChangeSet(
    stack: string,
    changeSet: string,
    token: string,
  ): Promise<void>;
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

// Input fields the UI draws for an action (no per-action UI code).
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
  // Risk that depends on the input (opening a port to the internet is critical).
  riskOf?: (input: Input) => Risk;
  iam: string[];
  fields: Field[];
  // Safe to send again after a timeout or network error (the second call can't do more than the first).
  retrySafe: boolean;
  timeoutMs: number;
  pollMs: number;
  inputProblem(input: Input): string | null;
  read(p: Ec2Port, t: Target, input: Input): Promise<Live | null>;
  // The states the resource must be in, where that is all it takes (start, stop, reboot): known before any preview.
  states?: string[];
  precondition(live: Live, input: Input): string | null;
  plan(live: Live, input: Input, t: Target): Plan;
  execute(
    p: Ec2Port,
    t: Target,
    input: Input,
    operationId: string,
  ): Promise<Record<string, unknown>>;
  verify(
    p: Ec2Port,
    t: Target,
    input: Input,
    result: Record<string, unknown>,
    sinceMs: number,
  ): Promise<Verify>;
}

export const stateHash = (live: Live) =>
  createHash("sha256").update(canonical(live)).digest("hex");
export const MINUTE = 60_000;

// Input checking helpers: every key must be known, every value typed.
export function onlyKeys(input: Input, keys: string[]): string | null {
  const extra = Object.keys(input).filter((k) => !keys.includes(k));
  return extra.length ? `Unknown input: ${extra.join(", ")}.` : null;
}
export const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
export const ACCOUNT = /^\d{12}$/;
export const gone = (what: string): Verify => ({
  done: true,
  ok: false,
  observed: {},
  note: `The ${what} is no longer found.`,
});
