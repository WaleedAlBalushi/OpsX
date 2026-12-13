// Generates docs/security/audit-coverage.md: every writing route, every table, every background job and outside source,
// and how each one reaches Change History. A writing route that records nothing, or a table nobody decided about, stops
// the run: coverage is a decision, never an accident.
//   node docs/tools/audit.mjs [--check]
import path from "node:path";
import { cell, emit, program, read, ROOT, tracked, ts } from "./lib.mjs";

const prog = program("server");
const ck = prog.getTypeChecker();
const decs = (n) => (ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : []);
const call = (d) => (ts.isCallExpression(d.expression) ? { name: d.expression.expression.getText(), args: d.expression.arguments } : { name: d.expression.getText(), args: [] });
const str = (n) => (n && ts.isStringLiteralLike(n) ? n.text : "");
const VERB = { Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE" };

// The recorder's own rules, read from its source so this page can't disagree with it.
const recorder = read("server/src/change-recorder.ts");
const rxOf = (name) => {
  const m = recorder.match(new RegExp(`const ${name} =\\s*(/.*/);`));
  if (!m) throw new Error(`${name} isn't in change-recorder.ts`);
  return new RegExp(m[1].slice(1, -1));
};
const SKIP_PREFIX = rxOf("SKIP_PREFIX"), SKIP_LAST = rxOf("SKIP_LAST");

/** Writing routes that are not a change, each with the reason someone decided on. Anything else has to be recorded. */
const NOT_A_CHANGE = JSON.parse(read("docs/tools/audit-decisions.json"));

/** The audit actions a handler writes, following its calls into the program a few levels down. */
function actionsOf(body) {
  const out = new Set(), seen = new Set();
  const walk = (node, depth) => {
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression;
        if (name.getText() === "audit") {
          const lits = (x) => (ts.isStringLiteralLike(x) ? [x.text] : ts.isConditionalExpression(x) ? [...lits(x.whenTrue), ...lits(x.whenFalse)] : ts.isTemplateExpression(x) ? [x.head.text + x.templateSpans.map((s) => "…" + s.literal.text).join("")] : ["(named by the caller)"]);
          if (n.arguments[1]) lits(n.arguments[1]).forEach((x) => out.add(x));
        } else if (depth < 4) {
          let s = ck.getSymbolAtLocation(name);
          if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
          const d = s?.valueDeclaration;
          const fn = d && ts.isVariableDeclaration(d) ? d.initializer : d;
          if (fn && fn.body && !fn.getSourceFile().fileName.includes("node_modules") && !seen.has(fn)) { seen.add(fn); walk(fn.body, depth + 1); }
        }
      }
      n.forEachChild(visit);
    };
    visit(node);
  };
  walk(body, 0);
  return [...out].sort();
}

