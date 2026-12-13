import {
  MINUTE,
  gone,
  onlyKeys,
  type ActionDef,
  type Input,
  type SgRule,
} from "./types";

// The "modify" tier: change the shape of existing resources. Nothing here creates or deletes a resource.

const INSTANCE_TYPE = /^[a-z][a-z0-9-]*\.[a-z0-9]+$/;
const DEVICE = /^(\/dev\/)?(sd|xvd)[f-p]$/;
const VOLUME_TYPES = ["gp3", "gp2", "io1", "io2", "st1", "sc1", "standard"];
const PROTOCOLS = ["tcp", "udp", "icmp", "all"];
const CIDR4 =
  /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d|[12]\d|3[0-2])$/;
const CIDR6 = /^[0-9a-f:]+\/(\d|[1-9]\d|1[01]\d|12[0-8])$/i;
const ADMIN_PORTS = [22, 3389, 8089, 5985, 5986];

const num = (v: unknown) =>
  v === undefined || v === null || v === "" ? undefined : Number(v);
export const isWorld = (cidr: string) =>
  cidr === "0.0.0.0/0" || cidr === "::/0";

export function ruleOf(input: Input): SgRule {
  const protocol = String(input.protocol);
  const all = protocol === "all";
  return {
    protocol: all ? "-1" : protocol,
    from: all
      ? null
      : protocol === "icmp"
        ? (num(input.from_port) ?? -1)
        : num(input.from_port)!,
    to: all
      ? null
      : protocol === "icmp"
        ? (num(input.to_port) ?? -1)
        : num(input.to_port)!,
    cidr: String(input.cidr).trim(),
  };
}
export const sameRule = (a: SgRule, b: SgRule) =>
  a.protocol === b.protocol &&
  (a.from ?? null) === (b.from ?? null) &&
  (a.to ?? null) === (b.to ?? null) &&
  a.cidr === b.cidr;
const ruleText = (r: SgRule) =>
  `${r.protocol === "-1" ? "all traffic" : `${r.protocol} ${r.from === r.to ? r.from : `${r.from}-${r.to}`}`} from ${r.cidr}`;

function ruleProblem(input: Input, allowDescription: boolean): string | null {
  const bad = onlyKeys(input, [
    "protocol",
    "from_port",
    "to_port",
    "cidr",
    ...(allowDescription ? ["description"] : []),
  ]);
  if (bad) return bad;
  if (!PROTOCOLS.includes(String(input.protocol)))
    return "Protocol is tcp, udp, icmp or all.";
  const cidr = String(input.cidr ?? "").trim();
  const m = cidr.match(CIDR4);
  if (!(m && m.slice(1, 5).every((x) => Number(x) <= 255)) && !CIDR6.test(cidr))
    return "Source is one IPv4 or IPv6 range, like 10.0.0.0/16.";
  if (input.protocol === "tcp" || input.protocol === "udp") {
    const f = num(input.from_port);
    const t = num(input.to_port);
    if (
      !Number.isInteger(f) ||
      !Number.isInteger(t) ||
      f! < 0 ||
      t! > 65535 ||
      f! > t!
    )
      return "Ports are 0–65535, from ≤ to.";
  }
  const d = input.description;
  if (
    d !== undefined &&
    (typeof d !== "string" || d.length > 255 || /[^\x20-\x7E]/.test(d))
  )
    return "The description is up to 255 plain characters.";
  return null;
}

const RULE_FIELDS = [
  {
    key: "protocol",
    label: "Protocol",
    type: "select" as const,
    options: PROTOCOLS,
    required: true,
  },
  { key: "from_port", label: "From port", type: "number" as const },
  { key: "to_port", label: "To port", type: "number" as const },
  {
    key: "cidr",
    label: "Source range (CIDR)",
    type: "text" as const,
    required: true,
    placeholder: "10.0.0.0/16",
  },
];

const readGroup = async (p: Parameters<ActionDef["read"]>[0], id: string) => {
  const g = await p.securityGroup(id);
  return g ? { vpc: g.vpcId, ingress: g.ingress } : null;
};

