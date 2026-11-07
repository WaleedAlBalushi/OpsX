import { checkCalc } from "../workflows/expressions";
import { pathProblem, type Auth } from "./http-api";

// Integration packages (Workflow Studio U6, docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.5). A package describes a
// system's API as data: how to authenticate, and its operations (method, path, typed parameters, how to read the
// answer). An admin imports it, a SOC lead or admin who didn't import it approves it, and each operation becomes a node.
// No engine change per system. Operations that may change the system are refused (ADR-0009 class 3).

export interface PackageParam {
  name: string;
  in: "path" | "query" | "body";
  type: "string" | "number" | "boolean";
  required?: boolean;
  pattern?: string;
  enum?: string[];
  min?: number;
  max?: number;
  description?: string;
}
export interface Operation {
  key: string;
  title: string;
  description?: string;
  method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; // may contain {name} for path parameters
  params?: PackageParam[];
  // For a method other than GET / HEAD: the author states it only reads (e.g. a search API that uses POST).
  readOnly?: boolean;
  body?: unknown; // JSON template; a string that is exactly "{{name}}" becomes that parameter, with its type
  output?: string; // JSONata on the response JSON; empty = the whole JSON
}
export interface Manifest {
  key: string;
  name: string;
  version: string;
  description?: string;
  auth: Auth;
  authHeader?: string;
  basePath?: string;
  healthPath?: string;
  operations: Operation[];
}

const KEY = /^[a-z][a-z0-9_-]{1,40}$/;
const NAME = /^[a-z][a-z0-9_]{0,31}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9_.:@~-]{1,200}$/;
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

// Only POST can be declared read-only (a search API that takes its query in the body). PUT, PATCH and DELETE are
// never reads, whatever the package says.
export const opClass = (
  o: Pick<Operation, "method" | "readOnly">,
): "diagnostic" | "change" =>
  o.method === "GET" ||
  o.method === "HEAD" ||
  (o.method === "POST" && o.readOnly === true)
    ? "diagnostic"
    : "change";

export function validateManifest(
  raw: unknown,
): { manifest: Manifest } | { problems: string[] } {
  const p: string[] = [];
  const m = raw as Manifest;
  if (!m || typeof m !== "object" || Array.isArray(m))
    return { problems: ["The package must be a JSON object."] };
  if (!KEY.test(String(m.key ?? "")))
    p.push(
      "key: lowercase letters, digits, _ or -, 2–41 characters (e.g. fortigate).",
    );
  if (typeof m.name !== "string" || !m.name.trim() || m.name.length > 120)
    p.push("name is required (at most 120 characters).");
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version ?? "")))
    p.push("version looks like 1.0.0.");
  if (!["none", "bearer", "basic", "header"].includes(String(m.auth)))
    p.push("auth is none, bearer, basic or header.");
  if (
    m.auth === "header" &&
    !/^[A-Za-z0-9-]{1,64}$/.test(String(m.authHeader ?? ""))
  )
    p.push("authHeader is the header name, e.g. X-API-Key.");
  for (const k of ["basePath", "healthPath"] as const)
    if (m[k] !== undefined) {
      const bad = pathProblem(String(m[k]));
      if (bad) p.push(`${k}: ${bad}`);
    }
  if (!Array.isArray(m.operations) || m.operations.length === 0)
    p.push("operations: at least one.");
  else if (m.operations.length > 100) p.push("operations: at most 100.");
  const keys = new Set<string>();
  for (const [i, o] of (Array.isArray(m.operations)
    ? m.operations
    : []
  ).entries()) {
    const at = `operations[${i}]${o?.key ? ` (${o.key})` : ""}`;
    if (!o || typeof o !== "object") {
      p.push(`${at}: must be an object.`);
      continue;
    }
    if (!KEY.test(String(o.key ?? "")))
      p.push(`${at}: key like system_status.`);
    if (keys.has(o.key)) p.push(`${at}: key used twice.`);
    keys.add(o.key);
    if (typeof o.title !== "string" || !o.title.trim() || o.title.length > 120)
      p.push(`${at}: title is required.`);
    if (!METHODS.includes(o.method))
      p.push(`${at}: method is GET, HEAD, POST, PUT, PATCH or DELETE.`);
    else if (opClass(o) === "change")
      p.push(
        `${at}: ${o.method} may change the system. External change operations are switched off (ADR-0009). If a POST only reads (a search API), set "readOnly": true; the approver confirms it. PUT, PATCH and DELETE are never accepted.`,
      );
    const bad = pathProblem(
      String(o.path ?? "").replace(/\{[a-z][a-z0-9_]*\}/g, "x"),
    );
    if (bad) p.push(`${at}: path: ${bad}`);
    const names = new Set<string>();
    for (const q of o.params ?? []) {
      if (!NAME.test(String(q?.name ?? "")))
        p.push(
          `${at}: parameter name "${q?.name}" must be lowercase letters, digits or _.`,
        );
      if (names.has(q.name)) p.push(`${at}: parameter ${q.name} twice.`);
      names.add(q.name);
      if (!["path", "query", "body"].includes(q.in))
        p.push(`${at}: ${q.name}.in is path, query or body.`);
      if (!["string", "number", "boolean"].includes(q.type))
        p.push(`${at}: ${q.name}.type is string, number or boolean.`);
      if (q.pattern !== undefined)
        try {
          if (q.pattern.length > 300) throw new Error("too long");
          new RegExp(q.pattern);
        } catch {
          p.push(`${at}: ${q.name}.pattern isn't a valid pattern.`);
        }
      if (q.in === "body" && o.method === "GET")
        p.push(`${at}: GET has no body; ${q.name} can't be in the body.`);
    }
    for (const ph of String(o.path ?? "").matchAll(/\{([a-z][a-z0-9_]*)\}/g))
      if (!(o.params ?? []).some((q) => q.name === ph[1] && q.in === "path"))
        p.push(`${at}: {${ph[1]}} in the path needs a path parameter.`);
    if (o.output !== undefined) {
      const bad2 = checkCalc(String(o.output));
      if (bad2) p.push(`${at}: output: ${bad2}`);
    }
    if (o.body !== undefined && JSON.stringify(o.body).length > 16_000)
      p.push(`${at}: body template is too large.`);
  }
  return p.length ? { problems: p } : { manifest: m };
}

