import {
  CloudFormationClient,
  CreateChangeSetCommand,
  DescribeChangeSetCommand,
  DescribeStacksCommand,
  ExecuteChangeSetCommand,
} from "@aws-sdk/client-cloudformation";
import {
  AttachVolumeCommand,
  AuthorizeSecurityGroupIngressCommand,
  CopyImageCommand,
  CopySnapshotCommand,
  CreateImageCommand,
  CreateSnapshotCommand,
  CreateTagsCommand,
  CreateVolumeCommand,
  DeleteVolumeCommand,
  DescribeImageAttributeCommand,
  DescribeImagesCommand,
  DescribeInstancesCommand,
  DescribeInstanceStatusCommand,
  DescribeSecurityGroupsCommand,
  DescribeSnapshotsCommand,
  DescribeVolumesCommand,
  DescribeVolumesModificationsCommand,
  DetachVolumeCommand,
  EC2Client,
  ModifyImageAttributeCommand,
  ModifyInstanceAttributeCommand,
  ModifySnapshotAttributeCommand,
  ModifyVolumeCommand,
  RebootInstancesCommand,
  RevokeSecurityGroupIngressCommand,
  StartInstancesCommand,
  StopInstancesCommand,
  type IpPermission,
  type Tag,
  type VolumeType,
} from "@aws-sdk/client-ec2";
import { assumeRole, HTTP, sdkConfig, type AwsAuth } from "../aws/client";
import type { Ec2Port, ImageLive, SgRule, SnapshotLive } from "./types";

// The real port: reads with the account's read-only monitoring credentials, writes with the change role (assumed with
// its external ID, session opsx-op-<number>, so CloudTrail links each call to its operation). Writes are sent once:
// retries are decided per action by the operator.

export interface ChangeRole {
  roleArn: string;
  externalId: string;
}

const tagMap = (t: Tag[] | undefined) =>
  Object.fromEntries(
    (t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]),
  );
const tagList = (t: Record<string, string>) =>
  Object.entries(t).map(([Key, Value]) => ({ Key, Value }));
const snap = (
  s: { SnapshotId?: string; State?: string; Progress?: string } | undefined,
): SnapshotLive | null =>
  s?.SnapshotId
    ? { id: s.SnapshotId, state: s.State ?? null, progress: s.Progress ?? null }
    : null;
const img = (
  i:
    | {
        ImageId?: string;
        State?: string;
        Name?: string;
        BlockDeviceMappings?: Array<{ Ebs?: { Encrypted?: boolean } }>;
      }
    | undefined,
): ImageLive | null =>
  i?.ImageId
    ? {
        id: i.ImageId,
        state: i.State ?? null,
        name: i.Name ?? null,
        encrypted: (i.BlockDeviceMappings ?? []).some((b) => b.Ebs?.Encrypted),
      }
    : null;
const notFound = (e: unknown) =>
  /NotFound|does not exist/i.test(
    `${(e as Error).name} ${(e as Error).message}`,
  );

// Each IP permission flattened to one rule per range, so a rule is compared exactly.
export function flatRules(perms: IpPermission[] | undefined): SgRule[] {
  return (perms ?? []).flatMap((p) => {
    const base = {
      protocol: p.IpProtocol ?? "-1",
      from: p.FromPort ?? null,
      to: p.ToPort ?? null,
    };
    return [
      ...(p.IpRanges ?? [])
        .filter((r) => r.CidrIp)
        .map((r) => ({ ...base, cidr: r.CidrIp! })),
      ...(p.Ipv6Ranges ?? [])
        .filter((r) => r.CidrIpv6)
        .map((r) => ({ ...base, cidr: r.CidrIpv6! })),
    ];
  });
}
function permission(r: SgRule & { description?: string }): IpPermission {
  const v6 = r.cidr.includes(":");
  return {
    IpProtocol: r.protocol,
    ...(r.protocol === "-1"
      ? {}
      : { FromPort: r.from ?? undefined, ToPort: r.to ?? undefined }),
    ...(v6
      ? {
          Ipv6Ranges: [
            {
              CidrIpv6: r.cidr,
              ...(r.description ? { Description: r.description } : {}),
            },
          ],
        }
      : {
          IpRanges: [
            {
              CidrIp: r.cidr,
              ...(r.description ? { Description: r.description } : {}),
            },
          ],
        }),
  };
}

