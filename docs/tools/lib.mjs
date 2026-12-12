// Shared by the documentation generators. They only read the repository; nothing here runs in the product.
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const ROOT = execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim();
// The server's TypeScript is used for both packages (it has the compiler API).
export const ts = createRequire(path.join(ROOT, "server/package.json"))("typescript");

export const tracked = (spec) =>
  execSync(`git ls-files --cached --others --exclude-standard -- ${spec}`, { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && fs.existsSync(path.join(ROOT, f)));
export const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
export const isTest = (f) => /\.test\.tsx?$/.test(f);

/** Writes a generated file, or with --check fails when it is out of date. */
let stale = 0;
export function emit(file, text) {
  const full = path.join(ROOT, file);
  const next = text.replace(/[ \t]+\n/g, "\n").replace(/\n+$/, "\n");
  if (process.argv.includes("--check")) {
    if (!fs.existsSync(full) || fs.readFileSync(full, "utf8") !== next) {
      stale++;
      console.error(`out of date: ${file}`);
    }
    return;
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, next);
  console.log(`wrote ${file} (${next.split("\n").length} lines)`);
}
process.on("exit", (code) => {
  if (stale && !code) process.exitCode = 1;
});

export const program = (pkg) => {
  const dir = path.join(ROOT, pkg);
  const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(dir, "tsconfig.json"), ts.sys.readFile).config, ts.sys, dir);
  return ts.createProgram(cfg.fileNames, { ...cfg.options, noEmit: true });
};

/** The text of a comment without its markers, as one paragraph. */
export const plain = (c) =>
  c
    .replace(/^\/\*\*?|\*\/$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(\/\/|\*)\s?/, "").trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/^[-–—\s]+|[-–—\s]+$/g, "")
    .trim();

/** The comments directly above a node (line comments that follow each other count as one). */
export function docOf(sf, node) {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  let at = node.getStart(sf);
  const parts = [];
  for (const r of [...ranges].reverse()) {
    if (/\n\s*\n/.test(sf.text.slice(r.end, at))) break;
    parts.unshift(sf.text.slice(r.pos, r.end));
    at = r.pos;
  }
  return plain(parts.join("\n"));
}

/** What a file says about itself: its first comment block. */
export function headerOf(sf) {
  const t = sf.text.replace(/^#!.*\n/, "");
  const take = (s) => {
    const out = [];
    for (const l of s.split("\n")) {
      if (/^\s*\/\//.test(l)) out.push(l);
      else break;
    }
    return plain(out.join("\n"));
  };
  if (/^\s*\/\*/.test(t)) return plain(t.slice(t.indexOf("/*"), t.indexOf("*/") + 2));
  if (/^\s*\/\//.test(t)) return take(t.trimStart());
  // After the imports: the first comment that stands at the top level before the first declaration.
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) continue;
    const rs = ts.getLeadingCommentRanges(sf.text, st.getFullStart()) ?? [];
    if (!rs.length) return "";
    let s = sf.text.slice(rs[0].pos, rs[0].end);
    for (let i = 1; i < rs.length; i++) {
      if (/\n\s*\n/.test(sf.text.slice(rs[i - 1].end, rs[i].pos))) break;
      s += "\n" + sf.text.slice(rs[i].pos, rs[i].end);
    }
    return plain(s);
  }
  return "";
}

/** At most `n` characters, cut at the end of a sentence where possible. */
export function short(s, n = 320) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(": "), cut.lastIndexOf("; "));
  return end > n * 0.45 ? cut.slice(0, end + 1).replace(/[:;]$/, ".") : cut.replace(/\s+\S*$/, "") + "…";
}
export const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ").replace(/</g, "&lt;");
export const anchor = (s) => s.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
