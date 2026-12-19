import { createHash } from "node:crypto";
import { audit } from "../../audit";
import { apiConnection, approvedOperation } from "../../execution/api";
import { apiCall, headerProblem, pathProblem } from "../../execution/http-api";
import { buildRequest } from "../../execution/integrations";
import { evaluate } from "../expressions";
import { ROLE_RANK, ROLE_WORD } from "../approvals";
import type { NodeContext, NodeType } from "../types";

// HTTP request and Integration action (Workflow Studio U6, class 1 diagnostic). Both call only the connection's own
// host (http-api.ts guards). The HTTP request node reads (GET / HEAD); everything else goes through an approved
// integration package, whose operations were checked to be reads when it was approved.

const lines = (v: unknown, sep: RegExp) =>
  String(v ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = sep.exec(l);
      if (!m)
        throw new Error(
          `"${l}" isn't name${sep.source.includes(":") ? ": value" : " = value"}.`,
        );
      return [
        l.slice(0, m.index).trim(),
        l.slice(m.index + m[0].length).trim(),
      ] as [string, string];
    });

async function connectionFor(c: NodeContext, integration?: string) {
  const id = String(c.config.connection ?? "");
  if (!id) throw new Error("Choose an HTTP connection.");
  const k = await apiConnection(id);
  if (!k)
    throw new Error("That isn't an HTTP connection (Setup › Connections).");
  if (k.status !== "ok" && k.status !== "partial")
    throw new Error(`${k.name}: the Connection Doctor hasn't passed.`);
  // A connection made for an integration lends its credentials to that package only.
  if (integration && k.integration !== integration)
    throw new Error(
      `${k.name} isn't set up for this integration (connection setting "integration" must be ${integration}).`,
    );
  if (!integration && k.integration)
    throw new Error(
      `${k.name} is reserved for the ${k.integration} integration; use its operations, or another connection.`,
    );
  return k;
}

function result(
  c: NodeContext,
  r: Awaited<ReturnType<typeof apiCall>>,
  extra: Record<string, unknown>,
) {
  if (c.config.failOnStatus !== false && (r.status < 200 || r.status > 299))
    throw new Error(
      `HTTP ${r.status}${r.body ? `: ${r.body.trim().slice(0, 300)}` : ""}`,
    );
  return {
    status: r.status,
    ok: r.status >= 200 && r.status <= 299,
    json: r.json,
    body: r.json === null ? r.body : undefined,
    headers: r.headers,
    truncated: r.truncated,
    durationMs: r.durationMs,
    ...extra,
  };
}

const record = (
  c: NodeContext,
  what: Record<string, unknown>,
  r: { status: number; body: string },
) =>
  audit(
    { system: "workflow-runner" },
    "http.request",
    { type: "connection", id: String(c.config.connection ?? "") },
    {
      ...what,
      status: r.status,
      bodyHash: createHash("sha256").update(r.body).digest("hex"),
      run: c.runId,
      workflow: c.workflowId,
    },
  );

export const httpRequest: NodeType = {
  type: "http.request",
  version: 1,
  title: "HTTP request",
  category: "Integrations",
  class: "diagnostic",
  description:
    "Reads from an API through an HTTP connection (GET or HEAD). You give a path; the host and credentials are the connection's. For other methods, use an approved integration package.",
  fields: [
    {
      key: "connection",
      label: "Connection",
      kind: "connection",
      connectionKind: "http",
      required: true,
    },
    {
      key: "method",
      label: "Method",
      kind: "select",
      default: "GET",
      options: [
        { value: "GET", label: "GET" },
        { value: "HEAD", label: "HEAD" },
      ],
    },
    {
      key: "path",
      label: "Path",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. /api/v1/status or /hosts/{{ target.name }}",
    },
    {
      key: "query",
      label: "Query",
      kind: "textarea",
      expressions: true,
      help: "One per line: name = value",
    },
    {
      key: "headers",
      label: "Headers",
      kind: "textarea",
      expressions: true,
      help: "One per line: Name: value (no Authorization: that is the connection's)",
    },
    {
      key: "timeoutSec",
      label: "Timeout (s)",
      kind: "number",
      default: 20,
      min: 1,
      max: 120,
    },
    {
      key: "failOnStatus",
      label: "Fail the step when the status isn't 2xx",
      kind: "boolean",
      default: true,
    },
  ],
  retrySafe: true,
  validate: (c) => {
    const p = String(c.path ?? "");
    if (p && !p.includes("{{")) {
      const bad = pathProblem(p);
      if (bad) return [bad];
    }
    return [];
  },
  dryRun: async (c) => {
    const k = await connectionFor(c);
    const bad = pathProblem(String(c.config.path ?? ""));
    if (bad) throw new Error(bad);
    return {
      output: {
        wouldCall: `${c.config.method ?? "GET"} ${k.host}${k.basePath ?? ""}${c.config.path}`,
        via: k.name,
        note: "Dry run: nothing was sent.",
      },
    };
  },
  execute: async (c) => {
    const k = await connectionFor(c);
    const method = c.config.method === "HEAD" ? "HEAD" : "GET";
    const query = Object.fromEntries(lines(c.config.query, /\s*=\s*/));
    const headers = Object.fromEntries(lines(c.config.headers, /\s*:\s*/));
    for (const [n, v] of Object.entries(headers)) {
      const bad = headerProblem(n, v);
      if (bad) throw new Error(bad);
    }
    const path = String(c.config.path ?? "");
    const r = await apiCall(k, {
      method,
      path,
      query,
      headers,
      timeoutMs:
        Math.min(120, Math.max(1, Number(c.config.timeoutSec) || 20)) * 1000,
      maxBytes: c.limits.maxOutputBytes,
      signal: c.signal,
    });
    await record(c, { connection: k.name, method, path }, r);
    return {
      output: result(c, r, { via: k.name }),
      evidence: {
        method,
        path,
        query,
        connection: k.name,
        address: r.address,
        status: r.status,
        durationMs: r.durationMs,
      },
    };
  },
};

