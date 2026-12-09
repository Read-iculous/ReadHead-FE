/**
 * FE-37 production fix for the token-handoff fallback page.
 *
 * CRXJS copies `web_accessible_resources` HTML pages VERBATIM, so
 * `dist-extension/src/extension/handoff/index.html` shipped with a raw
 * `./main.ts` module reference Chrome cannot execute — the page the Web
 * Portal falls back to rendered BLANK (tokens never applied). Runs right
 * after `vite build`:
 *
 *   1. Bundle `src/extension/handoff/main.ts` with esbuild into
 *      `dist-extension/src/extension/handoff/main.js` (same TS source of
 *      truth as dev mode; the CSS import is stubbed — the page links the
 *      compiled Tailwind bundle CRXJS already emits under assets/).
 *   2. Rewrite the dist page: `./main.ts` → `./main.js` plus a stylesheet
 *      link to the hashed `assets/globals-*.css`.
 *
 * Fails the build loudly on any missing output — a silent blank fallback
 * page is exactly the regression this guards against.
 */
import { build } from "esbuild";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const handoffDir = path.join(root, "dist-extension", "src", "extension", "handoff");
const htmlPath = path.join(handoffDir, "index.html");

/** Neutralize the `@/shared/styles/globals.css` import: the dist page links
 * the already-compiled Tailwind bundle instead (esbuild cannot run the
 * Tailwind directive pipeline). */
const stubCss = {
  name: "handoff-css-stub",
  setup(builder) {
    builder.onResolve({ filter: /\.css$/ }, (args) => ({
      path: args.path,
      namespace: "css-stub",
    }));
    builder.onLoad({ filter: /.*/, namespace: "css-stub" }, () => ({
      contents: "",
      loader: "js",
    }));
  },
};

await build({
  entryPoints: [path.join(root, "src", "extension", "handoff", "main.ts")],
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  outfile: path.join(handoffDir, "main.js"),
  tsconfig: path.join(root, "tsconfig.json"),
  alias: { "@": path.join(root, "src") },
  plugins: [stubCss],
  // esbuild does not run Vite's `import.meta.env.*` replacement — without
  // these defines the module graph throws on the first `import.meta.env`
  // access and the page renders blank. Mirrors the production defaults in
  // `.env`/`environment-variables.md`.
  define: {
    "import.meta.env.VITE_API_BASE_URL": '"http://localhost:8000"',
    "import.meta.env.VITE_AI_STREAM_ENDPOINT": '"/api/v1/ai/stream"',
    "import.meta.env.VITE_WEB_PORTAL_URL": '"http://localhost:5174"',
    "import.meta.env.VITE_ENABLE_ANALYTICS": '"false"',
  },
  logLevel: "warning",
});

const assetsDir = path.join(root, "dist-extension", "assets");
const compiledCss = (await readdir(assetsDir)).find(
  (f) => f.startsWith("globals-") && f.endsWith(".css"),
);
if (!compiledCss) {
  throw new Error("patch-handoff: compiled globals-*.css not found in dist-extension/assets");
}

let html = await readFile(htmlPath, "utf8");
const rawScript = '<script type="module" src="./main.ts"></script>';
const patchedMarker = '<script type="module" src="./main.js"></script>';
const stylesheetTag = `    <link rel="stylesheet" href="../../../assets/${compiledCss}" />`;
if (html.includes(rawScript)) {
  html = html.replace(
    rawScript,
    `${stylesheetTag}\n    ${patchedMarker}`,
  );
} else if (html.includes(patchedMarker)) {
  // Already patched (re-run over the same dist): just refresh the stylesheet
  // link in case the hashed CSS name changed between builds.
  html = html.replace(
    /    <link rel="stylesheet" href="..\/..\/..?\/assets\/globals-[^"]+" \/>\n/,
    `${stylesheetTag}\n`,
  );
  if (!html.includes(stylesheetTag)) {
    html = html.replace(patchedMarker, `${stylesheetTag}\n    ${patchedMarker}`);
  }
} else {
  throw new Error("patch-handoff: dist handoff page has neither ./main.ts nor ./main.js reference");
}
await writeFile(htmlPath, html);
console.log(`patch-handoff: bundled main.js, linked ${compiledCss}`);
