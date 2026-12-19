import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Two projects: "unit" needs nothing; "integration" needs a throwaway PostgreSQL (scripts/integration.sh).
// Workspace packages resolve to their TypeScript sources, so tests never depend on a previous build.
const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const alias = [
  { find: /^@opsx\/crypto$/, replacement: src("./packages/crypto/src/index.ts") },
  { find: /^@opsx\/contracts$/, replacement: src("./packages/contracts/src/index.ts") },
  { find: /^@opsx\/db$/, replacement: src("./packages/db/src/index.ts") },
  { find: /^@opsx\/db\/test$/, replacement: src("./packages/db/src/test-db.ts") },
  { find: /^@opsx\/aws$/, replacement: src("./packages/aws/src/index.ts") },
  { find: /^@opsx\/operations$/, replacement: src("./packages/operations/src/index.ts") },
  { find: /^@opsx\/backup$/, replacement: src("./packages/backup/src/index.ts") },
  { find: /^@opsx\/splunk$/, replacement: src("./packages/splunk/src/index.ts") },
  { find: /^@opsx\/assurance$/, replacement: src("./packages/assurance/src/index.ts") },
];

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "apps/{api,worker}/src/**/*.test.ts"],
          exclude: ["**/*.int.test.ts", "**/node_modules/**"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          include: ["packages/*/src/**/*.int.test.ts", "apps/{api,worker}/src/**/*.int.test.ts"],
          fileParallelism: false,
          // MFA tests wait for a fresh 30-second TOTP step (replay protection).
          testTimeout: 90_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
