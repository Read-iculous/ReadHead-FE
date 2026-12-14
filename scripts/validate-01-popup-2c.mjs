/**
 * Validation probe 2c — checklist 01 F01-C2 only (corrected binding).
 * Sequence: page (web tab) front → panel reload (view binds to the web tab)
 * → composer appears → page front again (tabContext.page_url = http page,
 * else POST /ai/stream 422s) → send → mid-stream OFF via popup → freeze →
 * ON → no auto-resend (exactly 1 POST /ai/stream).
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const BE0 = "http://localhost:8000";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung dài để test stream F01-C2 ReadHead checklist 01. ".repeat(60) +
      "</p></article></body></html>",
  );
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
await login.json();
console.log("login:", login.status);

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01c2-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP_URL = `chrome-extension://${extId}/src/extension/popup/index.html`;

  // handoff login
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})[`readhead_ext_refresh`])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await portal.close().catch(() => {});
  console.log("handoff done");

  const page = await ctx.newPage();
  const bootErrors = [];
  page.on("pageerror", (err) => bootErrors.push(String(err).slice(0, 140)));
  page.on("console", (msg) => {
    if (msg.type() === "error") bootErrors.push("console: " + msg.text().slice(0, 140));
  });
  await page.goto("http://127.0.0.1:18780/", { waitUntil: "domcontentloaded" });
  await sleep(800);
  let mounted = false;
  for (let i = 0; i < 3 && !mounted; i++) {
    mounted = await page
      .waitForSelector("readhead-overlay-root", { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (!mounted) {
      console.log("overlay not mounted, retrying with reload...", bootErrors.slice(0, 2));
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      await sleep(1500);
    }
  }

  // BIND: web tab front → panel reload → panel view binds to the web tab
  await page.bringToFront().catch(() => {});
  await sleep(1200);
  await panel.reload().catch(() => {});
  await sleep(2500);
  const composer = panel.locator("[data-rh-composer-input]");
  const bound = (await composer.count()) > 0;
  console.log("composer bound:", bound);

  let streamPosts = 0;
  ctx.on("request", (req) => {
    if (req.method() === "POST" && /\/api\/v1\/ai\/stream/.test(req.url())) streamPosts++;
  });

  if (!bound) {
    console.log("FAIL F01-C2 — composer không bind được trên panel-as-tab");
    process.exit(1);
  }

  // web tab front again so tabContext.page_url is the http page (422 guard)
  await page.bringToFront().catch(() => {});
  await sleep(1500);
  await composer.fill("Tóm tắt thật chi tiết và đầy đủ nội dung bài này giúp tôi nhé.");
  await panel.click("[data-rh-composer-send]");

  // wait for the streaming assistant message to grow
  let started = false;
  for (let i = 0; i < 30 && !started; i++) {
    await sleep(500);
    const last = panel.locator("[data-rh-message]").last();
    const len = ((await last.textContent().catch(() => "")) ?? "").length;
    if (len > 60) started = true;
  }
  console.log("stream started:", started, "posts:", streamPosts);

  const popup = await ctx.newPage();
  await popup.goto(POPUP_URL);
  await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  const lastMsg = () => panel.locator("[data-rh-message]").last().textContent().catch(() => "");
  const msgCount = () => panel.locator("[data-rh-message]").count();
  const textBefore = (await lastMsg()) ?? "";
  const countBefore = await msgCount();
  await popup.click("[data-rh-popup-master]"); // OFF mid-stream
  await sleep(2500); // abort + panel clears its chat UI (observed)
  const countOff = await msgCount();
  await popup.click("[data-rh-popup-master]"); // ON again
  await sleep(6000); // if a bug auto-resumed the stream, text would grow here
  const a = (await lastMsg()) ?? "";
  const countOn = await msgCount();
  await sleep(3000);
  const b = (await lastMsg()) ?? "";
  const stableAfterOn = a === b;
  // PASS = stream aborted (no 2nd POST), partial answer does NOT resume/grow,
  // and no phantom new turns beyond what existed before the OFF.
  const noResend = streamPosts === 1 && stableAfterOn;
  const noGrowth = a.length <= textBefore.length + 40 && countOn <= countBefore; // partial text kept at most
  console.log(
    `${started && noResend && noGrowth ? "PASS" : "FAIL"} F01-C2 — started=${started}; POST /ai/stream ×${streamPosts} (mong 1); msgs ${countBefore}→OFF:${countOff}→ON:${countOn}; text ổn định sau ON=${stableAfterOn}`,
  );
  await popup.close().catch(() => {});
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("probe 2c done");
