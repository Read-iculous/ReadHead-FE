import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.config.ts";

/**
 * Extension build (FE-01).
 * - CRXJS owns `dist-extension/`: it initializes and cleans the output dir.
 * - During `vite preview` the crx plugin must be skipped, otherwise it wipes the
 *   production extension output while serving (fix proven in the previous build).
 */
export default defineConfig(({ isPreview }) => ({
  plugins: [react(), ...(isPreview ? [] : [crx({ manifest })])],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@extension": fileURLToPath(new URL("./src/extension", import.meta.url)),
    },
  },
  build: {
    outDir: "dist-extension",
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
}));
