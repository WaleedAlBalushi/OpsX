# Server

The API and all background processes: one TypeScript package, one image, five processes.

| Entry | Process |
|---|---|
| `src/main.ts` | API |
| `src/worker.ts` | Checks, situations, discovery, backups |
| `src/workflow-runner.ts` | Workflows |
| `src/aws-collector.ts` | AWS reads |
| `src/operator.ts` | Approved changes, new connections |
| `src/migrate.ts` | Migrations, then exits |

```bash
npm ci
npx tsc --noEmit        # strict, fails on unused code
npx vitest run          # 880 tests, no database or network needed
npm run build           # dist/
```

To run it, use the whole stack (`cli/opsxctl start`): the processes need PostgreSQL and the variables of `deploy/.env`.

- `migrations/`: only add. [Recipe](../docs/database/README.md#7-migrations)
- `src/**/**bundle.ts`, `src/onboarding/connect-release.ts`: generated from `deploy/`, never edited by hand
- `test/fixtures/`: Splunk answers and an AWS stand-in

Guide: [docs/backend](../docs/backend/README.md). Every file: [module reference](../docs/backend/module-reference.md).