function coerce(
  q: PackageParam,
  v: unknown,
): { value: string | number | boolean } | { problem: string } {
  if (q.type === "number") {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return { problem: `${q.name} must be a number.` };
    if (q.min !== undefined && n < q.min)
      return { problem: `${q.name} must be at least ${q.min}.` };
    if (q.max !== undefined && n > q.max)
      return { problem: `${q.name} must be at most ${q.max}.` };
    return { value: n };
  }
  if (q.type === "boolean") {
    if (v === true || v === "true") return { value: true };
    if (v === false || v === "false") return { value: false };
    return { problem: `${q.name} must be true or false.` };
  }
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s.length > 1000) return { problem: `${q.name} is too long.` };
  if (q.enum && !q.enum.includes(s))
    return { problem: `${q.name} must be one of ${q.enum.join(", ")}.` };
  if (q.pattern && !new RegExp(`^(?:${q.pattern})$`).test(s))
    return { problem: `${q.name} doesn't match ${q.pattern}.` };
  return { value: s };
}

function fill(t: unknown, values: Record<string, unknown>): unknown {
  if (typeof t === "string") {
    const m = /^\{\{\s*([a-z][a-z0-9_]*)\s*\}\}$/.exec(t);
    return m ? (values[m[1]!] ?? null) : t;
  }
  if (Array.isArray(t)) return t.map((x) => fill(x, values));
  if (t && typeof t === "object")
    return Object.fromEntries(
      Object.entries(t).map(([k, v]) => [k, fill(v, values)]),
    );
  return t;
}

// Builds the request from an operation and the values a workflow gave. Path values are one safe segment each.
export function buildRequest(
  o: Operation,
  given: Record<string, unknown>,
):
  | { path: string; query: Record<string, string>; body: unknown }
  | { problem: string } {
  const values: Record<string, string | number | boolean> = {};
  for (const q of o.params ?? []) {
    const v = given[q.name];
    if (v === undefined || v === null || v === "") {
      if (q.required) return { problem: `${q.name} is required.` };
      continue;
    }
    const c = coerce(q, v);
    if ("problem" in c) return c;
    if (q.in === "path" && !SAFE_SEGMENT.test(String(c.value)))
      return {
        problem: `${q.name} must be one plain path segment (letters, digits, _ . : @ ~ -).`,
      };
    values[q.name] = c.value;
  }
  let path = o.path;
  for (const q of (o.params ?? []).filter((x) => x.in === "path")) {
    if (values[q.name] === undefined)
      return { problem: `${q.name} is required (it is part of the path).` };
    path = path.replace(
      `{${q.name}}`,
      encodeURIComponent(String(values[q.name])),
    );
  }
  const query = Object.fromEntries(
    (o.params ?? [])
      .filter((x) => x.in === "query" && values[x.name] !== undefined)
      .map((x) => [x.name, String(values[x.name])]),
  );
  const bodyValues = Object.fromEntries(
    (o.params ?? [])
      .filter((x) => x.in === "body")
      .map((x) => [x.name, values[x.name]]),
  );
  const body =
    o.body !== undefined
      ? fill(o.body, bodyValues)
      : Object.keys(bodyValues).length
        ? bodyValues
        : undefined;
  return { path, query, body };
}
