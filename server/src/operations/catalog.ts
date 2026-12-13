
// Operation catalog (ADR-0010 rule 2). Every supported action is one typed entry: inputs, preconditions, risk, the
// IAM actions its change role needs, how its result is read back, and a cost note. There is no generic API call.
// Reads go through the read-only monitoring credentials; only `execute` uses the change role.

import {
  MINUTE,
  type ActionDef,
  type Ec2Port,
  type Input,
  type Live,
  type Risk,
  type Target,
  type Tier,
} from "./types";
import { MODIFY_ACTIONS } from "./actions-modify";
import { RECOVERY_ACTIONS } from "./actions-recovery";
import { STACK_ACTIONS } from "./actions-stack";

export * from "./types";

const readInstance = async (p: Ec2Port, t: Target): Promise<Live | null> => {
  const i = await p.instance(t.resource_id);
  return i ? { state: i.state, type: i.type, tags: i.tags } : null;
};
const noInput = (input: Input) =>
  Object.keys(input).length ? "This action takes no input." : null;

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
    states: from,
    precondition: (live) =>
      from.includes(String(live.state))
        ? null
        : `The instance is ${String(live.state ?? "in an unknown state")}; this needs it ${from.join(" or ")}.`,
    plan: (live) => ({
      changes: [{ field: "state", from: live.state, to }],
      warnings,
      cost,
    }),
    execute: async (p, t) => {
      await call(p, t.resource_id);
      return {};
    },
    verify: async (p, t) => {
      const i = await p.instance(t.resource_id);
      if (!i)
        return {
          done: true,
          ok: false,
          observed: {},
          note: "The instance is no longer found.",
        };
      return {
        done: i.state === to,
        ok: i.state === to,
        observed: { state: i.state },
      };
    },
  };
}

const TAG_KEY = /^[\p{L}\p{N}\s_.:/=+\-@]{1,128}$/u;
const TAG_VALUE = /^[\p{L}\p{N}\s_.:/=+\-@]{0,256}$/u;

function tagsOf(input: Input): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of (input.tags as Array<{ key: string; value: string }>) ?? [])
    out[t.key] = t.value;
  return out;
}

