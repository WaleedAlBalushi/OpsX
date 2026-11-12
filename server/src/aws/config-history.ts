import {
  ConfigServiceClient,
  GetResourceConfigHistoryCommand,
  type ConfigurationItem,
} from "@aws-sdk/client-config-service";
import { classify, sdkConfig, type AwsAuth } from "./client";

// AWS Config history for one resource (plan Stage C), read on demand from Resource 360°: AWS's own record of each
// configuration and when it was captured, often older than OpsX's history. Read-only
// (config:GetResourceConfigHistory). Only exists when the account records with AWS Config; otherwise it says so.

// OpsX type → AWS Config resource type. Types not listed (or whose Config ID OpsX doesn't hold, like IAM role IDs)
// say "not supported here" instead of guessing.
export const CONFIG_TYPE: Record<string, string> = {
  ec2_instance: "AWS::EC2::Instance",
  ebs_volume: "AWS::EC2::Volume",
  security_group: "AWS::EC2::SecurityGroup",
  vpc: "AWS::EC2::VPC",
  subnet: "AWS::EC2::Subnet",
  route_table: "AWS::EC2::RouteTable",
  network_acl: "AWS::EC2::NetworkAcl",
  internet_gateway: "AWS::EC2::InternetGateway",
  nat_gateway: "AWS::EC2::NatGateway",
  network_interface: "AWS::EC2::NetworkInterface",
  load_balancer: "AWS::ElasticLoadBalancingV2::LoadBalancer",
  rds_instance: "AWS::RDS::DBInstance",
  s3_bucket: "AWS::S3::Bucket",
  lambda_function: "AWS::Lambda::Function",
  kms_key: "AWS::KMS::Key",
};

// Top-level configuration fields that differ between two captured items (newest first in, oldest-to-newest diffs out).
export function historyDiffs(
  items: Array<{
    at: string;
    status: string | null;
    config: Record<string, unknown> | null;
    events: string[];
  }>,
) {
  return items.map((it, i) => {
    const older = items[i + 1];
    const changed =
      it.config && older?.config
        ? [
            ...new Set([
              ...Object.keys(it.config),
              ...Object.keys(older.config),
            ]),
          ].filter(
            (k) =>
              JSON.stringify(it.config![k]) !==
              JSON.stringify(older.config![k]),
          )
        : [];
    return { ...it, changed };
  });
}

const parse = (s: string | undefined) => {
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export interface ConfigHistory {
  state: "complete" | "not_supported" | "not_enabled" | "denied" | "failed";
  why: string | null;
  items: Array<{
    at: string;
    status: string | null;
    config: string | null;
    events: string[];
    changed: string[];
  }>;
}
const cache = new Map<string, { at: number; value: ConfigHistory }>();
const TTL = 10 * 60_000;

export async function configHistory(
  auth: AwsAuth,
  region: string,
  type: string,
  resourceId: string,
  injected?: {
    send(c: unknown): Promise<{ configurationItems?: ConfigurationItem[] }>;
  },
): Promise<ConfigHistory> {
  const resourceType = CONFIG_TYPE[type];
  if (!resourceType)
    return {
      state: "not_supported",
      why: "AWS Config history isn't read for this resource type in OpsX.",
      items: [],
    };
  const key = `${region}|${resourceType}|${resourceId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const client = injected ?? new ConfigServiceClient(sdkConfig(auth, region));
  let value: ConfigHistory;
  try {
    const o = await client.send(
      new GetResourceConfigHistoryCommand({
        resourceType: resourceType as never,
        resourceId,
        limit: 25,
        chronologicalOrder: "Reverse",
      }),
    );
    const items = (o.configurationItems ?? []).map((c) => ({
      at: c.configurationItemCaptureTime?.toISOString() ?? "",
      status: c.configurationItemStatus ?? null,
      config: parse(c.configuration),
      events: (c.relatedEvents ?? []).slice(0, 5),
    }));
    value = {
      state: "complete" as const,
      why: null,
      items: historyDiffs(items).map((x) => ({
        ...x,
        config: x.config ? JSON.stringify(x.config).slice(0, 20000) : null,
      })),
    };
  } catch (e) {
    const name = (e as Error)?.name ?? "";
    const k = classify(e);
    value =
      name === "ResourceNotDiscoveredException"
        ? {
            state: "not_enabled" as const,
            why: "AWS Config hasn't recorded this resource (it may not record this type, or Config isn't on).",
            items: [],
          }
        : name === "NoAvailableConfigurationRecorderException"
          ? {
              state: "not_enabled" as const,
              why: "AWS Config isn't recording in this Region. OpsX never turns it on.",
              items: [],
            }
          : k.kind === "permission"
            ? {
                state: "denied" as const,
                why: "No permission: add config:GetResourceConfigHistory to the OpsX role.",
                items: [],
              }
            : {
                state: "failed" as const,
                why: `${k.code}: ${k.message}`.slice(0, 300),
                items: [],
              };
  } finally {
    if (!injected) (client as ConfigServiceClient).destroy();
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}
