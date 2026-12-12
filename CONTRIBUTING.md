# Contributing

For people and coding agents. Read the [README](README.md), then [docs/CODE_MAP.md](docs/CODE_MAP.md): it says which files belong to your task.

## Ground rules

1. No data is never Healthy. A failed integration is never a customer outage.
2. No fake data in the product. Test data lives in `test/` and `server/test/`.
3. Every route has a role, every write an audit entry.
4. Anything that changes a customer's system is an operation, with preview, approval and read-back.
5. A secret is never logged, returned or committed.
6. The smallest change that solves it. Ask before adding a dependency.

## Work

1. Branch from `main`: `<area>-<short-name>`.
2. Change the code, its test and its document together.
3. Run the checks:

```bash
cd server && npx tsc --noEmit && npx vitest run
cd web && npm run build && npm test
node docs/tools/api.mjs && node docs/tools/modules.mjs && node docs/tools/routes.mjs && node docs/tools/diagrams.mjs
node docs/tools/check.mjs
bash deploy/smoke-test.sh          # before a merge
```

4. Look at the diff for secrets and generated files.
5. Open a pull request into `main`. Another person reviews. Never force-push `main`.
6. Delete the branch after the merge.

## Style

- TypeScript strict, no unused code (`tsc` fails on it).
- Decisions are pure functions without database or network, with a test at every limit.
- Comments say *why*. The comment above a file, an exported function, a route handler and a `CREATE TABLE` becomes the reference documentation.
- Texts for people: short sentences, plain words, say what to do.

## Documents

Hand-written guides explain; generated references list. Never edit a generated file. A diagram has one source, `docs/diagrams/<area>/<name>.mmd`; documents include it between markers. See [docs/tools](docs/tools/README.md).

## Migrations

Only add, never edit an applied one. Recipe: [database guide](docs/database/README.md#7-migrations).

## Releases

1. All checks green, smoke test included, from a fresh clone.
2. Version in both `package.json` files, compose default, `CHANGELOG.md`.
3. Tag `v<major>.<minor>.<patch>` on `main`.
