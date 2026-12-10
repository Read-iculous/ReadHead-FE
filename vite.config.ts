import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import { visualizer } from "rollup-plugin-visualizer";
import manifest from "./manifest.config.ts";

/**
 * Extension build (FE-01, FE-24 production hardening).
 * - CRXJS owns `dist-extension/`: it initializes and cleans the output dir.
 * - During `vite preview` the crx plugin must be skipped, otherwise it wipes the
 *   production extension output while serving (fix proven in the previous build).
 * - FE-24: production transforms drop `console.*` and `debugger` (esbuild `drop`
 *   — the Vite 8 default minifier; same AC as Terser's `pure_funcs`, zero extra
 *   dependency, faster). Dev/preview keeps logs for debugging. Code splitting is
 *   CRXJS-owned per entry (popup / side panel / service worker / content);
 *   `ANALYZE=1 npm run build` additionally emits `stats/treemap.html`.
 */
export default defineConfig(({ isPreview, mode }) => ({
  plugins: [
    react(),
    ...(isPreview ? [] : [crx({ manifest })]),
    ...(process.env.ANALYZE && !isPreview
      ? [
          visualizer({
            filename: "stats/treemap-extension.html",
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
      "@extension": fileURLToPath(new URL("./src/extension", import.meta.url)),
    },
  },
  // FE-24: strip debug logs + debugger statements from production output only.
  // Vite 8 minifies with the oxc engine (rolldown) — `dropConsole`/`dropDebugger`
  // are its equivalents of Terser's `pure_funcs`/`drop_debugger`. The markdown
  // rendering stack is split into its own vendor chunk so no single chunk trips
  // the 500 KB warning and side-panel start-up parallelizes its loads.
  build: {
    outDir: "dist-extension",
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions:
      mode === "production" && !isPreview
        ? {
            output: {
              minify: {
                compress: {
                  // RH_KEEP_CONSOLE=1 → debug build for real-stack E2E probes
                  // (production keeps the FE-24 strip).
                  dropConsole: !process.env.RH_KEEP_CONSOLE,
                  dropDebugger: true,
                },
              },
              codeSplitting: {
                groups: [
                  {
                    // React runtime first: react + react-dom internals shared
                    // by the side panel AND the in-page content-script UI.
                    // Keeping them out of vendor-markdown is what lets the
                    // content script skip the heavy markdown stack
                    // (KaTeX/Prism/remark) entirely on every host page load.
                    name: "vendor-react",
                    test: /node_modules[\\/](react|react-dom|react-is|scheduler|use-sync-external-store)[\\/]/,
                  },
                  {
                    // NOTE: prismjs is deliberately NOT in this group — its
                    // `components/*` language modules reference the `Prism`
                    // global that the core module sets, and regrouping them
                    // into a vendor chunk reorders module execution so the
                    // components run before the core (observed: sidepanel
                    // crashed with "Prism is not defined" in the real
                    // Chromium smoke). Prism stays in the app graph, where
                    // the import order in MarkdownViewer.tsx is preserved.
                    name: "vendor-markdown",
                    test: /node_modules[\\/](react-markdown|remark-|rehype-|unified|micromark|mdast|katex|unist|is-plain-obj|decode-named-character-reference|character-entities|vfile|hast|property-information|space-separated-tokens|comma-separated-tokens|trim-lines|ccount|escape-string-regexp|markdown-table|zwitch|longest-streak|html-url-attributes)/,
                  },
                ],
              },
            },
          }
        : undefined,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
}));
