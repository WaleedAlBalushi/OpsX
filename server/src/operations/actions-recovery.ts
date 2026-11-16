import {
  ACCOUNT,
  MINUTE,
  REGION,
  gone,
  onlyKeys,
  type ActionDef,
} from "./types";

// Phase 3/4: machine images, restore tests, copies to another Region and sharing with another account. A backup that
// completed is not a recovery that was verified: the restore test is what proves a snapshot can be used.

const NAME = /^[a-zA-Z0-9 ()[\]./'@_-]{3,128}$/;

export const RECOVERY_ACTIONS: ActionDef[] = [
  {
    id: "ec2.create_image",
    label: "Create machine image (AMI)",
    resourceTypes: ["ec2_instance"],
    tier: "routine",
    risk: "low",
    riskOf: (i) => (i.no_reboot === false ? "medium" : "low"),
    iam: ["ec2:CreateImage", "ec2:CreateTags"],
    fields: [
      {
        key: "name",
        label: "Image name",
        type: "text",
        required: true,
        placeholder: "splunk-01 before upgrade",
      },
      {
        key: "no_reboot",
        label: "Don't reboot (faster, but only crash-consistent)",
        type: "bool",
      },
    ],
    retrySafe: true, // idempotent through the opsx:operation tag
    timeoutMs: 90 * MINUTE,
    pollMs: 30_000,
    inputProblem: (i) =>
      onlyKeys(i, ["name", "no_reboot"]) ??
      (typeof i.name !== "string" || !NAME.test(i.name)
        ? "The name is 3–128 letters, digits, spaces or ( ) [ ] . / ' @ _ -."
        : null) ??
      (i.no_reboot !== undefined && typeof i.no_reboot !== "boolean"
        ? "no_reboot is true or false."
        : null),
    read: async (p, t) => {
      const i = await p.instance(t.resource_id);
      return i ? { state: i.state, type: i.type } : null;
    },
    precondition: (live) =>
      live.state === "running" || live.state === "stopped"
        ? null
        : `The instance is ${String(live.state)}.`,
    plan: (live, i) => ({
      changes: [{ field: "new machine image", from: null, to: String(i.name) }],
      warnings: [
        i.no_reboot === false
          ? live.state === "running"
            ? "The instance reboots so the image is consistent: services on it are down for a few minutes."
            : "The instance is stopped, so the image is consistent."
          : "Without a reboot the image is crash-consistent: data still in memory (for example Splunk buckets being written) isn't in it.",
        "The image includes snapshots of every attached EBS volume. A restore test is the proof it can be used.",
      ],
      cost: "Snapshot storage for every volume in the image, per GB-month.",
    }),
    execute: async (p, t, i, op) => {
      const already = await p.imageByTag("opsx:operation", op);
      if (already) return { image_id: already.id, reused: true };
      const id = await p.createImage(
        t.resource_id,
        String(i.name),
        i.no_reboot !== false,
        {
          "opsx:operation": op,
          "opsx:source-instance": t.resource_id,
        },
      );
      return { image_id: id };
    },
    verify: async (p, _t, _i, r) => {
      const img = await p.image(String(r.image_id));
      if (!img)
        return {
          done: false,
          ok: false,
          observed: { image_id: r.image_id, state: "not visible yet" },
        };
      const observed = { image_id: img.id, state: img.state };
      if (img.state === "failed" || img.state === "error")
        return {
          done: true,
          ok: false,
          observed,
          note: "AWS reports the image failed.",
        };
      return {
        done: img.state === "available",
        ok: img.state === "available",
        observed,
        note: "Backup completed is not the same as recovery verified.",
      };
    },
  },
  {
    id: "snapshot.restore_test",
    label: "Restore test (create a volume from it, check it, delete it)",
    resourceTypes: ["ebs_snapshot"],
    tier: "build",
    risk: "low",
    // Delete is limited by the IAM policy to volumes carrying opsx:restore-test = true (see tierPolicy).
    iam: ["ec2:CreateVolume", "ec2:CreateTags", "ec2:DeleteVolume"],
    fields: [
      {
        key: "zone",
        label: "Availability Zone for the test volume",
        type: "text",
        required: true,
        placeholder: "eu-north-1a",
      },
    ],
    retrySafe: true, // CreateVolume ClientToken = operation id
    timeoutMs: 20 * MINUTE,
    pollMs: 10_000,
    inputProblem: (i) =>
      onlyKeys(i, ["zone"]) ??
      (/^[a-z]{2}(-gov)?-[a-z]+-\d[a-z]$/.test(String(i.zone))
        ? null
        : "Give an Availability Zone like eu-north-1a."),
    read: async (p, t) => {
      const s = await p.snapshot(t.resource_id);
      return s ? { state: s.state } : null;
    },
    precondition: (live, i) =>
      live.state !== "completed"
        ? `The snapshot is ${String(live.state)}; only a completed snapshot can be restored.`
        : null,
    plan: (_l, i) => ({
      changes: [
        {
          field: "temporary test volume",
          from: null,
          to: `in ${String(i.zone)}, deleted after the check`,
        },
      ],
      warnings: [
        "Proves AWS can create a usable volume from this snapshot. It doesn't prove the application on it starts: that needs the volume attached to a test instance (a drill).",
      ],
      cost: "A few minutes of EBS storage for the test volume.",
    }),
    execute: async (p, t, i, op) => {
      const r = await p.restoreTestVolume(t.resource_id, String(i.zone), op, {
        "opsx:operation": op,
        "opsx:restore-test": "true",
        "opsx:source-snapshot": t.resource_id,
      });
      return {
        test_volume: r.volumeId,
        available_after_s: Math.round(r.availableAfterMs / 1000),
      };
    },
    verify: async (p, _t, _i, r) => {
      const v = await p.volume(String(r.test_volume));
      const cleaned = !v || v.state === "deleted" || v.state === "deleting";
      return {
        done: cleaned,
        ok: cleaned,
        observed: {
          test_volume: r.test_volume,
          available_after_s: r.available_after_s,
          test_volume_state: v?.state ?? "deleted",
        },
        note: "Recovery verified at volume level: AWS created a usable volume from this snapshot. The test volume was deleted.",
      };
    },
  },
  {
    id: "snapshot.copy_region",
    label: "Copy snapshot to another Region",
    resourceTypes: ["ebs_snapshot"],
    tier: "build",
    risk: "low",
    iam: ["ec2:CopySnapshot", "ec2:CreateTags"],
    fields: [
      {
        key: "region",
        label: "Destination Region",
        type: "text",
        required: true,
        placeholder: "eu-west-1",
      },
    ],
    retrySafe: true, // idempotent through the opsx:operation tag in the destination
    timeoutMs: 360 * MINUTE,
    pollMs: 60_000,
    inputProblem: (i) =>
      onlyKeys(i, ["region"]) ??
      (REGION.test(String(i.region)) ? null : "Give a Region like eu-west-1."),
    read: async (p, t) => {
      const s = await p.snapshot(t.resource_id);
      return s ? { state: s.state } : null;
    },
    precondition: (live, i) =>
      live.state !== "completed"
        ? `The snapshot is ${String(live.state)}.`
        : null,
    plan: (_l, i) => ({
      changes: [{ field: "copy", from: null, to: `in ${String(i.region)}` }],
      warnings: [
        "Encrypted snapshots are re-encrypted with the destination Region's default EBS key unless a key is chosen there.",
      ],
      cost: "Cross-Region data transfer per GB, then snapshot storage in the destination.",
    }),
    execute: async (p, t, i, op) => {
      const dest = p.inRegion(String(i.region));
      const already = await dest.snapshotByTag("opsx:operation", op);
      if (already)
        return { snapshot_id: already.id, region: i.region, reused: true };
      const id = await dest.copySnapshot(
        t.resource_id,
        t.region,
        `OpsX copy of ${t.resource_id} from ${t.region}`,
        {
          "opsx:operation": op,
          "opsx:source-snapshot": t.resource_id,
          ...(t.tags["opsx:source-volume"]
            ? { "opsx:source-volume": t.tags["opsx:source-volume"] }
            : {}),
        },
      );
      return { snapshot_id: id, region: i.region };
    },
    verify: async (p, _t, i, r) => {
      const s = await p
        .inRegion(String(i.region))
        .snapshot(String(r.snapshot_id));
      if (!s)
        return {
          done: false,
          ok: false,
          observed: { snapshot_id: r.snapshot_id, state: "not visible yet" },
        };
      if (s.state === "error")
        return {
          done: true,
          ok: false,
          observed: { state: s.state },
          note: "AWS reports the copy failed.",
        };
      return {
        done: s.state === "completed",
        ok: s.state === "completed",
        observed: {
          snapshot_id: s.id,
          region: i.region,
          state: s.state,
          progress: s.progress,
        },
      };
    },
  },
  {
    id: "ami.copy_region",
    label: "Copy image to another Region",
    resourceTypes: ["ami"],
    tier: "build",
    risk: "low",
    iam: ["ec2:CopyImage", "ec2:CreateTags"],
    fields: [
      {
        key: "region",
        label: "Destination Region",
        type: "text",
        required: true,
        placeholder: "eu-west-1",
      },
      { key: "name", label: "Name of the copy", type: "text", required: true },
    ],
    retrySafe: true, // CopyImage ClientToken = operation id
    timeoutMs: 360 * MINUTE,
    pollMs: 60_000,
    inputProblem: (i) =>
      onlyKeys(i, ["region", "name"]) ??
      (REGION.test(String(i.region))
        ? null
        : "Give a Region like eu-west-1.") ??
      (typeof i.name === "string" && NAME.test(i.name)
        ? null
        : "The name is 3–128 plain characters."),
    read: async (p, t) => {
      const img = await p.image(t.resource_id);
      return img ? { state: img.state, encrypted: img.encrypted } : null;
    },
    precondition: (live) =>
      live.state !== "available" ? `The image is ${String(live.state)}.` : null,
    plan: (_l, i) => ({
      changes: [
        {
          field: "copy",
          from: null,
          to: `${String(i.name)} in ${String(i.region)}`,
        },
      ],
      warnings: [
        "The copy has new snapshots in the destination Region; licences and Marketplace terms follow the source image.",
      ],
      cost: "Cross-Region data transfer per GB, then snapshot storage in the destination.",
    }),
    execute: async (p, t, i, op) => {
      const id = await p
        .inRegion(String(i.region))
        .copyImage(t.resource_id, t.region, String(i.name), op);
      return { image_id: id, region: i.region };
    },
    verify: async (p, _t, i, r) => {
      const img = await p.inRegion(String(i.region)).image(String(r.image_id));
      if (!img)
        return {
          done: false,
          ok: false,
          observed: { image_id: r.image_id, state: "not visible yet" },
        };
      if (img.state === "failed")
        return {
          done: true,
          ok: false,
          observed: { state: img.state },
          note: "AWS reports the copy failed.",
        };
      return {
        done: img.state === "available",
        ok: img.state === "available",
        observed: { image_id: img.id, region: i.region, state: img.state },
      };
    },
  },
  {
    id: "ami.share",
    label: "Share image with another AWS account",
    resourceTypes: ["ami"],
    tier: "build",
    risk: "high",
    iam: [
      "ec2:ModifyImageAttribute",
      "ec2:ModifySnapshotAttribute",
      "ec2:DescribeImageAttribute",
    ],
    fields: [
      {
        key: "account_id",
        label: "Destination AWS account ID",
        type: "text",
        required: true,
        placeholder: "123456789012",
      },
    ],
    retrySafe: true,
    timeoutMs: 5 * MINUTE,
    pollMs: 5_000,
    inputProblem: (i) =>
      onlyKeys(i, ["account_id"]) ??
      (ACCOUNT.test(String(i.account_id))
        ? null
        : "An account ID has 12 digits."),
    read: async (p, t) => {
      const img = await p.image(t.resource_id);
      return img ? { state: img.state, encrypted: img.encrypted } : null;
    },
    precondition: (live) =>
      live.state !== "available" ? `The image is ${String(live.state)}.` : null,
    plan: (live, i) => ({
      changes: [
        {
          field: "launch permission",
          from: null,
          to: `account ${String(i.account_id)}`,
        },
      ],
      warnings: [
        "That account can launch this image and read its disk snapshots (everything on the disks, including any data and credentials stored there).",
        ...(live.encrypted
          ? [
              "The image is encrypted: sharing only works with a customer-managed KMS key that grants the other account use of it. Images encrypted with the default aws/ebs key can't be shared; copy it with a customer-managed key first.",
            ]
          : []),
      ],
      cost: "No cost here; the other account pays for what it launches.",
    }),
    execute: async (p, t, i) => {
      await p.shareImage(t.resource_id, String(i.account_id));
      return {};
    },
    verify: async (p, t, i) => {
      const who = await p.imageSharedWith(t.resource_id);
      const ok = who.includes(String(i.account_id));
      return { done: ok, ok, observed: { shared_with: who } };
    },
  },
];

