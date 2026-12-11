/**
 * Bug #14 (2026-12-11 real probe) production fix for the chat-surface page.
 *
 * CRXJS copies `web_accessible_resources` HTML pages VERBATIM (same defect
 * the FE-37 handoff page hit — see `patch-handoff.mjs`), so
 * `dist-extension/src/extension/chatsurface/index.html` shipped with a raw
 * `./main.tsx` module reference Chrome cannot execute → the in-page chat
 * bubble iframe rendered BLANK (`net::ERR_FILE_NOT_FOUND` on main.tsx) and
 * "Hỏi AI" from the selection menu was dead in production builds.
 * Runs right after `vite build` (wired into `npm run build`):
 *
 *   1. Bundle `src/extension/chatsurface/main.tsx` with esbuild into
 *      `dist-extension/src/extension/chatsurface/main.js` (same TSX source
 *      of truth as dev mode; CSS imports are stubbed — the page links the
 *      compiled stylesheets CRXJS already emits under assets/).
 *   2. Rewrite the dist page: `./main.tsx` → `./main.js` plus stylesheet
 *      links for the globals (Tailwind), vendor-markdown (KaTeX/Prism) and
 *      entry CSS — the chat surface renders the full SidePanelApp, quiz
 *      cards and markdown, so it needs all three.
 *
 * Fails the build loudly on any missing output — a silent blank chat
 * bubble is exactly the regression this guards against.
 */
import { build } from "esbuild";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const surfaceDir = path.join(root, "dist-extension", "src", "extension", "chatsurface");
const htmlPath = path.join(surfaceDir, "index.html");

/** Neutralize the CSS imports (globals.css directives + katex/prism themes):
 * the dist page links the already-compiled bundles instead (esbuild cannot
 * run the Tailwind directive pipeline). */
const stubCss = {
  name: "chatsurface-css-stub",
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
  entryPoints: [path.join(root, "src", "extension", "chatsurface", "main.tsx")],
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  outfile: path.join(surfaceDir, "main.js"),
  tsconfig: path.join(root, "tsconfig.json"),
  alias: { "@": path.join(root, "src") },
  plugins: [stubCss],
  // esbuild does not run Vite's `import.meta.env.*` replacement — without
  // these defines the module graph throws on the first `import.meta.env`
  // access and the page renders blank. Mirrors `patch-handoff.mjs`.
  define: {
    "import.meta.env.VITE_API_BASE_URL": '"http://localhost:8000"',
    "import.meta.env.VITE_AI_STREAM_ENDPOINT": '"/api/v1/ai/stream"',
    "import.meta.env.VITE_WEB_PORTAL_URL": '"http://localhost:5174"',
    "import.meta.env.VITE_ENABLE_ANALYTICS": '"false"',
  },
  logLevel: "warning",
});

const assetsDir = path.join(root, "dist-extension", "assets");
const assetNames = await readdir(assetsDir);
const styleSheets = ["globals-", "vendor-markdown-", "index-"].flatMap((prefix) =>
  assetNames.filter((f) => f.startsWith(prefix) && f.endsWith(".css")),
);
if (styleSheets.length < 3) {
  throw new Error(
    `patch-chatsurface: expected globals + vendor-markdown + index CSS in dist-extension/assets, found ${styleSheets.join(", ")}`,
  );
}

let html = await readFile(htmlPath, "utf8");
const rawScript = '<script type="module" src="./main.tsx"></script>';
const patchedMarker = '<script type="module" src="./main.js"></script>';
const stylesheetTags = styleSheets
  .map((css) => `    <link rel="stylesheet" href="../../../assets/${css}" />`)
  .join("\n");
if (html.includes(rawScript)) {
  html = html.replace(rawScript, `${stylesheetTags}\n    ${patchedMarker}`);
} else if (html.includes(patchedMarker)) {
  // Already patched (re-run over the same dist): refresh the stylesheet
  // links in case the hashed CSS names changed between builds.
  html = html.replace(/    <link rel="stylesheet" href="[^"]+" \/>\n/g, "");
  html = html.replace(patchedMarker, `${stylesheetTags}\n    ${patchedMarker}`);
} else {
  throw new Error("patch-chatsurface: dist page has neither ./main.tsx nor ./main.js reference");
}
await writeFile(htmlPath, html);
console.log(`patch-chatsurface: bundled main.js, linked ${styleSheets.join(", ")}`);
