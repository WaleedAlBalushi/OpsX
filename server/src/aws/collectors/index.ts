import * as ec2 from "./ec2";
import * as net from "./network";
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
  svc.resourceExplorer,
];

export const collector = (id: string) => COLLECTORS.find((c) => c.id === id);

// Reads that aren't inventory collectors but still need permission: enabled Regions, status checks, CloudWatch.
export const BASE_ACTIONS = {
  regional: [
    "ec2:DescribeInstanceStatus",
    "cloudwatch:GetMetricData",
    "cloudwatch:ListMetrics",
    "cloudwatch:DescribeAlarms",
  ],
  global: ["ec2:DescribeRegions"],
};
