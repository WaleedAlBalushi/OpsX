// Generates docs/database/schema-reference.md and the entity diagrams from a database that the migrations built.
//   node docs/tools/database.mjs <postgres container> [--check]
// Use a throwaway stack (deploy/docker-compose.yml with its own project name): it only reads the catalog, never rows.
import { execFileSync } from "node:child_process";
import { cell, emit, isTest, plain, read, short, tracked } from "./lib.mjs";
import { AREAS, NOTES } from "./database-areas.mjs";

const container = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!container) throw new Error("give the Postgres container's name");
const q = (sql) => JSON.parse(execFileSync("docker", ["exec", container, "psql", "-U", "opsx", "-d", "opsx", "-tAc", `SELECT COALESCE(json_agg(x_row), '[]') FROM (${sql}) x_row`], { encoding: "utf8", maxBuffer: 1 << 26 }));

const rels = q("SELECT c.relname AS name, c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m') ORDER BY 1");
const cols = q("SELECT c.relname AS t, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS nn, pg_get_expr(d.adbin, d.adrelid) AS def, a.attnum AS n FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, 6");
const cons = q("SELECT c.relname AS t, k.conname AS name, k.contype AS type, pg_get_constraintdef(k.oid) AS def, f.relname AS ref, (SELECT array_agg(a.attname ORDER BY x.o) FROM unnest(k.conkey) WITH ORDINALITY x(n, o) JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.n) AS cols FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid LEFT JOIN pg_class f ON f.oid = k.confrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND k.contype IN ('p','f','u','c','x') ORDER BY 1, 3, 2");
const idx = q("SELECT tablename AS t, indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2");
const trg = q("SELECT c.relname AS t, g.tgname AS name, p.proname AS fn, pg_get_triggerdef(g.oid) AS def FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc p ON p.oid = g.tgfoid WHERE NOT g.tgisinternal ORDER BY 1, 2");
const fns = q("SELECT p.proname AS name, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e' WHERE n.nspname = 'public' AND d.objid IS NULL AND p.prokind = 'f' ORDER BY 1");
const enums = q("SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS values FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY 1 ORDER BY 1");
const views = Object.fromEntries(q("SELECT viewname AS name, definition AS def FROM pg_views WHERE schemaname = 'public'").map((v) => [v.name, v.def]));

