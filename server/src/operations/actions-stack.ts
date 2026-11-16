import {
  MINUTE,
  onlyKeys,
  type ActionDef,
  type Input,
  type Risk,
} from "./types";

// Templates, cloning and recovery deploy through CloudFormation, in two operations: a change set (AWS lists exactly
// what would be created or changed; nothing changes) and its execution (approved separately). Stack names start with
// opsx- so the change role can be limited to them. CloudFormation acts with a separate deploy role (iam:PassRole).

export const STACK_NAME = /^opsx-[a-zA-Z0-9-]{1,100}$/;
export const PURPOSES = ["deploy", "clone", "drill", "failover"];
const MAX_BODY = 51_200; // CloudFormation's limit for an inline template body

const purposeRisk = (i: Input, normal: Risk): Risk =>
  i.purpose === "failover" ? "critical" : normal;
const done = (s: string) => /_COMPLETE$/.test(s) && !/ROLLBACK/.test(s);
const failed = (s: string) =>
  /FAILED$|ROLLBACK_COMPLETE$|ROLLBACK_FAILED$/.test(s);

export const STACK_ACTIONS: ActionDef[] = [
  {
    id: "cfn.change_set",
    label: "Prepare deployment (change set)",
    resourceTypes: ["cfn_stack"],
    tier: "build",
    risk: "low",
    riskOf: (i) => purposeRisk(i, "low"),
    iam: [
      "cloudformation:CreateChangeSet",
      "cloudformation:DescribeChangeSet",
      "cloudformation:DescribeStacks",
    ],
    fields: [], // started from Templates & Migration, which fills the template and its parameters
    retrySafe: true, // ClientToken = operation id
    timeoutMs: 15 * MINUTE,
    pollMs: 10_000,
    inputProblem: (i) => {
      const bad = onlyKeys(i, [
        "template_id",
        "version",
        "body",
        "parameters",
        "role_arn",
        "purpose",
      ]);
      if (bad) return bad;
      if (typeof i.body !== "string" || !i.body.length)
        return "No template body.";
      if (Buffer.byteLength(i.body) > MAX_BODY)
        return `The template is over ${MAX_BODY} bytes, CloudFormation's inline limit.`;
      try {
        JSON.parse(i.body);
      } catch {
        return "The template isn't valid JSON.";
      }
      if (!PURPOSES.includes(String(i.purpose)))
        return "Purpose is deploy, clone, drill or failover.";
      if (
        typeof i.role_arn !== "string" ||
        !/^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,64}$/.test(i.role_arn)
      )
        return "CloudFormation needs its deploy role ARN.";
      const p = i.parameters ?? {};
      if (
        typeof p !== "object" ||
        Array.isArray(p) ||
        Object.values(p).some((v) => typeof v !== "string" || v.length > 4096)
      )
        return "Parameters are text values.";
      return null;
    },
    read: async (p, t) => {
      const s = await p.stack(t.resource_id);
      return { exists: !!s, status: s?.status ?? null };
    },
    precondition: (live) =>
      typeof live.status === "string" && /_IN_PROGRESS$/.test(live.status)
        ? `The stack is ${live.status}; wait until it finishes.`
        : live.status === "ROLLBACK_COMPLETE"
          ? "The stack failed its first creation (ROLLBACK_COMPLETE); delete it in the AWS console first."
          : null,
    plan: (live, i) => ({
      changes: [
        {
          field: live.exists ? "stack update" : "new stack",
          from: live.status,
          to: "change set ready for review",
        },
      ],
      warnings: [
        "Nothing is created or changed yet: AWS lists what would happen, then executing it is a separate, approved operation.",
        ...(i.purpose === "failover"
          ? [
              "This prepares a failover: it is critical (two approvers with MFA).",
            ]
          : []),
      ],
      cost: "Free; what the template would create is charged only after execution.",
    }),
    execute: async (p, t, i, op) => {
      const name = `opsx-${op.slice(0, 8)}`;
      const s = await p.stack(t.resource_id);
      await p.createChangeSet(
        t.resource_id,
        name,
        String(i.body),
        (i.parameters as Record<string, string>) ?? {},
        !s,
        String(i.role_arn),
        op,
      );
      return { change_set: name };
    },
    verify: async (p, t, _i, r) => {
      const c = await p.changeSet(t.resource_id, String(r.change_set));
      if (!c)
        return {
          done: false,
          ok: false,
          observed: { change_set: r.change_set, status: "not visible yet" },
        };
      const observed = {
        change_set: r.change_set,
        status: c.status,
        execution: c.execStatus,
        changes: c.changes,
      };
      if (c.status === "FAILED") {
        const none = /didn't contain changes|No updates/i.test(c.reason ?? "");
        return {
          done: true,
          ok: none,
          observed,
          note: none
            ? "No changes: the stack already matches the template."
            : (c.reason ?? "AWS couldn't prepare the change set."),
        };
      }
      return {
        done: c.status === "CREATE_COMPLETE",
        ok: c.status === "CREATE_COMPLETE",
        observed,
        note: "Review the changes, then request Execute.",
      };
    },
  },
  {
    id: "cfn.execute",
    label: "Execute deployment",
    resourceTypes: ["cfn_stack"],
    tier: "build",
    risk: "high",
    riskOf: (i) => purposeRisk(i, "high"),
    iam: [
      "cloudformation:ExecuteChangeSet",
      "cloudformation:DescribeChangeSet",
      "cloudformation:DescribeStacks",
    ],
    fields: [],
    retrySafe: true, // ClientRequestToken = operation id
    timeoutMs: 120 * MINUTE,
    pollMs: 30_000,
    inputProblem: (i) =>
      onlyKeys(i, ["change_set", "purpose"]) ??
      (/^opsx-[0-9a-f]{8}$/.test(String(i.change_set))
        ? null
        : "Unknown change set.") ??
      (PURPOSES.includes(String(i.purpose))
        ? null
        : "Purpose is deploy, clone, drill or failover."),
    read: async (p, t, i) => {
      const s = await p.stack(t.resource_id);
      const c = await p.changeSet(t.resource_id, String(i.change_set));
      return {
        status: s?.status ?? null,
        change_set: c?.status ?? null,
        execution: c?.execStatus ?? null,
        changes: c?.changes ?? [],
      };
    },
    precondition: (live) =>
      live.execution !== "AVAILABLE"
        ? `The change set can't be executed (${String(live.execution ?? "not found")}).`
        : null,
    plan: (live) => {
      const ch = live.changes as Array<{
        action: string;
        logicalId: string;
        type: string;
        replacement: string | null;
      }>;
      return {
        changes: ch.map((c) => ({
          field: `${c.type} ${c.logicalId}`,
          from: null,
          to: `${c.action}${c.replacement === "True" ? " (replaced)" : ""}`,
        })),
        warnings: [
          ...(ch.some((c) => c.replacement === "True" || c.action === "Remove")
            ? [
                "Some resources are replaced or removed: their data is lost unless it is in a snapshot or image.",
              ]
            : []),
          "If the deployment fails, CloudFormation rolls back what it created.",
        ],
        cost: "Everything the template creates is charged from creation (instances, volumes, NAT, addresses).",
      };
    },
    execute: async (p, t, i, op) => {
      await p.executeChangeSet(t.resource_id, String(i.change_set), op);
      return {};
    },
    verify: async (p, t) => {
      const s = await p.stack(t.resource_id);
      if (!s)
        return {
          done: true,
          ok: false,
          observed: {},
          note: "The stack is gone (rolled back and deleted).",
        };
      if (failed(s.status))
        return {
          done: true,
          ok: false,
          observed: { status: s.status },
          note: "CloudFormation rolled back.",
        };
      return {
        done: done(s.status),
        ok: done(s.status),
        observed: { stack: s.id, status: s.status },
      };
    },
  },
];
