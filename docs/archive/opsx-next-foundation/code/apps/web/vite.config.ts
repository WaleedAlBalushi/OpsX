import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${src("./src")}/` },
      // Shared contracts compile from source (no CJS build in the browser bundle).
      { find: /^@opsx\/contracts$/, replacement: src("../../packages/contracts/src/index.ts") },
    ],
  },
  server: {
    port: 5281,
    // Default: an API started with `npm start -w apps/api`. Browser checks against the local compose stack use
    // OPSX_DEV_API=http://127.0.0.1:5280 (DEVELOPMENT_PIPELINE.md, stage 8). Local addresses only.
    proxy: { "/api": process.env.OPSX_DEV_API ?? "http://127.0.0.1:3200" },
  },
  build: { outDir: "dist", sourcemap: false },
});