// One node type for every approved package operation; the catalog shows each operation as its own palette entry.
async function operationRun(c: NodeContext, dry: boolean) {
  const pkgKey = String(c.config.package ?? "");
  const opKey = String(c.config.operation ?? "");
  const found = await approvedOperation(pkgKey, opKey);
  if (!found)
    throw new Error(
      `The operation ${pkgKey} › ${opKey} isn't in an approved integration package (any more).`,
    );
  const { pkg, op } = found;
  const m = pkg.manifest;
  const values = Object.fromEntries(
    (op.params ?? []).map((p) => [p.name, c.config[`param_${p.name}`]]),
  );
  const req = buildRequest(op, values);
  if ("problem" in req) throw new Error(req.problem);
  const k = await connectionFor(c, pkg.key);
  const eff = {
    ...k,
    auth: k.auth !== "none" ? k.auth : m.auth,
    authHeader: k.authHeader ?? m.authHeader,
    basePath: k.basePath ?? m.basePath,
  };
  const what = {
    package: `${pkg.key}@${pkg.version}`,
    operation: op.key,
    method: op.method,
    path: req.path,
  };
  // Policy of the package: who may use it, and whether a person approves each call (U7).
  if ((ROLE_RANK[c.startedBy.role ?? "viewer"] ?? 0) < ROLE_RANK[pkg.min_role]!)
    throw new Error(
      `${m.name} may only be used in runs started by ${ROLE_WORD[pkg.min_role]} or above.`,
    );
  if (!dry && pkg.needs_approval)
    await c.approval(
      `${op.method} ${req.path} on ${k.name} (${m.name} › ${op.title})`,
      {
        kind: "integration",
        package: `${pkg.key}@${pkg.version}`,
        operation: op.title,
        method: op.method,
        path: req.path,
        query: req.query,
        body: req.body,
        connection: k.name,
      },
    );
  if (dry)
    return {
      output: {
        wouldCall: `${op.method} ${k.host}${eff.basePath ?? ""}${req.path}`,
        query: req.query,
        body: req.body,
        via: k.name,
        note: "Dry run: nothing was sent.",
      },
    };
  const r = await apiCall(eff, {
    method: op.method,
    path: req.path,
    query: req.query,
    body: req.body,
    timeoutMs:
      Math.min(120, Math.max(1, Number(c.config.timeoutSec) || 30)) * 1000,
    maxBytes: c.limits.maxOutputBytes,
    signal: c.signal,
  });
  await record(c, { connection: k.name, ...what }, r);
  const out = result(c, r, {
    via: k.name,
    operation: `${m.name} › ${op.title}`,
  });
  const value =
    op.output && r.json !== null
      ? await evaluate(op.output, r.json as Record<string, unknown>)
      : undefined;
  return {
    output: op.output ? { ...out, value } : out,
    evidence: {
      ...what,
      query: req.query,
      connection: k.name,
      address: r.address,
      status: r.status,
      durationMs: r.durationMs,
    },
  };
}

export const integrationAction: NodeType = {
  type: "integration.action",
  version: 1,
  title: "Integration action",
  category: "Integrations",
  class: "diagnostic",
  description:
    "Runs one operation of an approved integration package. Pick it from the package's own entries in the node list.",
  fields: [
    {
      key: "connection",
      label: "Connection",
      kind: "connection",
      connectionKind: "http",
      required: true,
    },
    { key: "package", label: "Package", kind: "text", required: true },
    { key: "operation", label: "Operation", kind: "text", required: true },
    {
      key: "timeoutSec",
      label: "Timeout (s)",
      kind: "number",
      default: 30,
      min: 1,
      max: 120,
    },
    {
      key: "failOnStatus",
      label: "Fail the step when the status isn't 2xx",
      kind: "boolean",
      default: true,
    },
  ],
  retrySafe: true,
  dryRun: (c) => operationRun(c, true),
  execute: (c) => operationRun(c, false),
};

export const HTTP_NODES = [httpRequest, integrationAction];
