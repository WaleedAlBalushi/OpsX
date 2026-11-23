import * as ec2 from "./ec2";
import * as mon from "./monitoring";
import * as net from "./network";
import * as sec from "./security";
import * as svc from "./services";
import type { AwsCollector } from "./types";

// The collector registry (ported from OpsX v2 `collectors/index.ts`). Phase 2a: network, EC2, CloudWatch alarms and
// AWS Health. Services, security and cost collectors are added in 2c. The engine, coverage, doctor and IAM policy
// generator pick up whatever is listed here.
export const COLLECTORS: AwsCollector[] = [
  net.vpcs,
  net.subnets,
  net.routeTables,
  net.internetGateways,
  net.natGateways,
  net.vpcEndpoints,
  net.peering,
  net.transitGateways,
  net.vpn,
  ec2.securityGroups,
  ec2.networkAcls,
  ec2.networkInterfaces,
  ec2.elasticIps,
  ec2.instances,
  ec2.images,
  ec2.volumes,
  ec2.snapshots,
  svc.loadBalancers,
  svc.autoScaling,
  svc.rds,
  svc.lambdaFunctions,
  svc.s3Buckets,
  svc.resourceExplorer,
  mon.alarms,
  mon.healthEvents,
  // Security & IAM (Phase 3c, ported unchanged from OpsX v2 `collectors/security.ts`).
  sec.iamAuthorization,
  sec.iamCredentials,
  sec.accessAnalyzer,
  sec.securityHub,
  sec.guardDuty,
  sec.inspector,
  sec.trails,
  sec.configRecorders,
  sec.kmsKeys,
  sec.wafAcls,
  sec.s3Security,
];

export const collector = (id: string) => COLLECTORS.find((c) => c.id === id);

// Reads that aren't inventory collectors but still need permission.
export const BASE_ACTIONS: { regional: Array<[string, string]>; global: Array<[string, string]> } = {
  regional: [
    ["ec2:DescribeInstanceStatus", "Monitoring (status checks, CloudWatch)"],
    ["cloudwatch:GetMetricData", "Monitoring (status checks, CloudWatch)"],
    ["cloudwatch:ListMetrics", "Monitoring (status checks, CloudWatch)"],
    ["cloudtrail:LookupEvents", "Change detection (CloudTrail event history)"],
  ],
  global: [["ec2:DescribeRegions", "Enabled Regions"]],
};
