/**
 * FE-01 scaffold smoke — real Chromium extension load (E2E).
 *
 * Verifies the FE-01 acceptance criteria against an actual Chrome instance:
 *   1. `dist-extension/` loads as an unpacked extension with zero manifest errors
 *      (a manifest error surfaces as a missing extension ID / SW target).
 *   2. The background service worker registers as an active ES module.
 *   3. Popup and Side Panel extension pages mount their React roots.
 *   4. No console errors or uncaught page errors on any extension surface.
 *
 * Run: `npm run test:extension` (requires `npm run build` first).
 * Uses the system Chrome channel — no browser download needed.
 * Full behavior smoke (HTTP/AI fixtures, screenshots) returns with FE-23/FE-32.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const distDir = path.join(repoRoot, "dist-extension");
const reportDir = path.join(repoRoot, ".test-reports");

rmSync(reportDir, { recursive: true, force: true });
mkdirSync(reportDir, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const context = await chromium.launchPersistentContext(path.join(reportDir, "profile"), {
  // "chromium" (bundled Chrome for Testing) keeps `--load-extension` working —
  // branded Chrome ≥137 ignores it. The "chromium" channel also uses the new
  // headless mode, which (unlike the headless shell) supports extensions.
  channel: process.env.SMOKE_CHANNEL ?? "chromium",
  headless: process.env.SMOKE_HEADED !== "1",
  args: [
    `--disable-extensions-except=${distDir}`,
    `--load-extension=${distDir}`,
  ],
});

try {
  // 1+2. Manifest valid & service worker registered as active module worker.
  let worker = context.serviceWorkers().find((w) => w.url().includes("service-worker"));
  if (!worker) {
    worker = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  }
  check("service worker registered (module MV3)", Boolean(worker), worker?.url());

  const extensionId = new URL(worker.url()).host;
  check("extension ID assigned (manifest accepted by Chrome)", /^[\w]+$/.test(extensionId), extensionId);

  const swVersion = await worker.evaluate(
    () => chrome.runtime.getManifest().version,
  );
  check("service worker can read manifest (ES module alive)", swVersion === "0.1.0", `v${swVersion}`);

  // 3+4. Popup and side panel pages mount cleanly, zero console/page errors.
  for (const surface of ["popup", "sidepanel"]) {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
    });

    await page.goto(`chrome-extension://${extensionId}/src/extension/${surface}/index.html`);
    // React mounts asynchronously (dynamic import) — poll until the root has content.
    let mounted = 0;
    try {
      await page.waitForFunction(
        () => (document.querySelector("#root")?.children.length ?? 0) > 0,
        undefined,
        { timeout: 10_000 },
      );
      mounted = await page.locator("#root > *").count();
    } catch {
      mounted = 0;
    }
    check(
      `${surface} React root mounted`,
      mounted > 0,
      `${mounted} root child(ren)`,
    );
    check(`${surface} zero console/page errors`, errors.length === 0, errors.join("; ").slice(0, 300));

    await page.screenshot({ path: path.join(reportDir, `${surface}-scaffold.png`) });
    await page.close();
  }

  // FE-37 fallback page: CRXJS copies WAR HTML verbatim, so this page depends
  // on `scripts/patch-handoff.mjs` bundling `main.ts` → `main.js`. Regression
  // guard: the page must EXECUTE (error branch renders its guidance text
  // without a token fragment) — a blank body means the script never ran.
  {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    await page.goto(`chrome-extension://${extensionId}/src/extension/handoff/index.html`);
    let ran = false;
    try {
      await page.waitForFunction(
        () => (document.getElementById("root")?.textContent ?? "").length > 0,
        undefined,
        { timeout: 10_000 },
      );
      ran = true;
    } catch {
      ran = false;
    }
    const text = (await page.textContent("#root"))?.trim() ?? "";
    check("handoff fallback page executes (script bundled, not raw TS)", ran && errors.length === 0, text.slice(0, 80) || "BLANK PAGE");
    await page.close();
  }

  // Bug #14 (2026-12-11 real probe): the chat-surface WAR page ships raw
  // unless `scripts/patch-chatsurface.mjs` bundles main.tsx → main.js —
  // the in-page "Hỏi AI" bubble iframe rendered BLANK in production.
  // Regression guard: the page must mount React content (the SidePanelApp
  // renders in bubble mode even in a bare tab).
  {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console: ${m.text()}`);
    });
    await page.goto(`chrome-extension://${extensionId}/src/extension/chatsurface/index.html`);
    let ran = false;
    try {
      await page.waitForFunction(
        () => (document.getElementById("root")?.childElementCount ?? 0) > 0,
        undefined,
        { timeout: 15_000 },
      );
      ran = true;
    } catch {
      ran = false;
    }
    const text = (await page.textContent("#root"))?.trim() ?? "";
    check("chat surface page executes (script bundled, not raw TSX)", ran, text.slice(0, 80) || `BLANK PAGE ${errors.join("; ").slice(0, 200)}`);
    await page.close();
  }
} finally {
  await context.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length > 0 ? 1 : 0);
