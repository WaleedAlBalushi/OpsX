import {
  CreateSnapshotCommand,
  CreateTagsCommand,
  DescribeInstancesCommand,
  DescribeInstanceStatusCommand,
  DescribeSnapshotsCommand,
  DescribeVolumesCommand,
  EC2Client,
  RebootInstancesCommand,
  StartInstancesCommand,
  StopInstancesCommand,
  type Tag,
} from "@aws-sdk/client-ec2";
import { sdkConfig, type AwsAuth, assumeRole, HTTP } from "../aws/client";
import type { Ec2Port, SnapshotLive } from "./catalog";

// The real Ec2Port: reads with the account's read-only monitoring credentials, writes with the change role, assumed
// with its external ID and a session named after the operation (so CloudTrail shows opsx-op-<number>).

const tagMap = (t: Tag[] | undefined) =>
  Object.fromEntries(
    (t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]),
  );

export interface ChangeRole {
  roleArn: string;
  externalId: string;
}

export function ec2Port(
  readAuth: AwsAuth,
  region: string,
  change: ChangeRole | null,
  sessionName: string,
): Ec2Port {
  const read = new EC2Client(sdkConfig(readAuth, region));
  const write = change
    ? new EC2Client({
        region,
        requestHandler: HTTP,
        // One attempt: retries are decided by the operator per action (a repeated reboot would reboot twice).
        maxAttempts: 1,
        credentials: assumeRole(
          {
            mode: "assume_role",
            roleArn: change.roleArn,
            externalId: change.externalId,
          },
          region,
          sessionName,
        ),
      })
    : null;
  const w = () => {
    if (!write) throw new Error("No change connection for this account.");
    return write;
  };
  const snap = (
    s: { SnapshotId?: string; State?: string; Progress?: string } | undefined,
  ): SnapshotLive | null =>
    s?.SnapshotId
      ? {
          id: s.SnapshotId,
          state: s.State ?? null,
          progress: s.Progress ?? null,
        }
      : null;
  return {
    instance: async (id) => {
      const r = await read.send(
        new DescribeInstancesCommand({ InstanceIds: [id] }),
      );
      const i = r.Reservations?.[0]?.Instances?.[0];
      return i
        ? {
            state: i.State?.Name ?? null,
            type: i.InstanceType ?? null,
            tags: tagMap(i.Tags),
          }
        : null;
    },
    instanceStatusOk: async (id) => {
      const r = await read.send(
        new DescribeInstanceStatusCommand({ InstanceIds: [id] }),
      );
      const s = r.InstanceStatuses?.[0];
      if (!s) return null;
      return (
        s.InstanceStatus?.Status === "ok" && s.SystemStatus?.Status === "ok"
      );
    },
    volume: async (id) => {
      const r = await read.send(
        new DescribeVolumesCommand({ VolumeIds: [id] }),
      );
      const v = r.Volumes?.[0];
      return v
        ? {
            state: v.State ?? null,
            sizeGiB: v.Size ?? null,
            attachedTo: v.Attachments?.[0]?.InstanceId ?? null,
            tags: tagMap(v.Tags),
          }
        : null;
    },
    snapshotOfOperation: async (operationId) => {
      const r = await read.send(
        new DescribeSnapshotsCommand({
          OwnerIds: ["self"],
          Filters: [{ Name: "tag:opsx:operation", Values: [operationId] }],
        }),
      );
      return snap(r.Snapshots?.[0]);
    },
    snapshot: async (id) => {
      const r = await read.send(
        new DescribeSnapshotsCommand({ SnapshotIds: [id] }),
      );
      return snap(r.Snapshots?.[0]);
    },
    start: async (id) =>
      void (await w().send(new StartInstancesCommand({ InstanceIds: [id] }))),
    stop: async (id) =>
      void (await w().send(new StopInstancesCommand({ InstanceIds: [id] }))),
    reboot: async (id) =>
      void (await w().send(new RebootInstancesCommand({ InstanceIds: [id] }))),
    createTags: async (id, tags) =>
      void (await w().send(
        new CreateTagsCommand({
          Resources: [id],
          Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
        }),
      )),
    createSnapshot: async (volumeId, description, operationId) => {
      const r = await w().send(
        new CreateSnapshotCommand({
          VolumeId: volumeId,
          Description: description,
          TagSpecifications: [
            {
              ResourceType: "snapshot",
              Tags: [
                { Key: "opsx:operation", Value: operationId },
                { Key: "Name", Value: description.slice(0, 256) },
              ],
            },
          ],
        }),
      );
      if (!r.SnapshotId) throw new Error("AWS returned no snapshot id.");
      return r.SnapshotId;
    },
  };
}