const migs = tracked("server/migrations/*.sql").sort().map((f) => [f, read(f)]);
const born = {}, about = {}, touched = {};
for (const [f, t] of migs) {
  for (const m of t.matchAll(/((?:^[ \t]*--[^\n]*\n)*)^[ \t]*CREATE\s+(?:TABLE|(?:OR REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW)\s+(?:IF NOT EXISTS\s+)?"?(\w+)"?/gim)) {
    born[m[2]] ??= f;
    const c = plain(m[1].replace(/^[ \t]*-- ?/gm, "// "));
    if (c && !/^-*$/.test(c)) about[m[2]] ??= c;
  }
  for (const m of t.matchAll(/ALTER\s+TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?"?(\w+)"?/gi)) (touched[m[1]] ??= new Set()).add(f);
}
const src = tracked("'server/src/*.ts'").filter((f) => !isTest(f) && !/bundle\.ts$/.test(f)).map((f) => [f, read(f)]);
const users = (t) => {
  const w = [], r = [];
  for (const [f, s] of src) {
    if (new RegExp(`(?:INSERT INTO|UPDATE|DELETE FROM)\\s+"?${t}"?\\b`).test(s)) w.push(f);
    else if (new RegExp(`(?:FROM|JOIN)\\s+"?${t}"?\\b`).test(s)) r.push(f);
  }
  return { w, r };
};
const names = rels.map((r) => r.name);
const areaOf = (n) => AREAS.find((a) => a.match.test(n));
const missing = names.filter((n) => !areaOf(n));
if (missing.length) throw new Error(`no area for: ${missing.join(", ")} (docs/tools/database-areas.mjs)`);
const undescribed = names.filter((n) => !NOTES[n] && !about[n]);
if (undescribed.length) console.error("no description:", undescribed.join(", "));

const link = (f) => `[${f.split("/").slice(-1)[0]}](../../${f})`;
const L = [
  "# Database schema reference", "",
  "> Generated from a database built by the migrations, with `node docs/tools/database.mjs <container>`. Don't edit by hand: a table's purpose is the comment above its `CREATE TABLE`, or a note in `docs/tools/database-areas.mjs`.", "",
  `PostgreSQL 17 · ${rels.filter((r) => r.kind === "r").length} tables · ${rels.filter((r) => r.kind !== "r").length} views · ${cons.filter((c) => c.type === "f").length} foreign keys · ${migs.length} migrations. How data flows through them, retention and isolation: [the database guide](README.md).`, "",
  "## Contents", "", "| Area | Tables and views |", "|---|---|",
  ...AREAS.map((a) => `| [${a.title}](#${a.title.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-")}) | ${names.filter((n) => areaOf(n) === a).map((n) => `[\`${n}\`](#${n})`).join(", ")} |`),
];
for (const a of AREAS) {
  const mine = names.filter((n) => areaOf(n) === a);
  L.push("", `## ${a.title}`, "", a.text, "", `Entity diagram: [${a.id}.mmd](../diagrams/database/${a.id}.mmd) · [SVG](../diagrams/database/${a.id}.svg)`);
  for (const n of mine) {
    const kind = rels.find((r) => r.name === n).kind;
    const my = cons.filter((c) => c.t === n), pk = my.find((c) => c.type === "p")?.cols ?? [], fk = my.filter((c) => c.type === "f"), uq = my.filter((c) => c.type === "u");
    L.push("", `### ${n}`, "", (NOTES[n] ?? short(about[n] ?? "", 700)) || "_No description._", "");
    const u = users(n);
    const facts = [kind === "r" ? "table" : "view", born[n] && `created by ${link(born[n])}`, touched[n]?.size && `changed by ${[...touched[n]].filter((f) => f !== born[n]).map(link).join(", ")}`].filter((x) => x && !/changed by $/.test(x));
    L.push(`*${facts.join(" · ")}*`, "", "| Column | Type | Null | Default | Key |", "|---|---|---|---|---|");
    for (const c of cols.filter((x) => x.t === n)) {
      const f = fk.find((k) => k.cols.includes(c.name));
      const key = [pk.includes(c.name) && "PK", f && `→ [\`${f.ref}\`](#${f.ref})${/ON DELETE (CASCADE|SET NULL|RESTRICT)/.test(f.def) ? ` (on delete ${/ON DELETE (CASCADE|SET NULL|RESTRICT)/.exec(f.def)[1].toLowerCase()})` : ""}`, uq.some((k) => k.cols.includes(c.name)) && "unique"].filter(Boolean).join(", ");
      L.push(`| \`${c.name}\` | ${c.type.replace("timestamp with time zone", "timestamptz").replace("character varying", "varchar")} | ${c.nn ? "no" : kind === "r" ? "yes" : ""} | ${c.def ? `\`${cell(c.def).replace(/`/g, "")}\`` : ""} | ${key} |`);
    }
    const checks = my.filter((c) => c.type === "c" || c.type === "x" || (c.type === "u" && c.cols.length > 1));
    if (checks.length) L.push("", `**Rules:** ${checks.map((c) => `\`${cell(c.def).replace(/`/g, "").replace(/\s+/g, " ").slice(0, 260)}\``).join(" · ")}`);
    const ix = idx.filter((i) => i.t === n && !my.some((c) => c.name === i.name));
    if (ix.length) L.push("", `**Indexes:** ${ix.map((i) => `\`${i.name}\` ${cell(i.def.replace(/^.* USING \w+ /, "").replace(/^CREATE (UNIQUE )?INDEX .*? ON \S+ /, ""))}${/UNIQUE/.test(i.def) ? " (unique)" : ""}`).join(" · ")}`);
    const tg = trg.filter((x) => x.t === n);
    if (tg.length) L.push("", `**Triggers:** ${tg.map((x) => `\`${x.name}\` runs [\`${x.fn}()\`](#functions-and-triggers)`).join(" · ")}`);
    if (kind !== "r") L.push("", "```sql", views[n].trim(), "```");
    L.push("", `**Written by:** ${u.w.length ? u.w.map(link).join(", ") : "no module (only the migrations)"}${u.r.length ? ` · **read by:** ${u.r.map(link).join(", ")}` : ""}`);
  }
}
L.push("", "## Enumerations", "", "| Type | Values |", "|---|---|", ...enums.map((e) => `| \`${e.name}\` | ${e.values.map((v) => `\`${v}\``).join(", ")} |`));
L.push("", "## Functions and triggers", "", "Rules that must hold whatever the application does are in the database itself.", "");
for (const f of fns) L.push(`### ${f.name}()`, "", `Used by: ${trg.filter((t) => t.fn === f.name).map((t) => `\`${t.t}.${t.name}\``).join(", ") || "called directly"}`, "", "```sql", f.def.trim(), "```", "");
L.push("## Migrations", "", "Applied in name order by [migrate.ts](../../server/src/migrate.ts), each in its own transaction. An applied file is never edited or run again.", "", "| Migration | What it does |", "|---|---|");
for (const [f, t] of migs) {
  const head = plain((/^(?:\s*--[^\n]*\n)+/.exec(t)?.[0] ?? "").replace(/^\s*-- ?/gm, "// "));
  const made = [...t.matchAll(/CREATE\s+(?:TABLE|(?:OR REPLACE\s+)?VIEW)\s+(?:IF NOT EXISTS\s+)?"?(\w+)"?/gi)].map((m) => `\`${m[1]}\``);
  L.push(`| ${link(f)} | ${cell(short(head, 300)) || (made.length ? `Creates ${[...new Set(made)].join(", ")}` : "")} |`);
}
emit("docs/database/schema-reference.md", L.join("\n"));