export function ec2Port(
  readAuth: AwsAuth,
  region: string,
  change: ChangeRole | null,
  sessionName: string,
): Ec2Port {
  const read = new EC2Client(sdkConfig(readAuth, region));
  const writeCreds = change
    ? assumeRole(
        {
          mode: "assume_role",
          roleArn: change.roleArn,
          externalId: change.externalId,
        },
        region,
        sessionName,
      )
    : null;
  const writeCfg = writeCreds
    ? { region, requestHandler: HTTP, maxAttempts: 1, credentials: writeCreds }
    : null;
  const write = writeCfg ? new EC2Client(writeCfg) : null;
  const cfn = writeCfg ? new CloudFormationClient(writeCfg) : null;
  const w = () => {
    if (!write) throw new Error("No change connection for this account.");
    return write;
  };
  const c = () => {
    if (!cfn) throw new Error("No change connection for this account.");
    return cfn;
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const volume = async (id: string) => {
    try {
      const v = (
        await read.send(new DescribeVolumesCommand({ VolumeIds: [id] }))
      ).Volumes?.[0];
      return v
        ? {
            state: v.State ?? null,
            sizeGiB: v.Size ?? null,
            attachedTo: v.Attachments?.[0]?.InstanceId ?? null,
            device: v.Attachments?.[0]?.Device ?? null,
            zone: v.AvailabilityZone ?? null,
            volumeType: v.VolumeType ?? null,
            iops: v.Iops ?? null,
            throughput: v.Throughput ?? null,
            encrypted: v.Encrypted ?? null,
            tags: tagMap(v.Tags),
          }
        : null;
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  };
  const port: Ec2Port = {
    region,
    inRegion: (r) =>
      r === region ? port : ec2Port(readAuth, r, change, sessionName),
    instance: async (id) => {
      const i = (
        await read.send(new DescribeInstancesCommand({ InstanceIds: [id] }))
      ).Reservations?.[0]?.Instances?.[0];
      return i
        ? {
            state: i.State?.Name ?? null,
            type: i.InstanceType ?? null,
            zone: i.Placement?.AvailabilityZone ?? null,
            tags: tagMap(i.Tags),
          }
        : null;
    },
    instanceStatusOk: async (id) => {
      const s = (
        await read.send(
          new DescribeInstanceStatusCommand({ InstanceIds: [id] }),
        )
      ).InstanceStatuses?.[0];
      return s
        ? s.InstanceStatus?.Status === "ok" && s.SystemStatus?.Status === "ok"
        : null;
    },
    volume,
    volumeModification: async (id) => {
      const m = (
        await read.send(
          new DescribeVolumesModificationsCommand({ VolumeIds: [id] }),
        )
      ).VolumesModifications?.[0];
      return m
        ? {
            state: m.ModificationState ?? null,
            size: m.TargetSize ?? null,
            type: m.TargetVolumeType ?? null,
          }
        : null;
    },
    securityGroup: async (id) => {
      const g = (
        await read.send(new DescribeSecurityGroupsCommand({ GroupIds: [id] }))
      ).SecurityGroups?.[0];
      return g
        ? { vpcId: g.VpcId ?? null, ingress: flatRules(g.IpPermissions) }
        : null;
    },
    snapshot: async (id) =>
      snap(
        (await read.send(new DescribeSnapshotsCommand({ SnapshotIds: [id] })))
          .Snapshots?.[0],
      ),
    snapshotByTag: async (k, v) =>
      snap(
        (
          await read.send(
            new DescribeSnapshotsCommand({
              OwnerIds: ["self"],
              Filters: [{ Name: `tag:${k}`, Values: [v] }],
            }),
          )
        ).Snapshots?.[0],
      ),
    image: async (id) =>
      img(
        (await read.send(new DescribeImagesCommand({ ImageIds: [id] })))
          .Images?.[0],
      ),
    imageByTag: async (k, v) =>
      img(
        (
          await read.send(
            new DescribeImagesCommand({
              Owners: ["self"],
              Filters: [{ Name: `tag:${k}`, Values: [v] }],
            }),
          )
        ).Images?.[0],
      ),
    // Uses the change role: reading launch permissions is part of the sharing permission, not of the read-only role.
    imageSharedWith: async (id) =>
      (
        (
          await w().send(
            new DescribeImageAttributeCommand({
              ImageId: id,
              Attribute: "launchPermission",
            }),
          )
        ).LaunchPermissions ?? []
      )
        .map((p) => p.UserId)
        .filter(Boolean) as string[],
    start: async (id) =>
      void (await w().send(new StartInstancesCommand({ InstanceIds: [id] }))),
    stop: async (id) =>
      void (await w().send(new StopInstancesCommand({ InstanceIds: [id] }))),
    reboot: async (id) =>
      void (await w().send(new RebootInstancesCommand({ InstanceIds: [id] }))),
    createTags: async (id, tags) =>
      void (await w().send(
        new CreateTagsCommand({ Resources: [id], Tags: tagList(tags) }),
      )),
    createSnapshot: async (volumeId, description, tags) => {
      const r = await w().send(
        new CreateSnapshotCommand({
          VolumeId: volumeId,
          Description: description,
          TagSpecifications: [
            { ResourceType: "snapshot", Tags: tagList(tags) },
          ],
        }),
      );
      if (!r.SnapshotId) throw new Error("AWS returned no snapshot id.");
      return r.SnapshotId;
    },
    modifyInstanceType: async (id, type) =>
      void (await w().send(
        new ModifyInstanceAttributeCommand({
          InstanceId: id,
          InstanceType: { Value: type },
        }),
      )),
    modifyVolume: async (id, m) =>
      void (await w().send(
        new ModifyVolumeCommand({
          VolumeId: id,
          Size: m.size,
          VolumeType: m.type as VolumeType | undefined,
          Iops: m.iops,
          Throughput: m.throughput,
        }),
      )),
    attachVolume: async (v, i, device) =>
      void (await w().send(
        new AttachVolumeCommand({ VolumeId: v, InstanceId: i, Device: device }),
      )),
    detachVolume: async (v) =>
      void (await w().send(new DetachVolumeCommand({ VolumeId: v }))),
    authorizeIngress: async (g, r) =>
      void (await w().send(
        new AuthorizeSecurityGroupIngressCommand({
          GroupId: g,
          IpPermissions: [permission(r)],
        }),
      )),
    revokeIngress: async (g, r) =>
      void (await w().send(
        new RevokeSecurityGroupIngressCommand({
          GroupId: g,
          IpPermissions: [permission(r)],
        }),
      )),
    createImage: async (instanceId, name, noReboot, tags) => {
      const r = await w().send(
        new CreateImageCommand({
          InstanceId: instanceId,
          Name: name,
          NoReboot: noReboot,
          TagSpecifications: [
            { ResourceType: "image", Tags: tagList(tags) },
            { ResourceType: "snapshot", Tags: tagList(tags) },
          ],
        }),
      );
      if (!r.ImageId) throw new Error("AWS returned no image id.");
      return r.ImageId;
    },
    // Create → wait until available (at most 10 min) → delete. The delete is only allowed on opsx:restore-test volumes.
    restoreTestVolume: async (snapshotId, zone, token, tags) => {
      const started = Date.now();
      const r = await w().send(
        new CreateVolumeCommand({
          SnapshotId: snapshotId,
          AvailabilityZone: zone,
          VolumeType: "gp3",
          ClientToken: token,
          TagSpecifications: [{ ResourceType: "volume", Tags: tagList(tags) }],
        }),
      );
      if (!r.VolumeId) throw new Error("AWS returned no volume id.");
      let availableAfterMs = -1;
      while (Date.now() - started < 10 * 60_000) {
        const v = await volume(r.VolumeId);
        if (v?.state === "available") {
          availableAfterMs = Date.now() - started;
          break;
        }
        if (v?.state === "error")
          throw Object.assign(
            new Error(`The test volume ${r.VolumeId} failed to create.`),
            { $metadata: { httpStatusCode: 400 } },
          );
        await sleep(5_000);
      }
      if (availableAfterMs < 0)
        throw new Error(
          `The test volume ${r.VolumeId} wasn't available within 10 minutes; it was left for inspection.`,
        );
      await w().send(new DeleteVolumeCommand({ VolumeId: r.VolumeId }));
      return { volumeId: r.VolumeId, availableAfterMs };
    },
    copySnapshot: async (sourceId, sourceRegion, description, tags) => {
      const r = await w().send(
        new CopySnapshotCommand({
          SourceSnapshotId: sourceId,
          SourceRegion: sourceRegion,
          Description: description,
          TagSpecifications: [
            { ResourceType: "snapshot", Tags: tagList(tags) },
          ],
        }),
      );
      if (!r.SnapshotId) throw new Error("AWS returned no snapshot id.");
      return r.SnapshotId;
    },
    copyImage: async (sourceId, sourceRegion, name, token) => {
      const r = await w().send(
        new CopyImageCommand({
          SourceImageId: sourceId,
          SourceRegion: sourceRegion,
          Name: name,
          ClientToken: token,
          CopyImageTags: true,
        }),
      );
      if (!r.ImageId) throw new Error("AWS returned no image id.");
      return r.ImageId;
    },
    shareImage: async (imageId, accountId) => {
      const i = (
        await read.send(new DescribeImagesCommand({ ImageIds: [imageId] }))
      ).Images?.[0];
      await w().send(
        new ModifyImageAttributeCommand({
          ImageId: imageId,
          LaunchPermission: { Add: [{ UserId: accountId }] },
        }),
      );
      for (const b of i?.BlockDeviceMappings ?? [])
        if (b.Ebs?.SnapshotId)
          await w().send(
            new ModifySnapshotAttributeCommand({
              SnapshotId: b.Ebs.SnapshotId,
              Attribute: "createVolumePermission",
              OperationType: "add",
              UserIds: [accountId],
            }),
          );
    },
    stack: async (name) => {
      try {
        const s = (
          await c().send(new DescribeStacksCommand({ StackName: name }))
        ).Stacks?.[0];
        return s?.StackId
          ? { id: s.StackId, status: s.StackStatus ?? "UNKNOWN" }
          : null;
      } catch (e) {
        if (/does not exist/i.test((e as Error).message)) return null;
        throw e;
      }
    },
    createChangeSet: async (
      stack,
      name,
      body,
      params,
      create,
      roleArn,
      token,
    ) =>
      void (await c().send(
        new CreateChangeSetCommand({
          StackName: stack,
          ChangeSetName: name,
          ChangeSetType: create ? "CREATE" : "UPDATE",
          TemplateBody: body,
          Parameters: Object.entries(params).map(
            ([ParameterKey, ParameterValue]) => ({
              ParameterKey,
              ParameterValue,
            }),
          ),
          RoleARN: roleArn ?? undefined,
          ClientToken: token,
          Tags: [{ Key: "opsx:managed", Value: "true" }],
        }),
      )),
    changeSet: async (stack, name) => {
      try {
        const r = await c().send(
          new DescribeChangeSetCommand({
            StackName: stack,
            ChangeSetName: name,
          }),
        );
        return {
          status: r.Status ?? null,
          execStatus: r.ExecutionStatus ?? null,
          reason: r.StatusReason ?? null,
          changes: (r.Changes ?? []).map((x) => ({
            action: x.ResourceChange?.Action ?? null,
            logicalId: x.ResourceChange?.LogicalResourceId ?? null,
            type: x.ResourceChange?.ResourceType ?? null,
            replacement: x.ResourceChange?.Replacement ?? null,
          })),
        };
      } catch (e) {
        if (/does not exist|not found/i.test((e as Error).message)) return null;
        throw e;
      }
    },
    executeChangeSet: async (stack, name, token) =>
      void (await c().send(
        new ExecuteChangeSetCommand({
          StackName: stack,
          ChangeSetName: name,
          ClientRequestToken: token,
        }),
      )),
  };
  return port;
}
