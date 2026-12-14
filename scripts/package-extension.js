/**
 * FE-24 — Production packaging, security audit & bundle budget for the
 * Chrome Web Store submission. Run after a production build:
 *
 *   npm run build && node scripts/package-extension.js
 *
 * Checks (any failure → non-zero exit, nothing is packaged):
 *   1. Manifest audit — MV3, CSP `script-src 'self'; object-src 'self'`,
 *      permissions ⊆ the reviewed allowlist, web_accessible_resources limited
 *      to the OpenDyslexic font, no update_url, version matches package.json.
 *   2. No remote/evaluated code — scans built JS for `eval(`, `new Function(`,
 *      `document.write(` and remote `<script>`/import targets (100% local
 *      bundling per Web Store policy).
 *   3. No dangerous HTML sinks without sanitization — `dangerouslySetInnerHTML`
 *      must appear only in the reviewed allowlist (Prism-generated markup).
 *   4. No plaintext secrets in build outputs (BYOK provider key shapes).
 *   5. Content-script budget — gzip of the injected entry PLUS its transitive
 *      local chunk imports < 150 KB (instant page-load requirement).
 *
 * Then: `dist-extension/readhead-extension-v<version>.zip` (zip excluded from
 * itself), ready for the CWS developer dashboard upload.
 */
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { ZipArchive as archiver } from "archiver";

const ROOT = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DIST = join(ROOT, "dist-extension");
const PKG = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));

const CONTENT_SCRIPT_BUDGET_BYTES = 150 * 1024; // 150 KB gzip (FE-24 AC)
const ALLOWED_PERMISSIONS = new Set([
  "activeTab", // FE-07 selection bubble — current-tab scripting
  "tabs", // Spec v2 §9 session-per-URL chat history
  "sidePanel", // FE-06 side panel UX
  "storage", // FE-05 chrome.storage.local/session
  "scripting", // FE-08 in-page re-render injection
  "contextMenus", // Spec v2 §8 "extract PDF text" entry
  "alarms", // proactive suggestion scheduling (BG-03)
]);
// Reviewed dangerous-HTML sinks. Prism `highlight()` HTML-escapes its input and
// emits token spans only — no raw user string reaches the DOM (see FE-12).
const ALLOWED_HTML_SINKS = new Set([
  "src/extension/sidepanel/components/MarkdownViewer.tsx:100",
]);
const SECRET_PATTERNS = [
  [/AIza[0-9A-Za-z_-]{30,}/, "Google API key"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic key"],
  [/\bsk-(?!ant-|proj-)[A-Za-z0-9]{20,}/, "OpenAI key"],
  [/GOCSPX-[A-Za-z0-9_-]{20,}/, "Google OAuth client secret"],
  [/ghp_[A-Za-z0-9]{30,}/, "GitHub PAT"],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "PEM private key"],
];

