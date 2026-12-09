/**
 * FE-40 spike build — standalone IIFE bundle for the pretext feasibility
 * harness. Completely separate from the extension (vite.config.ts) and the
 * web portal (vite.web.config.ts) builds; output goes to dist-spike/
 * (gitignored). The large assetsInlineLimit inlines the OpenDyslexic woff2 as
 * a data URL so the harness can run on a blank page with zero network.
 */
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist-spike",
    lib: {
      entry: "src/spike/pretext/main.ts",
      formats: ["iife"],
      name: "ReadHeadPretextSpike",
      fileName: () => "pretext-spike.js",
    },
    assetsInlineLimit: 10 * 1024 * 1024,
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
  },
});