export const MODIFY_ACTIONS: ActionDef[] = [
  {
    id: "ec2.resize",
    label: "Change instance type",
    resourceTypes: ["ec2_instance"],
    tier: "modify",
    risk: "medium",
    states: ["stopped"],
    iam: ["ec2:ModifyInstanceAttribute"],
    fields: [
      {
        key: "instance_type",
        label: "New instance type",
        type: "text",
        required: true,
        placeholder: "t3.large",
      },
    ],
    retrySafe: true,
    timeoutMs: 3 * MINUTE,
    pollMs: 5_000,
    inputProblem: (i) =>
      onlyKeys(i, ["instance_type"]) ??
      (typeof i.instance_type === "string" &&
      INSTANCE_TYPE.test(i.instance_type)
        ? null
        : "Give an instance type like t3.large."),
    read: async (p, t) => {
      const i = await p.instance(t.resource_id);
      return i ? { state: i.state, type: i.type } : null;
    },
    precondition: (live, i) =>
      live.state !== "stopped"
        ? `The instance is ${String(live.state)}; stop it first (EC2 changes the type only while stopped).`
        : live.type === i.instance_type
          ? `It is already ${String(i.instance_type)}.`
          : null,
    plan: (live, i) => ({
      changes: [
        { field: "instance type", from: live.type, to: i.instance_type },
      ],
      warnings: [
        "The new type must support the instance's architecture, virtualization and drivers (ENA, NVMe); AWS refuses an incompatible type and nothing changes.",
        "It stays stopped: start it afterwards.",
      ],
      cost: "The hourly price changes to the new type's price (see AWS pricing for this Region).",
    }),
    execute: async (p, t, i) => {
      await p.modifyInstanceType(t.resource_id, String(i.instance_type));
      return {};
    },
    verify: async (p, t, i) => {
      const x = await p.instance(t.resource_id);
      if (!x) return gone("instance");
      return {
        done: x.type === i.instance_type,
        ok: x.type === i.instance_type,
        observed: { type: x.type, state: x.state },
      };
    },
  },
  {
    id: "ebs.modify",
    label: "Change volume size or type",
    resourceTypes: ["ebs_volume"],
    tier: "modify",
    risk: "medium",
    iam: ["ec2:ModifyVolume"],
    fields: [
      {
        key: "size_gib",
        label: "New size (GiB, can only grow)",
        type: "number",
      },
      {
        key: "volume_type",
        label: "Volume type",
        type: "select",
        options: VOLUME_TYPES,
      },
      { key: "iops", label: "IOPS (gp3, io1, io2)", type: "number" },
      { key: "throughput", label: "Throughput MiB/s (gp3)", type: "number" },
    ],
    retrySafe: false, // a second call during "modifying" is refused, but don't risk a double change
    timeoutMs: 30 * MINUTE,
    pollMs: 15_000,
    inputProblem: (i) => {
      const bad = onlyKeys(i, [
        "size_gib",
        "volume_type",
        "iops",
        "throughput",
      ]);
      if (bad) return bad;
      if (!Object.keys(i).length)
        return "Change at least one of size, type, IOPS or throughput.";
      for (const k of ["size_gib", "iops", "throughput"])
        if (
          i[k] !== undefined &&
          (!Number.isInteger(Number(i[k])) || Number(i[k]) <= 0)
        )
          return `${k} is a positive whole number.`;
      if (
        i.volume_type !== undefined &&
        !VOLUME_TYPES.includes(String(i.volume_type))
      )
        return "Unknown volume type.";
      return null;
    },
    read: async (p, t) => {
      const v = await p.volume(t.resource_id);
      if (!v) return null;
      const m = await p.volumeModification(t.resource_id);
      return {
        size_gib: v.sizeGiB,
        volume_type: v.volumeType ?? null,
        iops: v.iops ?? null,
        throughput: v.throughput ?? null,
        modification: m?.state ?? null,
      };
    },
    precondition: (live, i) =>
      live.modification === "modifying" || live.modification === "optimizing"
        ? "A previous change of this volume is still in progress."
        : i.size_gib !== undefined && Number(i.size_gib) < Number(live.size_gib)
          ? "EBS volumes can only grow."
          : null,
    plan: (live, i) => ({
      changes: (["size_gib", "volume_type", "iops", "throughput"] as const)
        .filter((k) => i[k] !== undefined && String(i[k]) !== String(live[k]))
        .map((k) => ({ field: k.replace("_", " "), from: live[k], to: i[k] })),
      warnings: [
        "After a size increase the file system must be extended inside the operating system.",
        "AWS allows one change per volume every 6 hours.",
      ],
      cost: "Storage, IOPS and throughput are charged at the new values from the change on.",
    }),
    execute: async (p, t, i) => {
      await p.modifyVolume(t.resource_id, {
        size: num(i.size_gib),
        type: i.volume_type as string | undefined,
        iops: num(i.iops),
        throughput: num(i.throughput),
      });
      return {};
    },
    verify: async (p, t, i) => {
      const v = await p.volume(t.resource_id);
      if (!v) return gone("volume");
      const m = await p.volumeModification(t.resource_id);
      if (m?.state === "failed")
        return {
          done: true,
          ok: false,
          observed: { modification: "failed" },
          note: "AWS reports the change failed.",
        };
      const ok =
        (i.size_gib === undefined || v.sizeGiB === Number(i.size_gib)) &&
        (i.volume_type === undefined || v.volumeType === i.volume_type) &&
        (m?.state === "optimizing" || m?.state === "completed");
      return {
        done: ok,
        ok,
        observed: {
          size_gib: v.sizeGiB,
          volume_type: v.volumeType,
          modification: m?.state ?? null,
        },
        note:
          m?.state === "optimizing"
            ? "The new size and type are in effect; AWS is still optimizing performance."
            : undefined,
      };
    },
  },
  {
    id: "ebs.attach",
    label: "Attach volume to an instance",
    resourceTypes: ["ebs_volume"],
    tier: "modify",
    risk: "medium",
    iam: ["ec2:AttachVolume"],
    fields: [
      {
        key: "instance_id",
        label: "Instance ID (same Availability Zone)",
        type: "text",
        required: true,
        placeholder: "i-0123456789abcdef0",
      },
      {
        key: "device",
        label: "Device name",
        type: "text",
        required: true,
        placeholder: "/dev/sdf",
      },
    ],
    retrySafe: true,
    timeoutMs: 5 * MINUTE,
    pollMs: 5_000,
    inputProblem: (i) =>
      onlyKeys(i, ["instance_id", "device"]) ??
      (!/^i-[0-9a-f]{8,17}$/.test(String(i.instance_id))
        ? "Give an instance ID like i-0123456789abcdef0."
        : null) ??
      (!DEVICE.test(String(i.device))
        ? "Use a device name from /dev/sdf to /dev/sdp."
        : null),
    read: async (p, t, i) => {
      const v = await p.volume(t.resource_id);
      if (!v) return null;
      const x = await p.instance(String(i.instance_id));
      return {
        state: v.state,
        zone: v.zone ?? null,
        instance_state: x?.state ?? "not found",
        instance_zone: x?.zone ?? null,
      };
    },
    precondition: (live) =>
      live.state !== "available"
        ? `The volume is ${String(live.state)}; it must be available (not attached).`
        : live.instance_state === "not found"
          ? "That instance doesn't exist in this Region."
          : live.zone !== live.instance_zone
            ? `The volume is in ${String(live.zone)} and the instance in ${String(live.instance_zone)}; they must be in the same Availability Zone.`
            : null,
    plan: (_l, i) => ({
      changes: [
        {
          field: "attached to",
          from: null,
          to: `${String(i.instance_id)} as ${String(i.device)}`,
        },
      ],
      warnings: [
        "The operating system must mount the volume before it is used.",
      ],
      cost: "No cost change.",
    }),
    execute: async (p, t, i) => {
      await p.attachVolume(
        t.resource_id,
        String(i.instance_id),
        String(i.device),
      );
      return {};
    },
    verify: async (p, t, i) => {
      const v = await p.volume(t.resource_id);
      if (!v) return gone("volume");
      const ok = v.attachedTo === i.instance_id && v.state === "in-use";
      return {
        done: ok,
        ok,
        observed: { state: v.state, attached_to: v.attachedTo },
      };
    },
  },
  {
    id: "ebs.detach",
    label: "Detach volume",
    resourceTypes: ["ebs_volume"],
    tier: "modify",
    risk: "high",
    iam: ["ec2:DetachVolume"],
    fields: [],
    retrySafe: true,
    timeoutMs: 10 * MINUTE,
    pollMs: 5_000,
    inputProblem: (i) => onlyKeys(i, []),
    read: async (p, t) => {
      const v = await p.volume(t.resource_id);
      return v
        ? {
            state: v.state,
            attached_to: v.attachedTo,
            device: v.device ?? null,
          }
        : null;
    },
    precondition: (live) =>
      live.state !== "in-use"
        ? `The volume is ${String(live.state)}; it isn't attached.`
        : null,
    plan: (live) => ({
      changes: [
        {
          field: "attached to",
          from: `${String(live.attached_to)} (${String(live.device)})`,
          to: null,
        },
      ],
      warnings: [
        "Unmount it in the operating system first: detaching a mounted volume can lose data or hang the instance.",
        "A root volume can only be detached from a stopped instance.",
      ],
      cost: "No cost change (the volume is still charged).",
    }),
    execute: async (p, t) => {
      await p.detachVolume(t.resource_id);
      return {};
    },
    verify: async (p, t) => {
      const v = await p.volume(t.resource_id);
      if (!v) return gone("volume");
      return {
        done: v.state === "available",
        ok: v.state === "available",
        observed: { state: v.state, attached_to: v.attachedTo },
      };
    },
  },
  {
    id: "sg.ingress_add",
    label: "Allow inbound traffic",
    resourceTypes: ["security_group"],
    tier: "modify",
    risk: "medium",
    riskOf: (i) =>
      isWorld(String(i.cidr ?? "").trim()) ? "critical" : "medium",
    iam: ["ec2:AuthorizeSecurityGroupIngress"],
    fields: [
      ...RULE_FIELDS,
      { key: "description", label: "Rule description", type: "text" },
    ],
    retrySafe: true,
    timeoutMs: 2 * MINUTE,
    pollMs: 3_000,
    inputProblem: (i) => ruleProblem(i, true),
    read: (p, t) => readGroup(p, t.resource_id),
    precondition: (live, i) =>
      (live.ingress as SgRule[]).some((r) => sameRule(r, ruleOf(i)))
        ? "This exact rule already exists."
        : null,
    plan: (_l, i) => {
      const r = ruleOf(i);
      const warnings = [
        `Every resource using this security group accepts ${ruleText(r)}.`,
      ];
      if (isWorld(r.cidr))
        warnings.unshift(
          "This opens the port to the whole internet. It is critical: two approvers, each confirming with their password.",
        );
      if (
        isWorld(r.cidr) &&
        (r.protocol === "-1" ||
          ADMIN_PORTS.some((p) => (r.from ?? 0) <= p && p <= (r.to ?? 65535)))
      )
        warnings.unshift(
          "It includes an administration port (SSH, RDP, Splunk management or WinRM).",
        );
      return {
        changes: [{ field: "inbound rule", from: null, to: ruleText(r) }],
        warnings,
        cost: "No cost change.",
      };
    },
    execute: async (p, t, i) => {
      await p.authorizeIngress(t.resource_id, {
        ...ruleOf(i),
        description: i.description as string | undefined,
      });
      return {};
    },
    verify: async (p, t, i) => {
      const g = await p.securityGroup(t.resource_id);
      if (!g) return gone("security group");
      const ok = g.ingress.some((r) => sameRule(r, ruleOf(i)));
      return { done: ok, ok, observed: { rule_present: ok } };
    },
  },
  {
    id: "sg.ingress_remove",
    label: "Remove an inbound rule",
    resourceTypes: ["security_group"],
    tier: "modify",
    risk: "medium",
    iam: ["ec2:RevokeSecurityGroupIngress"],
    fields: RULE_FIELDS,
    retrySafe: true,
    timeoutMs: 2 * MINUTE,
    pollMs: 3_000,
    inputProblem: (i) => ruleProblem(i, false),
    read: (p, t) => readGroup(p, t.resource_id),
    precondition: (live, i) =>
      (live.ingress as SgRule[]).some((r) => sameRule(r, ruleOf(i)))
        ? null
        : "No rule matches exactly (protocol, ports and range).",
    plan: (_l, i) => {
      const r = ruleOf(i);
      return {
        changes: [{ field: "inbound rule", from: ruleText(r), to: null }],
        warnings: [
          "Connections that depend on it stop, including OpsX's own SSH, SSM or Splunk access if this rule is what allows them.",
        ],
        cost: "No cost change.",
      };
    },
    execute: async (p, t, i) => {
      await p.revokeIngress(t.resource_id, ruleOf(i));
      return {};
    },
    verify: async (p, t, i) => {
      const g = await p.securityGroup(t.resource_id);
      if (!g) return gone("security group");
      const ok = !g.ingress.some((r) => sameRule(r, ruleOf(i)));
      return { done: ok, ok, observed: { rule_present: !ok } };
    },
  },
];
