/**
 * Validation probe 2b — checklist 01, corrected remaining cases.
 * Fixes vs 2: real turn marker (data-rh-message), bionic via the REAL path
 * (BE settings patch → panel hydrate → storage → content script), draft
 * debounce wait before OFF (no panel reload), deterministic local strict-CSP
 * page, update-sim with SW-wait + popup nav retry + chrome://extensions
 * fallback, language/theme via BE patch + panel hydrate, long-popup ≥5min.
 *   P01b F01-C2  real AI stream → OFF mid-stream stops; ON never resends
 *   P02b F01-C3  bionic ON (real path) → master OFF reverts page text
 *   P03b F01-C6  composer draft survives OFF→ON (debounce-flushed first)
 *   P04b F01-C8  strict-CSP local page → extension clean, page intact
 *   P05  F04-C9  after update → old tab: no silent crash (banner/reinject)
 *   P06  F04-C1  after update → popup fine, no "context invalidated"
 *   P07  F04-C2  after update → popup switch still reaches the OLD tab
 *   P08  F04-C3  popup kept open >5 min → still interactive / reopen OK
 *   P09  F04-C4  (PASS from probe 2 — not re-run)
 *   P10  F04-C6  SW force-stopped (CDP) → popup still works
 *   P11  F04-C7  ui_language=en → popup labels switch to EN
 *   P12  F04-C8  ui_theme=dark → popup switches theme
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
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const server = createServer((req, res) => {
  if (req.url === "/csp") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      // Strict CSP: no inline script/style, no remote anything.
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; frame-ancestors 'none'",
    });
    res.end(
      "<!doctype html><html><head><title>CSP Strict Page</title></head><body><article><p>" +
        "Trang CSP nghiêm để kiểm tra checklist 01 ReadHead. ".repeat(40) +
        "</p></article></body></html>",
    );
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung kiểm tra checklist 01 ReadHead (probe 2b). ".repeat(40) +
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

/** BE settings patch with optimistic versioning (portal parity). */
async function patchSetting(field, value) {
  const cur = await fetch(`${BE0}/api/v1/users/me/settings`, {
    headers: { Authorization: `Bearer ${ACCESS}` },
  }).then((r) => r.json());
  const version = cur?.data?.version;
  const res = await fetch(`${BE0}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${ACCESS}`, "Content-Type": "application/json" },
    body: JSON.stringify({ [field]: value, version }),
  });
  if (!res.ok) console.log(`patchSetting ${field} -> HTTP ${res.status}`);
  return res.ok;
}

