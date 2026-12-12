// Generates docs/api/reference.md and docs/api/openapi.json from the controllers: method and path, roles, customer
// scope, parameters, body fields, the response type the compiler infers, the errors the handler raises, and who calls it.
//   node docs/tools/api.mjs [--check]
import { anchor, cell, docOf, emit, program, read, ROOT, short, tracked, ts } from "./lib.mjs";
import path from "node:path";

const prog = program("server");
const ck = prog.getTypeChecker();
const str = (n) => (n && ts.isStringLiteralLike(n) ? n.text : "");
const decs = (n) => (ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : []);
const call = (d) => (ts.isCallExpression(d.expression) ? { name: d.expression.expression.getText(), args: d.expression.arguments } : { name: d.expression.getText(), args: [] });
const METHODS = { Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE" };
const STATUS = { BadRequestException: 400, UnauthorizedException: 401, ForbiddenException: 403, NotFoundException: 404, ConflictException: 409, ServiceUnavailableException: 503, BadGatewayException: 502, InternalServerErrorException: 500 };

/** The role names in @Roles(...): literals, or a constant array spread into it. */
function rolesOf(args) {
  const out = [];
  const walk = (n) => {
    if (ts.isStringLiteralLike(n)) out.push(n.text);
    else if (ts.isSpreadElement(n)) walk(n.expression);
    else if (ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isParenthesizedExpression(n)) walk(n.expression);
    else if (ts.isArrayLiteralExpression(n)) n.elements.forEach(walk);
    else if (ts.isIdentifier(n)) {
      let s = ck.getSymbolAtLocation(n);
      if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
      if (s?.valueDeclaration?.initializer) walk(s.valueDeclaration.initializer);
    }
  };
  args.forEach(walk);
  if (args.length && !out.length) throw new Error(`can't read the roles of ${args[0].getSourceFile().fileName}`);
  return out;
}

// ---- JSON schema of a TypeScript type, to a small depth: enough to know the shape of an answer ----
function schema(t, depth = 0, seen = []) {
  if (t.flags & ts.TypeFlags.Any || t.flags & ts.TypeFlags.Unknown) return {};
  if (t.flags & ts.TypeFlags.Null) return { type: "null" };
  if (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return undefined;
  if (t.flags & ts.TypeFlags.StringLiteral) return { type: "string", enum: [t.value] };
  if (t.flags & ts.TypeFlags.NumberLiteral) return { type: "number", enum: [t.value] };
  if (t.flags & ts.TypeFlags.BooleanLiteral) return { type: "boolean" };
  if (t.flags & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral)) return { type: "string" };
  if (t.flags & (ts.TypeFlags.Number | ts.TypeFlags.BigInt)) return { type: "number" };
  if (t.flags & ts.TypeFlags.Boolean) return { type: "boolean" };
  if (t.isUnion()) {
    const parts = t.types.map((x) => schema(x, depth, seen)).filter(Boolean);
    const en = parts.filter((p) => p.enum);
    const rest = [...new Map(parts.filter((p) => !p.enum).map((p) => [JSON.stringify(p), p])).values()];
    if (en.length) rest.unshift({ type: en[0].type, enum: en.flatMap((p) => p.enum) });
    if (rest.length === 2 && rest.some((r) => r.type === "null")) {
      const o = rest.find((r) => r.type !== "null");
      return o.type ? { ...o, type: [].concat(o.type, "null") } : o;
    }
    return rest.length === 1 ? rest[0] : rest.length ? { anyOf: rest } : {};
  }
  const name = t.symbol?.name ?? "";
  if (name === "Date") return { type: "string", format: "date-time" };
  if (name === "Promise") return schema(ck.getTypeArguments(t)[0], depth, seen);
  if (ck.isArrayType(t) || ck.isTupleType(t)) {
    const [a] = ck.getTypeArguments(t);
    return { type: "array", ...(a && depth < 4 ? { items: schema(a, depth + 1, seen) ?? {} } : {}) };
  }
  if (["Map", "Set", "Buffer", "Uint8Array", "StreamableFile"].includes(name)) return { description: name };
  if (seen.includes(t) || depth >= 4) return { type: "object" };
  const props = ck.getPropertiesOfType(t);
  const ix = ck.getIndexTypeOfType(t, ts.IndexKind.String);
  if (!props.length) return ix ? { type: "object", additionalProperties: schema(ix, depth + 1, [...seen, t]) ?? true } : { type: "object" };
  const out = { type: "object", properties: {} };
  for (const p of props.slice(0, 60)) {
    const d = p.valueDeclaration ?? p.declarations?.[0];
    if (!d) continue;
    const s = schema(ck.getTypeOfSymbolAtLocation(p, d), depth + 1, [...seen, t]);
    if (s) out.properties[p.name] = s;
  }
  return out;
}
/** One line for a person: { id, name, rows: [{ … }] } */
function shape(s, depth = 0) {
  if (!s) return "nothing";
  if (s.enum) return s.enum.map((x) => JSON.stringify(x)).join(" \\| ") + ([].concat(s.type).includes("null") ? " \\| null" : "");
  const t = [].concat(s.type ?? []).filter((x) => x !== "null")[0];
  const nul = [].concat(s.type ?? []).includes("null") ? " \\| null" : "";
  if (t === "array") return `[${s.items ? shape(s.items, depth) : "…"}]${nul}`;
  if (t === "object" && s.properties) {
    const k = Object.keys(s.properties);
    if (depth >= 2) return `{ … }${nul}`;
    return `{ ${k.slice(0, 22).map((x) => { const c = s.properties[x], ct = [].concat(c.type ?? [])[0]; return ct === "object" && c.properties || ct === "array" ? `${x}: ${shape(c, depth + 1)}` : x; }).join(", ")}${k.length > 22 ? ", …" : ""} }${nul}`;
  }
  if (s.anyOf) return s.anyOf.map((x) => shape(x, depth)).join(" or ");
  return (s.description ?? t ?? "any") + nul;
}

const web = tracked("'web/src/*.ts' 'web/src/*.tsx'").filter((f) => !/\.test\./.test(f)).map((f) => [f, read(f)]);
const scripts = tracked("cli deploy").filter((f) => !/smoke|test-|\.json$/.test(f)).map((f) => [f, read(f)]);
const smoke = read("deploy/smoke-test.sh");
const rx = (p) => new RegExp(p.replace(/[.*+?^()|[\]\\]/g, "\\$&").replace(/:\w+/g, "(?:\\$\\{[^`]*?\\}|\\$\\w+|[\\w.%-]+)") + "(?=[\"'`?\\s\\\\)]|\\$\\{|$)");
// Addresses the web app builds from a base (`${base}/list`) can't be found as text; these are the known ones.
const BUILT = [
  [/^\/(server-files|splunk\/config)\/:id\/(list|file|find|explain|evidence|check)$/, "web/src/app/pages/SplunkConfig.tsx"],
  [/^\/enrollments\/:id\/(answer|allow-changes|decline|approve|check|retry|cancel)$/, "web/src/app/pages/Connect.tsx"],
  [/^\/(enrollments\/:id|environments\/servers\/:id)\/disconnect$/, "web/src/app/disconnect.tsx"],
  [/^\/aws\/operations\/:id\/(approve|reject|cancel)$/, "web/src/pages/AwsControl.tsx"],
  [/^\/changes\/:id\/evidence\/(issue|state|report|link)$/, "web/src/pages/ChangeEvidence.tsx"],
];
const routes = [];
for (const f of tracked("'server/src/*.ts'")) {
  if (/\.test\.ts$/.test(f)) continue;
  const sf = prog.getSourceFile(path.join(ROOT, f));
  if (!sf) continue;
  for (const cls of sf.statements.filter(ts.isClassDeclaration)) {
    const cd = decs(cls).map(call);
    const ctrl = cd.find((d) => d.name === "Controller");
    if (!ctrl) continue;
    const helpers = new Map();
    const collect = (body, into, depth) => {
      const visit = (n) => {
        if (ts.isNewExpression(n) && STATUS[n.expression.getText(sf)]) {
          const a = n.arguments?.[0];
          const msg = a && (ts.isStringLiteralLike(a) ? a.text : ts.isTemplateExpression(a) ? a.getText(sf).slice(1, -1).replace(/\$\{[^}]*\}/g, "…") : "");
          into.add(`${STATUS[n.expression.getText(sf)]}|${(msg ?? "").replace(/\s+/g, " ").slice(0, 170)}`);
        }
        if (ts.isCallExpression(n)) {
          const c = n.expression.getText(sf);
          if (c === "uuid") into.add("400|Invalid id.");
          if (depth < 2 && /^(this\.)?\w+$/.test(c)) {
            const s = ck.getSymbolAtLocation(ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression);
            const d = s?.valueDeclaration;
            if (d && d.getSourceFile() === sf && (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) && d.body && !helpers.has(d + into)) collect(d.body, into, depth + 1);
          }
        }
        n.forEachChild(visit);
      };
      visit(body);
    };
    for (const m of cls.members.filter(ts.isMethodDeclaration)) {
      const md = decs(m).map(call);
      const verb = md.find((d) => METHODS[d.name]);
      if (!verb) continue;
      const pick = (n) => md.find((d) => d.name === n) ?? cd.find((d) => d.name === n);
      const full = "/" + [str(ctrl.args[0]), str(verb.args[0])].filter(Boolean).join("/");
      const scope = pick("CustomerScope");
      const params = [], query = [], fields = new Map();
      for (const p of m.parameters)
        for (const d of decs(p).map(call)) {
          const ty = p.type?.getText(sf).replace(/\s+/g, " ") ?? "string";
          if (d.name === "Param") params.push(str(d.args[0]) || p.name.getText(sf));
          if (d.name === "Query") {
            if (d.args.length) query.push(str(d.args[0]));
            else for (const x of m.body?.getText(sf).matchAll(new RegExp(`\\b${p.name.getText(sf)}\\??\\.(\\w+)`, "g")) ?? []) query.push(x[1]);
          }
          if (d.name === "Body") {
            const b = p.name.getText(sf);
            const add = (k, how) => { if (!fields.has(k) || (how && !fields.get(k))) fields.set(k, how); };
            const look = (node, name, depth) => {
              const visit = (n) => {
                if (ts.isCallExpression(n) && n.arguments.length >= 2 && ts.isIdentifier(n.arguments[0]) && n.arguments[0].text === name && ts.isStringLiteralLike(n.arguments[1])) {
                  const fn = n.expression.getText(sf);
                  add(n.arguments[1].text, `${fn}${n.arguments.length > 2 ? ` ${n.arguments.slice(2).map((a) => a.getText(sf).replace(/\s+/g, " ")).join(", ").slice(0, 90)}` : ""}`);
                } else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) add(n.name.text, "");
                else if (ts.isCallExpression(n) && depth < 2) {
                  n.arguments.forEach((a, i) => {
                    if (!ts.isIdentifier(a) || a.text !== name) return;
                    const s = ck.getSymbolAtLocation(ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression);
                    const decl = s?.valueDeclaration;
                    const fn = decl && (ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) ? decl : null;
                    if (fn?.body && fn.getSourceFile() === sf && ts.isIdentifier(fn.parameters[i]?.name)) look(fn.body, fn.parameters[i].name.text, depth + 1);
                  });
                }
                n.forEachChild(visit);
              };
              visit(node);
            };
            if (m.body && ts.isIdentifier(p.name)) look(m.body, b, 0);
            const pt = p.type && ck.getTypeFromTypeNode(p.type);
            if (pt && !/Record|unknown/.test(ty)) for (const x of ck.getPropertiesOfType(pt)) add(x.name, "");
          }
        }
      const errors = new Set();
      if (m.body) collect(m.body, errors, 0);
      const sig = ck.getSignatureFromDeclaration(m);
      const usesRes = m.parameters.some((p) => decs(p).some((d) => call(d).name === "Res"));
      const key = rx(full);
      const by = [...web.filter(([, t]) => key.test(t)).map(([x]) => x), ...scripts.filter(([, t]) => t.includes(`/api${full.split("/:")[0]}`)).map(([x]) => x)];
      for (const [r, x] of BUILT) if (!by.length && r.test(full)) by.push(x);
      const tested = new RegExp(full.replace(/[.*+?^()|[\]\\]/g, "\\$&").replace(/:\w+/g, "[^ \"'?/]+") + "(?=[\"'? )])").test(smoke);
      const code = md.find((d) => d.name === "HttpCode");
      routes.push({
        tag: f.replace("server/src/", "").split("/").slice(0, -1).join("/") || "platform", file: f, cls: cls.name.text, handler: m.name.getText(sf),
        line: sf.getLineAndCharacterOfPosition(m.name.getStart(sf)).line + 1, method: METHODS[verb.name], path: full, doc: docOf(sf, m),
        public: !!pick("Public"), any: !!pick("AnyStage"), roles: rolesOf([...(pick("Roles")?.args ?? [])]),
        scope: scope ? (str(scope.args[0]) || scope.args[0]?.getText(sf).replace(/[{}\s"]/g, "") || "") : "", params, query: [...new Set(query)], fields, errors: [...errors],
        res: usesRes && /void/.test(ck.typeToString(sig.getReturnType())) ? { description: "written by the handler (a file or a redirect)" } : schema(sig.getReturnType()), by: [...new Set(by)], tested,
        status: code ? Number(code.args[0].getText(sf)) : verb.name === "Post" ? 201 : 200,
      });
    }
  }
}
routes.sort((a, b) => a.tag.localeCompare(b.tag) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

// ---- reference.md ----
const NAMES = { account: "Account mailboxes", activity: "Change history and activity", admin: "Users and audit", assurance: "Assurance, telemetry, problems, changes, reports", auth: "Sign-in", aws: "AWS", cloud: "Cloud selector", execution: "Servers, commands, integrations", onboarding: "Add connection", operations: "Operations", platform: "Platform", recovery: "Recovery & Portability", "search-studio": "Search Studio", "server-files": "Server files", setup: "Customers and connections", siem: "SIEM adapters", "splunk-config": "Splunk configuration", workflows: "Workflow Studio" };
const tags = [...new Set(routes.map((r) => r.tag))];
const who = (r) => (r.public ? "nobody needs to sign in" : r.roles.length ? r.roles.join(", ") : "any signed-in user");
const scopeText = (r) => (r.public ? "" : !r.scope ? "refused to accounts limited to some customers" : r.scope === "global" ? "holds no customer data" : r.scope === "filtered" ? "returns only the user's customers" : `checks the customer in \`${r.scope.replace("param:", ":")}\``);
const L = [
  "# API reference", "",
  "> Generated from the controllers by `node docs/tools/api.mjs`. Don't edit by hand: change the code or the comment above the handler.", "",
  `${routes.length} routes in ${new Set(routes.map((r) => r.cls)).size} controllers. The same routes as an OpenAPI 3.1 file: [openapi.json](openapi.json). Conventions, sign-in, errors and examples: [the API guide](README.md).`, "",
  "How to read an entry:", "",
  "- **Who**: the roles that may call it, checked by the global guard before the handler runs. **Scope**: how it treats an account that is limited to some customers.",
  "- **Body**: the fields the handler reads, with the check it applies (`req` = required text, `text` = text, `int`, `bool`, `oneOf`, `uuid`; see [validate.ts](../../server/src/validate.ts)). A field without a check is validated further inside.",
  "- **Returns**: the shape the TypeScript compiler infers. Every route can also answer 401 (no session), 403 (role, scope, or a write without the `X-OpsX-Request: 1` header) and 500.",
  "- **Used by**: the page or script that calls it; *API only* means nothing in this repository does.", "",
  "## Contents", "", "| Area | Routes |", "|---|---|",
  ...tags.map((t) => `| [${NAMES[t] ?? t}](#${anchor(NAMES[t] ?? t)}) | ${routes.filter((r) => r.tag === t).length} |`),
];
for (const t of tags) {
  L.push("", `## ${NAMES[t] ?? t}`, "", "| Route | Purpose | Who |", "|---|---|---|");
  const mine = routes.filter((r) => r.tag === t);
  for (const r of mine) L.push(`| [\`${r.method} ${r.path}\`](#${anchor(`${r.method} ${r.path}`)}) | ${cell(short(r.doc || r.handler.replace(/([A-Z])/g, " $1").toLowerCase(), 120))} | ${who(r)} |`);
  for (const r of mine) {
    L.push("", `### ${r.method} ${r.path}`, "");
    if (r.doc) L.push(short(r.doc, 900), "");
    L.push(`- **Handler:** [\`${r.cls}.${r.handler}\`](../../${r.file}#L${r.line})`, `- **Who:** ${who(r)}${r.any ? " (also while a temporary password is still set)" : ""}${scopeText(r) ? ` · **Scope:** ${scopeText(r)}` : ""}`);
    if (r.params.length) L.push(`- **Path:** ${r.params.map((p) => `\`${p}\``).join(", ")}`);
    if (r.query.length) L.push(`- **Query:** ${r.query.map((p) => `\`${p}\``).join(", ")}`);
    if (r.fields.size) L.push(`- **Body:** ${[...r.fields].map(([k, v]) => `\`${k}\`${v ? ` (${cell(v)})` : ""}`).join(", ")}`);
    L.push(`- **Returns:** ${r.status} ${cell(shape(r.res)).slice(0, 900)}`);
    const er = r.errors.map((e) => e.split("|")).sort();
    const by = new Map(); for (const [c, m] of er) (by.get(c) ?? by.set(c, []).get(c)).push(m);
    if (by.size) L.push(`- **Errors:** ${[...by].map(([c, ms]) => `${c}${ms.filter(Boolean).length ? ` ${ms.filter(Boolean).slice(0, 5).map((m) => `“${cell(m)}”`).join(", ")}${ms.filter(Boolean).length > 5 ? ", …" : ""}` : ""}`).join(" · ")}`);
    L.push(`- **Used by:** ${r.by.length ? r.by.slice(0, 4).map((x) => `[${path.basename(x)}](../../${x})`).join(", ") : "API only"}${r.tested ? " · covered by the smoke test" : ""}`);
  }
}
emit("docs/api/reference.md", L.join("\n"));

// ---- openapi.json ----
const paths = {};
for (const r of routes) {
  const p = `/api${r.path.replace(/:(\w+)/g, "{$1}")}`;
  const op = {
    operationId: `${r.cls.replace(/Controller$/, "")}_${r.handler}`, tags: [NAMES[r.tag] ?? r.tag], summary: short(r.doc || r.handler.replace(/([A-Z])/g, " $1").toLowerCase(), 120),
    ...(r.doc ? { description: short(r.doc, 900) } : {}), ...(r.public ? { security: [] } : {}), "x-roles": r.public ? [] : r.roles.length ? r.roles : ["viewer", "engineer", "soc_lead", "admin"], "x-customer-scope": r.public ? "public" : r.scope || "not-declared",
    parameters: [
      ...[...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } })),
      ...r.query.map((q) => ({ name: q, in: "query", required: false, schema: { type: "string" } })),
      ...(r.method === "GET" ? [] : [{ $ref: "#/components/parameters/RequestHeader" }]),
    ],
    ...(r.fields.size ? { requestBody: { content: { "application/json": { schema: { type: "object", properties: Object.fromEntries([...r.fields].map(([k, v]) => [k, v ? { description: v } : {}])) } } } } } : {}),
    responses: {
      [r.status]: { description: "OK", ...(r.res && !r.res.description ? { content: { "application/json": { schema: r.res } } } : {}) },
      ...Object.fromEntries([...new Set(r.errors.map((e) => e.split("|")[0]))].sort().map((c) => [c, { $ref: "#/components/responses/Problem" }])),
      ...(r.public ? {} : { 401: { $ref: "#/components/responses/Problem" }, 403: { $ref: "#/components/responses/Problem" } }),
    },
  };
  (paths[p] ??= {})[r.method.toLowerCase()] = op;
}
emit("docs/api/openapi.json", JSON.stringify({
  openapi: "3.1.0",
  info: { title: "OpsX API", version: JSON.parse(read("server/package.json")).version, description: "Generated from the controllers by docs/tools/api.mjs. Request bodies list the fields a handler reads; response schemas are what the TypeScript compiler infers." },
  servers: [{ url: "http://127.0.0.1:5180", description: "Default local address (opsxctl url)" }],
  security: [{ session: [] }],
  tags: tags.map((t) => ({ name: NAMES[t] ?? t })),
  paths,
  components: {
    securitySchemes: { session: { type: "apiKey", in: "cookie", name: "opsx_session", description: "Set by POST /api/auth/login." } },
    parameters: { RequestHeader: { name: "X-OpsX-Request", in: "header", required: true, schema: { type: "string", enum: ["1"] }, description: "Every write needs it (CSRF protection)." } },
    responses: { Problem: { description: "What went wrong, in plain words", content: { "application/json": { schema: { type: "object", properties: { statusCode: { type: "number" }, message: { type: "string" }, error: { type: "string" } } } } } } },
  },
}, null, 1));
console.log(JSON.stringify({ routes: routes.length, undocumented: routes.filter((r) => !r.doc).length, apiOnly: routes.filter((r) => !r.by.length).map((r) => `${r.method} ${r.path}`), smoke: routes.filter((r) => r.tested).length, noScope: routes.filter((r) => !r.public && !r.scope).length }));
if (process.argv.includes("--todo")) for (const r of routes.filter((x) => !x.doc)) console.log(`${r.cls}.${r.handler}\t${r.method} ${r.path}\t${[...r.fields.keys()].join(",").slice(0, 60)}`);
