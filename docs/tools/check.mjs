// Fails when the documentation is wrong in a way a script can see: broken links and anchors, links to files that are
// gone, paths in backticks that don't exist, diagrams out of date, generated references out of date.
//   node docs/tools/check.mjs           everything that needs no database
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { read, ROOT, tracked } from "./lib.mjs";

const problems = [];
// docs/archive/ holds byte-for-byte copies of earlier documents; only its README is checked.
const docs = tracked("'*.md'").filter((f) => !f.startsWith("deploy/recovery/README-RESTORE") && !f.startsWith("web/public/") && (!f.startsWith("docs/archive/") || f === "docs/archive/README.md"));
const slug = (h) => h.toLowerCase().replace(/<[^>]*>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, (c) => (c === "_" ? "_" : "")).replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "").trim().replace(/ /g, "-");
const anchors = new Map();
const anchorsOf = (f) => {
  if (anchors.has(f)) return anchors.get(f);
  const seen = new Map(), out = new Set();
  let code = false;
  for (const l of read(f).split("\n")) {
    if (/^```/.test(l)) code = !code;
    const h = !code && /^#{1,6}\s+(.*?)\s*#*$/.exec(l);
    if (!h) continue;
    const s = slug(h[1]), n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    out.add(n ? `${s}-${n}` : s);
  }
  anchors.set(f, out);
  return out;
};
let links = 0;
for (const f of docs) {
  const t = read(f).replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const refs = [...t.matchAll(/\]\(([^)\s]+)\)/g), ...t.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const r of refs) {
    if (/^(https?:|mailto:)/.test(r)) continue;
    links++;
    const [p, a] = r.split("#");
    const target = p ? path.normalize(path.join(path.dirname(f), decodeURIComponent(p))) : f;
    if (!fs.existsSync(path.join(ROOT, target))) problems.push(`${f}: ${r} doesn't exist`);
    else if (a && /^L\d+/.test(a)) {
      if (Number(a.slice(1)) > read(target).split("\n").length) problems.push(`${f}: ${r} is past the end of the file`);
    } else if (a && target.endsWith(".md") && !anchorsOf(target).has(a)) problems.push(`${f}: no heading for ${r}`);
  }
  // Paths written as code, such as `server/src/worker.ts`
  for (const m of read(f).replace(/```[\s\S]*?```/g, "").matchAll(/`((?:server|web|deploy|cli|docs|test)\/[\w./-]+\.(?:ts|tsx|css|mjs|sh|py|json|yaml|yml|sql|md))`/g))
    if (!f.startsWith("docs/decisions/") && !f.startsWith("docs/HISTORY") && !fs.existsSync(path.join(ROOT, m[1]))) problems.push(`${f}: \`${m[1]}\` doesn't exist`);
}
for (const [s, args] of [["api.mjs", ["--check"]], ["modules.mjs", ["--check"]], ["routes.mjs", ["--check"]], ["audit.mjs", ["--check"]], ["diagrams.mjs", ["--check"]], ["coverage.mjs", ["--check"]]]) {
  const r = spawnSync("node", [path.join(ROOT, "docs/tools", s), ...args], { cwd: ROOT, encoding: "utf8" });
  if (r.status) problems.push(`${s}: ${(r.stderr || r.stdout).trim().split("\n").slice(0, 8).join(" | ")}`);
}
for (const p of problems) console.error(p);
console.log(`${docs.length} documents, ${links} links, ${problems.length} problems`);
process.exitCode = problems.length ? 1 : 0;
