import {
  AutoScalingClient,
  DescribeAutoScalingGroupsCommand,
} from "@aws-sdk/client-auto-scaling";
import {
  DescribeListenersCommand,
  DescribeLoadBalancersCommand,
  DescribeTagsCommand,
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
  ElasticLoadBalancingV2Client,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { LambdaClient, ListFunctionsCommand } from "@aws-sdk/client-lambda";
import {
  DescribeDBClustersCommand,
  DescribeDBInstancesCommand,
  RDSClient,
} from "@aws-sdk/client-rds";
import {
  ListIndexesCommand,
  ListResourcesCommand,
  ResourceExplorer2Client,
} from "@aws-sdk/client-resource-explorer-2";
import { ListBucketsCommand, S3Client } from "@aws-sdk/client-s3";
import {
  type AwsCollector,
  type LinkRow,
  NotEnabled,
  type ResourceRow,
  iso,
  paged,
  tagsOf,
} from "./types";

// Load balancing, Auto Scaling, databases, Lambda, S3 and the Resource Explorer long tail. Metadata only: no object,
// item, environment-variable or secret values are read or stored.

export const loadBalancers: AwsCollector = {
  id: "elb.load_balancers",
  title: "Load balancers (ALB, NLB, GWLB)",
  service: "elasticloadbalancing",
  category: "network",
  types: ["load_balancer", "target_group"],
  scope: "regional",
  actions: [
    "elasticloadbalancing:DescribeLoadBalancers",
    "elasticloadbalancing:DescribeTargetGroups",
    "elasticloadbalancing:DescribeListeners",
    "elasticloadbalancing:DescribeTargetHealth",
    "elasticloadbalancing:DescribeTags",
  ],
  intervalMin: 15,
  probe: (c) =>
    c
      .client(ElasticLoadBalancingV2Client)
      .send(new DescribeLoadBalancersCommand({ PageSize: 1 })),
  async collect(c) {
    const elb = c.client(ElasticLoadBalancingV2Client);
    const lbs = await paged(async (m) => {
      const o = await elb.send(
        new DescribeLoadBalancersCommand({ PageSize: 400, Marker: m }),
      );
      return { items: o.LoadBalancers ?? [], next: o.NextMarker };
    });
    const tgs = await paged(async (m) => {
      const o = await elb.send(
        new DescribeTargetGroupsCommand({ PageSize: 400, Marker: m }),
      );
      return { items: o.TargetGroups ?? [], next: o.NextMarker };
    });
    // Tags: 20 ARNs per call.
    const tagMap = new Map<string, Record<string, string>>();
    const arns = [
      ...lbs.items.map((l) => l.LoadBalancerArn),
      ...tgs.items.map((t) => t.TargetGroupArn),
    ].filter(Boolean) as string[];
    for (let i = 0; i < arns.length && i < 400; i += 20) {
      const o = await elb.send(
        new DescribeTagsCommand({ ResourceArns: arns.slice(i, i + 20) }),
      );
      for (const d of o.TagDescriptions ?? [])
        if (d.ResourceArn) tagMap.set(d.ResourceArn, tagsOf(d.Tags));
    }
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    const lbName = (arn: string) => arn.split(":loadbalancer/")[1] ?? arn;
    for (const l of lbs.items) {
      const arn = l.LoadBalancerArn;
      if (!arn) continue;
      const id = lbName(arn);
      const listeners =
        (
          await elb.send(
            new DescribeListenersCommand({
              LoadBalancerArn: arn,
              PageSize: 100,
            }),
          )
        ).Listeners ?? [];
      const tags = tagMap.get(arn) ?? {};
      rows.push({
        type: "load_balancer",
        id,
        arn,
        name: l.LoadBalancerName ?? null,
        state: l.State?.Code ?? null,
        tags,
        config: {
          lbType: l.Type ?? null,
          scheme: l.Scheme ?? null,
          vpcId: l.VpcId ?? null,
          zones: (l.AvailabilityZones ?? []).map((z) => ({
            zone: z.ZoneName ?? null,
            subnetId: z.SubnetId ?? null,
          })),
          securityGroups: l.SecurityGroups ?? [],
          ipType: l.IpAddressType ?? null,
          created: iso(l.CreatedTime),
          listeners: listeners.map((x) => ({
            port: x.Port ?? null,
            protocol: x.Protocol ?? null,
            actions: (x.DefaultActions ?? []).map((a) => ({
              type: a.Type ?? null,
              targetGroup:
                a.TargetGroupArn ??
                a.ForwardConfig?.TargetGroups?.[0]?.TargetGroupArn ??
                null,
            })),
          })),
        },
      });
      const ev = (field: string) => ({
        call: "elasticloadbalancing:DescribeLoadBalancers",
        field,
      });
      if (l.VpcId)
        links.push({
          fromType: "load_balancer",
          fromId: id,
          relation: "in_vpc",
          toType: "vpc",
          toId: l.VpcId,
          evidence: ev("VpcId"),
        });
      for (const z of l.AvailabilityZones ?? [])
        if (z.SubnetId)
          links.push({
            fromType: "load_balancer",
            fromId: id,
            relation: "in_subnet",
            toType: "subnet",
            toId: z.SubnetId,
            evidence: ev("AvailabilityZones[].SubnetId"),
          });
      for (const g of l.SecurityGroups ?? [])
        links.push({
          fromType: "load_balancer",
          fromId: id,
          relation: "uses",
          toType: "security_group",
          toId: g,
          evidence: ev("SecurityGroups[]"),
        });
      for (const x of listeners)
        for (const a of x.DefaultActions ?? []) {
          const tgArns = [
            a.TargetGroupArn,
            ...(a.ForwardConfig?.TargetGroups ?? []).map(
              (t) => t.TargetGroupArn,
            ),
          ].filter(Boolean) as string[];
          for (const t of new Set(tgArns))
            links.push({
              fromType: "load_balancer",
              fromId: id,
              relation: "forwards_to",
              toType: "target_group",
              toId: t.split(":targetgroup/")[1] ?? t,
              evidence: {
                call: "elasticloadbalancing:DescribeListeners",
                field: "DefaultActions[].TargetGroupArn",
                detail: `${x.Protocol ?? ""} ${x.Port ?? ""}`.trim(),
              },
            });
        }
    }
    for (const t of tgs.items.slice(0, 200)) {
      const arn = t.TargetGroupArn;
      if (!arn) continue;
      const id = arn.split(":targetgroup/")[1] ?? arn;
      const health =
        (
          await elb.send(
            new DescribeTargetHealthCommand({ TargetGroupArn: arn }),
          )
        ).TargetHealthDescriptions ?? [];
      rows.push({
        type: "target_group",
        id,
        arn,
        name: t.TargetGroupName ?? null,
        state: null,
        tags: tagMap.get(arn) ?? {},
        config: {
          targetType: t.TargetType ?? null,
          protocol: t.Protocol ?? null,
          port: t.Port ?? null,
          vpcId: t.VpcId ?? null,
          healthCheck: {
            protocol: t.HealthCheckProtocol ?? null,
            path: t.HealthCheckPath ?? null,
            port: t.HealthCheckPort ?? null,
          },
          targets: health.map((h) => ({
            id: h.Target?.Id ?? null,
            port: h.Target?.Port ?? null,
          })),
        },
        // Target health changes all the time: stored, never a configuration change.
        status: {
          targets: health.map((h) => ({
            id: h.Target?.Id ?? null,
            state: h.TargetHealth?.State ?? null,
            reason: h.TargetHealth?.Reason ?? null,
          })),
        },
      });
      for (const h of health) {
        const tid = h.Target?.Id;
        if (!tid) continue;
        const toType =
          t.TargetType === "instance"
            ? "ec2_instance"
            : t.TargetType === "lambda"
              ? "lambda_function"
              : t.TargetType === "alb"
                ? "load_balancer"
                : "ip_target";
        links.push({
          fromType: "target_group",
          fromId: id,
          relation: "targets",
          toType,
          toId:
            toType === "lambda_function"
              ? (tid.split(":function:")[1] ?? tid)
              : toType === "load_balancer"
                ? lbName(tid)
                : tid,
          evidence: {
            call: "elasticloadbalancing:DescribeTargetHealth",
            field: "TargetHealthDescriptions[].Target.Id",
            detail: h.Target?.Port ? `port ${h.Target.Port}` : undefined,
          },
        });
      }
    }
    return {
      rows,
      links,
      complete: lbs.complete && tgs.complete && tgs.items.length <= 200,
    };
  },
};

export const autoScaling: AwsCollector = {
  id: "autoscaling.groups",
  title: "Auto Scaling groups",
  service: "autoscaling",
  category: "compute",
  types: ["autoscaling_group"],
  scope: "regional",
  actions: ["autoscaling:DescribeAutoScalingGroups"],
  intervalMin: 15,
  probe: (c) =>
    c
      .client(AutoScalingClient)
      .send(new DescribeAutoScalingGroupsCommand({ MaxRecords: 1 })),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await c
        .client(AutoScalingClient)
        .send(
          new DescribeAutoScalingGroupsCommand({
            MaxRecords: 100,
            NextToken: t,
          }),
        );
      return { items: o.AutoScalingGroups ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const g of r.items) {
      const id = g.AutoScalingGroupName;
      if (!id) continue;
      const tags = Object.fromEntries(
        (g.Tags ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]),
      );
      const subnets = (g.VPCZoneIdentifier ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      rows.push({
        type: "autoscaling_group",
        id,
        arn: g.AutoScalingGroupARN ?? null,
        name: id,
        state: g.Status ?? "active",
        tags,
        config: {
          min: g.MinSize ?? null,
          max: g.MaxSize ?? null,
          desired: g.DesiredCapacity ?? null,
          subnets,
          targetGroups: g.TargetGroupARNs ?? [],
          healthCheck: g.HealthCheckType ?? null,
          zones: g.AvailabilityZones ?? [],
        },
        status: {
          instances: (g.Instances ?? []).map((i) => ({
            id: i.InstanceId ?? null,
            lifecycle: i.LifecycleState ?? null,
            health: i.HealthStatus ?? null,
          })),
        },
      });
      const ev = (field: string) => ({
        call: "autoscaling:DescribeAutoScalingGroups",
        field,
      });
      for (const i of g.Instances ?? [])
        if (i.InstanceId)
          links.push({
            fromType: "ec2_instance",
            fromId: i.InstanceId,
            relation: "member_of",
            toType: "autoscaling_group",
            toId: id,
            evidence: ev("Instances[].InstanceId"),
          });
      for (const s of subnets)
        links.push({
          fromType: "autoscaling_group",
          fromId: id,
          relation: "in_subnet",
          toType: "subnet",
          toId: s,
          evidence: ev("VPCZoneIdentifier"),
        });
      for (const t of g.TargetGroupARNs ?? [])
        links.push({
          fromType: "autoscaling_group",
          fromId: id,
          relation: "uses",
          toType: "target_group",
          toId: t.split(":targetgroup/")[1] ?? t,
          evidence: ev("TargetGroupARNs[]"),
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const rds: AwsCollector = {
  id: "rds.databases",
  title: "RDS and Aurora",
  service: "rds",
  category: "database",
  types: ["rds_instance", "rds_cluster"],
  scope: "regional",
  actions: ["rds:DescribeDBInstances", "rds:DescribeDBClusters"],
  intervalMin: 30,
  probe: (c) =>
    c
      .client(RDSClient)
      .send(new DescribeDBInstancesCommand({ MaxRecords: 20 })),
  async collect(c) {
    const client = c.client(RDSClient);
    const ins = await paged(async (m) => {
      const o = await client.send(
        new DescribeDBInstancesCommand({ MaxRecords: 100, Marker: m }),
      );
      return { items: o.DBInstances ?? [], next: o.Marker };
    });
    const cls = await paged(async (m) => {
      const o = await client.send(
        new DescribeDBClustersCommand({ MaxRecords: 100, Marker: m }),
      );
      return { items: o.DBClusters ?? [], next: o.Marker };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const d of ins.items) {
      const id = d.DBInstanceIdentifier;
      if (!id) continue;
      const subnets = (d.DBSubnetGroup?.Subnets ?? [])
        .map((s) => s.SubnetIdentifier)
        .filter(Boolean) as string[];
      const sgs = (d.VpcSecurityGroups ?? [])
        .map((g) => g.VpcSecurityGroupId)
        .filter(Boolean) as string[];
      rows.push({
        type: "rds_instance",
        id,
        arn: d.DBInstanceArn ?? null,
        name: id,
        state: d.DBInstanceStatus ?? null,
        tags: tagsOf(d.TagList),
        config: {
          engine: d.Engine ?? null,
          version: d.EngineVersion ?? null,
          class: d.DBInstanceClass ?? null,
          multiAz: d.MultiAZ ?? null,
          zone: d.AvailabilityZone ?? null,
          vpcId: d.DBSubnetGroup?.VpcId ?? null,
          subnets,
          securityGroups: sgs,
          publiclyAccessible: d.PubliclyAccessible ?? null,
          encrypted: d.StorageEncrypted ?? null,
          storageGiB: d.AllocatedStorage ?? null,
          port: d.Endpoint?.Port ?? null,
          cluster: d.DBClusterIdentifier ?? null,
          backupDays: d.BackupRetentionPeriod ?? null,
          deletionProtection: d.DeletionProtection ?? null,
        },
      });
      const ev = (field: string) => ({
        call: "rds:DescribeDBInstances",
        field,
      });
      // The instance's own AZ subnet is not given; the subnet group says where it may run.
      for (const s of subnets)
        links.push({
          fromType: "rds_instance",
          fromId: id,
          relation: "in_subnet",
          toType: "subnet",
          toId: s,
          evidence: ev("DBSubnetGroup.Subnets[]"),
          layer: "configured",
        });
      for (const g of sgs)
        links.push({
          fromType: "rds_instance",
          fromId: id,
          relation: "uses",
          toType: "security_group",
          toId: g,
          evidence: ev("VpcSecurityGroups[]"),
        });
      if (d.DBClusterIdentifier)
        links.push({
          fromType: "rds_instance",
          fromId: id,
          relation: "member_of",
          toType: "rds_cluster",
          toId: d.DBClusterIdentifier,
          evidence: ev("DBClusterIdentifier"),
        });
    }
    for (const d of cls.items) {
      const id = d.DBClusterIdentifier;
      if (!id) continue;
      rows.push({
        type: "rds_cluster",
        id,
        arn: d.DBClusterArn ?? null,
        name: id,
        state: d.Status ?? null,
        tags: tagsOf(d.TagList),
        config: {
          engine: d.Engine ?? null,
          version: d.EngineVersion ?? null,
          multiAz: d.MultiAZ ?? null,
          encrypted: d.StorageEncrypted ?? null,
          members: (d.DBClusterMembers ?? []).map((m) => ({
            id: m.DBInstanceIdentifier ?? null,
            writer: m.IsClusterWriter ?? null,
          })),
          securityGroups: (d.VpcSecurityGroups ?? []).map(
            (g) => g.VpcSecurityGroupId,
          ),
          zones: d.AvailabilityZones ?? [],
          deletionProtection: d.DeletionProtection ?? null,
        },
      });
      for (const g of d.VpcSecurityGroups ?? [])
        if (g.VpcSecurityGroupId)
          links.push({
            fromType: "rds_cluster",
            fromId: id,
            relation: "uses",
            toType: "security_group",
            toId: g.VpcSecurityGroupId,
            evidence: {
              call: "rds:DescribeDBClusters",
              field: "VpcSecurityGroups[]",
            },
          });
    }
    return { rows, links, complete: ins.complete && cls.complete };
  },
};

export const lambdaFunctions: AwsCollector = {
  id: "lambda.functions",
  title: "Lambda functions",
  service: "lambda",
  category: "compute",
  types: ["lambda_function"],
  scope: "regional",
  actions: ["lambda:ListFunctions"],
  intervalMin: 30,
  probe: (c) =>
    c.client(LambdaClient).send(new ListFunctionsCommand({ MaxItems: 1 })),
  async collect(c) {
    const r = await paged(async (m) => {
      const o = await c
        .client(LambdaClient)
        .send(new ListFunctionsCommand({ MaxItems: 50, Marker: m }));
      return { items: o.Functions ?? [], next: o.NextMarker };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const f of r.items) {
      const id = f.FunctionName;
      if (!id) continue;
      // Environment variable values (often secrets) are never stored; only their names count.
      rows.push({
        type: "lambda_function",
        id,
        arn: f.FunctionArn ?? null,
        name: id,
        state: f.State ?? null,
        tags: {},
        config: {
          runtime: f.Runtime ?? null,
          memoryMb: f.MemorySize ?? null,
          timeoutSec: f.Timeout ?? null,
          architectures: f.Architectures ?? [],
          packageType: f.PackageType ?? null,
          lastModified: f.LastModified ?? null,
          role: f.Role ?? null,
          vpcId: f.VpcConfig?.VpcId || null,
          subnets: f.VpcConfig?.SubnetIds ?? [],
          securityGroups: f.VpcConfig?.SecurityGroupIds ?? [],
          envVarNames: Object.keys(f.Environment?.Variables ?? {}).sort(),
        },
      });
      const ev = (field: string) => ({ call: "lambda:ListFunctions", field });
      for (const s of f.VpcConfig?.SubnetIds ?? [])
        links.push({
          fromType: "lambda_function",
          fromId: id,
          relation: "in_subnet",
          toType: "subnet",
          toId: s,
          evidence: ev("VpcConfig.SubnetIds[]"),
        });
      for (const g of f.VpcConfig?.SecurityGroupIds ?? [])
        links.push({
          fromType: "lambda_function",
          fromId: id,
          relation: "uses",
          toType: "security_group",
          toId: g,
          evidence: ev("VpcConfig.SecurityGroupIds[]"),
        });
      if (f.Role)
        links.push({
          fromType: "lambda_function",
          fromId: id,
          relation: "uses",
          toType: "iam_role",
          toId: f.Role.split(":role/")[1] ?? f.Role,
          evidence: ev("Role"),
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const s3Buckets: AwsCollector = {
  id: "s3.buckets",
  title: "S3 buckets (metadata)",
  service: "s3",
  category: "storage",
  types: ["s3_bucket"],
  scope: "global",
  actions: ["s3:ListAllMyBuckets"],
  intervalMin: 60,
  probe: (c) =>
    c.client(S3Client).send(new ListBucketsCommand({ MaxBuckets: 1 })),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await c
        .client(S3Client)
        .send(
          new ListBucketsCommand({ MaxBuckets: 1000, ContinuationToken: t }),
        );
      return { items: o.Buckets ?? [], next: o.ContinuationToken };
    });
    const rows: ResourceRow[] = r.items
      .filter((b) => b.Name)
      .map((b) => ({
        type: "s3_bucket",
        id: b.Name!,
        arn: `arn:aws:s3:::${b.Name}`,
        name: b.Name!,
        state: null,
        tags: {},
        region: b.BucketRegion || "global",
        config: {
          created: iso(b.CreationDate),
          region: b.BucketRegion ?? null,
        },
      }));
    return { rows, links: [], complete: r.complete };
  },
};

// Resource Explorer: every resource type AWS indexes, including ones OpsX has no collector for yet. Those are kept as
// "seen, not modelled" (type aws_other). Types OpsX models are skipped here, so they aren't counted twice.
const MODELLED = new Set([
  "cloudwatch:alarm",
  "ec2:instance",
  "ec2:volume",
  "ec2:snapshot",
  "ec2:image",
  "ec2:network-interface",
  "ec2:elastic-ip",
  "ec2:security-group",
  "ec2:network-acl",
  "ec2:vpc",
  "ec2:subnet",
  "ec2:route-table",
  "ec2:internet-gateway",
  "ec2:egress-only-internet-gateway",
  "ec2:natgateway",
  "ec2:vpc-endpoint",
  "ec2:vpc-peering-connection",
  "ec2:transit-gateway",
  "ec2:transit-gateway-attachment",
  "ec2:vpn-connection",
  "ec2:vpn-gateway",
  "ec2:customer-gateway",
  "elasticloadbalancing:loadbalancer/app",
  "elasticloadbalancing:loadbalancer/net",
  "elasticloadbalancing:loadbalancer/gwy",
  "elasticloadbalancing:targetgroup",
  "autoscaling:autoScalingGroup",
  "rds:db",
  "rds:cluster",
  "lambda:function",
  "s3:bucket",
  // Security collectors (Phase 3c).
  "iam:user",
  "iam:group",
  "iam:role",
  "iam:policy",
  "kms:key",
  "cloudtrail:trail",
  // OpsX Next keeps this list to what its own collectors read: ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront
  // and API Gateway are listed as "seen, not modelled" until their collectors are ported. Add a type here in the same
  // change that adds its collector.
]);

export const resourceExplorer: AwsCollector = {
  id: "re.resources",
  title: "Resource Explorer (other services)",
  service: "resource-explorer-2",
  category: "other",
  types: ["aws_other"],
  scope: "global",
  actions: [
    "resource-explorer-2:ListIndexes",
    "resource-explorer-2:ListResources",
  ],
  intervalMin: 60,
  probe: (c) =>
    c
      .client(ResourceExplorer2Client)
      .send(new ListIndexesCommand({ MaxResults: 1 })),
  async collect(c) {
    const idx = await paged(async (t) => {
      const o = await c
        .client(ResourceExplorer2Client)
        .send(new ListIndexesCommand({ MaxResults: 100, NextToken: t }));
      return { items: o.Indexes ?? [], next: o.NextToken };
    });
    if (!idx.items.length)
      throw new NotEnabled(
        "Resource Explorer has no index in this account. OpsX never turns it on; the account owner can (no additional charge).",
      );
    const agg = idx.items.find((i) => i.Type === "AGGREGATOR");
    const regions = agg?.Region
      ? [agg.Region]
      : (idx.items.map((i) => i.Region).filter(Boolean) as string[]).slice(
          0,
          40,
        );
    const rows: ResourceRow[] = [];
    let complete = true;
    let noView = 0;
    for (const region of regions) {
      const client = c.client(ResourceExplorer2Client, region);
      let r;
      try {
        // MaxResults below 1000: ListResources returns no NextToken at 1000.
        r = await paged(async (t) => {
          const o = await client.send(
            new ListResourcesCommand({ MaxResults: 500, NextToken: t }),
          );
          return { items: o.Resources ?? [], next: o.NextToken };
        }, 20);
      } catch (e) {
        // No default view in that Region (or no access to it): that Region's long tail is unknown.
        if (
          /Unauthorized|default view|401/i.test(String((e as Error).message)) ||
          (e as { $metadata?: { httpStatusCode?: number } }).$metadata
            ?.httpStatusCode === 401
        ) {
          noView++;
          complete = false;
          continue;
        }
        throw e;
      }
      complete &&= r.complete;
      for (const x of r.items) {
        if (!x.Arn || !x.ResourceType || MODELLED.has(x.ResourceType)) continue;
        const tagProp = (x.Properties ?? []).find((p) => p.Name === "tags");
        const tags = Array.isArray(tagProp?.Data)
          ? tagsOf(tagProp!.Data as Array<{ Key?: string; Value?: string }>)
          : {};
        rows.push({
          type: "aws_other",
          id: x.Arn,
          arn: x.Arn,
          name: tags.Name ?? x.Arn.split(/[:/]/).pop() ?? null,
          state: null,
          tags,
          region: x.Region || "global",
          sourceTime: iso(x.LastReportedAt),
          config: {
            resourceType: x.ResourceType,
            service: x.Service ?? null,
            owningAccount: x.OwningAccountId ?? null,
          },
        });
      }
    }
    if (noView === regions.length)
      throw new NotEnabled(
        "Resource Explorer has an index but no default view OpsX may use. The account owner can create a default view.",
      );
    return {
      rows,
      links: [],
      complete,
      note: agg
        ? `Aggregator index in ${agg.Region}`
        : `Local indexes only (${regions.length} Region${regions.length === 1 ? "" : "s"}); cross-Region search needs an aggregator index`,
    };
  },
};
