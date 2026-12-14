/**
 * Validation probe 2e — checklist 01 F04-C1/C2/C9, REAL extension reload.
 * Reload via chrome.developerPrivate.reload() on the chrome://extensions
 * WebUI — the exact code path behind the ↻ Reload button.
 *   P06 F04-C1  after update → popup renders, no "context invalidated"
 *   P07 F04-C2  after update → popup toggle still reaches the OLD tab
 *   P05 F04-C9  after update → old tab: no silent crash (banner/recovery)
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const DIST = join(process.cwd(), "dist-extension");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP = { x: 1180, y: 740, width: 260, height: 160 };
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung kiểm tra update F04 ReadHead checklist 01. ".repeat(40) +
      "</p></article></body></html>",
  );
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01p2e-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP_URL = `chrome-extension://${extId}/src/extension/popup/index.html`;
  const BE0 = "http://localhost:8000";
  const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
  const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";

  // handoff login (bubble mount requires an authed session)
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
  const errors = [];
  page.on("pageerror", (err) => errors.push("pageerror: " + String(err).slice(0, 140)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text().slice(0, 140));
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
      console.log("overlay not mounted, retrying with reload...");
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      await sleep(1500);
    }
  }
  if (!mounted) throw new Error("overlay không mount sau 3 lần thử");
  await sleep(1000);
  const baseline = await page.screenshot({ clip: CLIP });
  console.log("overlay mounted, baseline captured");

  // ---- REAL reload: developerPrivate.reload (the ↻ Reload code path) ----
  const extPage = await ctx.newPage();
  await extPage.goto("chrome://extensions/");
  await sleep(1500);
  const reloadRes = await extPage.evaluate(async (id) => {
    if (!chrome.developerPrivate?.reload) return "no-developerPrivate";
    try {
      await chrome.developerPrivate.reload(id, { failQuietly: false, populateErrorForUnpacked: true });
      return "reloaded";
    } catch (err) {
      return "error: " + String(err).slice(0, 120);
    }
  }, extId);
  await extPage.close().catch(() => {});
  console.log("developerPrivate.reload:", reloadRes);

  // wait for the new SW generation (poll — the event may fire before we listen)
  let swBack = false;
  for (let i = 0; i < 20 && !swBack; i++) {
    await sleep(1000);
    swBack = ctx.serviceWorkers().some((w) => new URL(w.url()).host === extId);
  }
  await sleep(2000);
  console.log("SW alive after reload:", swBack);

  // P06 F04-C1: popup after update
  let popupC = null;
  for (let i = 0; i < 4 && !popupC; i++) {
    const p = await ctx.newPage();
    try {
      await p.goto(POPUP_URL, { timeout: 8000, waitUntil: "domcontentloaded" });
      popupC = p;
    } catch {
      await p.close().catch(() => {});
      await sleep(2500);
    }
  }
  let cRendered = false;
  const cErr = [];
  if (popupC) {
    popupC.on("pageerror", (err) => cErr.push(String(err).slice(0, 120)));
    try {
      await popupC.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
      cRendered = true;
    } catch {}
  }
  record(
    "P06 F04-C1",
    reloadRes === "reloaded" && swBack && cRendered && !cErr.some((e) => /context invalidated/i.test(e)),
    `reload=${reloadRes}; SW restart=${swBack}; popup render=${cRendered}; popup errors=${cErr.length ? cErr[0] : "none"}`,
  );

  // P07 F04-C2: popup toggle reaches the OLD tab (visual proof)
  let toggleReached = false;
  if (popupC && cRendered) {
    await popupC.click("[data-rh-popup-master]"); // OFF on the old-gen tab
    await sleep(1800);
    const offShot = await page.screenshot({ clip: CLIP });
    await popupC.click("[data-rh-popup-master]"); // ON
    await sleep(2500);
    const onShot = await page.screenshot({ clip: CLIP });
    toggleReached = !offShot.equals(baseline) && onShot.equals(baseline);
  }
  record("P07 F04-C2", toggleReached, `tab cũ nhận lệnh từ popup sau update (OFF→bubble mất, ON→bubble lại): ${toggleReached}`);

  // P05 F04-C9: old tab health after update
  const bodyBanner = await page.evaluate(() =>
    /Extension was updated|ReadHead was updated|reload this page/i.test(document.body?.innerText ?? ""),
  );
  const pageErrCount = errors.filter((e) => e.startsWith("pageerror")).length;
  const overlayAlive = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
  record(
    "P05 F04-C9",
    pageErrCount === 0 && (bodyBanner || overlayAlive || toggleReached),
    `tab cũ sau update: pageerrors=${pageErrCount}; banner text=${bodyBanner}; overlay còn=${overlayAlive} (tự hồi sinh thay banner — không crash im lặng); console: ${errors.length ? errors[0] : "none"}`,
  );
  if (popupC) await popupC.close().catch(() => {});

  await ctx.close().catch(() => {});
  ctx = null;
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== SUMMARY: ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log("probe 2e done");
