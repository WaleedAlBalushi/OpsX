// Generates docs/COVERAGE.md: for every capability, route, table, module, page, process, script and security mechanism,
// where its code, document, diagram and test are. The capability rows are written by hand below; the rest is counted from
// the repository, so a new route or table without a document shows up here and fails --check.
//   node docs/tools/coverage.mjs [--check]
import fs from "node:fs";
import path from "node:path";
import { emit, isTest, read, ROOT, tracked } from "./lib.mjs";

const S = "server/src/", W = "web/src/app/pages/", T = "unit", K = "smoke", A = "agent test", F = "flow test", P = "pages", L = "lab", N = "none";
const D = (area, rows) => ({ area, rows });
// [capability, code, document, diagram, tests, state or limit]
const CAPABILITIES = [
  D("Sign-in and people", [
    ["Sign-in, lock, sessions", `${S}auth/`, "security/README.md#2-signing-in", "security/sign-in", [T, K], "No second factor"],
    ["Roles and permissions", `${S}auth/guard.ts`, "security/README.md#3-roles", "security/authorization", [T, K], "Verified"],
    ["Customer isolation", `${S}auth/customer-scope.ts`, "security/README.md#4-customer-isolation", "security/customer-isolation", [T, K], "Fails closed; few routes declare a scope"],
    ["Users", `${S}admin/`, "security/README.md#3-roles", "security/authorization", [K], "Verified"],
    ["Audit: people, jobs, refusals, values", `${S}request-context.ts`, "security/audit.md", "security/audit-architecture", [T, F], "Verified; a server's shell isn't seen"],
    ["Changes made in Splunk itself", `${S}connectors/splunk-changes.ts`, "security/audit.md#4-changes-made-outside-opsx", "security/audit-architecture", [T], "Parser tested; not yet seen on a real Splunk"],
    ["Personal mailboxes", `${S}account/`, "integrations/email.md", "integrations/email", [N], "Real Gmail and Microsoft sign-in only by hand"],
  ]),
  D("Telemetry", [
    ["Discovery and proposals", `${S}assurance/discovery.ts`, "engineering/README.md#3-baselines-what-is-expected", "engineering/baseline-lifecycle", [T, K, L], "Verified"],
    ["Reporting checks, levels", `${S}assurance/checks.ts`, "engineering/README.md#4-telemetry-assurance", "engineering/source-failure-detection", [T, K, L], "Verified"],
    ["Host and log type pairs, matrix, history", `${S}assurance/baseline.ts`, "engineering/README.md#host-and-log-type-pairs", "engineering/telemetry-analysis", [T, P], "Verified on fixtures"],
    ["Missing log type investigation", `${S}assurance/pipeline.ts`, "engineering/README.md#when-a-log-type-goes-missing", "engineering/missing-log-investigation", [T], "Verified"],
    ["Volume and quality", `${S}connectors/blindspots.ts`, "engineering/README.md#volume-and-quality", "engineering/monitoring-lifecycle", [T, K], "Verified"],
    ["Blind spots", `${S}assurance/workspaces.controller.ts`, "engineering/README.md#blind-spots", "architecture/end-to-end-data-flow", [T, P], "Verified on fixtures"],
    ["Delivery check and proof", `${S}assurance/delivery.ts`, "engineering/README.md#5-delivery-checks", "engineering/delivery-check", [T, K], "Verified"],
    ["Ingestion, allowance, licence", `${S}assurance/customer-usage.ts`, "engineering/README.md#6-ingestion-and-licence", "engineering/ingestion-analysis", [T, K], "Verified"],
    ["Scheduled searches", `${S}assurance/cron.ts`, "engineering/README.md#7-scheduled-searches", "engineering/scheduled-search-monitoring", [T], "Runs, not detection quality"],
  ]),
  D("Problems", [
    ["Problems and their states", `${S}assurance/runner.ts`, "engineering/README.md#9-problems", "engineering/problem-lifecycle", [T, K], "Verified"],
    ["Situations, probable cause", `${S}assurance/situations.ts`, "engineering/README.md#grouping-and-probable-cause", "engineering/problem-correlation", [T, K], "Verified"],
    ["Automatic investigations", `${S}assurance/playbooks.ts`, "engineering/README.md#automatic-investigations", "engineering/investigation", [T, K], "Verified"],
    ["Verified recovery, blind time", `${S}assurance/kpis.controller.ts`, "engineering/README.md#recovery", "engineering/recovery-verification", [T, K], "Verified"],
    ["Seen before, confirmed causes", `${S}assurance/known.ts`, "engineering/README.md#grouping-and-probable-cause", "engineering/problem-correlation", [T], "Verified"],
    ["Impact and topology", `${S}assurance/topology-model.ts`, "engineering/README.md#impact", "architecture/resource-hierarchy", [T, K], "Verified"],
    ["Maintenance", `${S}assurance/situations.controller.ts`, "engineering/README.md#maintenance", "engineering/problem-correlation", [K], "Verified"],
    ["Notifications", `${S}notify.ts`, "integrations/email.md", "integrations/email", [T, K], "Verified against a test mail server only"],
  ]),
  D("Splunk", [
    ["Connection, doctor, pinning", `${S}connectors/splunk.ts`, "integrations/splunk.md#1-connection", "integrations/splunk", [T, K, L], "Verified"],
    ["Health, performance, forwarders", `${S}connectors/splunk-reads.ts`, "integrations/splunk.md#2-what-is-collected", "engineering/infrastructure-investigation", [T, L], "Verified"],
    ["Diagnostics of splunkd.log", `${S}assurance/splunkd-patterns.ts`, "engineering/README.md#8-splunk-diagnostics", "engineering/splunk-diagnostics", [T], "Verified"],
    ["Search Studio, library", `${S}search-studio/`, "integrations/splunk.md#4-search-studio", "integrations/splunk-search-execution", [T, K], "Partly verified in the lab"],
    ["Macros", `${S}search-studio/splunk-macro.ts`, "operations/search-studio.md", "automation/operation-lifecycle", [T], "Needs a separate token; not used in the lab"],
    ["Configuration files and effective settings", `${S}splunk-config/`, "integrations/splunk.md#5-configuration-and-files", "integrations/configuration-access", [T, A, L], "Verified"],
    ["Configuration changes", `${S}splunk-config/change.ts`, "operations/splunk-config.md", "integrations/configuration-access", [T, A], "Switched off; never run on a real server"],
    ["Service control", `${S}operations/splunk-control.ts`, "integrations/splunk.md#6-service-control", "automation/operation-execution", [T, A, L], "Accepted in the lab"],
  ]),
  D("Servers", [
    ["Register, reach, check access", `${S}execution/`, "integrations/ssh-and-ssm.md", "integrations/ssh-ssm-execution", [T, K, L], "Linux only"],
    ["File reader", `${S}server-files/`, "operations/server-files.md", "integrations/agent-communication", [T, A, L], "Verified"],
    ["Allowed commands", `${S}execution/commands.ts`, "integrations/ssh-and-ssm.md#4-allowed-commands", "integrations/ssh-ssm-execution", [T, K], "Verified"],
    ["HTTP API packages", `${S}execution/http-api.ts`, "integrations/http-apis.md", "automation/workflow-execution", [T, K], "Read-only"],
    ["Add connection", `${S}onboarding/`, "integrations/README.md#how-an-integration-is-added", "integrations/universal-connection", [T, A, L], "Verified"],
    ["Disconnect, manage", `${S}onboarding/disconnect.ts`, "operations/connect-environment.md#disconnect-environment", "integrations/universal-connection", [T, K], "Verified"],
  ]),
  D("AWS", [
    ["Accounts, discovery, coverage", `${S}aws/discovery.ts`, "integrations/aws.md#2-discovery", "integrations/aws-discovery", [T, K, L], "Verified"],
    ["Roles, trust, policy", `${S}aws/policy.ts`, "integrations/aws.md#3-sign-in-roles-and-trust", "integrations/aws-iam-trust", [T, L], "Verified"],
    ["AssumeRole, denial causes", `${S}aws/denial.ts`, "integrations/aws.md#3-sign-in-roles-and-trust", "integrations/aws-assume-role", [T], "Verified"],
    ["Security findings, exposure", `${S}aws/exposure.ts`, "engineering/README.md#11-aws-security-findings", "engineering/security-finding", [T, P], "Configured, never tested for reachability"],
    ["Cost, budgets, credits, allocation", `${S}aws/finance.ts`, "engineering/README.md#12-cloud-cost", "engineering/cost-analysis", [T, K], "Credits need an extra permission"],
    ["Changes and CloudTrail", `${S}aws/cloudtrail.ts`, "integrations/aws.md#2-discovery", "automation/change-recording", [T], "Verified"],
    ["Network map", `${S}aws/topology.ts`, "integrations/aws.md#6-the-map", "architecture/resource-hierarchy", [T, P], "Verified on fixtures"],
    ["Ownership", `${S}aws/tag-rules.ts`, "integrations/aws.md#5-whose-is-it", "architecture/resource-hierarchy", [T, K], "Verified"],
    ["AWS management enabled with one command", `${S}operations/manage.ts`, "operations/aws-control-center.md#set-up-admin-once-per-account", "integrations/aws-management", [T, F], "Against a stand-in for AWS; not yet in a real account"],
    ["Server status", `${S}execution/status.ts`, "engineering/README.md#10-servers-and-infrastructure", "engineering/server-status", [T, F], "Rules tested; SSM and SSH not yet on real servers"],
    ["Diagnostic commands", "deploy/diagnostics/opsx-diag", "operations/remote-commands.md", "integrations/agent-communication", [T, A], "Installed and tested in a container; not yet on a real server"],
    ["Operations on AWS", `${S}operations/catalog.ts`, "integrations/aws.md#8-operations", "automation/operation-execution", [T, K, L], "Routine tier used in the lab; others tested with a fake AWS"],
    ["Start, stop, reboot beside an instance", "web/src/app/aws/instance-power.tsx", "automation/operations.md#what-a-page-offers", "automation/instance-power", [T, K, F, P], "Tested against a stand-in for AWS; once by hand on a real instance before release 3"],
    ["Templates, clone plans", `${S}operations/templates.ts`, "automation/operations.md#8-templates-and-clone-plans", "automation/operation-lifecycle", [T, K], "Not deployed from a real environment"],
  ]),
  D("Automation and change", [
    ["Policy, approvals, override", `${S}operations/policy.ts`, "automation/operations.md#3-who-may-and-who-must-approve", "security/operational-safeguards", [T, K], "Verified"],
    ["Workflow Studio", `${S}workflows/`, "automation/workflow-studio.md", "automation/workflow-execution", [T, K], "Started by hand only"],
    ["Change requests and verification", `${S}assurance/change-verify.ts`, "automation/change-management.md", "automation/change-request-lifecycle", [T, K], "Verified"],
    ["Change recording and history", `${S}change-recorder.ts`, "automation/change-tracking.md", "automation/change-recording", [T, K], "Verified"],
    ["Send to manager", `${S}activity/change-history.controller.ts`, "automation/change-tracking.md#3-sending-it-to-a-manager", "automation/send-to-manager", [K, P], "Verified"],
    ["Reports and exports", `${S}assurance/report-clean.ts`, "operations/reports.md", "automation/customer-reporting", [T, K, P], "Verified"],
    ["Signatures", `${S}security/proof-signing.ts`, "security/README.md#8-audit-and-evidence", "security/evidence-signature", [T, K], "Verified with OpenSSL"],
  ]),
  D("Recovery", [
    ["Server discovery, signatures", `${S}recovery/discovery.ts`, "recovery/README.md#2-discovery", "integrations/server-discovery", [T, A, F], "Verified"],
    ["Backup jobs to S3", `${S}recovery/jobs.ts`, "recovery/README.md#3-a-backup-step-by-step", "recovery/backup-execution", [T, A, F, L], "Verified"],
    ["Restic repositories", `${S}recovery/backup.ts`, "recovery/README.md#4-restic-and-s3", "recovery/restic-s3", [T, A, F], "Verified"],
    ["Schedules, retention", `${S}recovery/policies.ts`, "recovery/README.md#5-schedules-and-retention", "recovery/scheduling-retention", [T, F], "Verified"],
    ["Recovery keys, escrow", "web/src/lib/agekey.ts", "recovery/README.md#6-encryption-and-recovery-keys", "recovery/recovery-keys", [T, F], "Verified"],
    ["Verification, upkeep", `${S}recovery/storage-test.ts`, "recovery/README.md#7-verification", "recovery/repository-verification", [T, F], "Verified"],
    ["Recovery without OpsX", "deploy/recovery/", "recovery/independent-recovery.md", "recovery/independent-recovery", [F], "Single applications, not a whole environment"],
    ["OpsX's own backup", `${S}recovery/self.ts`, "recovery/independent-recovery.md#4-rebuild-opsx-itself", "recovery/rebuild-opsx", [F], "Backup verified; a full rebuild was done by hand only"],
    ["Portability", `${S}recovery/manifest.ts`, "recovery/README.md#9-portability", "recovery/portability", [T], "A complete move isn't tested"],
  ]),
  D("Platform", [
    ["Installation, update, rollback", "cli/opsxctl", "deployment/README.md", "deployment/install", [K], "Verified from a fresh clone"],
    ["Worker and its jobs", `${S}worker.ts`, "backend/README.md#3-the-worker", "backend/worker-cycle", [K], "Verified"],
    ["Platform health", `${S}platform.controller.ts`, "operations/README.md#when-something-is-wrong", "backend/processes", [K], "Verified"],
    ["Navigation", "web/src/app/nav.ts", "frontend/navigation.md", "frontend/navigation-map", [T, P], "Verified"],
    ["Design system, selected look, motion", "web/src/app/motion.ts", "frontend/design-language.md", "frontend/responsive", [P], "Verified at 1440, 820 and 390 px"],
    ["Logo and favicon", "web/src/app/brand.tsx", "frontend/design-language.md#the-logo", "frontend/structure", [P], "Verified"],
    ["Lab scenarios", `${S}assurance/lab.ts`, "testing/README.md#4-lab-scenarios", "testing/test-layers", [T, K], "Failures are caused by hand"],
  ]),
];

