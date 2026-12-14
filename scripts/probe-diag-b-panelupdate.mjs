/**
 * Mini-diag — panel state sau chrome.runtime.reload() + page reload.
 * Chạy: node scripts/probe-diag-b-panelupdate.mjs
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

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-diag-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  await ctx.route("http://spa.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body><article><p>Bài diag đủ dài cho extractor — kim chỉ diag SPA.</p></article></body></html>",
    }),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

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
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})["readhead_ext_refresh"])),
          );
        }),
      undefined,
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(2500);
  const dump = async (label) => {
    const d = await panel
      .evaluate(async () => {
        const auth = await chrome.storage.local.get(null);
        const keys = Object.keys(auth).filter((k) => /auth|token|refresh|onboarding/.test(k));
        const authVals = {};
        for (const k of keys) {
          const v = auth[k];
          authVals[k] = typeof v === "object" && v !== null ? Object.keys(v) : typeof v;
        }
        return {
          panel: Boolean(document.querySelector("[data-rh-panel]")),
          onboardingAuth: Boolean(document.querySelector("[data-rh-onboarding-auth]")),
          composer: Boolean(document.querySelector("[data-rh-composer-input]")),
          bodyText: (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 120),
          authKeys: authVals,
        };
      })
      .catch((e) => ({ err: String(e).slice(0, 100) }));
    console.log(`[${label}] ${JSON.stringify(d, null, 1).slice(0, 700)}`);
  };
  await dump("boot+handoff");

  // mở 1 tab spa → tabcontext
  const page = await ctx.newPage();
  await page.goto("http://spa.test/", { waitUntil: "domcontentloaded" });
  await sleep(2000);
  await page.bringToFront().catch(() => {});
  await sleep(1200);
  await dump("spa tab active");

  // reload extension như batch B
  await panel.evaluate(() => new Promise((r) => { try { chrome.runtime.reload(); setTimeout(r, 400); } catch { r(); } })).catch(() => {});
  await sleep(2500);
  await panel.reload().catch(() => {});
  await panel.waitForSelector("[data-rh-composer-input], [data-rh-onboarding-auth]", { timeout: 20000 }).catch(() => {});
  await sleep(1500);
  await dump("sau runtime.reload + page reload");
  await sleep(5000);
  await dump("+5s");
} finally {
  await ctx.close().catch(() => {});
}
