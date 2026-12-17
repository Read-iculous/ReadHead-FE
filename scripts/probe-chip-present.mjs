/**
 * Probe 6 — verify the completion-prompt CHIP still appears with the latest
 * dist build (fresh profile, real https article, scroll ≥92%).
 * Run: node scripts/probe-chip-present.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const ARTICLE_URL = "https://vi.wikipedia.org/wiki/H%E1%BB%8Dc_s%C3%A2u";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-chip-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

// ---- Sign in first (content script gates on identity).
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const panel = await ctx.newPage();
await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
await panel
  .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 })
  .catch(() => {});
let authed = false;
for (let attempt = 1; attempt <= 3 && !authed; attempt++) {
  if (!(await panel.$("[data-rh-composer-input]"))) {
    if (!(await panel.$("[data-rh-onboarding-auth]"))) {
      await panel.reload().catch(() => {});
      await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
    }
    if (await panel.$("[data-rh-onboarding-auth]")) {
      const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
      await panel.click("[data-rh-onboarding-auth-open]");
      const portal = await portalP;
      if (portal) {
        await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 }).catch(() => {});
        await portal.fill("#login-email", "fb2-073124@readhead.test").catch(() => {});
        await portal.fill("#login-password", "FB2#Probe2026a").catch(() => {});
        await portal.click('button[type="submit"]').catch(() => {});
        await sleep(5000);
      }
    }
  }
  authed = Boolean(await panel.$("[data-rh-composer-input]"));
  if (!authed) await panel.reload().catch(() => {});
}
console.log("[probe] panel authed:", authed);

const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 160)}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${String(e).slice(0, 200)}`));

await page.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.bringToFront();
await sleep(6000); // content script boot + extraction

// Scroll to the bottom in steps (chip needs ≥92% progress).
for (let i = 0; i < 25; i++) {
  await page.mouse.wheel(0, 1200);
  await sleep(250);
}
await sleep(3000);

const cdp = await ctx.newCDPSession(page);
await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
const chip = await cdp.send("DOM.performSearch", { query: "[data-rh-quiz-prompt]" }).catch((e) => ({ error: String(e).slice(0, 100) }));
const action = await cdp.send("DOM.performSearch", { query: "[data-rh-quiz-prompt-action]" }).catch(() => ({ resultCount: -1 }));
const overlay = await cdp.send("DOM.performSearch", { query: "readhead-overlay-root" }).catch(() => ({ resultCount: -1 }));
console.log("[probe] overlay host hits:", overlay.resultCount);
console.log("[probe] chip hits:", chip.resultCount ?? chip.error);
console.log("[probe] chip action hits:", action.resultCount);
console.log("[probe] page console tail:", logs.slice(-8).join(" | ") || "(none)");
await ctx.close();