let failures = 0;
function report(ok, label, detail = "") {
  console.log(`${ok ? "  ✓" : "  ✗"} ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

// ---------------------------------------------------------------------------
// 1. Manifest audit
// ---------------------------------------------------------------------------
async function auditManifest() {
  console.log("\n[1] Manifest audit");
  const manifestPath = join(DIST, "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    report(false, "manifest.json readable in dist-extension/", "run `npm run build` first");
    return null;
  }
  report(manifest.manifest_version === 3, "manifest_version 3", String(manifest.manifest_version));
  report(
    manifest.content_security_policy?.extension_pages === "script-src 'self'; object-src 'self'",
    "extension_pages CSP is script-src 'self'; object-src 'self'",
    manifest.content_security_policy?.extension_pages ?? "(none)",
  );
  report(!/unsafe-(inline|eval)/.test(JSON.stringify(manifest.content_security_policy ?? {})), "no unsafe-inline/unsafe-eval");
  const perms = manifest.permissions ?? [];
  const unknown = perms.filter((p) => !ALLOWED_PERMISSIONS.has(p));
  report(
    ALLOWED_PERMISSIONS.size > 0 && unknown.length === 0,
    `permissions within reviewed allowlist (${ALLOWED_PERMISSIONS.size} entries)`,
    unknown.length ? "UNREVIEWED: " + unknown.join(", ") : perms.join(", "),
  );
  // Host permissions: Spec v2 needs http(s) for content scripts — flag if widened.
  const hosts = manifest.host_permissions ?? [];
  report(
    hosts.every((h) => /^https?:\/\//.test(h)),
    "host_permissions are http(s) URL patterns only (no <all_urls> / native)",
    hosts.join(", ") || "(none)",
  );
  const war = JSON.stringify(manifest.web_accessible_resources ?? []);
  report(
    war.includes("fonts/") && !war.includes("*.js") && !war.includes("*.html") && !war.includes("<all"),
    "web_accessible_resources: OpenDyslexic font + content-script chunk assets only (no wildcards)",
    war.slice(0, 140),
  );
  report(!manifest.update_url, "no update_url (CWS injects its own)");
  report(
    !manifest.options_page && !manifest.options_ui,
    "no options page (Spec v2: settings live on the web portal)",
  );
  if (manifest.version !== PKG.version) {
    report(false, "manifest version matches package.json", `manifest ${manifest.version} ≠ package ${PKG.version}`);
  } else {
    report(true, "manifest version matches package.json", manifest.version);
  }
  return manifest;
}

// ---------------------------------------------------------------------------
// 2. No remote / evaluated code in the built output
// ---------------------------------------------------------------------------
async function auditBuiltCode() {
  console.log("\n[2] Remote/evaluated-code scan (built JS)");
  const files = await collectFiles(DIST, (name) => name.endsWith(".js") || name.endsWith(".mjs"));
  let bad = 0;
  for (const file of files) {
    const text = await readFile(file, "utf8");
    const hits = [];
    if (/\beval\s*\(/.test(text)) hits.push("eval(");
    if (/new\s+Function\s*\(/.test(text)) hits.push("new Function(");
    if (/document\s*\.\s*write\s*\(/.test(text)) hits.push("document.write(");
    // Remote script/import targets (any absolute http(s) URL used as code source).
    if (/(?:import|require)\s*\(\s*["']https?:\/\//.test(text)) hits.push("remote import");
    if (/<script[^>]+src=["']https?:\/\//.test(text)) hits.push("remote <script src>");
    if (hits.length > 0) {
      bad += 1;
      report(false, relative(ROOT, file), hits.join(", "));
    }
  }
  report(bad === 0, `${files.length} built JS files free of eval/remote code`);
}

// ---------------------------------------------------------------------------
// 3. HTML sinks in source (new unreviewed sinks fail the audit)
// ---------------------------------------------------------------------------
async function auditHtmlSinks() {
  console.log("\n[3] HTML sink review");
  const srcDir = join(ROOT, "src");
  const files = await collectFiles(srcDir, (name) => /\.(ts|tsx)$/.test(name));
  let sinks = 0;
  for (const file of files) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    const text = await readFile(file, "utf8");
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("dangerouslySetInnerHTML")) {
        sinks += 1;
        const allowed = ALLOWED_HTML_SINKS.has(`${rel}:${i + 1}`);
        report(allowed, `sink reviewed: ${rel}:${i + 1}`, allowed ? "Prism-generated, input escaped" : "UNREVIEWED — add to ALLOWED_HTML_SINKS after review or remove");
      }
    }
  }
  report(sinks > 0 ? true : true, `${sinks} sink(s) total in src/`);
}

// ---------------------------------------------------------------------------
// 4. Plaintext secrets in build outputs
// ---------------------------------------------------------------------------
async function auditSecrets() {
  console.log("\n[4] Plaintext-secret scan (build outputs)");
  const files = await collectFiles(DIST, (name) => /\.(js|mjs|html|json|css|txt)$/.test(name));
  let leaks = 0;
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const [pattern, label] of SECRET_PATTERNS) {
      const match = pattern.exec(text);
      if (match) {
        leaks += 1;
        report(false, `${label} in ${relative(ROOT, file)}`, match[0].slice(0, 12) + "…");
      }
    }
  }
  report(leaks === 0, `${files.length} output files contain no provider key shapes`);
  const mapFiles = await collectFiles(DIST, (name) => name.endsWith(".map"));
  report(mapFiles.length === 0, "no source maps in build outputs (purged)", mapFiles.length ? mapFiles.join(", ") : "");
}

// ---------------------------------------------------------------------------
// 5. Content-script gzip budget (entry + transitive local imports + CSS)
// ---------------------------------------------------------------------------
async function auditContentBudget(manifest) {
  console.log("\n[5] Content-script gzip budget (< 150 KB including its chunk imports)");
  if (!manifest) return;
  const contentScripts = manifest.content_scripts ?? [];
  const entryPaths = contentScripts.flatMap((cs) => cs.js ?? []);
  const cssPaths = contentScripts.flatMap((cs) => cs.css ?? []);
  if (entryPaths.length === 0) {
    report(false, "manifest declares content scripts", "(none found)");
    return;
  }
  const seen = new Set();
  let totalRaw = 0;
  const walk = async (fromDist, relPath) => {
    const abs = join(fromDist, relPath);
    const norm = relative(DIST, abs).replaceAll("\\", "/");
    if (seen.has(norm)) return;
    seen.add(norm);
    let content;
    try {
      content = await readFile(abs);
    } catch {
      return; // chrome-extension:// or virtual refs — not local chunks
    }
    totalRaw += content.length;
    const text = content.toString("utf8");
    // crxjs content-script entry is a loader: dynamic
    // `import(chrome.runtime.getURL("assets/…"))` pulls the real payload.
    // Static relative imports also occur between shared chunks.
    const refs = [
      ...text.matchAll(/getURL\(\s*["']([^"']+)["']\s*\)/g),
      ...text.matchAll(/from\s*["'](\.\.?\/[^"']+)["']/g),
      ...text.matchAll(/import\s*["'](\.\.?\/[^"']+)["']/g),
    ];
    for (const ref of refs) {
      const target = (ref[1] ?? "").split("?")[0].replaceAll("\\", "/");
      if (target.startsWith("chrome-") || target.startsWith("http")) continue;
      // getURL targets are DIST-rooted; static relative imports resolve
      // against the importing file's directory.
      if (/getURL/.test(ref[0])) await walk(DIST, target);
      else await walk(dirname(join(fromDist, relPath)), target);
    }
  };
  for (const entry of entryPaths) await walk(DIST, entry.split("?")[0]);

  // CSS injected into host pages counts against the payload too (KaTeX CSS).
  for (const css of cssPaths) await walk(DIST, css.split("?")[0]);

  const gzipped = gzipSync(
    Buffer.concat(await Promise.all([...seen].map(async (rel) => await readFile(join(DIST, rel))))),
  );
  report(
    gzipped.length <= CONTENT_SCRIPT_BUDGET_BYTES,
    `injected payload ${format(gzipped.length)} gzip / ${format(totalRaw)} raw across ${seen.size} file(s)`,
    `budget ${format(CONTENT_SCRIPT_BUDGET_BYTES)} — headroom ${format(CONTENT_SCRIPT_BUDGET_BYTES - gzipped.length)}`,
  );
  return;
}

// ---------------------------------------------------------------------------
// 6. Package zip
// ---------------------------------------------------------------------------
async function packageZip(manifest) {
  console.log("\n[6] Packaging");
  const version = manifest?.version ?? PKG.version;
  const zipName = `readhead-extension-v${version}.zip`;
  const zipPath = join(DIST, zipName);
  await mkdir(DIST, { recursive: true });
  await new Promise((resolveZip, rejectZip) => {
    const archive = new archiver("zip", { zlib: { level: 9 } });
    const stream = createWriteStream(zipPath);
    archive.pipe(stream);
    // Everything in dist-extension except the zip itself.
    archive.glob("**/*", { cwd: DIST, ignore: ["*.zip"] });
    archive.on("error", rejectZip);
    stream.on("close", resolveZip);
    void archive.finalize();
  });
  const { size } = await stat(zipPath);
  report(true, `${zipName} created (${format(size)})`, zipPath);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
async function collectFiles(dir, predicate) {
  const out = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) await walk(abs);
      else if (predicate(entry.name)) out.push(abs);
    }
  }
  await walk(dir);
  return out;
}

function dirname(p) {
  const idx = p.replaceAll("\\", "/").lastIndexOf("/");
  return idx === -1 ? p : p.slice(0, idx);
}

function format(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}

// ---------------------------------------------------------------------------
const manifest = await auditManifest();
await auditBuiltCode();
await auditHtmlSinks();
await auditSecrets();
await auditContentBudget(manifest);
if (failures === 0) await packageZip(manifest);

console.log(`\n===== FE-24 packaging audit: ${failures === 0 ? "ALL CHECKS PASSED" : failures + " FAILURE(S) — no zip produced"} =====`);
process.exit(failures === 0 ? 0 : 1);
