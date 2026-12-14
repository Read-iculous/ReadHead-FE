/**
 * Validation probe 2d — checklist 01, F04 lifecycle group.
 * Update simulation = chrome://extensions developer-mode ↻ Reload (the exact
 * user gesture; chrome.runtime.reload() proved unreliable under Playwright —
 * SW never restarted and extension pages got ERR_BLOCKED_BY_CLIENT).
 *   P06 F04-C1  after update → popup renders, no "context invalidated"
 *   P07 F04-C2  after update → popup toggle still reaches the OLD tab
 *   P05 F04-C9  after update → old tab: no silent crash (banner or recovery)
 *   P10 F04-C6  SW force-stopped (CDP stopAllWorkers) → popup still works
 *   P11 F04-C7  ui_language=en → popup labels switch to EN
 *   P12 F04-C8  ui_theme=dark → popup switches theme
 *   P08 F04-C3  popup kept open >5 min → still interactive / reopen OK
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
      "Nội dung kiểm tra lifecycle F04 ReadHead checklist 01. ".repeat(40) +
      "</p></article></body></html>",
  );
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const ACCESS = (await login.json()).data.access_token;
console.log("login:", login.status);

async function patchSetting(field, value) {
  const cur = await fetch(`${BE0}/api/v1/users/me/settings`, {
    headers: { Authorization: `Bearer ${ACCESS}` },
  }).then((r) => r.json());
  const res = await fetch(`${BE0}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${ACCESS}`, "Content-Type": "application/json" },
    body: JSON.stringify({ [field]: value, version: cur?.data?.version }),
  });
  if (!res.ok) console.log(`patchSetting ${field} -> HTTP ${res.status}`);
  return res.ok;
}

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01p2d-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP_URL = `chrome-extension://${extId}/src/extension/popup/index.html`;

  // ---- handoff login ----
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
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);
  const baseline = await page.screenshot({ clip: CLIP });

  // long-lived popup for P08 (checked at the very end, >5 min later)
  const longPopup = await ctx.newPage();
  const longOpenedAt = Date.now();
  await longPopup.goto(POPUP_URL);
  await longPopup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });

  const openPopup = async () => {
    const p = await ctx.newPage();
    await p.goto(POPUP_URL);
    await p.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    return p;
  };

  // ============ UPDATE SIM: chrome://extensions dev-reload ============
  const extPage = await ctx.newPage();
  await extPage.goto("chrome://extensions/");
  await sleep(2000);
  const devToggle = extPage.locator("extensions-toolbar #devMode");
  const devPressed = await devToggle.getAttribute("aria-pressed").catch(() => null);
  if (devPressed !== "true") {
    await devToggle.click().catch(() => {});
    await sleep(1000);
  }
  const reloadBtn = extPage.locator(`extensions-item[id="${extId}"] #dev-reload`);
  const reloadVisible = (await reloadBtn.count()) > 0;
  console.log("dev-reload button found:", reloadVisible);
  if (reloadVisible) await reloadBtn.click();
  await extPage.close().catch(() => {});
  // wait for the new SW generation
  let swBack = false;
  try {
    await ctx.waitForEvent("serviceworker", { timeout: 20000 });
    swBack = true;
  } catch {}
  await sleep(2500);
  console.log("SW restarted after dev-reload:", swBack);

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
    swBack && cRendered && !cErr.some((e) => /context invalidated/i.test(e)),
    `dev-reload → SW restart=${swBack}; popup render=${cRendered}; errors=${cErr.length ? cErr[0] : "none"}`,
  );

  // P07 F04-C2: popup toggle reaches the OLD tab
  let toggleReached = false;
  const overlayAlive = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
  if (popupC && cRendered) {
    await popupC.click("[data-rh-popup-master]"); // OFF on the old-gen tab
    await sleep(1800);
    const offShot = await page.screenshot({ clip: CLIP });
    await popupC.click("[data-rh-popup-master]"); // ON
    await sleep(2500);
    const onShot = await page.screenshot({ clip: CLIP });
    toggleReached = !offShot.equals(baseline) && onShot.equals(baseline);
  }
  record(
    "P07 F04-C2",
    toggleReached,
    `tab cũ nhận lệnh từ popup sau update: ${toggleReached} (overlay trước=${overlayAlive})`,
  );

  // P05 F04-C9: old tab health after update
  const bodyBanner = await page.evaluate(() =>
    /Extension was updated|ReadHead was updated|reload this page/i.test(document.body?.innerText ?? ""),
  );
  const pageErrCount = errors.filter((e) => e.startsWith("pageerror")).length;
  record(
    "P05 F04-C9",
    pageErrCount === 0 && (bodyBanner || overlayAlive || toggleReached),
    `tab cũ sau update: pageerrors=${pageErrCount}; banner=${bodyBanner}; overlay còn=${overlayAlive} (reinject/tự hồi sinh thay banner — xem ghi chú); console: ${errors.length ? errors[0] : "none"}`,
  );
  if (popupC) await popupC.close().catch(() => {});

  // ============ P10 F04-C6: SW force-stop via CDP ============
  try {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("ServiceWorker.enable").catch(() => {});
    await cdp.send("ServiceWorker.stopAllWorkers");
    await sleep(1500);
    const popupD = await openPopup();
    const p1 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    await popupD.click("[data-rh-popup-master]");
    const p2 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("P10 F04-C6", p1 !== p2, `SW bị stop bằng tay (CDP) → popup đọc+toggle OK (${p1}→${p2})`);
    await popupD.close().catch(() => {});
  } catch (err) {
    record("P10 F04-C6", false, "CDP stopAllWorkers lỗi: " + String(err).slice(0, 120));
  }

  // ============ P11 F04-C7: language vi→en ============
  const popupE = await openPopup();
  await popupE.waitForSelector("[data-rh-popup]", { timeout: 10000 });
  await sleep(1500);
  const textVi = (await popupE.locator("[data-rh-popup]").last().textContent().catch(() => "")) ?? "";
  const patchedLang = await patchSetting("ui_language", "en");
  await panel.reload().catch(() => {}); // panel hydrate → local cache
  await sleep(2500);
  await popupE.reload().catch(() => {});
  await sleep(3000);
  await popupE.reload().catch(() => {});
  await sleep(2000);
  const textEn = (await popupE.locator("[data-rh-popup]").last().textContent().catch(() => "")) ?? "";
  const rawKeys = /extension\.popup|undefined/i.test(textEn);
  record(
    "P11 F04-C7",
    patchedLang && textEn !== textVi && textEn.length > 0 && !rawKeys,
    `ui_language=en: patch=${patchedLang}; VI="${textVi.slice(0, 46)}" → EN="${textEn.slice(0, 46)}"; raw-key/undefined=${rawKeys}`,
  );
  await patchSetting("ui_language", "vi");
  await panel.reload().catch(() => {});
  await sleep(2000);

  // ============ P12 F04-C8: theme dark ============
  const patchedTheme = await patchSetting("ui_theme", "dark");
  await panel.reload().catch(() => {});
  await sleep(2500);
  await popupE.reload().catch(() => {});
  await sleep(3000);
  await popupE.reload().catch(() => {});
  await sleep(2000);
  const themeState = await popupE.evaluate(() => ({
    darkClass: document.documentElement.classList.contains("dark"),
    bodyBg: getComputedStyle(document.body).backgroundColor,
  }));
  const isDark = themeState.darkClass || /([0-9]{1,2}),\s*[0-9]{1,2},\s*[0-9]{1,2}/.test(themeState.bodyBg) === false;
  record(
    "P12 F04-C8",
    patchedTheme && themeState.darkClass,
    `ui_theme=dark: patch=${patchedTheme}; html.dark=${themeState.darkClass}; body bg=${themeState.bodyBg}`,
  );
  await patchSetting("ui_theme", "light");
  await panel.reload().catch(() => {});
  await popupE.close().catch(() => {});

  // ============ P08 F04-C3: popup open >5 min ============
  const elapsed = Date.now() - longOpenedAt;
  console.log(`long-popup elapsed: ${Math.round(elapsed / 1000)}s`);
  if (elapsed < 315000) await sleep(315000 - elapsed);
  try {
    const lp1 = await longPopup.getAttribute("[data-rh-popup-master]", "aria-pressed");
    await longPopup.click("[data-rh-popup-master]");
    const lp2 = await longPopup.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("P08 F04-C3", lp1 !== lp2, `popup mở ${Math.round((Date.now() - longOpenedAt) / 1000)}s → vẫn toggle (${lp1}→${lp2})`);
  } catch {
    let reopened = null;
    try {
      reopened = await openPopup();
    } catch {}
    record("P08 F04-C3", Boolean(reopened), `popup bị đóng sau >5 phút → mở lại OK=${Boolean(reopened)}`);
    await reopened?.close().catch(() => {});
  }
  await longPopup.close().catch(() => {});

  await ctx.close().catch(() => {});
  ctx = null;
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== SUMMARY: ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log("probe 2d done");
