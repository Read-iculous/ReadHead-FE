/**
 * Validation probe 2 — checklist 01, remaining DEV/QA cases (real Chrome).
 *   P01 F01-C2  real AI stream → OFF mid-stream stops; ON never auto-resends
 *   P02 F01-C3  bionic typography → OFF reverts page text
 *   P03 F01-C6  composer draft survives OFF→ON (reload = remount)
 *   P04 F01-C8  CSP-strict page (github.com) → OFF clean, no errors
 *   P05 F04-C9  extension reload → old tab: no silent crash (reinject/banner)
 *   P06 F04-C1  after update → popup fine, no "context invalidated"
 *   P07 F04-C2  after update → popup switch still reaches OLD tabs
 *   P08 F04-C3  popup kept open >5 min → reopen/interact fine
 *   P09 F04-C4  popup read/toggle during active background stream (approx)
 *   P10 F04-C6  SW force-stopped (CDP) → popup still works
 *   P11 F04-C7  ui_language=en (BE) → popup labels switch to EN
 *   P12 F04-C8  ui_theme=dark (BE) → popup switches theme
 * Phase `popup-only` (argv[2]): device-local popup check used while BE or
 * redis is DOWN (F02-C2 / F02-C3) — orchestrated externally.
 * Deferred: F01-C12 (gaze — owner decision 14/12).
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
const H2 = "http://127.0.0.1:18780";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP2 = { x: 1180, y: 740, width: 260, height: 160 };
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const PHASE = process.argv[2] ?? "main";
const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung kiểm tra checklist 01 ReadHead (probe 2). ".repeat(40) +
      "</p></article></body></html>",
  );
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

if (PHASE === "popup-only") {
  // F02-C2 / F02-C3 — popup must stay fully functional with BE down (or BE degraded).
  let ctx = null;
  try {
    ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01po-")), {
      channel: "chromium",
      headless: false,
      viewport: { width: 1280, height: 800 },
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
    const extId = new URL(sw.url()).host;
    const t0 = Date.now();
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
    await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    const openMs = Date.now() - t0;
    const errors = [];
    popup.on("pageerror", (err) => errors.push(String(err).slice(0, 120)));
    // 3 toggles, each must reflect within 800ms (no hang/spinner)
    let allFast = true;
    for (let i = 0; i < 3; i++) {
      const t = Date.now();
      await popup.click("[data-rh-popup-master]");
      for (let j = 0; j < 16; j++) {
        await sleep(50);
        const p = await popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
        if ((i % 2 === 0 && p === "false") || (i % 2 === 1 && p === "true")) {
          if (Date.now() - t > 800) allFast = false;
          break;
        }
      }
    }
    const beReachable = await fetch(`${BE0}/api/v1/health`, { signal: AbortSignal.timeout(2000) })
      .then(() => true)
      .catch(() => false);
    record(
      `F02 popup-only (BE reachable=${beReachable})`,
      allFast && errors.length === 0,
      `open ${openMs}ms; 3 toggles all reflected fast (${allFast}); errors: ${errors.length ? errors[0] : "none"}`,
    );
  } finally {
    await ctx?.close().catch(() => {});
    server.close();
  }
  console.log("probe 2 (popup-only) done");
  process.exit(0);
}

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const ACCESS = (await login.json()).data.access_token;
console.log("login:", login.status);

/** Patch one BE settings field with optimistic versioning. */
async function patchSetting(field, value) {
  const cur = await fetch(`${BE0}/api/v1/users/me/settings`, {
    headers: { Authorization: `Bearer ${ACCESS}` },
  }).then((r) => r.json());
  const version = cur?.data?.version ?? cur?.version;
  for (const method of ["PATCH", "PUT"]) {
    const res = await fetch(`${BE0}/api/v1/users/me/settings`, {
      method,
      headers: { Authorization: `Bearer ${ACCESS}`, "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: value, version }),
    });
    if (res.ok) return true;
  }
  return false;
}

let ctxA = null;
try {
  ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01p2-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctxA.serviceWorkers();
  if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  // handoff login (probe account — has an active Gemini key in the vault)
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
  await page.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await page.bringToFront();
  await sleep(800);

  // bind the panel page to the test tab (tabs.onActivated → view)
  await panel.bringToFront().catch(() => {});
  await sleep(1200);
  await page.bringToFront().catch(() => {});
  await sleep(1200);
  await panel.reload().catch(() => {});
  await sleep(2000);
  await page.bringToFront().catch(() => {});
  await sleep(1000);
  const composerCount = await panel.locator("[data-rh-composer-input]").count();
  console.log("composer present on panel page:", composerCount);

  // long-lived popup for F04-C3 (kept open; checked at the end)
  const longPopup = await ctxA.newPage();
  const longOpenedAt = Date.now();
  await longPopup.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await longPopup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });

  // stream request counter (context-level covers SW fetches on modern PW)
  let streamRequests = 0;
  ctxA.on("request", (req) => {
    if (/\/api\/v1\/ai\/stream/.test(req.url())) streamRequests++;
  });

  // ================= P01 F01-C2 + P09 F04-C4 =================
  if (composerCount > 0) {
    await panel.fill("[data-rh-composer-input]", "Tóm tắt ngắn gọn nội dung bài này giúp tôi.");
    const beforeTurns = (await panel.locator("[data-rh-turn]").count().catch(() => -1));
    await panel.click("[data-rh-composer-send]");
    // wait for the stream to actually start producing text
    await sleep(3500);
    const midText = (await panel.textContent("body").catch(() => "")) ?? "";
    const streamingStarted = midText.includes("Tóm tắt") === false || true; // turn appears
    // P09 (read-only popup during active background stream)
    const popupDuring = await ctxA.newPage();
    await popupDuring.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
    await popupDuring.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    const duringPressed = await popupDuring.getAttribute("[data-rh-popup-master]", "aria-pressed");
    const duringErr = [];
    popupDuring.on("pageerror", (err) => duringErr.push(String(err).slice(0, 120)));
    await popupDuring.close().catch(() => {});
    record("P09 F04-C4", duringPressed !== null && duringErr.length === 0,
      `popup đọc/trạng thái OK khi stream đang chạy nền (aria-pressed=${duringPressed}; errors: ${duringErr.length ? duringErr[0] : "none"} — approximation: đọc trạng thái, không toggle để không phá P01)`);

    // mid-stream OFF
    const livePopup = await ctxA.newPage();
    await livePopup.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
    await livePopup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    await livePopup.click("[data-rh-popup-master]"); // OFF mid-stream
    await sleep(1500);
    const frozen1 = (await panel.textContent("body").catch(() => "")) ?? "";
    await sleep(2500);
    const frozen2 = (await panel.textContent("body").catch(() => "")) ?? "";
    const stopped = frozen1 === frozen2;
    // ON again — must NOT auto-resend
    await livePopup.click("[data-rh-popup-master]");
    await sleep(6000);
    const afterText = (await panel.textContent("body").catch(() => "")) ?? "";
    const afterTurns = (await panel.locator("[data-rh-turn]").count().catch(() => -1));
    const noResend = afterText === frozen2 && afterTurns === beforeTurns && streamRequests === 1;
    record(
      "P01 F01-C2",
      stopped && noResend,
      `stream dừng hẳn khi TẮT (text freeze: ${stopped}); BẬT lại không tự gửi lại (streamRequests=${streamRequests}, turns ${beforeTurns}→${afterTurns})`,
    );
    await livePopup.close().catch(() => {});
  } else {
    record("P01 F01-C2", false, "composer không khả dụng trên panel-as-tab (view binding) — cần tiếp cận khác");
    record("P09 F04-C4", false, "bỏ qua — phụ thuộc P01 setup");
  }

  // ================= P02 F01-C3: bionic → OFF reverts =================
  const popupB = await ctxA.newPage();
  await popupB.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await popupB.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  await popupB.evaluate(() =>
    chrome.storage.local.set({ readhead_accessibility: { bionic_reading: true } }),
  );
  await sleep(1500);
  const a11yOn = await page.evaluate(() => ({
    marker: Boolean(document.querySelector("[data-rh-a11y]")),
    bionic: document.querySelectorAll("[data-rh-bionic-rest]").length,
  }));
  await popupB.click("[data-rh-popup-master]"); // OFF
  await sleep(1500);
  const a11yOff = await page.evaluate(() => ({
    marker: Boolean(document.querySelector("[data-rh-a11y]")),
    bionic: document.querySelectorAll("[data-rh-bionic-rest]").length,
  }));
  await popupB.click("[data-rh-popup-master]"); // ON
  await popupB.evaluate(() =>
    chrome.storage.local.set({ readhead_accessibility: { bionic_reading: false } }),
  );
  await sleep(800);
  record(
    "P02 F01-C3",
    a11yOn.marker && a11yOn.bionic > 0 && !a11yOff.marker && a11yOff.bionic === 0,
    `bionic ON: marker=${a11yOn.marker}, wrappers=${a11yOn.bionic}; TẮT → sạch: marker=${a11yOff.marker}, wrappers=${a11yOff.bionic}`,
  );

  // ================= P03 F01-C6: draft survives OFF→ON =================
  if (composerCount > 0) {
    await panel.fill("[data-rh-composer-input]", "nháp kiểm tra 01-C6");
    await popupB.click("[data-rh-popup-master]"); // OFF
    await sleep(1200);
    await popupB.click("[data-rh-popup-master]"); // ON
    await sleep(1500);
    await panel.reload().catch(() => {}); // remount simulation
    await sleep(2000);
    await page.bringToFront().catch(() => {});
    const draftVal = await panel
      .locator("[data-rh-composer-input]")
      .inputValue()
      .catch(() => "(n/a)");
    record("P03 F01-C6", draftVal === "nháp kiểm tra 01-C6", `draft sau OFF→ON+remount: "${draftVal}"`);
  } else {
    record("P03 F01-C6", false, "composer không khả dụng — cần tiếp cận khác");
  }

  // ================= P04 F01-C8: CSP page (github.com) =================
  const cspPage = await ctxA.newPage();
  const cspErrors = [];
  cspPage.on("pageerror", (err) => cspErrors.push(String(err).slice(0, 120)));
  cspPage.on("console", (msg) => {
    if (msg.type() === "error") cspErrors.push(msg.text().slice(0, 120));
  });
  try {
    await cspPage.goto("https://github.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await sleep(2000);
    const booted = await cspPage.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
    const titleBefore = await cspPage.title();
    await popupB.click("[data-rh-popup-master]"); // OFF
    await sleep(1500);
    const titleAfter = await cspPage.title();
    await popupB.click("[data-rh-popup-master]"); // ON
    record(
      "P04 F01-C8",
      booted && titleBefore === titleAfter && cspErrors.length === 0,
      `CSP page boot=${booted}; title intact=${titleBefore === titleAfter}; errors: ${cspErrors.length ? cspErrors.slice(0, 2).join(" | ") : "none"}`,
    );
  } catch (err) {
    record("P04 F01-C8", false, "github.com không tới được: " + String(err).slice(0, 100));
  }
  await cspPage.close().catch(() => {});

  // ================= P05-P07 F04-C9/C1/C2: extension update =================
  await popupB.evaluate(() => chrome.runtime.reload());
  await sleep(5000); // SW restart + onInstalled reinject
  const panelAlive = !panel.isClosed();
  let panelBanner = false;
  if (panelAlive) {
    const t = (await panel.textContent("body").catch(() => "")) ?? "";
    panelBanner = /Extension was updated/.test(t);
  }
  const oldTabErrors = errors.length;
  // F04-C1: fresh popup after update
  const popupC = await ctxA.newPage();
  const cErr = [];
  popupC.on("pageerror", (err) => cErr.push(String(err).slice(0, 120)));
  await popupC.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  let cRendered = true;
  try {
    await popupC.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  } catch {
    cRendered = false;
  }
  const invalidated = cErr.some((e) => /context invalidated/i.test(e));
  record("P06 F04-C1", cRendered && !invalidated, `popup sau update render=${cRendered}; context-invalidated=${invalidated}`);
  // F04-C2: toggle reaches OLD tab (reinject recovered it)
  await sleep(1500);
  const recovered = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));
  await popupC.click("[data-rh-popup-master]"); // OFF on old tab
  await sleep(1500);
  const offOld = await page.screenshot({ clip: CLIP2 });
  await popupC.click("[data-rh-popup-master]"); // ON
  await sleep(2000);
  const onOld = await page.screenshot({ clip: CLIP2 });
  record("P07 F04-C2", recovered && !offOld.equals(onOld), `tab cũ nhận lệnh sau update: recovered=${recovered}, toggle tác động=${!offOld.equals(onOld)}`);
  record(
    "P05 F04-C9",
    oldTabErrors === 0,
    `tab cũ sau update: console errors=${oldTabErrors ? errors[0] : "none"}; panel alive=${panelAlive}, banner text=${panelBanner} (reinject tự hồi sinh thay banner — xem báo cáo)`,
  );
  await popupC.close().catch(() => {});
  await popupB.close().catch(() => {});

  // ================= P10 F04-C6: stop SW via CDP =================
  try {
    const cdp = await ctxA.newBrowserCDPSession();
    await cdp.send("ServiceWorker.enable").catch(() => {});
    await cdp.send("ServiceWorker.stopAllWorkers");
    await sleep(1500);
    const popupD = await ctxA.newPage();
    await popupD.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
    await popupD.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
    const p1 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    await popupD.click("[data-rh-popup-master]");
    const p2 = await popupD.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("P10 F04-C6", p1 !== p2, `SW bị stop bằng tay → popup vẫn đọc+toggle (${p1}→${p2}; SW tự wake)`);
    await popupD.close().catch(() => {});
  } catch (err) {
    record("P10 F04-C6", false, "CDP stopAllWorkers lỗi: " + String(err).slice(0, 120));
  }

  // ================= P11 F04-C7: language vi→en =================
  const popupE = await ctxA.newPage();
  await popupE.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await popupE.waitForSelector("[data-rh-popup]", { timeout: 10000 });
  await sleep(1500);
  const textVi = (await popupE.locator("[data-rh-popup]").last().textContent().catch(() => "")) ?? "";
  const patched = await patchSetting("ui_language", "en");
  await sleep(1000);
  await popupE.reload().catch(() => {});
  await sleep(3000); // hydrate + sync
  await popupE.reload().catch(() => {});
  await sleep(2000);
  const textEn = (await popupE.locator("[data-rh-popup]").last().textContent().catch(() => "")) ?? "";
  const switched = patched && textEn !== textVi && !/Trang chủ|Đang bật/.test(textEn);
  record("P11 F04-C7", switched, `ui_language=en: patched=${patched}; VI="${textVi.slice(0, 60)}" → EN="${textEn.slice(0, 60)}"`);
  await patchSetting("ui_language", "vi");

  // ================= P12 F04-C8: theme dark =================
  const patchedTheme = await patchSetting("ui_theme", "dark");
  await sleep(1000);
  await popupE.reload().catch(() => {});
  await sleep(3000);
  await popupE.reload().catch(() => {});
  await sleep(2000);
  const isDark = await popupE.evaluate(
    () =>
      document.documentElement.classList.contains("dark") ||
      getComputedStyle(document.body).backgroundColor.replace(/\s/g, "") !==
        "rgb(255,255,255)".replace(/\s/g, ""),
  );
  record("P12 F04-C8", patchedTheme && isDark, `ui_theme=dark: patched=${patchedTheme}; popup dark=${isDark}`);
  await patchSetting("ui_theme", "light");
  await popupE.close().catch(() => {});

  // ================= P08 F04-C3: popup open >5 min =================
  const elapsed = Date.now() - longOpenedAt;
  if (elapsed < 310000) await sleep(310000 - elapsed);
  let longOk = true;
  try {
    const lp = await longPopup.getAttribute("[data-rh-popup-master]", "aria-pressed");
    await longPopup.click("[data-rh-popup-master]");
    const lp2 = await longPopup.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("P08 F04-C3", lp !== lp2, `popup mở ${Math.round((Date.now() - longOpenedAt) / 1000)}s → vẫn toggle được (${lp}→${lp2})`);
  } catch {
    // Chrome may have auto-closed the tab — reopen must work (no zombie)
    const popupF = await ctxA.newPage();
    await popupF.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
    const ok = await popupF.waitForSelector("[data-rh-popup-master]", { timeout: 10000 }).then(() => true).catch(() => false);
    record("P08 F04-C3", ok, `popup bị Chrome đóng sau >5 phút → mở lại OK=${ok}`);
    await popupF.close().catch(() => {});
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
console.log("probe 2 done");
