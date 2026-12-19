import {
  DescribeClustersCommand as DescribeEcsClustersCommand,
  DescribeServicesCommand,
  ECSClient,
  ListClustersCommand as ListEcsClustersCommand,
  ListServicesCommand,
} from "@aws-sdk/client-ecs";
import {
  DescribeClusterCommand,
  EKSClient,
  ListClustersCommand as ListEksClustersCommand,
} from "@aws-sdk/client-eks";
import {
  DescribeTableCommand,
  DynamoDBClient,
  ListTablesCommand,
} from "@aws-sdk/client-dynamodb";
import {
  DescribeFileSystemsCommand,
  DescribeMountTargetsCommand,
  EFSClient,
} from "@aws-sdk/client-efs";
import {
  BackupClient,
  ListBackupPlansCommand,
  ListBackupVaultsCommand,
} from "@aws-sdk/client-backup";
import {
  ListHostedZonesCommand,
  Route53Client,
} from "@aws-sdk/client-route-53";
import {
  CloudFrontClient,
  ListDistributionsCommand,
} from "@aws-sdk/client-cloudfront";
import {
  APIGatewayClient,
  GetRestApisCommand,
} from "@aws-sdk/client-api-gateway";
import {
  ApiGatewayV2Client,
  GetApisCommand,
} from "@aws-sdk/client-apigatewayv2";
import {
  type AwsCollector,
  type LinkRow,
  type ResourceRow,
  iso,
  paged,
} from "./types";

// Stage C services (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md §12): containers, DynamoDB, EFS, Backup, Route 53,
// CloudFront and API Gateway. Metadata only: no table items, file contents, DNS records, API definitions or
// secrets are read. Links come only from fields AWS returns (subnets, security groups, target groups, VPCs); a
// CloudFront origin is linked to a bucket or load balancer only when its domain names that exact resource, and is
// marked "inferred".

const ev = (call: string, field: string, detail?: string) => ({
  call,
  field,
  ...(detail ? { detail } : {}),
});
const last = (arn: string, sep: string) => arn.split(sep).pop() ?? arn;

// ---- ECS --------------------------------------------------------------------------------------------------------