const routes = [];
for (const f of tracked("'server/src/*.ts'").filter((x) => !/\.test\.ts$/.test(x))) {
  const sf = prog.getSourceFile(path.join(ROOT, f));
  for (const cls of sf?.statements.filter(ts.isClassDeclaration) ?? []) {
    const cd = decs(cls).map(call), ctrl = cd.find((d) => d.name === "Controller");
    if (!ctrl) continue;
    for (const m of cls.members.filter(ts.isMethodDeclaration)) {
      const md = decs(m).map(call), v = md.find((d) => VERB[d.name]);
      if (!v || !m.body) continue;
      const p = "/" + [str(ctrl.args[0]), str(v.args[0])].filter(Boolean).join("/");
      const open = !!(md.find((d) => d.name === "Public") ?? cd.find((d) => d.name === "Public"));
      const skipped = SKIP_PREFIX.test("/api" + p) || SKIP_LAST.test("/api" + p.replace(/:\w+/g, "x"));
      routes.push({ key: `${VERB[v.name]} ${p}`, method: VERB[v.name], path: p, open, skipped, actions: actionsOf(m.body), file: f, line: sf.getLineAndCharacterOfPosition(m.name.getStart(sf)).line + 1, area: f.replace("server/src/", "").split("/").slice(0, -1).join("/") || "platform" });
    }
  }
}
routes.sort((a, b) => a.area.localeCompare(b.area) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

const problems = [];
const used = new Set();
for (const r of routes) {
  if (r.actions.length) { r.how = "own entry"; continue; }
  if (!r.skipped && !r.open) { r.how = "recorder"; continue; }
  r.why = NOT_A_CHANGE.routes[r.key];
  r.how = "not a change";
  used.add(r.key);
  if (!r.why) problems.push(`${r.key} writes no entry, and docs/tools/audit-decisions.json doesn't say why (${r.file}:${r.line})`);
}
for (const k of Object.keys(NOT_A_CHANGE.routes)) if (!used.has(k)) problems.push(`audit-decisions.json still lists ${k}, which is recorded or gone`);

// ---- Tables ----
const recorded = [...read("server/src/request-context.ts").split("RECORDED_TABLES = [")[1].split("]")[0].matchAll(/"(\w+)"/g)].map((m) => m[1]);
const tables = read("docs/database/schema-reference.md").split(/^### /m).filter((x) => /^\w+\n/.test(x) && x.includes("*table ·")).map((x) => x.split("\n")[0]);
const rows = tables.map((t) => ({ t, how: recorded.includes(t) ? "every row change" : NOT_A_CHANGE.tables[t] }));
for (const r of rows) if (!r.how) problems.push(`table ${r.t} has no decision: add its trigger and request-context.ts entry, or a reason in audit-decisions.json`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const jobs = [...read("server/src/worker.ts").matchAll(/^    name: "([\w-]+)"/gm)].map((m) => m[1]);
const n = (h) => routes.filter((r) => r.how === h).length;
const link = (r) => `[${r.file.replace("server/src/", "")}:${r.line}](../../${r.file}#L${r.line})`;
let md = `# Audit coverage

> Generated by \`node docs/tools/audit.mjs\`. Don't edit. The reasons for what isn't recorded are in [audit-decisions.json](../tools/audit-decisions.json). How it works: [audit.md](audit.md).

| | Count |
|---|---|
| Writing routes | ${routes.length} |
| … with their own entry, in the handler's own words | ${n("own entry")} |
| … recorded by the change recorder | ${n("recorder")} |
| … not a change, with a reason below | ${n("not a change")} |
| … recorded nowhere | 0 |
| Tables whose every row change is recorded by the database | ${recorded.length} of ${tables.length} |

A request that fails, or that OpsX refuses because of a role or customer limit, is recorded for every writing route.

## Sources outside a request

| Source | What reaches Change History | Who is named |
|---|---|---|
| Background jobs (${jobs.join(", ")}) | Every configuration row they change, one entry per run and kind of change | \`system:worker:<job>\` |
| Operator (approved operations, connections being set up) | Each operation's steps and result, each row changed for it | The requester, approvals on the operation |
| Workflow runner | Runs, approvals, commands and changes made by a step | Who started the run |
| The database itself | A configuration row changed without OpsX (psql, a restore) | Nobody: "Changed directly in the database" |
| AWS CloudTrail Event History | Write calls by anyone, in the Regions OpsX reads | The AWS identity AWS recorded |
| AWS inventory | What differed on a resource between two reads | Nobody; the matching call is shown as related |
| Splunk's change tracker (\`_configtracker\`, Splunk 9 and newer) | A setting changed in a .conf file, old and new value | Nobody: Splunk doesn't record who |

Not seen: changes on a server's own shell, Splunk older than 9 or whose OpsX user may not search \`_configtracker\`, and
AWS Regions without CloudTrail access. *Change History › What OpsX can see* shows the last one live.

## Writing routes
`;
for (const area of [...new Set(routes.map((r) => r.area))]) {
  md += `\n### ${area}\n\n| Route | Recorded | As, or why not | Code |\n|---|---|---|---|\n`;
  for (const r of routes.filter((x) => x.area === area)) md += `| \`${r.key}\` | ${r.how} | ${cell(r.how === "own entry" ? r.actions.map((a) => `\`${a}\``).join(" ") : r.how === "recorder" ? "method, route, values before and after" : r.why)} | ${link(r)} |\n`;
}
md += `\n## Tables\n\n| Table | Row changes |\n|---|---|\n${rows.map((r) => `| \`${r.t}\` | ${cell(r.how)} |`).join("\n")}\n`;
emit("docs/security/audit-coverage.md", md);
