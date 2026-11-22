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
    proxy: { "/api": "http://127.0.0.1:3200" },
  },
  build: { outDir: "dist", sourcemap: false },
});
