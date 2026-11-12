import * as apps from "./apps";
import * as ec2 from "./ec2";
import * as mon from "./monitoring";
import * as org from "./org";
import * as net from "./network";
import * as sec from "./security";
import * as svc from "./services";
import type { AwsCollector } from "./types";

// The collector registry. A new AWS service adds its module here; the engine, coverage, doctor and IAM policy
// generator pick it up from this list.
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
  svc.loadBalancers,
  ec2.instances,
  svc.autoScaling,
  svc.lambdaFunctions,
  ec2.images,
  ec2.volumes,
  ec2.snapshots,
  svc.s3Buckets,
  svc.rds,
  apps.ecs,
  apps.eks,
  apps.dynamodb,
  apps.efs,
  apps.backup,
  apps.route53,
  apps.cloudfront,
  apps.apiGateway,
  svc.resourceExplorer,
  mon.alarms,
  mon.healthEvents,
  org.orgAccounts,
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

// Reads that aren't inventory collectors but still need permission: enabled Regions, status checks, CloudWatch.
export const BASE_ACTIONS: { regional: Array<[string, string]>; global: Array<[string, string]> } = {
  regional: [
    ["ec2:DescribeInstanceStatus", "Monitoring (status checks, CloudWatch)"],
    ["cloudwatch:GetMetricData", "Monitoring (status checks, CloudWatch)"],
    ["cloudwatch:ListMetrics", "Monitoring (status checks, CloudWatch)"],
    ["cloudwatch:DescribeAlarms", "Monitoring (status checks, CloudWatch)"],
    // A3: write events trigger targeted re-reads (switch off with the "cloudtrail.events" collector switch).
    ["cloudtrail:LookupEvents", "Change detection (CloudTrail event history)"],
  ],
  global: [["ec2:DescribeRegions", "Enabled Regions"]],
};
