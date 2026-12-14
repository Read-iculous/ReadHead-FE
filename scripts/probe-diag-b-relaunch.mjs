/**
 * Mini-diag — relaunch persistent context (giữ user-data): auth còn không?
 * Chạy: node scripts/probe-diag-b-relaunch.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const PORTAL = "http://localhost:5174";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const userDataDir = mkdtempSync(join(tmpdir(), "rh-diag-relaunch-"));
const args = [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`];

let ctx = await chromium.launchPersistentContext(userDataDir, {
  channel: "chromium", headless: false, viewport: { width: 1280, height: 800 }, args,
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  console.log(`Lần 1 extId: ${new URL(sw.url()).host}`);
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${new URL(sw.url()).host}/src/extension/sidepanel/index.html`);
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
  const authBefore = await panel.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((k) => /auth|refresh|token/.test(k)));
  console.log(`auth keys trước relaunch: ${JSON.stringify(authBefore)}`);
  await ctx.close();
} finally {
  /* relaunch bên dưới */
}

ctx = await chromium.launchPersistentContext(userDataDir, {
  channel: "chromium", headless: false, viewport: { width: 1280, height: 800 }, args,
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  console.log(`Lần 2 extId: ${extId}`);
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await sleep(3000);
  const state = await panel.evaluate(async () => ({
    authScreen: Boolean(document.querySelector("[data-rh-onboarding-auth]")),
    done: Boolean(document.querySelector("[data-rh-onboarding-done]")),
    composer: Boolean(document.querySelector("[data-rh-composer-input]")),
    body: (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 100),
    authKeys: Object.keys(await chrome.storage.local.get(null)).filter((k) => /auth|refresh|token|onboarding/.test(k)),
  })).catch((e) => ({ err: String(e).slice(0, 100) }));
  console.log(`panel sau relaunch: ${JSON.stringify(state)}`);
} finally {
  await ctx.close().catch(() => {});
}
