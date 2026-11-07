import { compare, OPS, readPath, type Op } from "../expressions";
import type { NodeType } from "../types";

// Trigger, logic and data nodes: pure, no effect outside the run.

const opOptions = OPS.map((o) => ({ value: o, label: o.replace("_", " ") }));

export const manualTrigger: NodeType = {
  type: "trigger.manual",
  version: 1,
  title: "Manual run",
  category: "Triggers",
  class: "trigger",
  description:
    "Starts when someone presses Run now, Test run or Dry run. Its output is the run's parameters and target.",
  fields: [],
  retrySafe: true,
  dryRun: (c) => ({ output: { params: c.params, target: c.target } }),
  execute: async (c) => ({ output: { params: c.params, target: c.target } }),
};

export const ifNode: NodeType = {
  type: "logic.if",
  version: 1,
  title: "If / Else",
  category: "Logic & data",
  class: "logic",
  description:
    "Compares two values and continues on the True or the False output.",
  fields: [
    {
      key: "left",
      label: "Value",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. {{ nodes.cpu.output.max }}",
    },
    {
      key: "op",
      label: "Condition",
      kind: "select",
      required: true,
      default: ">",
      options: opOptions,
    },
    {
      key: "right",
      label: "Compare with",
      kind: "expression",
      expressions: true,
      help: "A number, text or {{ params.limit }}",
    },
  ],
  ports: ["true", "false"],
  retrySafe: true,
  validate: (c) =>
    c.op && !OPS.includes(c.op as Op) ? ["Unknown condition."] : [],
  dryRun: () => ({
    port: "*",
    output: { note: "Both branches are checked in a dry run." },
  }),
  execute: async (c) => {
    const result = compare(c.config.left, c.config.op as Op, c.config.right);
    return {
      port: result ? "true" : "false",
      output: {
        result,
        left: c.config.left,
        op: c.config.op,
        right: c.config.right,
      },
    };
  },
};

export const setNode: NodeType = {
  type: "data.set",
  version: 1,
  title: "Set values",
  category: "Logic & data",
  class: "logic",
  description:
    "Builds an object from values and references, for the next nodes. One line per value: name = value.",
  fields: [
    {
      key: "values",
      label: "Values",
      kind: "textarea",
      required: true,
      expressions: true,
      help: "status = {{ nodes.h.output.health }}\nlimit = 85",
    },
  ],
  retrySafe: true,
  validate: (c) =>
    String(c.values ?? "")
      .split("\n")
      .some((l) => l.trim() && !/^\s*[A-Za-z_]\w*\s*=/.test(l))
      ? ["Each line is name = value."]
      : [],
  dryRun: () => ({
    output: { note: "Values are built when the run reads real data." },
  }),
  execute: async (c) => {
    const out: Record<string, unknown> = {};
    for (const line of String(c.config.values ?? "").split("\n")) {
      const m = /^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      const v = m[2]!.trim();
      out[m[1]!] =
        v !== "" && !isNaN(Number(v))
          ? Number(v)
          : v === "true"
            ? true
            : v === "false"
              ? false
              : v;
    }
    return { output: out };
  },
};


export const filterNode: NodeType = {
  type: "data.filter",
  version: 1,
  title: "Filter list",
  category: "Logic & data",
  class: "logic",
  description: "Keeps the items of a list where a field matches a condition.",
  fields: [
    {
      key: "list",
      label: "List",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. {{ nodes.search.output.rows }}",
    },
    {
      key: "field",
      label: "Field",
      kind: "text",
      required: true,
      help: "Field of each item, e.g. count or host",
    },
    {
      key: "op",
      label: "Condition",
      kind: "select",
      required: true,
      default: ">",
      options: opOptions,
    },
    { key: "value", label: "Value", kind: "expression", expressions: true },
  ],
  retrySafe: true,
  dryRun: () => ({
    output: { note: "Filters the list when the run reads real data." },
  }),
  execute: async (c) => {
    const list = Array.isArray(c.config.list) ? c.config.list : [];
    const field = String(c.config.field ?? "");
    const items = list.filter((item) =>
      compare(
        readPath({ input: item }, `input.${field}`),
        c.config.op as Op,
        c.config.value,
      ),
    );
    return { output: { items, count: items.length, of: list.length } };
  },
};

export const mergeNode: NodeType = {
  type: "logic.merge",
  version: 1,
  title: "Merge",
  category: "Logic & data",
  class: "logic",
  description:
    "Waits for every connected input that runs, then passes them on together, keyed by node ID.",
  fields: [],
  retrySafe: true,
  dryRun: (c) => ({ output: c.input }),
  execute: async (c) => ({ output: c.input }),
};

export const resultNode: NodeType = {
  type: "output.result",
  version: 1,
  title: "Set result",
  category: "Output",
  class: "logic",
  description:
    "The result of this target in the run history: OK, Warning or Problem, with a message.",
  fields: [
    {
      key: "status",
      label: "Result",
      kind: "select",
      required: true,
      default: "ok",
      options: [
        { value: "ok", label: "OK" },
        { value: "warn", label: "Warning" },
        { value: "fail", label: "Problem" },
      ],
    },
    {
      key: "message",
      label: "Message",
      kind: "text",
      expressions: true,
      help: "e.g. CPU {{ nodes.cpu.output.max }}% on {{ target.name }}",
    },
  ],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      status: c.config.status,
      message: "(message built from real data)",
    },
  }),
  execute: async (c) => ({
    output: { status: c.config.status, message: c.config.message ?? "" },
  }),
};

export const CORE = [
  manualTrigger,
  ifNode,
  setNode,
  filterNode,
  mergeNode,
  resultNode,
];
