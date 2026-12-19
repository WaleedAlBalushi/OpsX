#!/usr/bin/env node
// Secret scan for the development pipeline. Scans every tracked file and every untracked file that git does not
// ignore, so a secret is caught before its first commit. Prints file:line and the rule, never the matched value.
// A line that must contain a look-alike (a documented example, a test fixture) carries the marker
// `pipeline-allow-secret` with a reason on the same line. Exit 1 on any finding.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const RULES = [
  { id: "aws-access-key-id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "aws-secret-key", re: /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+]{40}\b/i },
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/ },
  { id: "jwt-or-splunk-token", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: "slack-webhook", re: /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/ },
  { id: "master-key-value", re: /OPSX_MASTER_KEYS\s*=\s*[A-Za-z0-9_-]+:[A-Za-z0-9+/]{40,}={0,2}/ },
  {
    id: "hardcoded-credential",
    re: /\b(?:password|passwd|secret|api[_-]?key|token)\b["']?\s*[:=]\s*["'][^"'\s${}<>]{12,}["']/i,
    skipTests: true,
  },
];
const ENV_FILE = /(^|\/)\.env(\.[^/]+)?$|(^|\/)[^/]+\.env$/;
const ENV_ALLOWED = /\.env\.example$/;
const SKIP =
  /(^|\/)(node_modules|dist|coverage|\.pipeline)\/|package-lock\.json$|\.(png|jpg|jpeg|gif|ico|woff2?|ttf|pdf|zip|gz|tgz)$/i;
const TEST_FILE = /\.(int\.)?test\.tsx?$|(^|\/)test-db\.ts$/;
const MAX_BYTES = 1_000_000;

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\0")
  .filter((f) => f && !SKIP.test(f));

const findings = [];
for (const file of files) {
  if (ENV_FILE.test(file) && !ENV_ALLOWED.test(file)) {
    findings.push(`${file}: env-file (an environment file must be gitignored, not tracked)`);
    continue;
  }
  let text;
  try {
    if (statSync(file).size > MAX_BYTES) continue;
    text = readFileSync(file, "utf8");
  } catch {
    continue; // deleted in the working tree
  }
  if (text.includes("\0")) continue; // binary
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (line.includes("pipeline-allow-secret")) return;
    for (const rule of RULES) {
      if (rule.skipTests && TEST_FILE.test(file)) continue;
      if (rule.re.test(line)) findings.push(`${file}:${i + 1}: ${rule.id}`);
    }
  });
}

if (findings.length) {
  console.error(`Secret scan: ${findings.length} finding(s) in ${files.length} files`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`Secret scan: 0 findings in ${files.length} files`);
