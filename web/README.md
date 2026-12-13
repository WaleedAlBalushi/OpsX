# Web app

React 19, TypeScript, Vite, Tailwind 4. Served by nginx, which also proxies `/api`.

```bash
npm ci
npm run dev             # with a running OpsX behind it, see vite.config.ts
npm run build           # type check, then dist/
npm test                # 132 tests of pure logic
scripts/clean-build.sh  # builds exactly as the Docker image does
```

| Folder | Holds |
|---|---|
| `src/app` | Shell, navigation registry, design system, pages, report system |
| `src/components/ui` | Base components |
| `src/pages`, `src/console` | First-generation parts that pages still embed. Don't add to them |
| `src/topology` | Maps |
| `public/aws-icons` | AWS's official icons, unchanged |
| `public/favicon.svg` | The X of the logo (`src/app/brand.tsx`) |
| `nginx.conf`, `security-headers.conf` | Server and content security policy |

Guide: [docs/frontend](../docs/frontend/README.md). Every file: [component reference](../docs/frontend/component-reference.md). Look: [design language](../docs/frontend/design-language.md).
