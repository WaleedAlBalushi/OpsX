import {
  MINUTE,
  gone,
  onlyKeys,
  type ActionDef,
  type Ec2Port,
  type Input,
  type Live,
  type Risk,
  type Target,
  type Tier,
} from "./types";

// Operation catalog. Every supported action is one typed entry: inputs, preconditions, risk, the IAM actions its
// Operator role needs, how its result is read back, and a cost note. There is no generic API call.
// Ported from OpsX v2 `operations/catalog.ts`, `actions-modify.ts` (`ec2.resize`) and `actions-recovery.ts`
// (`ec2.create_image`). Phase 3 offers the routine tier and resize only (owner decision).

const readInstance = async (p: Ec2Port, t: Target): Promise<Live | null> => {
  const i = await p.instance(t.resourceId);
  return i ? { state: i.state, type: i.type, tags: i.tags } : null;
};
const noInput = (input: Input) => (Object.keys(input).length ? "This action takes no input." : null);

function stateAction(
  id: string,
  label: string,
  risk: Risk,
  iam: string,
  from: string[],
  to: string,
  call: (p: Ec2Port, id: string) => Promise<void>,
  timeoutMs: number,
  cost: string,
  warnings: string[],
): ActionDef {
  return {
    id,
    label,
    resourceTypes: ["ec2_instance"],
    tier: "routine",
    risk,
    iam: [iam],
    fields: [],
    retrySafe: true,
    timeoutMs,
    pollMs: 5_000,
    inputProblem: noInput,
    read: readInstance,
    precondition: (live) =>
      from.includes(String(live.state))
        ? null
        : `The instance is ${String(live.state ?? "in an unknown state")}; this needs it ${from.join(" or ")}.`,
    plan: (live) => ({ changes: [{ field: "state", from: live.state, to }], warnings, cost }),
    execute: async (p, t) => {
      await call(p, t.resourceId);
      return {};
    },
    verify: async (p, t) => {
      const i = await p.instance(t.resourceId);
      if (!i) return gone("instance");
      return { done: i.state === to, ok: i.state === to, observed: { state: i.state } };
    },
  };
}

const TAG_KEY = /^[\p{L}\p{N}\s_.:/=+\-@]{1,128}$/u;
const TAG_VALUE = /^[\p{L}\p{N}\s_.:/=+\-@]{0,256}$/u;
const INSTANCE_TYPE = /^[a-z][a-z0-9-]*\.[a-z0-9]+$/;
const IMAGE_NAME = /^[a-zA-Z0-9 ()[\]./'@_-]{3,128}$/;

function tagsOf(input: Input): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of (input.tags as Array<{ key: string; value: string }>) ?? []) out[t.key] = t.value;
  return out;
}