const problems = [];
const must = (f, what) => fs.existsSync(path.join(ROOT, f)) || problems.push(`${what}: ${f} doesn't exist`);
const out = ["# Documentation coverage", "", "> Generated by `node docs/tools/coverage.mjs`. The capability table is maintained in that script; everything else is counted from the repository.", "", "What is documented, drawn and tested, and where. A gap fails the documentation check.", ""];
const api = read("docs/api/reference.md"), db = read("docs/database/schema-reference.md"), mod = read("docs/backend/module-reference.md"), comp = read("docs/frontend/component-reference.md"), routes = read("docs/frontend/route-reference.md");
const nCap = CAPABILITIES.reduce((n, a) => n + a.rows.length, 0);
const routeRows = [...api.matchAll(/^### ((?:GET|POST|PUT|PATCH|DELETE) \S+)\n\n(- \*\*Handler)?/gm)];
const tables = [...db.matchAll(/^### (\w+)\n\n(.*)$/gm)].filter((m) => /^[a-z]/.test(m[1]));
const srv = tracked("'server/src/*.ts'").filter((f) => !isTest(f)), web = tracked("'web/src/*.ts' 'web/src/*.tsx'").filter((f) => !isTest(f) && !f.endsWith(".d.ts"));
const svgs = tracked("'docs/diagrams/*.mmd'");
const scripts = ["cli/opsxctl", ...tracked("deploy").filter((f) => /\.(sh|py)$/.test(f) || /\/opsx-[a-z-]+$/.test(f))];
const scriptDoc = (f) => [`${path.dirname(f)}/README.md`, "deploy/README.md", "docs/testing/README.md"].find((d) => fs.existsSync(path.join(ROOT, d)) && read(d).includes(path.basename(f)));
const controllers = [...new Set([...api.matchAll(/`(\w+Controller)\./g)].map((m) => m[1]))];
const doc = (name, all, done, where) => `| ${name} | ${all} | ${done} | ${all === done ? "100%" : `**${Math.floor((done / all) * 100)}%**`} | ${where} |`;
const described = routeRows.filter((m) => !m[2]).length, tabled = tables.filter((t) => !/_No description/.test(t[2])).length;
const srvDone = srv.filter((f) => mod.includes(`../../${f})`)).length, webDone = web.filter((f) => comp.includes(`../../${f})`)).length;
const scrDone = scripts.filter(scriptDoc).length;
out.push("## Summary", "", "| What | Exists | Documented | Coverage | Where |", "|---|---|---|---|---|",
  doc("Capabilities", nCap, nCap, "the tables below"),
  doc("API routes", routeRows.length, described, "[api/reference.md](api/reference.md)"),
  doc("Tables and views", tables.length, tabled, "[database/schema-reference.md](database/schema-reference.md)"),
  doc("Backend source files", srv.length, srvDone, "[backend/module-reference.md](backend/module-reference.md)"),
  doc("Frontend source files", web.length, webDone, "[frontend/component-reference.md](frontend/component-reference.md)"),
  doc("Page addresses", [...read("web/src/main.tsx").matchAll(/<Route\s+(?:key=\S+ )?path="/g)].length, [...routes.split("## Every address")[1].split("## Old")[0].matchAll(/^\| `/gm)].length, "[frontend/route-reference.md](frontend/route-reference.md)"),
  doc("Operational scripts and programs", scripts.length, scrDone, "the README of each folder"),
  doc("Diagrams in use", svgs.length, svgs.filter((f) => fs.existsSync(path.join(ROOT, f.replace(".mmd", ".svg")))).length, "[diagrams/README.md](diagrams/README.md)"),
  "", `Tests that cover files directly: ${[...mod.matchAll(/· tests: /g)].length} of ${srv.length} backend files have a unit test of their own; controllers and processes are covered by the smoke test instead.`);
if (described < routeRows.length) problems.push(`${routeRows.length - described} API routes have no description`);
if (tabled < tables.length) problems.push(`tables without a description: ${tables.filter((t) => /_No description/.test(t[2])).map((t) => t[1]).join(", ")}`);
for (const f of scripts) if (!scriptDoc(f)) problems.push(`${f} is in no README`);
out.push("", "## Capabilities", "", "Tests: **unit** vitest · **smoke** whole installation over the API · **agent test** the program itself · **flow test** backups end to end · **pages** compared in a browser · **lab** real Splunk and AWS, by hand.");
const heads = new Map();
for (const a of CAPABILITIES) {
  out.push("", `### ${a.area}`, "", "| Capability | Code | Document | Diagram | Tests | State, limits |", "|---|---|---|---|---|---|");
  for (const [cap, code, d, dia, tests, state] of a.rows) {
    must(code, cap);
    must(`docs/${d.split("#")[0]}`, cap);
    must(`docs/diagrams/${dia}.mmd`, cap);
    out.push(`| ${cap} | [${code.replace(/^server\/src\/|^web\/src\//, "").replace(/\/$/, "/")}](../${code}) | [${d.split("#")[0].replace("/README.md", "")}](${d}) | [${dia.split("/")[1]}](diagrams/${dia}.svg) | ${tests.join(", ")} | ${state} |`);
  }
}
out.push("", "## Security mechanisms", "", "| Mechanism | Code | Document | Test |", "|---|---|---|---|");
for (const [m, code, t] of [["Deny by default, roles", `${S}auth/guard.ts`, "smoke"], ["CSRF header", `${S}auth/guard.ts`, "smoke"], ["Lock and dummy hash", `${S}auth/credentials.ts`, "unit, smoke"], ["Sealed secrets", `${S}security/secretbox.ts`, "unit, smoke"], ["Certificate and host key pinning", `${S}connectors/http.ts`, "unit"], ["Separation of duties in the database", "server/migrations/202612061000_operations.sql", "smoke"], ["Admin Override rules", `${S}operations/override.ts`, "unit, smoke"], ["No shell, refused characters", `${S}execution/commands.ts`, "unit, smoke"], ["Address checks for HTTP (SSRF)", `${S}execution/http-api.ts`, "unit, smoke"], ["Code sandbox", `${S}workflows/code.ts`, "unit"], ["Search allow-list", `${S}workflows/spl.ts`, "unit, smoke"], ["Append-only logs, hash chain", `${S}activity/ingest.ts`, "unit, smoke"], ["Signatures", `${S}security/proof-signing.ts`, "unit"], ["Customer copy cleaning", `${S}assurance/report-clean.ts`, "unit, smoke"], ["Signed connection command", "deploy/connect/connect.py", "unit, agent test"], ["Backup sessions without delete", `${S}recovery/s3.ts`, "unit, flow test"]]) {
  must(code, m);
  out.push(`| ${m} | [${path.basename(code)}](../${code}) | [security](security/README.md) | ${t} |`);
}
out.push("", "## Processes", "", "| Process | Code | Document | Diagram |", "|---|---|---|---|");
for (const [p, f] of [["api", "main.ts"], ["worker", "worker.ts"], ["workflow-runner", "workflow-runner.ts"], ["aws-collector", "aws-collector.ts"], ["operator", "operator.ts"], ["migrate", "migrate.ts"]]) out.push(`| ${p} | [${f}](../${S}${f}) | [backend](backend/README.md) | [processes](diagrams/backend/processes.svg) |`);
out.push("", "## Controllers", "", `${controllers.length} controllers, each with its routes in the [API reference](api/reference.md): ${controllers.sort().map((c) => `\`${c}\``).join(", ")}.`);
out.push("", "## Scripts and programs", "", "| File | Documented in |", "|---|---|", ...scripts.map((f) => `| [${f}](../${f}) | ${scriptDoc(f) ? `[${scriptDoc(f)}](../${scriptDoc(f)})` : "**nowhere**"} |`));
out.push("", "## Known gaps", "", "- The programs on servers (Bash, Python) are described in their README and by the comments in them; there is no generated reference for their functions.", "- What isn't tested is listed in [testing](testing/README.md#5-what-isnt-tested).", "- Response shapes in the API reference are what the TypeScript compiler infers. A field that comes straight from a JSON column appears without its inner structure.");
emit("docs/COVERAGE.md", out.join("\n"));
for (const p of problems) console.error(p);
console.log(`${nCap} capabilities, ${problems.length} gaps`);
if (problems.length) process.exitCode = 1;
