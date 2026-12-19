import { codeProblem, runCode } from "../code";
import { loadSettings } from "../engine";
import type { NodeType } from "../types";

// Code (logic): a small JavaScript function body in a sandbox (code.ts). It gets `input` (any value, default the
// previous step's output) and returns the step's output. Pure: it can't reach servers, APIs, files or OpsX.
export const codeNode: NodeType = {
  type: "data.code",
  version: 1,
  title: "Code",
  category: "Logic & data",
  class: "logic",
  description:
    "Runs a small JavaScript function body in a sandbox (no network, files or OpsX access; time and memory limits). It reads `input` and returns this step's output. For simple reshaping, Transform is shorter.",
  fields: [
    {
      key: "code",
      label: "Code",
      kind: "code",
      required: true,
      raw: true,
      help: "A function body: use input, return a value. log(...) adds a line to the step.\nconst hot = input.items.filter(i => i.output.load1 > 2);\nreturn { count: hot.length, names: hot.map(i => i.name) };",
    },
    {
      key: "input",
      label: "Input",
      kind: "expression",
      expressions: true,
      default: "{{ input }}",
      help: "Default: the previous step's output. Or e.g. {{ nodes.all.output.items }}",
    },
    {
      key: "timeoutMs",
      label: "Time limit (ms)",
      kind: "number",
      default: 1000,
      min: 10,
      max: 5000,
    },
  ],
  retrySafe: true,
  validate: (c) => {
    const bad = codeProblem(String(c.code ?? ""));
    return bad ? [bad] : [];
  },
  dryRun: () => ({
    output: { note: "Dry run: the code runs when the run has real data." },
  }),
  execute: async (c) => {
    const s = await loadSettings();
    if (!s.codeNodes)
      throw new Error("Code nodes are switched off by an admin.");
    const r = await runCode(
      String(c.config.code),
      c.config.input,
      Number(c.config.timeoutMs) || 1000,
    );
    return {
      output: r.value,
      evidence: { durationMs: r.durationMs, logs: r.logs },
    };
  },
};

export const CODE_NODES = [codeNode];
