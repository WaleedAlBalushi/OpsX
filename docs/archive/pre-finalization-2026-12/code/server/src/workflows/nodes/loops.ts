import { listTargets, TARGET_TYPES, type TargetType } from "../targets";
import type { NodeContext, NodeType, TargetRef } from "../types";

// Targets & loops (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md, U1). Select targets reads OpsX's own inventory; For each
// and Collect are run by the engine itself (engine.ts), these definitions give the editor its palette and forms.

const text = (v: unknown) =>
  v === undefined || v === null ? "" : String(v).trim();

async function select(c: NodeContext) {
  const type = text(c.config.type) as TargetType;
  if (!TARGET_TYPES.some((t) => t.type === type))
    throw new Error(`Unknown target type "${type}".`);
  const customer = text(c.config.customer).toLowerCase();
  const name = text(c.config.nameContains).toLowerCase();
  const region = text(c.config.region);
  const environment = text(c.config.environment);
  const state = text(c.config.state);
  const tagKey = text(c.config.tagKey);
  const tagValue = text(c.config.tagValue);
  const capability = text(c.config.capability);
  const limit = Math.min(
    c.limits.maxTargets,
    Math.max(1, Number(c.config.limit) || 50),
  );
  const all = await listTargets(type);
  const matched = all.filter((t) => {
    if (
      customer &&
      t.customerId?.toLowerCase() !== customer &&
      t.customerName?.toLowerCase() !== customer
    )
      return false;
    if (name && !t.name.toLowerCase().includes(name)) return false;
    if (region && t.attrs.region !== region) return false;
    if (environment && t.attrs.environment !== environment) return false;
    if (state && t.attrs.state !== state) return false;
    if (tagKey) {
      const tags = (t.attrs.tags ?? {}) as Record<string, string>;
      if (tags[tagKey] !== tagValue) return false;
    }
    return true;
  });
  // Targets that match but can't do what the workflow needs are left out, with the reason, never silently.
  const leftOut: Array<{ name: string; why: string }> = [];
  const usable = matched.filter((t) => {
    if (!capability) return true;
    const cap = t.capabilities.find((x) => x.key === capability);
    if (cap?.available) return true;
    leftOut.push({
      name: t.name,
      why: cap?.why ?? `Has no ${capability} capability.`,
    });
    return false;
  });
  const targets: TargetRef[] = usable.slice(0, limit).map((t) => ({
    key: t.key,
    type: t.type,
    name: t.name,
    customerId: t.customerId,
    customerName: t.customerName,
    attrs: t.attrs,
  }));
  return {
    output: {
      targets,
      count: targets.length,
      matched: matched.length,
      leftOut,
      limited: usable.length > limit ? usable.length - limit : 0,
    },
    evidence: {
      read: "OpsX's own inventory (no external system)",
      type,
      filter: {
        customer,
        nameContains: name,
        environment,
        region,
        state,
        tagKey,
        tagValue,
      },
      capability: capability || "any",
    },
  };
}

export const selectTargets: NodeType = {
  type: "targets.select",
  version: 1,
  title: "Select targets",
  category: "Targets & loops",
  class: "internal",
  description:
    "Builds a list of targets from what OpsX knows (customers, Splunk environments, hosts, indexes, AWS instances), by filter and by what they can do. Feed it to a For each.",
  fields: [
    {
      key: "type",
      label: "Target type",
      kind: "select",
      required: true,
      default: "aws_instance",
      options: TARGET_TYPES.map((t) => ({ value: t.type, label: t.label })),
    },
    {
      key: "customer",
      label: "Customer",
      kind: "text",
      expressions: true,
      help: "Name or ID. Empty = every customer.",
    },
    {
      key: "nameContains",
      label: "Name contains",
      kind: "text",
      expressions: true,
    },
    {
      key: "environment",
      label: "Environment",
      kind: "text",
      help: "Servers only, e.g. production, lab",
    },
    {
      key: "region",
      label: "Region",
      kind: "text",
      help: "AWS only, e.g. eu-north-1",
    },
    {
      key: "state",
      label: "State",
      kind: "text",
      help: "AWS only, e.g. running",
    },
    { key: "tagKey", label: "Tag key", kind: "text", help: "AWS only" },
    { key: "tagValue", label: "Tag value", kind: "text", expressions: true },
    {
      key: "capability",
      label: "Only targets that can",
      kind: "select",
      default: "",
      options: [
        { value: "", label: "Anything (no check)" },
        { value: "splunk.search", label: "Search Splunk" },
        { value: "aws.read", label: "Be read from AWS" },
        { value: "opsx.read", label: "Be read from OpsX" },
        {
          value: "exec.command",
          label: "Run commands (an execution connection reaches it)",
        },
      ],
      help: "Targets that can't are listed in the output with the reason.",
    },
    {
      key: "limit",
      label: "At most",
      kind: "number",
      default: 50,
      min: 1,
      max: 200,
    },
  ],
  retrySafe: true,
  // Reading OpsX's own inventory has no effect anywhere, so a dry run shows the real list.
  dryRun: select,
  execute: select,
};

export const forEach: NodeType = {
  type: "logic.foreach",
  version: 1,
  title: "For each",
  category: "Targets & loops",
  class: "logic",
  description:
    "Runs the steps after it once per item of a list, until a Collect node. Use {{ item }} inside; a target item becomes the steps' target. One failing item never stops the others unless you choose so.",
  fields: [
    {
      key: "list",
      label: "List",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. {{ nodes.select.output.targets }}",
    },
    {
      key: "concurrency",
      label: "At the same time",
      kind: "number",
      default: 5,
      min: 1,
      max: 50,
      help: "Also capped by the admin limit for parallel targets.",
    },
    {
      key: "onItemError",
      label: "When an item fails",
      kind: "select",
      default: "continue",
      options: [
        { value: "continue", label: "Continue with the others" },
        { value: "stop", label: "Start no new items" },
      ],
    },
  ],
  ports: ["each"],
  retrySafe: true,
  validate: (c) => {
    const n = Number(c.concurrency ?? 5);
    return Number.isFinite(n) && n >= 1 && n <= 50
      ? []
      : ["At the same time must be 1 to 50."];
  },
  dryRun: (c) => listOf(c, true),
  execute: async (c) => listOf(c, false),
};

function listOf(c: NodeContext, dry: boolean) {
  const v = c.config.list;
  if (!Array.isArray(v)) {
    // In a dry run the list usually comes from steps that read nothing yet; one sample item shows the path.
    if (dry)
      return {
        output: {
          items: [{ sample: true }],
          count: 1,
          note: "Dry run: the list isn't known yet, the steps are checked with one sample item.",
        },
      };
    throw new Error(
      `List isn't a list (got ${v === null || v === undefined ? "nothing" : typeof v}).`,
    );
  }
  if (v.length > c.limits.maxTargets)
    throw new Error(
      `The list has ${v.length} items; the limit is ${c.limits.maxTargets}.`,
    );
  return { output: { items: v, count: v.length } };
}

export const collect: NodeType = {
  type: "logic.collect",
  version: 1,
  title: "Collect",
  category: "Targets & loops",
  class: "logic",
  description:
    "Ends a For each and gathers every item's result into one list (items, ok, warn, failed), so later steps can compare or count them.",
  fields: [],
  retrySafe: true,
  // Never called: the engine builds Collect's output from the items it ran.
  dryRun: (c) => ({ output: c.input }),
  execute: async (c) => ({ output: c.input }),
};

export const LOOP_NODES = [selectTargets, forEach, collect];