const BASE_ACTIONS: ActionDef[] = [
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
      changes: [
        { field: "operating system", from: "running", to: "restarted" },
      ],
      warnings: [
        "Services on it are unavailable until the operating system is back.",
      ],
      cost: "No cost change.",
    }),
    // EC2 has no "last rebooted" field: success = running and both status checks passing at least a minute later.
    verify: async (p, t, _i, _r, sinceMs) => {
      const i = await p.instance(t.resource_id);
      if (!i)
        return {
          done: true,
          ok: false,
          observed: {},
          note: "The instance is no longer found.",
        };
      if (Date.now() - sinceMs < MINUTE)
        return { done: false, ok: false, observed: { state: i.state } };
      const checks =
        i.state === "running" ? await p.instanceStatusOk(t.resource_id) : null;
      return {
        done: checks === true,
        ok: checks === true,
        observed: {
          state: i.state,
          status_checks:
            checks === null ? "unknown" : checks ? "passed" : "not passing yet",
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
      if (!Array.isArray(tags) || !tags.length || tags.length > 10)
        return "Give 1 to 10 tags.";
      const extra = Object.keys(input).filter((k) => k !== "tags");
      if (extra.length) return "Only tags are accepted.";
      const seen = new Set<string>();
      for (const t of tags as Array<Record<string, unknown>>) {
        if (typeof t?.key !== "string" || typeof t?.value !== "string")
          return "Each tag needs a key and a value.";
        if (!TAG_KEY.test(t.key) || !TAG_VALUE.test(t.value))
          return "Tag keys are 1–128 and values 0–256 letters, digits, spaces or _ . : / = + - @.";
        if (t.key.toLowerCase().startsWith("aws:"))
          return "Keys starting with aws: are reserved by AWS.";
        if (seen.has(t.key)) return `Tag ${t.key} is given twice.`;
        seen.add(t.key);
      }
      return null;
    },
    read: async (p, t) => {
      if (t.resource_type === "ebs_volume") {
        const v = await p.volume(t.resource_id);
        return v ? { tags: v.tags } : null;
      }
      const i = await p.instance(t.resource_id);
      return i ? { tags: i.tags } : null;
    },
    precondition: () => null,
    plan: (live, input) => {
      const now = (live.tags ?? {}) as Record<string, string>;
      const want = tagsOf(input);
      const changes = Object.entries(want)
        .filter(([k, v]) => now[k] !== v)
        .map(([k, v]) => ({ field: `tag ${k}`, from: now[k] ?? null, to: v }));
      const warnings = Object.keys(want).some((k) =>
        /customer|environment|^env$/i.test(k),
      )
        ? [
            "Customer and environment tags change which customer this resource belongs to and which operation policies apply.",
          ]
        : [];
      if (!changes.length)
        warnings.push(
          "These tags already have these values; nothing will change.",
        );
      return { changes, warnings, cost: "No cost change." };
    },
    execute: async (p, t, input) => {
      await p.createTags(t.resource_id, tagsOf(input));
      return {};
    },
    verify: async (p, t, input) => {
      const want = tagsOf(input);
      const live =
        t.resource_type === "ebs_volume"
          ? await p.volume(t.resource_id)
          : await p.instance(t.resource_id);
      if (!live)
        return {
          done: true,
          ok: false,
          observed: {},
          note: "The resource is no longer found.",
        };
      const observed = Object.fromEntries(
        Object.keys(want).map((k) => [k, live.tags[k] ?? null]),
      );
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
      const extra = Object.keys(input).filter((k) => k !== "description");
      if (extra.length) return "Only a description is accepted.";
      const d = input.description;
      if (
        d !== undefined &&
        (typeof d !== "string" || d.length > 200 || /[^\x20-\x7E]/.test(d))
      )
        return "The description is up to 200 plain characters.";
      return null;
    },
    read: async (p, t) => {
      const v = await p.volume(t.resource_id);
      return v
        ? { state: v.state, size_gib: v.sizeGiB, attached_to: v.attachedTo }
        : null;
    },
    precondition: (live) =>
      live.state === "in-use" || live.state === "available"
        ? null
        : `The volume is ${String(live.state ?? "in an unknown state")}; a snapshot needs it in use or available.`,
    plan: (live) => ({
      changes: [
        {
          field: "new snapshot",
          from: null,
          to: `of ${String(live.size_gib ?? "?")} GiB`,
        },
      ],
      warnings: [
        live.attached_to
          ? "The volume stays attached. The snapshot is crash-consistent: for an application such as Splunk, data still in memory isn't in it. A restore test is the only proof it can be recovered."
          : "The volume isn't attached, so the snapshot holds exactly what is on disk.",
      ],
      cost: "Snapshot storage is charged per GB-month for the data actually stored (incremental after the first).",
    }),
    execute: async (p, t, input, operationId) => {
      const already = await p.snapshotByTag("opsx:operation", operationId);
      if (already) return { snapshot_id: already.id, reused: true };
      const description =
        typeof input.description === "string" && input.description
          ? input.description
          : `OpsX operation ${operationId}`;
      const id = await p.createSnapshot(t.resource_id, description, {
        "opsx:operation": operationId,
        Name: description.slice(0, 256),
      });
      return { snapshot_id: id };
    },
    verify: async (p, _t, _i, result) => {
      const s = await p.snapshot(String(result.snapshot_id));
      if (!s)
        return {
          done: false,
          ok: false,
          observed: {
            snapshot_id: result.snapshot_id,
            state: "not visible yet",
          },
        };
      const observed = {
        snapshot_id: s.id,
        state: s.state,
        progress: s.progress,
      };
      if (s.state === "error")
        return {
          done: true,
          ok: false,
          observed,
          note: "AWS reports the snapshot failed.",
        };
      return {
        done: s.state === "completed",
        ok: s.state === "completed",
        observed,
        note: "Backup completed is not the same as recovery verified.",
      };
    },
  },
];

export const ACTIONS: ActionDef[] = [...BASE_ACTIONS, ...MODIFY_ACTIONS, ...RECOVERY_ACTIONS, ...STACK_ACTIONS];
export const ACTION = new Map(ACTIONS.map((a) => [a.id, a]));

// IAM actions a change role of this tier needs (generated, like the read-only policy).
export function tierActions(tier: Tier): string[] {
  return [
    ...new Set(ACTIONS.filter((a) => a.tier === tier).flatMap((a) => a.iam)),
  ].sort();
}

