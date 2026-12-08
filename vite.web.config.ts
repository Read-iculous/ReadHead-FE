import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";

/**
 * Web Management Portal build (FE-01 scaffold, Spec v2 §A; FE-24 hardening).
 * Single SPA entry: `/` is the homepage (= Help Center per Spec v2), plus
 * /register, /login, /forgot-password, the 7 personal sub-pages and Admin.
 * Route contents are FE-38's job — this config only guarantees the pipeline.
 * `ANALYZE=1 npm run build:web` emits `stats/treemap-web.html`.
 */
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(process.env.ANALYZE && mode === "production"
      ? [
          visualizer({
            filename: "stats/treemap-web.html",
            template: "treemap",
            gzipSize: true,
            brotliSize: true,
          }),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@web": fileURLToPath(new URL("./src/web", import.meta.url)),
    },
  },
  build: {
    outDir: "dist-web",
    emptyOutDir: true,
    sourcemap: false,
    // FE-24 (parity with vite.config.ts): oxc `dropConsole`/`dropDebugger` in
    // production; vendor chunking keeps the react runtime and the markdown
    // stack separate from the app graph and silences the 500 kB warning.
    rolldownOptions:
      mode === "production"
        ? {
            output: {
              minify: { compress: { dropConsole: true, dropDebugger: true } },
              codeSplitting: {
                groups: [
                  {
                    name: "vendor-react",
                    test: /node_modules[\\/](react|react-dom|react-is|scheduler|use-sync-external-store)[\\/]/,
                  },
                  {
                    name: "vendor-markdown",
                    test: /node_modules[\\/](react-markdown|remark-|rehype-|unified|micromark|mdast|katex|unist|is-plain-obj|decode-named-character-reference|character-entities|vfile|hast|property-information|space-separated-tokens|comma-separated-tokens|trim-lines|ccount|escape-string-regexp|markdown-table|zwitch|longest-streak|html-url-attributes)/,
                  },
                  {
                    name: "vendor-charts",
                    test: /node_modules[\\/](recharts|d3-|victory-vendor|internmap|decimal.js|eventemitter3)[\\/]/,
                  },
                ],
              },
            },
          }
        : undefined,
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
  },
}));
