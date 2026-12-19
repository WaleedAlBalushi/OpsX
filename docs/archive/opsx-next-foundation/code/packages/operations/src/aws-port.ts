import {
  CreateImageCommand,
  CreateSnapshotCommand,
  CreateTagsCommand,
  DescribeImagesCommand,
  DescribeInstancesCommand,
  DescribeInstanceStatusCommand,
  DescribeSnapshotsCommand,
  DescribeVolumesCommand,
  EC2Client,
  ModifyInstanceAttributeCommand,
  RebootInstancesCommand,
  StartInstancesCommand,
  StopInstancesCommand,
  type Tag,
} from "@aws-sdk/client-ec2";
import { instrument, operatorConfig, sdkConfig, type AwsTarget, type Ledger } from "@opsx/aws";
import type { Ec2Port, ImageLive, SnapshotLive } from "./types";

// The real port (ported from OpsX v2 `operations/aws-port.ts`, EC2 part). Reads use the connection's read-only role;
// writes use the Operator role of the action's tier, assumed with the same external ID and session `opsx-op-<n>`, so
// CloudTrail links each call to its operation. Writes are sent once (`maxAttempts: 1`). Every call goes to the ledger.

const tagMap = (t: Tag[] | undefined) =>
  Object.fromEntries((t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]));
const tagList = (t: Record<string, string>) => Object.entries(t).map(([Key, Value]) => ({ Key, Value }));
const snap = (s: { SnapshotId?: string; State?: string; Progress?: string } | undefined): SnapshotLive | null =>
  s?.SnapshotId ? { id: s.SnapshotId, state: s.State ?? null, progress: s.Progress ?? null } : null;
const img = (i: { ImageId?: string; State?: string; Name?: string } | undefined): ImageLive | null =>
  i?.ImageId ? { id: i.ImageId, state: i.State ?? null, name: i.Name ?? null } : null;
const notFound = (e: unknown) =>
  /NotFound|does not exist|Malformed/i.test(`${(e as Error).name} ${(e as Error).message}`);

export interface PortOptions {
  read: AwsTarget;
  region: string;
  ledger: Ledger;
  /** The Operator role for writes, or null for a read-only port (preview, precheck, verify). */
  write: { target: AwsTarget; sessionName: string } | null;
}

export function ec2Port(o: PortOptions): Ec2Port & { close(): void } {
  const read = instrument(new EC2Client(sdkConfig(o.read, o.region, o.ledger)), o.ledger, o.region);
  const write = o.write
    ? instrument(
        new EC2Client(operatorConfig(o.write.target, o.region, o.write.sessionName, o.ledger)),
        o.ledger,
        o.region,
      )
    : null;
  const w = () => {
    if (!write) throw new Error("This step has no Operator role (internal error: writes need one).");
    return write;
  };
  const orNull = async <T>(f: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await f();
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  };
  return {
    region: o.region,
    close: () => {
      read.destroy();
      write?.destroy();
    },
    instance: (id) =>
      orNull(async () => {
        const i = (await read.send(new DescribeInstancesCommand({ InstanceIds: [id] }))).Reservations?.[0]
          ?.Instances?.[0];
        return i
          ? {
              state: i.State?.Name ?? null,
              type: i.InstanceType ?? null,
              zone: i.Placement?.AvailabilityZone ?? null,
              tags: tagMap(i.Tags),
            }
          : null;
      }),
    instanceStatusOk: async (id) => {
      const s = (await read.send(new DescribeInstanceStatusCommand({ InstanceIds: [id] }))).InstanceStatuses?.[0];
      return s ? s.InstanceStatus?.Status === "ok" && s.SystemStatus?.Status === "ok" : null;
    },
    volume: (id) =>
      orNull(async () => {
        const v = (await read.send(new DescribeVolumesCommand({ VolumeIds: [id] }))).Volumes?.[0];
        return v
          ? {
              state: v.State ?? null,
              sizeGiB: v.Size ?? null,
              attachedTo: v.Attachments?.[0]?.InstanceId ?? null,
              tags: tagMap(v.Tags),
            }
          : null;
      }),
    snapshot: (id) =>
      orNull(async () => snap((await read.send(new DescribeSnapshotsCommand({ SnapshotIds: [id] }))).Snapshots?.[0])),
    snapshotByTag: async (k, v) =>
      snap(
        (
          await read.send(
            new DescribeSnapshotsCommand({ OwnerIds: ["self"], Filters: [{ Name: `tag:${k}`, Values: [v] }] }),
          )
        ).Snapshots?.[0],
      ),
    image: (id) =>
      orNull(async () => img((await read.send(new DescribeImagesCommand({ ImageIds: [id] }))).Images?.[0])),
    imageByTag: async (k, v) =>
      img(
        (await read.send(new DescribeImagesCommand({ Owners: ["self"], Filters: [{ Name: `tag:${k}`, Values: [v] }] })))
          .Images?.[0],
      ),
    start: async (id) => void (await w().send(new StartInstancesCommand({ InstanceIds: [id] }))),
    stop: async (id) => void (await w().send(new StopInstancesCommand({ InstanceIds: [id] }))),
    reboot: async (id) => void (await w().send(new RebootInstancesCommand({ InstanceIds: [id] }))),
    createTags: async (id, tags) =>
      void (await w().send(new CreateTagsCommand({ Resources: [id], Tags: tagList(tags) }))),
    createSnapshot: async (volumeId, description, tags) => {
      const r = await w().send(
        new CreateSnapshotCommand({
          VolumeId: volumeId,
          Description: description,
          TagSpecifications: [{ ResourceType: "snapshot", Tags: tagList(tags) }],
        }),
      );
      if (!r.SnapshotId) throw new Error("AWS returned no snapshot id.");
      return r.SnapshotId;
    },
    modifyInstanceType: async (id, type) =>
      void (await w().send(new ModifyInstanceAttributeCommand({ InstanceId: id, InstanceType: { Value: type } }))),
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
  };
}