// Environment from the resource's own tags (Environment / Env, any case).
export function environmentOf(tags: Record<string, string>): string | null {
  const k = Object.keys(tags).find((x) => /^(environment|env)$/i.test(x));
  return k ? tags[k]!.trim().toLowerCase() || null : null;
}

const UP: Record<Risk, Risk> = {
  low: "medium",
  medium: "high",
  high: "critical",
  critical: "critical",
};
// Production resources are one risk level higher than the action's own risk.
export function riskFor(a: ActionDef, tags: Record<string, string>, input: Input = {}): Risk {
  const base = a.riskOf ? a.riskOf(input) : a.risk;
  const env = environmentOf(tags);
  return env === "prod" || env === "production" ? UP[base] : base;
}

// The change role's permissions policy for one tier: generated from the catalog, limited to the account's Regions.
// Deletion is allowed only on test volumes OpsX tagged; CloudFormation only on opsx-* stacks, acting through a
// separate deploy role.
export function tierPolicy(tier: Tier, regions: string[], account: string) {
  const all = tierActions(tier);
  const cfn = all.filter((a) => a.startsWith("cloudformation:"));
  const del: string[] = all.filter((a) => a === "ec2:DeleteVolume");
  const rest = all.filter((a) => !cfn.includes(a) && !del.includes(a));
  const region = { StringEquals: { "aws:RequestedRegion": regions } };
  return {
    Version: "2012-10-17",
    Statement: [
      { Sid: `OpsX${tier}`, Effect: "Allow", Action: rest, Resource: "*", Condition: region },
      ...(del.length
        ? [{ Sid: "OpsXDeleteOnlyRestoreTests", Effect: "Allow", Action: del, Resource: "*", Condition: { ...region, StringEquals: { ...region.StringEquals, "aws:ResourceTag/opsx:restore-test": "true" } } }]
        : []),
      ...(cfn.length
        ? [
            { Sid: "OpsXStacks", Effect: "Allow", Action: cfn, Resource: `arn:aws:cloudformation:*:${account}:stack/opsx-*/*` },
            { Sid: "OpsXPassDeployRole", Effect: "Allow", Action: "iam:PassRole", Resource: `arn:aws:iam::${account}:role/${DEPLOY_ROLE}`, Condition: { StringEquals: { "iam:PassedToService": "cloudformation.amazonaws.com" } } },
          ]
        : []),
    ],
  };
}

// The role CloudFormation itself uses to build what OpsX templates contain (VPC, subnets, routes, security groups,
// instances, volumes), including what a rollback needs to delete. Nothing else: no IAM, no other services.
export const DEPLOY_ROLE = "OpsX-CloudFormation-Deploy";
export function deployRolePolicies(account: string) {
  return {
    trust: {
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: "cloudformation.amazonaws.com" }, Action: "sts:AssumeRole", Condition: { StringEquals: { "aws:SourceAccount": account } } }],
    },
    permissions: {
      Version: "2012-10-17",
      Statement: [
        {
          Sid: "OpsXTemplateResources",
          Effect: "Allow",
          Action: [
            "ec2:Describe*",
            "ec2:CreateVpc", "ec2:DeleteVpc", "ec2:ModifyVpcAttribute",
            "ec2:CreateSubnet", "ec2:DeleteSubnet", "ec2:ModifySubnetAttribute",
            "ec2:CreateInternetGateway", "ec2:DeleteInternetGateway", "ec2:AttachInternetGateway", "ec2:DetachInternetGateway",
            "ec2:CreateRouteTable", "ec2:DeleteRouteTable", "ec2:CreateRoute", "ec2:DeleteRoute", "ec2:AssociateRouteTable", "ec2:DisassociateRouteTable",
            "ec2:CreateSecurityGroup", "ec2:DeleteSecurityGroup", "ec2:AuthorizeSecurityGroupIngress", "ec2:AuthorizeSecurityGroupEgress", "ec2:RevokeSecurityGroupIngress", "ec2:RevokeSecurityGroupEgress",
            "ec2:RunInstances", "ec2:TerminateInstances",
            "ec2:CreateVolume", "ec2:DeleteVolume", "ec2:AttachVolume", "ec2:DetachVolume",
            "ec2:CreateTags",
          ],
          Resource: "*",
        },
      ],
    },
  };
}
