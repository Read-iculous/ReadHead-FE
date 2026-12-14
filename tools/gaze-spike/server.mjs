/**
 * GZ-001/002 demo server — serves tools/gaze-spike/ on http://localhost:5179
 * so getUserMedia works (camera requires a secure context; file:// never has
 * one). Dependency-light: uses the repo's esbuild (vite dep) to serve the TS
 * gaze lib as a browser ES module, so the demo ALWAYS runs the exact
 * parity-validated code (no drift copies).
 *
 * Extra routes:
 *   /model/gazemap_ensemble.onnx → tools/gaze-spike/models/… (109MB, gitignored)
 *   /vendor/ort/*                → node_modules/onnxruntime-web/dist/*
 *   /lib/gaze-normalize.mjs      → esbuild TS transform of lib/gaze-normalize.ts
 *   /parity/*                    → tools/gaze-spike/parity/* (self-test data)
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join, normalize, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(root, "..", "..");
const port = process.env.GAZE_DEMO_PORT !== undefined ? Number(process.env.GAZE_DEMO_PORT) : 5179;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".bin": "application/octet-stream",
};

let libJs = null;
function gazeLibJs() {
  if (!libJs) {
    const ts = readFileSync(join(root, "lib", "gaze-normalize.ts"), "utf-8");
    libJs = transformSync(ts, { loader: "ts", format: "esm", target: "es2022" }).code;
  }
  return libJs;
}

const server = createServer(async (req, res) => {
  const url = (req.url === "/" ? "/index.html" : req.url.split("?")[0]);
  // normalize() yields backslashes on Windows — the route prefixes below use "/"
  const path = normalize(url).split("\\").join("/");
  try {
    if (path.includes("..")) throw new Error("traversal");
    let body;
    if (path === "/lib/gaze-normalize.mjs") {
      body = Buffer.from(gazeLibJs());
    } else if (path.startsWith("/vendor/ort/")) {
      body = await readFile(join(repoRoot, "node_modules", "onnxruntime-web", "dist", path.slice("/vendor/ort/".length)));
    } else if (path.startsWith("/model/")) {
      body = await readFile(join(root, "models", path.slice("/model/".length)));
    } else if (path.startsWith("/parity/")) {
      body = await readFile(join(root, "parity", path.slice("/parity/".length)));
    } else {
      body = await readFile(join(root, path));
    }
    res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => {
  console.log(`GZ-001/002 gaze demo: http://localhost:${server.address().port}  (Ctrl+C để dừng)`);
});
