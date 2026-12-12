// Generates docs/backend/module-reference.md and docs/frontend/component-reference.md from the source files: what each
// file is for (its own header comment), what it exports, which tables it reads or writes, and which test covers it.
//   node docs/tools/modules.mjs [--check]
import path from "node:path";
import { anchor, cell, docOf, emit, headerOf, isTest, read, short, tracked, ts } from "./lib.mjs";

const TABLES = new Set();
for (const f of tracked("server/migrations/*.sql"))
  for (const m of read(f).matchAll(/CREATE\s+(?:TABLE|(?:OR REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW)\s+(?:IF NOT EXISTS\s+)?"?(\w+)"?/gi)) TABLES.add(m[1]);

function exportsOf(sf) {
  const out = [];
  const exported = (n) => (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0;
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name && exported(st)) {
      const sig = ts.isFunctionDeclaration(st) ? `(${st.parameters.map((p) => p.name.getText(sf).replace(/\s+/g, " ").slice(0, 60)).join(", ")})` : "";
      out.push({ name: st.name.text + sig, kind: ts.isClassDeclaration(st) ? "class" : "function", doc: docOf(sf, st) });
    } else if (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) {
        const fn = d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer));
        out.push({
          name: d.name.getText(sf) + (fn ? `(${d.initializer.parameters.map((p) => p.name.getText(sf).replace(/\s+/g, " ").slice(0, 60)).join(", ")})` : ""),
          kind: fn ? "function" : "value",
          doc: docOf(sf, st),
        });
      }
    } else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && exported(st)) out.push({ name: st.name.text, kind: "type", doc: docOf(sf, st) });
  }
  return out;
}
const usesOf = (t) => {
  const sql = [...t.matchAll(/(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:ONLY\s+)?"?([a-z_]+)"?/g)].map((m) => m[1]).filter((x) => TABLES.has(x));
  return [...new Set(sql)].sort();
};