export const ACTIONS: ActionDef[] = [
  stateAction(
    "ec2.start",
    "Start instance",
    "low",
    "ec2:StartInstances",
    ["stopped"],
    "running",
    (p, id) => p.start(id),
    10 * MINUTE,
    "Compute is charged again from start (and any attached volumes as before). Public IPv4 addresses are charged while running.",
    ["A public IP address that isn't an Elastic IP changes on start."],
  ),
  stateAction(
    "ec2.stop",
    "Stop instance",
    "medium",
    "ec2:StopInstances",
    ["running"],
    "stopped",
    (p, id) => p.stop(id),
    15 * MINUTE,
    "Compute charges stop; EBS volumes are still charged.",
    [
      "Everything running on it stops: services, agents, forwarders.",
      "Data on instance store volumes is lost on stop.",
      "A public IP address that isn't an Elastic IP is released.",
    ],
  ),
  {
    ...stateAction(
      "ec2.reboot",
      "Reboot instance",
      "medium",
      "ec2:RebootInstances",
      ["running"],
      "running",
      (p, id) => p.reboot(id),
      15 * MINUTE,
      "No cost change.",
      ["Services on it are unavailable until the operating system is back."],
    ),
    // A second reboot request would reboot again.
    retrySafe: false,
    plan: () => ({
      changes: [{ field: "operating system", from: "running", to: "restarted" }],
      warnings: ["Services on it are unavailable until the operating system is back."],
      cost: "No cost change.",
    }),
    // EC2 has no "last rebooted" field: success = running and both status checks passing at least a minute later.
    verify: async (p, t, _i, _r, sinceMs, nowMs) => {
      const i = await p.instance(t.resourceId);
      if (!i) return gone("instance");
      if (nowMs - sinceMs < MINUTE) return { done: false, ok: false, observed: { state: i.state } };
      const checks = i.state === "running" ? await p.instanceStatusOk(t.resourceId) : null;
      return {
        done: checks === true,
        ok: checks === true,
        observed: {
          state: i.state,
          status_checks: checks === null ? "unknown" : checks ? "passed" : "not passing yet",
        },
        note: "EC2 doesn't report when an instance last rebooted: verified as running with both status checks passing after the request.",
      };
    },
  },
  {
    id: "ec2.tags",
    label: "Add or change tags",
    resourceTypes: ["ec2_instance", "ebs_volume"],
    tier: "routine",
    risk: "low",
    iam: ["ec2:CreateTags"],
    fields: [{ key: "tags", label: "Tags to add or change (others stay as they are)", type: "tags", required: true }],
    retrySafe: true,
    timeoutMs: 2 * MINUTE,
    pollMs: 3_000,
    inputProblem: (input) => {
      const tags = input.tags;
      if (!Array.isArray(tags) || !tags.length || tags.length > 10) return "Give 1 to 10 tags.";
      if (Object.keys(input).some((k) => k !== "tags")) return "Only tags are accepted.";
      const seen = new Set<string>();
      for (const t of tags as Array<Record<string, unknown>>) {
        if (typeof t?.key !== "string" || typeof t?.value !== "string") return "Each tag needs a key and a value.";
        if (!TAG_KEY.test(t.key) || !TAG_VALUE.test(t.value))
          return "Tag keys are 1–128 and values 0–256 letters, digits, spaces or _ . : / = + - @.";
        if (t.key.toLowerCase().startsWith("aws:")) return "Keys starting with aws: are reserved by AWS.";
        if (t.key.toLowerCase().startsWith("opsx:")) return "Keys starting with opsx: are set only by OpsX itself.";
        if (seen.has(t.key)) return `Tag ${t.key} is given twice.`;
        seen.add(t.key);
      }
      return null;
    },
    read: async (p, t) => {
      if (t.resourceType === "ebs_volume") {
        const v = await p.volume(t.resourceId);
        return v ? { tags: v.tags } : null;
      }
      const i = await p.instance(t.resourceId);
      return i ? { tags: i.tags } : null;
    },
    precondition: () => null,
    plan: (live, input) => {
      const now = (live.tags ?? {}) as Record<string, string>;
      const want = tagsOf(input);
      const changes = Object.entries(want)
        .filter(([k, v]) => now[k] !== v)
        .map(([k, v]) => ({ field: `tag ${k}`, from: now[k] ?? null, to: v }));
      const warnings = Object.keys(want).some((k) => /customer|environment|^env$/i.test(k))
        ? ["Environment tags decide whether this resource counts as production, and so which changes need approval."]
        : [];
      if (!changes.length) warnings.push("These tags already have these values; nothing will change.");
      return { changes, warnings, cost: "No cost change." };
    },
    execute: async (p, t, input) => {
      await p.createTags(t.resourceId, tagsOf(input));
      return {};
    },
    verify: async (p, t, input) => {
      const want = tagsOf(input);
      const live = t.resourceType === "ebs_volume" ? await p.volume(t.resourceId) : await p.instance(t.resourceId);
      if (!live) return gone("resource");
      const observed = Object.fromEntries(Object.keys(want).map((k) => [k, live.tags[k] ?? null]));
      const ok = Object.entries(want).every(([k, v]) => live.tags[k] === v);
      return { done: ok, ok, observed: { tags: observed } };
    },
  },
  {
    id: "ebs.snapshot",
    label: "Create snapshot",
    resourceTypes: ["ebs_volume"],
    tier: "routine",
    risk: "low",
    iam: ["ec2:CreateSnapshot", "ec2:CreateTags"],
    fields: [{ key: "description", label: "Description (optional)", type: "text" }],
    // Idempotent through the opsx:operation tag: a retry first looks for the snapshot this operation made.
    retrySafe: true,
    timeoutMs: 120 * MINUTE,
    pollMs: 30_000,
    inputProblem: (input) => {
      if (Object.keys(input).some((k) => k !== "description")) return "Only a description is accepted.";
      const d = input.description;
      if (d !== undefined && (typeof d !== "string" || d.length > 200 || /[^\x20-\x7E]/.test(d)))
        return "The description is up to 200 plain characters.";
      return null;
    },
    read: async (p, t) => {
      const v = await p.volume(t.resourceId);
      return v ? { state: v.state, size_gib: v.sizeGiB, attached_to: v.attachedTo, tags: v.tags } : null;
    },
    precondition: (live) =>
      live.state === "in-use" || live.state === "available"
        ? null
        : `The volume is ${String(live.state ?? "in an unknown state")}; a snapshot needs it in use or available.`,
    plan: (live) => ({
      changes: [{ field: "new snapshot", from: null, to: `of ${String(live.size_gib ?? "?")} GiB` }],
      warnings: [
        live.attached_to
          ? "The volume stays attached. The snapshot is crash-consistent: data still in memory isn't in it. A restore test is the only proof it can be recovered."
          : "The volume isn't attached, so the snapshot holds exactly what is on disk.",
      ],
      cost: "Snapshot storage is charged per GB-month for the data actually stored (incremental after the first).",
    }),
    execute: async (p, t, input, opKey) => {
      const already = await p.snapshotByTag("opsx:operation", opKey);
      if (already) return { snapshot_id: already.id, reused: true };
      const description =
        typeof input.description === "string" && input.description ? input.description : `OpsX ${opKey}`;
      const id = await p.createSnapshot(t.resourceId, description, {
        "opsx:operation": opKey,
        Name: description.slice(0, 256),
      });
      return { snapshot_id: id };
    },
    verify: async (p, _t, _i, result) => {
      const s = await p.snapshot(String(result.snapshot_id));
      if (!s)
        return { done: false, ok: false, observed: { snapshot_id: result.snapshot_id, state: "not visible yet" } };
      const observed = { snapshot_id: s.id, state: s.state, progress: s.progress };
      if (s.state === "error") return { done: true, ok: false, observed, note: "AWS reports the snapshot failed." };
      return {
        done: s.state === "completed",
        ok: s.state === "completed",
        observed,
        note: "Backup completed is not the same as recovery verified.",
      };
    },
  },
  {
    id: "ec2.create_image",
    label: "Create machine image (AMI)",
    resourceTypes: ["ec2_instance"],
    tier: "routine",
    risk: "low",
    riskOf: (i) => (i.no_reboot === false ? "medium" : "low"),
    iam: ["ec2:CreateImage", "ec2:CreateTags"],
    fields: [
      { key: "name", label: "Image name", type: "text", required: true, placeholder: "web-01 before upgrade" },
      { key: "no_reboot", label: "Don't reboot (faster, but only crash-consistent)", type: "bool" },
    ],
    retrySafe: true, // idempotent through the opsx:operation tag
    timeoutMs: 90 * MINUTE,
    pollMs: 30_000,
    inputProblem: (i) =>
      onlyKeys(i, ["name", "no_reboot"]) ??
      (typeof i.name !== "string" || !IMAGE_NAME.test(i.name)
        ? "The name is 3–128 letters, digits, spaces or ( ) [ ] . / ' @ _ -."
        : null) ??
      (i.no_reboot !== undefined && typeof i.no_reboot !== "boolean" ? "no_reboot is true or false." : null),
    read: readInstance,
    precondition: (live) =>
      live.state === "running" || live.state === "stopped" ? null : `The instance is ${String(live.state)}.`,
    plan: (live, i) => ({
      changes: [{ field: "new machine image", from: null, to: String(i.name) }],
      warnings: [
        i.no_reboot === false
          ? live.state === "running"
            ? "The instance reboots so the image is consistent: services on it are down for a few minutes."
            : "The instance is stopped, so the image is consistent."
          : "Without a reboot the image is crash-consistent: data still in memory isn't in it.",
        "The image includes snapshots of every attached EBS volume. A restore test is the proof it can be used.",
      ],
      cost: "Snapshot storage for every volume in the image, per GB-month.",
    }),
    execute: async (p, t, i, opKey) => {
      const already = await p.imageByTag("opsx:operation", opKey);
      if (already) return { image_id: already.id, reused: true };
      const id = await p.createImage(t.resourceId, String(i.name), i.no_reboot !== false, {
        "opsx:operation": opKey,
        "opsx:source-instance": t.resourceId,
      });
      return { image_id: id };
    },
    verify: async (p, _t, _i, r) => {
      const img = await p.image(String(r.image_id));
      if (!img) return { done: false, ok: false, observed: { image_id: r.image_id, state: "not visible yet" } };
      const observed = { image_id: img.id, state: img.state };
      if (img.state === "failed" || img.state === "error")
        return { done: true, ok: false, observed, note: "AWS reports the image failed." };
      return {
        done: img.state === "available",
        ok: img.state === "available",
        observed,
        note: "Backup completed is not the same as recovery verified.",
      };
    },
  },
  {
    id: "ec2.resize",
    label: "Change instance type",
    resourceTypes: ["ec2_instance"],
    tier: "modify",
    risk: "medium",
    iam: ["ec2:ModifyInstanceAttribute"],
    fields: [
      { key: "instance_type", label: "New instance type", type: "text", required: true, placeholder: "t3.small" },
    ],
    retrySafe: true,
    timeoutMs: 3 * MINUTE,
    pollMs: 5_000,
    inputProblem: (i) =>
      onlyKeys(i, ["instance_type"]) ??
      (typeof i.instance_type === "string" && INSTANCE_TYPE.test(i.instance_type)
        ? null
        : "Give an instance type like t3.small."),
    read: readInstance,
    precondition: (live, i) =>
      live.state !== "stopped"
        ? `The instance is ${String(live.state)}; stop it first (EC2 changes the type only while stopped).`
        : live.type === i.instance_type
          ? `It is already ${String(i.instance_type)}.`
          : null,
    plan: (live, i) => ({
      changes: [{ field: "instance type", from: live.type, to: i.instance_type }],
      warnings: [
        "The new type must support the instance's architecture, virtualization and drivers (ENA, NVMe); AWS refuses an incompatible type and nothing changes.",
        "It stays stopped: start it afterwards.",
      ],
      cost: "The hourly price changes to the new type's price (see AWS pricing for this Region).",
    }),
    execute: async (p, t, i) => {
      await p.modifyInstanceType(t.resourceId, String(i.instance_type));
      return {};
    },
    verify: async (p, t, i) => {
      const x = await p.instance(t.resourceId);
      if (!x) return gone("instance");
      return {
        done: x.type === i.instance_type,
        ok: x.type === i.instance_type,
        observed: { type: x.type, state: x.state },
      };
    },
  },
];

export const ACTION = new Map(ACTIONS.map((a) => [a.id, a]));

export function riskOf(a: ActionDef, input: Input): Risk {
  return a.riskOf ? a.riskOf(input) : a.risk;
}

/** IAM actions an Operator role of this tier needs (generated from the catalog, like the read-only policy). */
export function tierActions(tier: Tier): string[] {
  return [...new Set(ACTIONS.filter((a) => a.tier === tier).flatMap((a) => a.iam))].sort();
}
