// Compiles src/ for the image, file by file and without type checking: about 250 MB of memory instead of 1 GB, so a small
// server can build it while OpsX runs. Types are checked by `npm run build`, which developers run before every commit.
// The result differs from tsc's only in design:paramtypes hints of plain objects, which OpsX doesn't use.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const { options, fileNames } = ts.parseJsonConfigFileContent(ts.readConfigFile("tsconfig.json", ts.sys.readFile).config, ts.sys, ".");
let problems = 0;
for (const f of fileNames) {
  const r = ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: options, fileName: f, reportDiagnostics: true });
  for (const d of r.diagnostics ?? []) {
    problems++;
    console.error(`${f}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
  }
  const to = path.join("dist", path.relative("src", f).replace(/\.ts$/, ".js"));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, r.outputText);
  fs.writeFileSync(`${to}.map`, r.sourceMapText);
}
console.log(`${fileNames.length} files compiled.`);
if (problems) process.exit(1);