function reference({ pkg, dirs, title, intro, out, strip, tables }) {
  const files = tracked(`'${pkg}/src/*.ts' '${pkg}/src/*.tsx'`).filter((f) => !f.endsWith(".d.ts"));
  const tests = files.filter(isTest);
  const lines = [`# ${title}`, "", `> Generated from the source by \`node docs/tools/modules.mjs\`. Don't edit by hand: change the comment in the file it describes.`, "", intro, ""];
  const groups = new Map();
  for (const f of files.filter((x) => !isTest(x))) {
    const rel = f.slice(strip.length);
    const dir = rel.includes("/") ? path.dirname(rel) : "(root)";
    (groups.get(dir) ?? groups.set(dir, []).get(dir)).push(f);
  }
  const order = [...groups.keys()].sort();
  lines.push("## Contents", "", "| Folder | What it holds | Files |", "|---|---|---|");
  for (const d of order) lines.push(`| [\`${d}\`](#${anchor(d)}) | ${cell(dirs[d] ?? "")} | ${groups.get(d).length} |`);
  let n = 0;
  for (const d of order) {
    lines.push("", `## ${d}`, "", dirs[d] ?? "", "");
    for (const f of groups.get(d).sort()) {
      n++;
      const t = read(f);
      const sf = ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const base = path.basename(f).replace(/\.tsx?$/, "");
      const covered = tests.filter((x) => new RegExp(`from "[^"]*/${base.replace(/[.]/g, "\\.")}"|import\\("[^"]*/${base.replace(/[.]/g, "\\.")}"\\)`).test(read(x)));
      const ex = exportsOf(sf);
      const up = "../../";
      lines.push(`### [${path.basename(f)}](${up}${f})`, "");
      const head = headerOf(sf);
      if (head) lines.push(short(head, 700), "");
      const facts = [`${t.split("\n").length - 1} lines`];
      const tb = tables ? usesOf(t) : [];
      if (tb.length) facts.push(`tables: ${tb.map((x) => `\`${x}\``).join(", ")}`);
      facts.push(covered.length ? `tests: ${covered.map((x) => `[${path.basename(x)}](${up}${x})`).join(", ")}` : "no unit test of its own");
      lines.push(`*${facts.join(" · ")}*`, "");
      const main = ex.filter((e) => e.kind !== "type" && (e.doc !== head || !head));
      const same = ex.filter((e) => e.kind !== "type" && e.doc === head && head);
      for (const e of [...same.map((e) => ({ ...e, doc: "" })), ...main]) lines.push(`- \`${e.name}\`${e.kind === "class" ? " (class)" : ""}${e.doc ? `: ${short(e.doc, 260)}` : ""}`);
      const types = ex.filter((e) => e.kind === "type");
      if (types.length) lines.push(`- Types: ${types.map((e) => `\`${e.name}\``).join(", ")}`);
      lines.push("");
    }
  }
  emit(out, lines.join("\n"));
  return n;
}

reference({
  pkg: "server",
  strip: "server/src/",
  out: "docs/backend/module-reference.md",
  title: "Backend module reference",
  tables: true,
  intro: "Every source file of the server package, with its purpose, exports, database tables and tests. For how the modules work together read [the backend guide](README.md).",
  dirs: {
    "(root)": "Process entry points and the pieces every process shares: configuration, database, audit, validation, notifications.",
    account: "Personal mailboxes connected with OAuth, used to send change emails as the engineer.",
    activity: "The hash-chained activity log and Change history (summary, sharing, evidence preview).",
    admin: "Users, roles and the audit log.",
    assurance: "The core: baselines, checks, problems, situations, playbooks, telemetry views, reports, change requests.",
    auth: "Sign-in, sessions, the global guard, roles and customer scope.",
    aws: "AWS discovery, security, cost, topology and investigations (read-only).",
    "aws/collectors": "One read-only collector per AWS service family.",
    cloud: "The provider and account selector.",
    connectors: "HTTP and the Splunk client: every search OpsX runs by itself.",
    execution: "Servers, remote channels (SSH, SSM), allowed commands, HTTP integrations.",
    onboarding: "Add connection: one command that connects an AWS account or a server.",
    operations: "The operations engine: the only code that changes infrastructure.",
    recovery: "Recovery & Portability: discovery, backups to S3 with Restic, schedules, verification, upkeep.",
    "search-studio": "Search Studio: SPL library, parameters, macros, runs on many Splunks.",
    security: "Secret encryption, password hashing and proof signatures.",
    "server-files": "The read-only file explorer for any registered server.",
    setup: "Customers and technical connections, with the Connection Doctor.",
    siem: "The SIEM adapter registry.",
    "splunk-config": "Splunk configuration: files, effective settings, controlled changes, evidence.",
    workflows: "Workflow Studio: graph, engine, expressions, approvals.",
    "workflows/nodes": "One file per family of workflow nodes.",
  },
});
reference({
  pkg: "web",
  strip: "web/src/",
  out: "docs/frontend/component-reference.md",
  title: "Frontend component reference",
  tables: false,
  intro: "Every source file of the web package. For structure, state and design read [the frontend guide](README.md); for addresses read [the route reference](route-reference.md).",
  dirs: {
    "(root)": "Entry point, API client, session, customer and time scope, and helpers shared by every page.",
    app: "The application shell, navigation registry, and the shared components of the design system.",
    "app/aws": "Parts of the AWS workspace.",
    "app/pages": "One file per page or workspace.",
    "app/recovery": "Views of the Recovery & Portability workspace.",
    "app/report": "The report system: reading a page into a document, paging, figures, export.",
    "components/ui": "Base components (shadcn/ui on Radix), limited to what is used.",
    console: "First-generation components still embedded by pages: charts, tables, cards.",
    lib: "Small libraries: class names, recovery-key generation.",
    pages: "First-generation views that pages in `app/pages` embed (operations, change forms, workflow editor, AWS map).",
    topology: "Diagram model, layout (ELK) and canvas.",
  },
});
