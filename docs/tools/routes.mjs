// Generates docs/frontend/route-reference.md from web/src/main.tsx (routes) and web/src/app/nav.ts (the registry).
//   node docs/tools/routes.mjs [--check]
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import { cell, emit, headerOf, read, ROOT, short, ts } from "./lib.mjs";

// The registry is plain data; run it with the icons replaced by nothing.
const js = ts.transpileModule(read("web/src/app/nav.ts").replace(/import \{[\s\S]*?\} from "lucide-react";/, (m) => [...m.matchAll(/^\s+(\w+),$/gm)].map((x) => `const ${x[1]} = null;`).join("\n")), { compilerOptions: { module: 99, target: 9 } }).outputText;
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "opsx-nav-")), "nav.mjs");
fs.writeFileSync(tmp, js);
const nav = await import(pathToFileURL(tmp).href);
fs.rmSync(path.dirname(tmp), { recursive: true });

const src = read("web/src/main.tsx");
const sf = ts.createSourceFile("main.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const from = new Map();
for (const st of sf.statements) if (ts.isImportDeclaration(st) && st.importClause?.namedBindings) for (const e of st.importClause.namedBindings.elements ?? []) from.set(e.name.text, st.moduleSpecifier.text);
const routes = [];
const visit = (n) => {
  if (ts.isJsxSelfClosingElement(n) && n.tagName.getText(sf) === "Route") {
    const at = Object.fromEntries(n.attributes.properties.map((p) => [p.name.getText(sf), p.initializer]));
    const p = at.path && ts.isStringLiteral(at.path) ? at.path.text : null;
    if (p && at.element) {
      const t = at.element.getText(sf);
      const names = [...t.matchAll(/<(\w+)/g)].map((m) => m[1]);
      const page = names.find((x) => !["ForCustomer", "Navigate", "Redirect"].includes(x)) ?? names[0] ?? "(nothing: the sign-in gate moves on)";
      const around = src.slice(Math.max(0, n.pos - 60), n.getStart(sf));
      routes.push({ p, page, goes: /<ForCustomer section="([^"]*)"(?: mode="([^"]*)")?/.exec(t), who: /admin && $/.test(around) ? "admin" : /lead && $/.test(around) ? "SOC lead, admin" : "" });
    }
  }
  n.forEachChild(visit);
};
visit(sf);
const file = (c) => {
  const m = from.get(c);
  return m?.startsWith(".") ? `web/src/${m.slice(2)}.tsx` : null;
};
const L = [
  "# Route reference", "",
  "> Generated from `web/src/main.tsx` and `web/src/app/nav.ts` with `node docs/tools/routes.mjs`. Don't edit by hand.", "",
  "How the addresses are organised and why: [navigation.md](navigation.md).", "",
  "## Sidebar", "", "| Group | Entry | Address | Views | Question it answers | Who |", "|---|---|---|---|---|---|",
];
for (const w of nav.WORKSPACES) for (const i of w.items) if (!i.hidden) L.push(`| ${w.group ?? w.label} | ${i.navLabel ?? i.label} | \`${i.to}\` | ${cell((i.views ?? []).map((v) => `${v.label} \`${v.to}\``).join(" · ") || (w.tabRow ? w.tabRow.map((t) => w.items.find((x) => x.to === t)?.label).join(" · ") : ""))} | ${w.question} | ${i.roles ? i.roles.join(", ") : "everyone"} |`);
L.push("", "## Pages without a sidebar entry", "", "Reached from where they belong, and found by search (Ctrl+K) where marked.", "", "| Page | Address | Views | In search |", "|---|---|---|---|");
for (const w of nav.WORKSPACES) for (const i of w.items) if (i.hidden) L.push(`| ${i.label} | \`${i.to}\` | ${(i.views ?? []).map((v) => `${v.label} \`${v.to}\``).join(" · ")} | ${i.searchable ? "yes" : "no"} |`);
L.push("", "## Every address", "", "| Address | Page component | With a customer chosen | Who |", "|---|---|---|---|");
for (const r of routes) {
  const f = file(r.page);
  L.push(`| \`${r.p}\` | ${f ? `[${r.page}](../../${f})` : `\`${r.page}\``} | ${r.goes ? `opens the customer's ${r.goes[1] || "overview"}${r.goes[2] ? ` · ${r.goes[2]}` : ""}` : ""} | ${r.who} |`);
}
L.push("", "## Old addresses", "", "They forward, and keep their query string.", "", "| From | To |", "|---|---|", ...nav.REDIRECTS.map(([a, b]) => `| \`${a}\` | \`${b}\` |`));
const pages = [...new Set(routes.map((r) => file(r.page)).filter(Boolean))].sort();
L.push("", "## What each page file is for", "", "| File | Purpose |", "|---|---|");
for (const f of pages) L.push(`| [${path.basename(f)}](../../${f}) | ${cell(short(headerOf(ts.createSourceFile(f, fs.readFileSync(path.join(ROOT, f), "utf8"), 9, true, ts.ScriptKind.TSX)), 420)) || "—"} |`);
emit("docs/frontend/route-reference.md", L.join("\n"));
console.log(`${routes.length} routes, ${nav.REDIRECTS.length} redirects`);
