// Phase 1 expressions: references only, never evaluated code. "{{ nodes.cpu.output.max }}" reads a value; a string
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
