#!/usr/bin/env node
// Every npm workspace must be in the Dockerfile: its package.json before `npm ci` (so it is linked), and its built
// output in the runtime image. A missing one builds fine on a developer machine and fails only in `docker build`
// on the server (24 Nov 2026). Fast, no Docker needed.
import { readFileSync } from "node:fs";

const workspaces = JSON.parse(readFileSync("package.json", "utf8")).workspaces;
const dockerfile = readFileSync("Dockerfile", "utf8");
const missing = [];
for (const ws of workspaces) {
  if (!dockerfile.includes(`COPY ${ws}/package.json ${ws}/`))
    missing.push(`${ws}: package.json is not copied before npm ci`);
  if (!dockerfile.includes(`COPY --from=build /app/${ws}/dist ${ws}/dist`))
    missing.push(`${ws}: dist is not copied into the runtime image`);
}
if (missing.length) {
  console.error(`Dockerfile check: ${missing.length} problem(s)`);
  for (const m of missing) console.error(`  ${m}`);
  process.exit(1);
}
console.log(`Dockerfile check: all ${workspaces.length} workspaces are in the Dockerfile`);
