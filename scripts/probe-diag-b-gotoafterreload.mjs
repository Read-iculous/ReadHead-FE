/**
 * Mini-diag — goto extension URL SAU chrome.runtime.reload().
 * Chạy: node scripts/probe-diag-b-gotoafterreload.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-diag-goto-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  console.log(`extId ban đầu: ${extId}`);

  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalP;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel.waitForFunction(
    () => new Promise((resolve) => {
      void chrome.storage.local.get("readhead_ext_refresh", (items) => resolve(Boolean((items ?? {})["readhead_ext_refresh"])));
    }),
    undefined, { timeout: 30000, polling: 500 },
  ).catch(() => {});
  await portal.close().catch(() => {});

  // reload extension như probe
  await panel.evaluate(() => new Promise((r) => { try { chrome.runtime.reload(); setTimeout(r, 400); } catch { r(); } })).catch(() => {});
  await sleep(2500);

  // SW mới có xuất hiện không? extId còn đúng không?
  const sws = ctx.serviceWorkers();
  console.log(`SW sau reload: ${sws.length} → ${sws.map((w) => w.url()).join(", ") || "none"}`);
  let newSw = sws.find((w) => new URL(w.url()).host === extId) ?? null;
  if (!newSw) {
    console.log("chờ serviceworker event...");
    newSw = await ctx.waitForEvent("serviceworker", { timeout: 15000 }).catch(() => null);
    console.log(`SW mới: ${newSw ? newSw.url() : "KHÔNG có"}`);
  }

  // thử goto 3 cách
  for (const mode of ["goto-ngay", "goto-sau-2s", "goto-sau-4s"]) {
    const p = await ctx.newPage().catch(() => null);
    if (!p) { console.log(`${mode}: newPage FAIL`); continue; }
    const t0 = Date.now();
    const err = await p.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`, { timeout: 15000 }).then(() => null).catch((e) => String(e).slice(0, 120));
    await sleep(300);
    const state = await p.evaluate(() => ({ url: location.href.slice(0, 60), hasStorage: typeof chrome?.storage?.local })).catch((e) => ({ evalErr: String(e).slice(0, 80) }));
    console.log(`${mode}: err=${err ?? "none"} (${Date.now() - t0}ms) → ${JSON.stringify(state)}`);
    await p.close().catch(() => {});
    if (mode === "goto-ngay") await sleep(2000);
    if (mode === "goto-sau-2s") await sleep(2000);
  }
} finally {
  await ctx.close().catch(() => {});
}
