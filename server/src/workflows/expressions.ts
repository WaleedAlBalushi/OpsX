// Workflow expressions: plain references, and computed ones that run in JSONata with a time and depth limit.
import jsonata = require("jsonata");

// References: "{{ nodes.cpu.output.max }}" reads a value; a string
// that is exactly one reference keeps the value's type, otherwise references are interpolated as text.
// Roots: params, target, nodes.<id>.output, input, run; inside a For each also item and loop (index, count).

const REF = /\{\{\s*([A-Za-z_][\w-]*(?:\.[\w-]+|\[\d+\])*)\s*\}\}/g;
const ONLY = /^\{\{\s*([A-Za-z_][\w-]*(?:\.[\w-]+|\[\d+\])*)\s*\}\}$/;
const ROOTS = new Set([
  "params",
  "target",
  "nodes",
  "input",
  "run",
  "item",
  "loop",
]);

export function refsIn(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [...value.matchAll(REF)].map((m) => m[1]!);
}

export function readPath(
  scope: Record<string, unknown>,
  path: string,
): unknown {
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (!ROOTS.has(parts[0]!)) return undefined;
  let cur: unknown = scope;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (p === "__proto__" || p === "constructor" || p === "prototype")
      return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

const text = (v: unknown) =>
  v === undefined || v === null
    ? ""
    : typeof v === "object"
      ? JSON.stringify(v)
      : String(v);

export function resolve(
  value: unknown,
  scope: Record<string, unknown>,
): unknown {
  if (typeof value === "string") {
    const only = ONLY.exec(value);
    if (only) return readPath(scope, only[1]!);
    return value.replace(REF, (_, p: string) => text(readPath(scope, p)));
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, scope));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolve(v, scope)]),
    );
  return value;
}

// Comparison used by If and Filter. Numbers compare as numbers when both sides look numeric.
export type Op =
  | "=="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "contains"
  | "not_contains"
  | "exists"
  | "empty";
export const OPS: Op[] = [
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "not_contains",
  "exists",
  "empty",
];

export function compare(left: unknown, op: Op, right: unknown): boolean {
  const n = (v: unknown) =>
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))
        ? Number(v)
        : null;
  const a = n(left);
  const b = n(right);
  switch (op) {
    case "exists":
      return left !== undefined && left !== null;
    case "empty":
      return (
        left === undefined ||
        left === null ||
        left === "" ||
        (Array.isArray(left) && left.length === 0)
      );
    case "contains":
      return Array.isArray(left)
        ? left.map(String).includes(String(right))
        : text(left).includes(text(right));
    case "not_contains":
      return !compare(left, "contains", right);
    case "==":
      return a !== null && b !== null ? a === b : text(left) === text(right);
    case "!=":
      return !compare(left, "==", right);
    default:
      if (a === null || b === null) return false;
      return op === ">"
        ? a > b
        : op === ">="
          ? a >= b
          : op === "<"
            ? a < b
            : a <= b;
  }
}

// Computed expressions (U2): "{{= expression }}" is evaluated with JSONata (a pure query and transform language:
// no access to files, network, process or JavaScript objects). A field that is exactly one "{{= … }}" keeps the
// result's type; inside other text it is interpolated (there, the expression can't contain "}}"). Each evaluation
// is time- and depth-limited, so a runaway expression stops instead of blocking the runner.
const CALC_ALL = /^\s*\{\{=([\s\S]*)\}\}\s*$/;
const CALC = /\{\{=([\s\S]*?)\}\}/g;
const ANY =
  /\{\{=([\s\S]*?)\}\}|\{\{\s*([A-Za-z_][\w-]*(?:\.[\w-]+|\[\d+\])*)\s*\}\}/g;
export const CALC_LIMITS = { ms: 1000, depth: 500 };

export function calcsIn(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const all = CALC_ALL.exec(value);
  if (all && !all[1]!.includes("{{")) return [all[1]!];
  return [...value.matchAll(CALC)].map((m) => m[1]!);
}

// Syntax check without running anything; returns the problem or null.
export function checkCalc(src: string): string | null {
  if (!src.trim()) return "The expression is empty.";
  try {
    jsonata(src);
    return null;
  } catch (e) {
    const x = e as { message?: string; position?: number };
    return `${x.message ?? String(e)}${x.position !== undefined ? ` (at character ${x.position})` : ""}`;
  }
}

export async function evaluate(
  src: string,
  scope: Record<string, unknown>,
  limits = CALC_LIMITS,
): Promise<unknown> {
  let expr: ReturnType<typeof jsonata>;
  try {
    expr = jsonata(src);
  } catch {
    throw new Error(`Expression error: ${checkCalc(src)}`);
  }
  let depth = 0;
  const started = Date.now();
  const check = () => {
    if (depth > limits.depth)
      throw new Error(
        `Expression stopped: nested deeper than ${limits.depth}.`,
      );
    if (Date.now() - started > limits.ms)
      throw new Error(
        `Expression stopped: it ran longer than ${limits.ms} ms.`,
      );
  };
  type Env = { isParallelCall?: boolean };
  expr.assign(
    Symbol.for("jsonata.__evaluate_entry") as unknown as string,
    (_e: unknown, _i: unknown, env: Env) => {
      if (env?.isParallelCall) return;
      depth++;
      check();
    },
  );
  expr.assign(
    Symbol.for("jsonata.__evaluate_exit") as unknown as string,
    (_e: unknown, _i: unknown, env: Env) => {
      if (env?.isParallelCall) return;
      depth--;
      check();
    },
  );
  try {
    const v = await expr.evaluate(scope);
    // JSONata sequences are arrays with extra flags; plain JSON keeps outputs predictable.
    return v === undefined ? null : JSON.parse(JSON.stringify(v));
  } catch (e) {
    const x = e as { message?: string };
    const m = x.message ?? String(e);
    throw new Error(m.startsWith("Expression") ? m : `Expression failed: ${m}`);
  }
}

// resolve() plus computed expressions. References are filled in after the expressions are evaluated.
export async function resolveAll(
  value: unknown,
  scope: Record<string, unknown>,
): Promise<unknown> {
  if (typeof value === "string") {
    const all = CALC_ALL.exec(value);
    if (all && !all[1]!.includes("{{")) return evaluate(all[1]!, scope);
    if (!value.includes("{{=")) return resolve(value, scope);
    // One pass over the original text: a value that comes out of an expression or a reference is never read again
    // as an expression or a reference.
    const parts: string[] = [];
    let last = 0;
    for (const m of value.matchAll(ANY)) {
      parts.push(
        value.slice(last, m.index),
        text(
          m[1] !== undefined
            ? await evaluate(m[1], scope)
            : readPath(scope, m[2]!),
        ),
      );
      last = m.index! + m[0].length;
    }
    parts.push(value.slice(last));
    return parts.join("");
  }
  if (Array.isArray(value))
    return Promise.all(value.map((v) => resolveAll(v, scope)));
  if (value && typeof value === "object")
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value).map(async ([k, v]) => [
          k,
          await resolveAll(v, scope),
        ]),
      ),
    );
  return value;
}