export const ecs: AwsCollector = {
  id: "ecs.clusters",
  title: "ECS clusters and services",
  service: "ecs",
  category: "compute",
  types: ["ecs_cluster", "ecs_service"],
  scope: "regional",
  actions: [
    "ecs:ListClusters",
    "ecs:DescribeClusters",
    "ecs:ListServices",
    "ecs:DescribeServices",
  ],
  intervalMin: 15,
  probe: (c) =>
    c.client(ECSClient).send(new ListEcsClustersCommand({ maxResults: 1 })),
  async collect(c) {
    const cli = c.client(ECSClient);
    const arns = await paged(async (t) => {
      const o = await cli.send(
        new ListEcsClustersCommand({ maxResults: 100, nextToken: t }),
      );
      return { items: o.clusterArns ?? [], next: o.nextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    let complete = arns.complete;
    for (let i = 0; i < arns.items.length; i += 100) {
      const o = await cli.send(
        new DescribeEcsClustersCommand({
          clusters: arns.items.slice(i, i + 100),
          include: ["TAGS"],
        }),
      );
      for (const k of o.clusters ?? []) {
        if (!k.clusterArn) continue;
        const id = k.clusterName ?? last(k.clusterArn, "/");
        rows.push({
          type: "ecs_cluster",
          id,
          arn: k.clusterArn,
          name: k.clusterName ?? null,
          state: k.status ?? null,
          tags: Object.fromEntries(
            (k.tags ?? [])
              .filter((t) => t.key)
              .map((t) => [t.key!, t.value ?? ""]),
          ),
          config: {
            capacityProviders: k.capacityProviders ?? [],
          },
          status: {
            runningTasks: k.runningTasksCount ?? null,
            pendingTasks: k.pendingTasksCount ?? null,
            activeServices: k.activeServicesCount ?? null,
            containerInstances: k.registeredContainerInstancesCount ?? null,
          },
        });
        const svcArns = await paged(async (t) => {
          const s = await cli.send(
            new ListServicesCommand({
              cluster: k.clusterArn,
              maxResults: 100,
              nextToken: t,
            }),
          );
          return { items: s.serviceArns ?? [], next: s.nextToken };
        }, 3);
        complete &&= svcArns.complete;
        for (let j = 0; j < svcArns.items.length; j += 10) {
          const d = await cli.send(
            new DescribeServicesCommand({
              cluster: k.clusterArn,
              services: svcArns.items.slice(j, j + 10),
              include: ["TAGS"],
            }),
          );
          for (const s of d.services ?? []) {
            if (!s.serviceArn) continue;
            const sid = `${id}/${s.serviceName ?? last(s.serviceArn, "/")}`;
            const net = s.networkConfiguration?.awsvpcConfiguration;
            rows.push({
              type: "ecs_service",
              id: sid,
              arn: s.serviceArn,
              name: s.serviceName ?? null,
              state: s.status ?? null,
              tags: Object.fromEntries(
                (s.tags ?? [])
                  .filter((t) => t.key)
                  .map((t) => [t.key!, t.value ?? ""]),
              ),
              config: {
                cluster: id,
                launchType: s.launchType ?? null,
                desiredCount: s.desiredCount ?? null,
                taskDefinition: s.taskDefinition
                  ? last(s.taskDefinition, "/")
                  : null,
                subnets: net?.subnets ?? [],
                securityGroups: net?.securityGroups ?? [],
                publicIp: net?.assignPublicIp ?? null,
                loadBalancers: (s.loadBalancers ?? []).map((l) => ({
                  targetGroup: l.targetGroupArn
                    ? last(l.targetGroupArn, ":targetgroup/")
                    : null,
                  container: l.containerName ?? null,
                  port: l.containerPort ?? null,
                })),
                created: iso(s.createdAt),
              },
              status: {
                running: s.runningCount ?? null,
                pending: s.pendingCount ?? null,
              },
            });
            links.push({
              fromType: "ecs_service",
              fromId: sid,
              relation: "member_of",
              toType: "ecs_cluster",
              toId: id,
              evidence: ev("ecs:DescribeServices", "clusterArn"),
            });
            for (const sub of net?.subnets ?? [])
              links.push({
                fromType: "ecs_service",
                fromId: sid,
                relation: "in_subnet",
                toType: "subnet",
                toId: sub,
                evidence: ev(
                  "ecs:DescribeServices",
                  "networkConfiguration.awsvpcConfiguration.subnets",
                ),
              });
            for (const sg of net?.securityGroups ?? [])
              links.push({
                fromType: "ecs_service",
                fromId: sid,
                relation: "uses",
                toType: "security_group",
                toId: sg,
                evidence: ev(
                  "ecs:DescribeServices",
                  "networkConfiguration.awsvpcConfiguration.securityGroups",
                ),
              });
            for (const l of s.loadBalancers ?? [])
              if (l.targetGroupArn)
                links.push({
                  fromType: "target_group",
                  fromId: last(l.targetGroupArn, ":targetgroup/"),
                  relation: "targets",
                  toType: "ecs_service",
                  toId: sid,
                  evidence: ev(
                    "ecs:DescribeServices",
                    "loadBalancers.targetGroupArn",
                  ),
                });
          }
        }
      }
    }
    return { rows, links, complete };
  },
};

// ---- EKS --------------------------------------------------------------------------------------------------------

export const eks: AwsCollector = {
  id: "eks.clusters",
  title: "EKS clusters",
  service: "eks",
  category: "compute",
  types: ["eks_cluster"],
  scope: "regional",
  actions: ["eks:ListClusters", "eks:DescribeCluster"],
  intervalMin: 30,
  probe: (c) =>
    c.client(EKSClient).send(new ListEksClustersCommand({ maxResults: 1 })),
  async collect(c) {
    const cli = c.client(EKSClient);
    const names = await paged(async (t) => {
      const o = await cli.send(
        new ListEksClustersCommand({ maxResults: 100, nextToken: t }),
      );
      return { items: o.clusters ?? [], next: o.nextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const name of names.items.slice(0, 100)) {
      const k = (await cli.send(new DescribeClusterCommand({ name }))).cluster;
      if (!k) continue;
      const v = k.resourcesVpcConfig;
      rows.push({
        type: "eks_cluster",
        id: name,
        arn: k.arn ?? null,
        name,
        state: k.status ?? null,
        tags: k.tags ?? {},
        config: {
          version: k.version ?? null,
          vpcId: v?.vpcId ?? null,
          subnets: v?.subnetIds ?? [],
          securityGroups: [
            ...(v?.securityGroupIds ?? []),
            ...(v?.clusterSecurityGroupId ? [v.clusterSecurityGroupId] : []),
          ],
          endpointPublic: v?.endpointPublicAccess ?? null,
          endpointPrivate: v?.endpointPrivateAccess ?? null,
          publicAccessCidrs: v?.publicAccessCidrs ?? [],
          created: iso(k.createdAt),
        },
      });
      if (v?.vpcId)
        links.push({
          fromType: "eks_cluster",
          fromId: name,
          relation: "in_vpc",
          toType: "vpc",
          toId: v.vpcId,
          evidence: ev("eks:DescribeCluster", "resourcesVpcConfig.vpcId"),
        });
      for (const sub of v?.subnetIds ?? [])
        links.push({
          fromType: "eks_cluster",
          fromId: name,
          relation: "in_subnet",
          toType: "subnet",
          toId: sub,
          evidence: ev("eks:DescribeCluster", "resourcesVpcConfig.subnetIds"),
        });
      for (const sg of [
        ...(v?.securityGroupIds ?? []),
        ...(v?.clusterSecurityGroupId ? [v.clusterSecurityGroupId] : []),
      ])
        links.push({
          fromType: "eks_cluster",
          fromId: name,
          relation: "uses",
          toType: "security_group",
          toId: sg,
          evidence: ev(
            "eks:DescribeCluster",
            "resourcesVpcConfig.securityGroupIds",
          ),
        });
    }
    return {
      rows,
      links,
      complete: names.complete && names.items.length <= 100,
    };
  },
};

// ---- DynamoDB ---------------------------------------------------------------------------------------------------

export const dynamodb: AwsCollector = {
  id: "dynamodb.tables",
  title: "DynamoDB tables (metadata)",
  service: "dynamodb",
  category: "database",
  types: ["dynamodb_table"],
  scope: "regional",
  actions: ["dynamodb:ListTables", "dynamodb:DescribeTable"],
  intervalMin: 60,
  probe: (c) =>
    c.client(DynamoDBClient).send(new ListTablesCommand({ Limit: 1 })),
  async collect(c) {
    const cli = c.client(DynamoDBClient);
    const names = await paged(async (t) => {
      const o = await cli.send(
        new ListTablesCommand({ Limit: 100, ExclusiveStartTableName: t }),
      );
      return { items: o.TableNames ?? [], next: o.LastEvaluatedTableName };
    });
    const rows: ResourceRow[] = [];
    for (const name of names.items.slice(0, 200)) {
      const t = (await cli.send(new DescribeTableCommand({ TableName: name })))
        .Table;
      if (!t) continue;
      rows.push({
        type: "dynamodb_table",
        id: name,
        arn: t.TableArn ?? null,
        name,
        state: t.TableStatus ?? null,
        tags: {},
        config: {
          billingMode: t.BillingModeSummary?.BillingMode ?? "PROVISIONED",
          encryption: t.SSEDescription?.SSEType ?? "AWS owned key",
          streams: t.StreamSpecification?.StreamEnabled ?? false,
          deletionProtection: t.DeletionProtectionEnabled ?? null,
          created: iso(t.CreationDateTime),
        },
        // AWS updates these about every six hours: shown with that caveat, never as a live figure.
        status: { items: t.ItemCount ?? null, bytes: t.TableSizeBytes ?? null },
      });
    }
    return {
      rows,
      links: [],
      complete: names.complete && names.items.length <= 200,
    };
  },
};

// ---- EFS --------------------------------------------------------------------------------------------------------

export const efs: AwsCollector = {
  id: "efs.file_systems",
  title: "EFS file systems",
  service: "elasticfilesystem",
  category: "storage",
  types: ["efs_file_system"],
  scope: "regional",
  actions: [
    "elasticfilesystem:DescribeFileSystems",
    "elasticfilesystem:DescribeMountTargets",
  ],
  intervalMin: 30,
  probe: (c) =>
    c.client(EFSClient).send(new DescribeFileSystemsCommand({ MaxItems: 1 })),
  async collect(c) {
    const cli = c.client(EFSClient);
    const fs = await paged(async (m) => {
      const o = await cli.send(
        new DescribeFileSystemsCommand({ MaxItems: 100, Marker: m }),
      );
      return { items: o.FileSystems ?? [], next: o.NextMarker };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const f of fs.items) {
      if (!f.FileSystemId) continue;
      const mts =
        f.NumberOfMountTargets && f.NumberOfMountTargets > 0
          ? ((
              await cli.send(
                new DescribeMountTargetsCommand({
                  FileSystemId: f.FileSystemId,
                }),
              )
            ).MountTargets ?? [])
          : [];
      rows.push({
        type: "efs_file_system",
        id: f.FileSystemId,
        arn: f.FileSystemArn ?? null,
        name: f.Name ?? null,
        state: f.LifeCycleState ?? null,
        tags: Object.fromEntries(
          (f.Tags ?? [])
            .filter((t) => t.Key)
            .map((t) => [t.Key!, t.Value ?? ""]),
        ),
        config: {
          encrypted: f.Encrypted ?? null,
          performanceMode: f.PerformanceMode ?? null,
          throughputMode: f.ThroughputMode ?? null,
          mountTargets: mts.map((m) => ({
            subnetId: m.SubnetId ?? null,
            zone: m.AvailabilityZoneName ?? null,
            ip: m.IpAddress ?? null,
          })),
          created: iso(f.CreationTime),
        },
        status: { bytes: f.SizeInBytes?.Value ?? null },
      });
      for (const m of mts)
        if (m.SubnetId)
          links.push({
            fromType: "efs_file_system",
            fromId: f.FileSystemId,
            relation: "in_subnet",
            toType: "subnet",
            toId: m.SubnetId,
            evidence: ev(
              "elasticfilesystem:DescribeMountTargets",
              "SubnetId",
              m.MountTargetId,
            ),
          });
    }
    return { rows, links, complete: fs.complete };
  },
};

// ---- Backup -----------------------------------------------------------------------------------------------------

export const backup: AwsCollector = {
  id: "backup.vaults",
  title: "AWS Backup vaults and plans",
  service: "backup",
  category: "storage",
  types: ["backup_vault", "backup_plan"],
  scope: "regional",
  actions: ["backup:ListBackupVaults", "backup:ListBackupPlans"],
  intervalMin: 60,
  probe: (c) =>
    c.client(BackupClient).send(new ListBackupVaultsCommand({ MaxResults: 1 })),
  async collect(c) {
    const cli = c.client(BackupClient);
    const vaults = await paged(async (t) => {
      const o = await cli.send(
        new ListBackupVaultsCommand({ MaxResults: 100, NextToken: t }),
      );
      return { items: o.BackupVaultList ?? [], next: o.NextToken };
    });
    const plans = await paged(async (t) => {
      const o = await cli.send(
        new ListBackupPlansCommand({ MaxResults: 100, NextToken: t }),
      );
      return { items: o.BackupPlansList ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [
      ...vaults.items
        .filter((v) => v.BackupVaultName)
        .map((v) => ({
          type: "backup_vault",
          id: v.BackupVaultName!,
          arn: v.BackupVaultArn ?? null,
          name: v.BackupVaultName!,
          state: v.VaultState ?? null,
          tags: {},
          config: {
            encryptionKey: v.EncryptionKeyArn
              ? last(v.EncryptionKeyArn, "/")
              : null,
            locked: v.Locked ?? null,
            created: iso(v.CreationDate),
          },
          status: { recoveryPoints: v.NumberOfRecoveryPoints ?? null },
        })),
      ...plans.items
        .filter((p) => p.BackupPlanId)
        .map((p) => ({
          type: "backup_plan",
          id: p.BackupPlanId!,
          arn: p.BackupPlanArn ?? null,
          name: p.BackupPlanName ?? null,
          state: null,
          tags: {},
          config: { created: iso(p.CreationDate) },
          status: { lastRun: iso(p.LastExecutionDate) },
        })),
    ];
    return { rows, links: [], complete: vaults.complete && plans.complete };
  },
};

// ---- Route 53 (global) ------------------------------------------------------------------------------------------

export const route53: AwsCollector = {
  id: "route53.zones",
  title: "Route 53 hosted zones",
  service: "route53",
  category: "network",
  types: ["route53_zone"],
  scope: "global",
  actions: ["route53:ListHostedZones"],
  intervalMin: 60,
  probe: (c) =>
    c
      .client(Route53Client, "us-east-1")
      .send(new ListHostedZonesCommand({ MaxItems: 1 })),
  async collect(c) {
    const cli = c.client(Route53Client, "us-east-1");
    const zones = await paged(async (m) => {
      const o = await cli.send(
        new ListHostedZonesCommand({ MaxItems: 100, Marker: m }),
      );
      return {
        items: o.HostedZones ?? [],
        next: o.IsTruncated ? o.NextMarker : undefined,
      };
    });
    const rows: ResourceRow[] = zones.items
      .filter((z) => z.Id)
      .map((z) => ({
        type: "route53_zone",
        id: last(z.Id!, "/"),
        arn: `arn:aws:route53:::hostedzone/${last(z.Id!, "/")}`,
        name: z.Name ?? null,
        state: null,
        tags: {},
        config: {
          private: z.Config?.PrivateZone ?? false,
          comment: z.Config?.Comment ?? null,
        },
        status: { records: z.ResourceRecordSetCount ?? null },
      }));
    return { rows, links: [], complete: zones.complete };
  },
};

// ---- CloudFront (global) ----------------------------------------------------------------------------------------

export const cloudfront: AwsCollector = {
  id: "cloudfront.distributions",
  title: "CloudFront distributions",
  service: "cloudfront",
  category: "network",
  types: ["cloudfront_distribution"],
  scope: "global",
  actions: ["cloudfront:ListDistributions"],
  intervalMin: 60,
  probe: (c) =>
    c
      .client(CloudFrontClient, "us-east-1")
      .send(new ListDistributionsCommand({ MaxItems: 1 })),
  async collect(c) {
    const cli = c.client(CloudFrontClient, "us-east-1");
    const list = await paged(async (m) => {
      const o = await cli.send(
        new ListDistributionsCommand({ MaxItems: 100, Marker: m }),
      );
      const d = o.DistributionList;
      return {
        items: d?.Items ?? [],
        next: d?.IsTruncated ? d.NextMarker : undefined,
      };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const d of list.items) {
      if (!d.Id) continue;
      const origins = (d.Origins?.Items ?? []).map((o) => o.DomainName ?? "");
      rows.push({
        type: "cloudfront_distribution",
        id: d.Id,
        arn: d.ARN ?? null,
        name: d.DomainName ?? null,
        state: d.Status ?? null,
        tags: {},
        config: {
          enabled: d.Enabled ?? null,
          aliases: d.Aliases?.Items ?? [],
          origins,
          priceClass: d.PriceClass ?? null,
          webAcl: d.WebACLId || null,
          minimumTls: d.ViewerCertificate?.MinimumProtocolVersion ?? null,
        },
      });
      // An origin domain that names an S3 bucket exactly is drawn as an inferred link: the bucket is named, not proven
      // to be the same account's bucket until the S3 collector has it.
      for (const o of origins) {
        const b = /^([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.s3[.-]/.exec(o);
        if (b)
          links.push({
            fromType: "cloudfront_distribution",
            fromId: d.Id,
            relation: "forwards_to",
            toType: "s3_bucket",
            toId: b[1]!,
            layer: "inferred",
            evidence: ev(
              "cloudfront:ListDistributions",
              "Origins.Items.DomainName",
              o,
            ),
          });
      }
    }
    return { rows, links, complete: list.complete };
  },
};

// ---- API Gateway (REST, HTTP and WebSocket APIs) ----------------------------------------------------------------

export const apiGateway: AwsCollector = {
  id: "apigateway.apis",
  title: "API Gateway APIs",
  service: "apigateway",
  category: "network",
  types: ["api_gateway"],
  scope: "regional",
  // Both REST (v1) and HTTP / WebSocket (v2) listings are covered by apigateway:GET on the API collections.
  actions: ["apigateway:GET"],
  intervalMin: 60,
  probe: (c) =>
    c.client(APIGatewayClient).send(new GetRestApisCommand({ limit: 1 })),
  async collect(c) {
    const rest = await paged(async (p) => {
      const o = await c
        .client(APIGatewayClient)
        .send(new GetRestApisCommand({ limit: 500, position: p }));
      return { items: o.items ?? [], next: o.position };
    });
    const http = await paged(async (t) => {
      const o = await c
        .client(ApiGatewayV2Client)
        .send(new GetApisCommand({ MaxResults: "100", NextToken: t }));
      return { items: o.Items ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [
      ...rest.items
        .filter((a) => a.id)
        .map((a) => ({
          type: "api_gateway",
          id: a.id!,
          name: a.name ?? null,
          state: null,
          tags: a.tags ?? {},
          config: {
            protocol: "REST",
            endpointTypes: a.endpointConfiguration?.types ?? [],
            defaultEndpointDisabled: a.disableExecuteApiEndpoint ?? false,
            created: iso(a.createdDate),
          },
        })),
      ...http.items
        .filter((a) => a.ApiId)
        .map((a) => ({
          type: "api_gateway",
          id: a.ApiId!,
          name: a.Name ?? null,
          state: null,
          tags: a.Tags ?? {},
          config: {
            protocol: a.ProtocolType ?? null,
            endpoint: a.ApiEndpoint ?? null,
            created: iso(a.CreatedDate),
          },
        })),
    ];
    return { rows, links: [], complete: rest.complete && http.complete };
  },
};
