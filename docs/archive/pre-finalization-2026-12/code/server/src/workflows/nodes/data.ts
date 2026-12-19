import { checkCalc, evaluate } from "../expressions";
import {
  parseText,
  patternProblem,
  PARSE_MODES,
  type ParseMode,
} from "../parse";
import type { NodeType } from "../types";

// Data nodes (U2): reshape and parse what earlier steps returned. Pure: no effect outside the run.

export const transformNode: NodeType = {
  type: "data.transform",
  version: 1,
  title: "Transform",
  category: "Logic & data",
  class: "logic",
  description:
    "Computes a new value from earlier outputs with an expression: filter, map, count, sum, group, reshape. The result is this step's output.",
  fields: [
    {
      key: "expression",
      label: "Expression",
      kind: "jsonata",
      required: true,
      raw: true,
      help: 'JSONata. Reads params, target, input, item, loop and nodes.<id>.output, e.g.\nnodes.all.output.items[status="failed"].name\n$count(nodes.all.output.items[output.max > 80])\nnodes.q.output.rows.{"host": host, "events": $number(count)}\nInside [ ] paths start at each item; use $$ for the top, e.g. [max > $$.params.limit]',
    },
  ],
  retrySafe: true,
  validate: (c) => {
    const bad = checkCalc(String(c.expression ?? ""));
    return bad ? [`Expression: ${bad}`] : [];
  },
  // Pure, so a dry run evaluates it too, on the dry run's (often empty) data.
  dryRun: async (c) => {
    try {
      return { output: await evaluate(String(c.config.expression), c.scope) };
    } catch (e) {
      return { output: { note: `Dry run: ${(e as Error).message}` } };
    }
  },
  execute: async (c) => {
    const started = Date.now();
    const output = await evaluate(String(c.config.expression), c.scope);
    return {
      output,
      evidence: {
        expression: c.config.expression,
        durationMs: Date.now() - started,
      },
    };
  },
};

const MODE_LABEL: Record<ParseMode, string> = {
  json: "JSON",
  lines: "Lines (one item per non-empty line)",
  keyvalue: "Key = value or key: value lines",
  table: "Table (first line = column names)",
  regex: "Pattern, first match",
  regex_lines: "Pattern, every matching line",
};

export const parseNode: NodeType = {
  type: "data.parse",
  version: 1,
  title: "Parse text",
  category: "Logic & data",
  class: "logic",
  description:
    "Turns text (command output, a log line, an API body) into fields: JSON, lines, key = value, a table, or a pattern with named groups such as (?<load1>[0-9.]+).",
  fields: [
    {
      key: "text",
      label: "Text",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. {{ nodes.cmd.output.stdout }}",
    },
    {
      key: "mode",
      label: "Read as",
      kind: "select",
      required: true,
      default: "lines",
      options: PARSE_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] })),
    },
    {
      key: "pattern",
      label: "Pattern",
      kind: "text",
      raw: true,
      help: "Only for the pattern modes. Named groups become fields: load average: (?<l1>[0-9.]+), (?<l5>[0-9.]+)",
    },
    {
      key: "ignoreCase",
      label: "Ignore case",
      kind: "boolean",
      default: false,
    },
    {
      key: "numbers",
      label: "Turn numbers into numbers",
      kind: "boolean",
      default: true,
    },
  ],
  retrySafe: true,
  validate: (c) => {
    const mode = String(c.mode ?? "lines");
    if (!PARSE_MODES.includes(mode as ParseMode))
      return ["Unknown way to read the text."];
    if (mode.startsWith("regex")) {
      const bad = patternProblem(String(c.pattern ?? ""));
      return bad ? [bad] : [];
    }
    return [];
  },
  dryRun: (c) => ({
    output: {
      note: `Reads the text as ${MODE_LABEL[c.config.mode as ParseMode] ?? c.config.mode} when the run has real data.`,
    },
  }),
  execute: async (c) => {
    const raw = c.config.text;
    const text =
      typeof raw === "string"
        ? raw
        : raw === null || raw === undefined
          ? ""
          : JSON.stringify(raw);
    const mode = String(c.config.mode) as ParseMode;
    const started = Date.now();
    const r = await parseText({
      text,
      mode,
      pattern: String(c.config.pattern ?? ""),
      ignoreCase: c.config.ignoreCase === true,
      numbers: c.config.numbers !== false,
    });
    const count = Array.isArray(r.value)
      ? r.value.length
      : r.value && typeof r.value === "object"
        ? Object.keys(r.value).length
        : r.value === null
          ? 0
          : 1;
    return {
      output: { value: r.value, count, matched: r.value !== null },
      evidence: {
        mode,
        pattern: mode.startsWith("regex") ? c.config.pattern : undefined,
        textBytes: text.length,
        truncated: r.truncated,
        durationMs: Date.now() - started,
      },
    };
  },
};

export const DATA_NODES = [transformNode, parseNode];
