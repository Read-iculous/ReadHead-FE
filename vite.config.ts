import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.config";

export default defineConfig(({ isPreview }) => ({
  // CRXJS initializes/cleans extension output; preview must serve it intact.
  plugins: [react(), ...(isPreview ? [] : [crx({ manifest })])],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "dist-extension", emptyOutDir: true, sourcemap: false },
  server: { port: 5173, strictPort: true },
}));