let ctxA = null;
try {
  ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01p2b-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctxA.serviceWorkers();
  if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP_URL = `chrome-extension://${extId}/src/extension/popup/index.html`;

  // ---- handoff login ----
  const panel = await ctxA.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = ctxA.waitForEvent("page", { timeout: 20000 }).catch(() => null);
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

  const page = await ctxA.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push("pageerror: " + String(err).slice(0, 140)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text().slice(0, 140));
  });
  await page.goto("http://127.0.0.1:18780/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);

  // long-lived popup for P08 (opened at t0, checked at the very end)
  const longPopup = await ctxA.newPage();
  const longOpenedAt = Date.now();
  await longPopup.goto(POPUP_URL);
  await longPopup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });

  const openPopup = async () => {
    const p = await ctxA.newPage();
    await p.goto(POPUP_URL);
    await p.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    return p;
  };

  let streamRequests = 0;
  ctxA.on("request", (req) => {
    if (req.method() === "POST" && /\/api\/v1\/ai\/stream/.test(req.url())) streamRequests++;
  });

  // ============ P01b F01-C2: mid-stream OFF stops; ON never resends ============
  const composer = panel.locator("[data-rh-composer-input]");
  if ((await composer.count()) > 0) {
    // the ACTIVE tab must be the web page so the panel's tabContext (page_url)
    // points at an http(s) page — a chrome-extension:// active tab makes
    // POST /ai/stream 422 (probe-2 lesson).
    await page.bringToFront().catch(() => {});
    await sleep(1500);
    await composer.fill("Tóm tắt thật chi tiết và dài dòng nội dung bài này giúp tôi nhé.");
    await panel.click("[data-rh-composer-send]");
    // wait until the streaming assistant message exists and is growing
    let started = false;
    for (let i = 0; i < 24 && !started; i++) {
      await sleep(500);
      const last = panel.locator("[data-rh-message]").last();
      const len = ((await last.textContent().catch(() => "")) ?? "").length;
      if (len > 60) started = true;
    }
    const popupOff = await openPopup();
    const tOff0 = Date.now();
    await popupOff.click("[data-rh-popup-master]"); // OFF mid-stream
    const sample1 = (await panel.locator("[data-rh-message]").last().textContent().catch(() => "")) ?? "";
    await sleep(3000);
    const sample2 = (await panel.locator("[data-rh-message]").last().textContent().catch(() => "")) ?? "";
    const frozen = sample1.length > 0 && sample1 === sample2;
    await popupOff.click("[data-rh-popup-master]"); // ON again
    await sleep(6000);
    const msgCountAfter = await panel.locator("[data-rh-message]").count().catch(() => -1);
    const sample3 = (await panel.locator("[data-rh-message]").last().textContent().catch(() => "")) ?? "";
    const noResend = streamRequests === 1 && sample3 === sample2;
    record(
      "P01b F01-C2",
      started && frozen && noResend,
      `stream started=${started} (${Math.round(Date.now() - tOff0)}ms to OFF); dừng hẳn=${frozen}; không tự gửi lại (POST /ai/stream ×${streamRequests}, msgs=${msgCountAfter})`,
    );
    await popupOff.close().catch(() => {});
  } else {
    record("P01b F01-C2", false, "composer không khả dụng trên panel-as-tab");
  }

  // ============ P02b F01-C3: bionic (real path) → master OFF reverts ============
  const patchedBionic = await patchSetting("accessibility_profile", {
    dyslexia_font: false,
    font_size_delta: 0,
    line_spacing: 1,
    bionic_reading: true,
    high_contrast: false,
  });
  await panel.reload().catch(() => {}); // panel boot → hydrate → storage write
  await sleep(3500);
  const diag = await page.evaluate(() => ({
    marker: document.documentElement.hasAttribute("data-rh-a11y"),
    style: Boolean(document.getElementById("readhead-accessibility-style")),
    wrappers: document.querySelectorAll("[data-rh-bionic-rest]").length,
  }));
  // master OFF → text must revert
  const popupB = await openPopup();
  await popupB.click("[data-rh-popup-master]");
  await sleep(1500);
  const offState = await page.evaluate(() => ({
    marker: document.documentElement.hasAttribute("data-rh-a11y"),
    wrappers: document.querySelectorAll("[data-rh-bionic-rest]").length,
  }));
  await popupB.click("[data-rh-popup-master]"); // back ON
  await sleep(1500);
  const onState = await page.evaluate(() => ({
    marker: document.documentElement.hasAttribute("data-rh-a11y"),
    wrappers: document.querySelectorAll("[data-rh-bionic-rest]").length,
  }));
  record(
    "P02b F01-C3",
    patchedBionic && diag.wrappers > 0 && offState.wrappers === 0 && !offState.marker && onState.marker,
    `patch=${patchedBionic}; bionic render (marker=${diag.marker}, style=${diag.style}, wrappers=${diag.wrappers}); TẮT → sạch (wrappers=${offState.wrappers}, marker=${offState.marker}); BẬT lại → marker=${onState.marker}`,
  );
  // cleanup: bionic off via BE + panel hydrate
  await patchSetting("accessibility_profile", {
    dyslexia_font: false,
    font_size_delta: 0,
    line_spacing: 1,
    bionic_reading: false,
    high_contrast: false,
  });
  await panel.reload().catch(() => {});
  await sleep(2500);

  // ============ P03b F01-C6: draft survives OFF→ON ============
  if ((await composer.count()) > 0) {
    await composer.fill("nháp kiểm tra 01-C6 probe2b");
    await sleep(1800); // draft save debounce flush
    const popupC6 = await openPopup();
    await popupC6.click("[data-rh-popup-master]"); // OFF
    await sleep(1200);
    await popupC6.click("[data-rh-popup-master]"); // ON
    await sleep(1500);
    await page.bringToFront().catch(() => {});
    const draftVal = await composer.inputValue().catch(() => "(n/a)");
    record("P03b F01-C6", draftVal === "nháp kiểm tra 01-C6 probe2b", `draft sau OFF→ON: "${draftVal}"`);
    await popupC6.close().catch(() => {});
  } else {
    record("P03b F01-C6", false, "composer không khả dụng");
  }

  // ============ P04b F01-C8: strict CSP page ============
  const cspPage = await ctxA.newPage();
  const cspErrors = [];
  cspPage.on("pageerror", (err) => cspErrors.push(String(err).slice(0, 140)));
  cspPage.on("console", (msg) => {
    if (msg.type() === "error") cspErrors.push(msg.text().slice(0, 140));
  });
  try {
    await cspPage.goto("http://127.0.0.1:18780/csp", { waitUntil: "domcontentloaded" });
    await sleep(2500);
    const booted = await cspPage.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
    const titleBefore = await cspPage.title();
    const popupCsp = await openPopup();
    await popupCsp.click("[data-rh-popup-master]"); // OFF
    await sleep(1500);
    const pristine = await cspPage.evaluate(() => ({
      a11y: document.documentElement.hasAttribute("data-rh-a11y"),
      overlay: Boolean(document.querySelector("readhead-overlay-root")),
    }));
    const titleAfter = await cspPage.title();
    await popupCsp.click("[data-rh-popup-master]"); // ON
    await popupCsp.close().catch(() => {});
    record(
      "P04b F01-C8",
      booted && titleBefore === titleAfter && cspErrors.length === 0,
      `CSP strict: boot=${booted}; title intact=${titleBefore === titleAfter}; TẮT → overlay gỡ=${!pristine.overlay}, a11y attr=${pristine.a11y}; errors: ${cspErrors.length ? cspErrors.slice(0, 2).join(" | ") : "none"}`,
    );
  } catch (err) {
    record("P04b F01-C8", false, "CSP page lỗi: " + String(err).slice(0, 120));
  }
  await cspPage.close().catch(() => {});

  // ============ P05-P07: extension update simulation ============
  await page.bringToFront().catch(() => {});
  await sleep(500);
  const popupUpd = await openPopup();
  await popupUpd.evaluate(() => chrome.runtime.reload());
  await popupUpd.close().catch(() => {});
  // wait for the NEW service worker generation
  let swBack = false;
  try {
    await ctxA.waitForEvent("serviceworker", { timeout: 20000 });
    swBack = true;
  } catch {}
  await sleep(2000);
  // retry popup navigation (transient ERR_BLOCKED_BY_CLIENT right after reload)
  let popupC = null;
  for (let i = 0; i < 4 && !popupC; i++) {
    const p = await ctxA.newPage();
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
  const invalidatedOld = errors.some((e) => /context invalidated/i.test(e));
  const bannerSeen = errors.some((e) => /Extension was updated|ReadHead was updated/i.test(e));
  const bodyBanner = await page.evaluate(() =>
    /Extension was updated|ReadHead was updated|reload this page/i.test(document.body?.innerText ?? ""),
  );
  const overlayAlive = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
  record(
    "P06 F04-C1",
    cRendered && !cErr.some((e) => /context invalidated/i.test(e)),
    `swBack=${swBack}; popup sau update render=${cRendered}; popup errors=${cErr.length ? cErr[0] : "none"}`,
  );
  // F04-C2: toggle from new popup reaches OLD tab
  let toggleReached = false;
  if (popupC && cRendered) {
    const beforeOverlay = overlayAlive;
    await popupC.click("[data-rh-popup-master]"); // OFF on old gen tab
    await sleep(1800);
    const offOverlay = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
    await popupC.click("[data-rh-popup-master]"); // ON
    await sleep(2000);
    const onOverlay = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
    toggleReached = beforeOverlay === onOverlay && offOverlay !== onOverlay;
  }
  record(
    "P07 F04-C2",
    toggleReached,
    `tab cũ nhận lệnh từ popup mới: ${toggleReached} (overlay alive trước=${overlayAlive})`,
  );
  record(
    "P05 F04-C9",
    !errors.some((e) => /pageerror/.test(e)) && (bannerSeen || bodyBanner || overlayAlive),
    `tab cũ sau update: pageerrors=${errors.filter((e) => e.startsWith("pageerror")).length}; banner text=${bannerSeen || bodyBanner}; overlay còn=${overlayAlive}; console[${errors.length}]: ${errors.length ? errors[0] : "none"}`,
  );
  if (popupC) await popupC.close().catch(() => {});

  // ============ P10 F04-C6: SW force-stopped via CDP ============
  try {
    const cdp = await ctxA.newBrowserCDPSession();
    await cdp.send("ServiceWorker.enable").catch(() => {});
    await cdp.send("ServiceWorker.stopAllWorkers");
    await sleep(1500);
    const popupD = await openPopup();
    const p1 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    await popupD.click("[data-rh-popup-master]");
    const p2 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("P10 F04-C6", p1 !== p2, `SW bị stop bằng tay → popup đọc+toggle OK (${p1}→${p2})`);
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
  const rawKeys = /extension\.popup|[A-Za-z]+\.[a-z]+\.[a-zA-Z]+"/.test(textEn);
  record(
    "P11 F04-C7",
    patchedLang && textEn !== textVi && textEn.length > 0,
    `ui_language=en: patch=${patchedLang}; VI="${textVi.slice(0, 50)}" → EN="${textEn.slice(0, 50)}"; raw-key leak=${rawKeys}`,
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
  const isDark = await popupE.evaluate(
    () =>
      document.documentElement.classList.contains("dark") ||
      (getComputedStyle(document.body).backgroundColor.replace(/\s/g, "") !== "rgb(255,255,255)".replace(/\s/g, "") &&
        getComputedStyle(document.body).backgroundColor.replace(/\s/g, "") !== ""),
  );
  record("P12 F04-C8", patchedTheme && isDark, `ui_theme=dark: patch=${patchedTheme}; popup dark=${isDark}`);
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
    const popupF = await openPopup().catch(() => null);
    record("P08 F04-C3", Boolean(popupF), `popup bị Chrome đóng sau >5 phút → mở lại OK=${Boolean(popupF)}`);
    await popupF?.close().catch(() => {});
  }
  await longPopup.close().catch(() => {});

  await ctxA.close().catch(() => {});
  ctxA = null;
} finally {
  await ctxA?.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== SUMMARY: ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log("probe 2b done");
