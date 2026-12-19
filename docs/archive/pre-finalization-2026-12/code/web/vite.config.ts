import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// OPSX_DEV_API points the dev server at another API (local addresses only), e.g. a read-only test proxy.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [{ find: /^@\//, replacement: `${fileURLToPath(new URL("./src", import.meta.url))}/` }],
  },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { "/api": { target: process.env.OPSX_DEV_API ?? "http://127.0.0.1:3100", changeOrigin: false } },
  },
});