// ---- one entity diagram per area: its tables with their keys, and the tables of other areas they point at ----
const T = (s) => s.replace("timestamp with time zone", "timestamptz").replace(/\[\]/g, "_array").replace(/[^\w]+/g, "_").replace(/_$/, "");
for (const a of AREAS) {
  const mine = names.filter((n) => areaOf(n) === a && rels.find((r) => r.name === n).kind === "r");
  const D = [`%% Generated by docs/tools/database.mjs from the live schema. ${a.title}.`, "erDiagram"];
  const seen = new Set();
  for (const k of cons.filter((c) => c.type === "f" && mine.includes(c.t))) {
    const id = `${k.ref}|${k.t}|${k.cols.join()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const nn = cols.find((c) => c.t === k.t && c.name === k.cols[0]).nn;
    const one = cons.some((c) => (c.type === "u" || c.type === "p") && c.t === k.t && c.cols.length === 1 && c.cols[0] === k.cols[0]);
    D.push(`  ${k.ref} ${nn ? "||" : "|o"}--${one ? "o|" : "o{"} ${k.t} : "${k.cols.join(", ")}"`);
  }
  for (const n of mine) {
    const pk = cons.find((c) => c.t === n && c.type === "p")?.cols ?? [], fk = new Set(cons.filter((c) => c.t === n && c.type === "f").flatMap((c) => c.cols));
    const keep = cols.filter((c) => c.t === n && (pk.includes(c.name) || fk.has(c.name) || a.show?.[n]?.includes(c.name) || /^(status|state|condition|kind|name|number|title|subject|key|type)$/.test(c.name))).slice(0, 12);
    D.push(`  ${n} {`, ...keep.map((c) => `    ${T(c.type)} ${c.name}${pk.includes(c.name) && fk.has(c.name) ? " PK, FK" : pk.includes(c.name) ? " PK" : fk.has(c.name) ? " FK" : ""}`), "  }");
  }
  emit(`docs/diagrams/database/${a.id}.mmd`, D.join("\n") + "\n");
}
