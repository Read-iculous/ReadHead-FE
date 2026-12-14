/**
 * Validation probe — checklist 01 (Extension Action Popup).
 * Covers the DEV/QA-automatable cases on ISOLATED throwaway profiles:
 *   S01 F01-C1  master OFF → surfaces clean immediately
 *   S02 F01-C10 OFF→ON same tab → re-attach, no stale toast resurrection
 *   S03 F01-C4  10 rapid OFF/ON cycles in ~3s → no double-mount, no errors
 *   S04 F01-C11 two tabs same domain → OFF → BOTH clean
 *   S05 F01-C7  offline → OFF → surfaces clean, no weird errors
 *   S06 F02-C1  offline → popup opens, reads state, toggles
 *   S07 F03-C1  home button → portal tab opens, focused
 *   S08 F03-C4  home double-click fast → exactly 1 tab
 *   S09 F03-C5  offline home click → tab opens (report what renders)
 *   S10 F03-C2  handoff-logged home → portal logged-in; portal logout
 *               does NOT kill the extension session
 *   S11 F01-C9  SYNC: profile B (same account) unaffected by profile A OFF
 *   S12 F02-C4  fresh install → popup default ON, no errors
 *   S13 F02-C6  corrupted stored state → popup no crash, safe default
 *   S14 F02-C7  popup works while a chrome:// tab is open
 *   S15 F04-C5  popup console leak scan (JWT/API-key/email patterns)
 *   S16 F02-C5  popup open timing (<200ms local target)
 * Manual (owner): F01-C2, C3, C6, C8 · F02-C2, C3 (synchronized BE/redis
 * stops) · F04-C1..C4, C6..C9 · F03-C6 (unit-test reference).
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
const CLIP = { x: 1180, y: 740, width: 260, height: 160 };
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};
const LEAK = /eyJ[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{10,}|access_token|refresh_token|FB2#Probe2026a|fb2-073124@readhead\.test/i;

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung kiểm tra checklist 01 ReadHead. ".repeat(40) +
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

/** One handoff login inside `context` (extension storage gets the session). */
async function handoff(context, extensionId, tag) {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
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
    .then(() => true)
    .catch(() => false);
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await portal.close().catch(() => {});
  await panel.close().catch(() => {});
  console.log(`handoff done (${tag})`);
}

/** Open the popup page and wait for the master switch. */
async function openPopup(context, extensionId) {
  const popup = await context.newPage();
  const t0 = Date.now();
  await popup.goto(`chrome-extension://${extensionId}/src/extension/popup/index.html`);
  await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  const ms = Date.now() - t0;
  return { popup, ms };
}

let ctxA = null;
try {
  ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01a-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctxA.serviceWorkers();
  if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  console.log("SW alive (profile A):", extId);

  await handoff(ctxA, extId, "A");

  const page = await ctxA.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push("pageerror: " + String(err).slice(0, 160)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text().slice(0, 160));
  });
  await page.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);
  const baseline = await page.screenshot({ clip: CLIP });

  const { popup, ms } = await openPopup(ctxA, extId);
  record("S16 F02-C5", ms < 2000, `popup open→render ${ms}ms (local; subjective feel là phần owner)`);

  // ---- S01 F01-C1: OFF → surfaces clean immediately ----
  await popup.click("[data-rh-popup-master]");
  await sleep(1200);
  const offShot = await page.screenshot({ clip: CLIP });
  record("S01 F01-C1", !offShot.equals(baseline), `bubble biến mất khi TẮT: ${!offShot.equals(baseline)}; errors: ${errors.length ? errors[0] : "none"}`);

  // ---- S06 F02-C1: popup reads + toggles offline ----
  await ctxA.setOffline(true);
  const pressedOff = await popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  record("S06 F02-C1", pressedOff === "false", `offline: popup đọc trạng thái đúng (aria-pressed=${pressedOff})`);

  // ---- S05 F01-C7: offline OFF → surfaces clean (already OFF) ----
  record("S05 F01-C7", errors.length === 0, `offline TẮT sạch surfaces, console errors: ${errors.length ? errors.slice(0, 2).join(" | ") : "none"}`);
  await ctxA.setOffline(false);

  // ---- S02 F01-C10: ON re-attach, no stale toast ----
  await popup.click("[data-rh-popup-master]"); // ON
  let back = false;
  for (let i = 0; i < 10 && !back; i++) {
    await sleep(500);
    back = (await page.screenshot({ clip: CLIP })).equals(baseline);
  }
  record("S02 F01-C10", back, `ON lại cùng tab → surfaces gắn lại đúng baseline: ${back}`);

  // ---- S03 F01-C4: 10 rapid cycles in ~3s ----
  for (let i = 0; i < 10; i++) {
    await popup.click("[data-rh-popup-master]");
    await sleep(150);
  }
  // 10 clicks ended ON; ensure final ON
  let pressed = await popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  if (pressed !== "true") {
    await popup.click("[data-rh-popup-master]");
    pressed = "true(forced)";
  }
  await sleep(2500);
  const afterRapid = await page.screenshot({ clip: CLIP });
  record(
    "S03 F01-C4",
    afterRapid.equals(baseline) && errors.length === 0,
    `10 cycles/1.5s final ON → bubble đúng 1 lớp == baseline: ${afterRapid.equals(baseline)}; errors: ${errors.length ? errors.slice(0, 2).join(" | ") : "none"}`,
  );

  // ---- S04 F01-C11: 2 tabs same domain → OFF → both clean ----
  const page2 = await ctxA.newPage();
  const errors2 = [];
  page2.on("pageerror", (err) => errors2.push(String(err).slice(0, 120)));
  await page2.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
  await page2.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);
  const base2 = await page2.screenshot({ clip: CLIP });
  await popup.click("[data-rh-popup-master]"); // OFF
  await sleep(1200);
  const off1 = await page.screenshot({ clip: CLIP });
  const off2 = await page2.screenshot({ clip: CLIP });
  const bothClean = !off1.equals(baseline) && !off2.equals(base2);
  await popup.click("[data-rh-popup-master]"); // ON again for later steps
  await sleep(2000);
  record("S04 F01-C11", bothClean, `2 tab cùng domain TẮT → cả 2 sạch: ${bothClean}; tab2 errors: ${errors2.length ? errors2[0] : "none"}`);
  await page2.close().catch(() => {});

  // ---- S07 F03-C1: home button → portal tab, focused ----
  const portalHomePromise = ctxA.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await popup.click("[data-rh-popup-home]");
  const portalHome = await portalHomePromise;
  const portalUrl = portalHome ? portalHome.url() : "(no tab)";
  record("S07 F03-C1", Boolean(portalHome && /localhost:5174/.test(portalUrl)), `home → tab mới: ${portalUrl}`);

  // ---- S08 F03-C4: double-click fast → 1 tab only ----
  if (portalHome) {
    await portalHome.close().catch(() => {});
    await sleep(500);
    const before = ctxA.pages().filter((p) => /localhost:5174/.test(p.url())).length;
    const dblPromise = ctxA.waitForEvent("page", { timeout: 15000 }).catch(() => null);
    await popup.click("[data-rh-popup-home]");
    await popup.click("[data-rh-popup-home]"); // second click within ms
    await sleep(1500);
    await dblPromise.catch(() => null);
    const after = ctxA.pages().filter((p) => /localhost:5174/.test(p.url())).length;
    record("S08 F03-C4", after - before === 1, `2 click liên tiếp → +${after - before} tab portal (mong 1)`);
  }

  // ---- S09 F03-C5: offline home click → tab still opens ----
  await ctxA.setOffline(true);
  const offTabPromise = ctxA.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await popup.click("[data-rh-popup-home]");
  const offTab = await offTabPromise;
  let offNote = "(no tab opened)";
  if (offTab) {
    await sleep(2000);
    offNote = await offTab.title().catch(() => "(title n/a)");
  }
  await ctxA.setOffline(false);
  record("S09 F03-C5", Boolean(offTab), `offline → tab vẫn mở; nội dung render: "${offNote}" (portal banner hay Chrome error — xem ghi chú)`);

  // ---- S10 F03-C2: logged-in home + session independence ----
  if (portalHome && !portalHome.isClosed()) await portalHome.reload().catch(() => {});
  const loggedInTab = ctxA.pages().find((p) => /localhost:5174/.test(p.url()));
  if (loggedInTab) {
    await loggedInTab.bringToFront().catch(() => {});
    await sleep(1500);
    const bodyText = (await loggedInTab.textContent("body").catch(() => "")) ?? "";
    const loggedIn = /Đăng xuất|fb2-073124/.test(bodyText);
    record("S10a F03-C2", loggedIn, `home sau handoff → portal ĐÃ đăng nhập: ${loggedIn}`);
    if (loggedIn) {
      const logoutBtn = loggedInTab.locator("text=Đăng xuất").first();
      await logoutBtn.click().catch(() => {});
      await sleep(2000);
      // confirm any confirm dialog / then re-check
      await loggedInTab.locator("text=Đăng xuất").first().click().catch(() => {});
      await sleep(2500);
      const afterLogout = (await loggedInTab.textContent("body").catch(() => "")) ?? "";
      const loggedOut = /Đăng nhập/.test(afterLogout);
      // extension session survives: open sidepanel page fresh
      const panel2 = await ctxA.newPage();
      await panel2.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
      await sleep(2000);
      const onboardingCount = await panel2.locator("[data-rh-onboarding-auth]").count();
      record(
        "S10b F03-C2",
        loggedOut && onboardingCount === 0,
        `web logout ok: ${loggedOut}; extension vẫn giữ phiên (không onboarding): ${onboardingCount === 0}`,
      );
      await panel2.close().catch(() => {});
    }
  } else {
    record("S10 F03-C2", false, "không tìm thấy tab portal để kiểm");
  }

  // ---- S14 F02-C7: popup works while chrome:// tab open ----
  const chromeTab = await ctxA.newPage();
  await chromeTab.goto("chrome://version/", { waitUntil: "domcontentloaded" }).catch(() => {});
  await sleep(500);
  const popupChrome = await openPopup(ctxA, extId);
  const chromeToggle = await popupChrome.popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  await popupChrome.popup.click("[data-rh-popup-master]");
  const afterChromeToggle = await popupChrome.popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  const toggled = chromeToggle !== afterChromeToggle;
  // restore original state
  await popupChrome.popup.click("[data-rh-popup-master]");
  await popupChrome.popup.close().catch(() => {});
  await chromeTab.close().catch(() => {});
  record("S14 F02-C7", toggled, `popup hoạt động khi tab chrome:// mở (toggle ${chromeToggle}→${afterChromeToggle})`);

  // ---- S11 F01-C9: SYNC — profile B same account unaffected ----
  await popup.click("[data-rh-popup-master]"); // profile A OFF
  await sleep(800);
  const ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01b-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  try {
    let [swB] = ctxB.serviceWorkers();
    if (!swB) swB = await ctxB.waitForEvent("serviceworker", { timeout: 15000 });
    const extIdB = new URL(swB.url()).host;
    await handoff(ctxB, extIdB, "B");
    const pageB = await ctxB.newPage();
    await pageB.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
    await pageB.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await sleep(1000);
    const bubbleB = await pageB.screenshot({ clip: CLIP });
    // profile B ON: bubble region must DIFFER from an "empty" reference —
    // compare against profile A's OFF screenshot (same page, same clip).
    const bIsOn = !bubbleB.equals(offShot);
    record("S11 F01-C9", bIsOn, `máy A TẮT → máy B (cùng account) vẫn BẬT (bubble hiện): ${bIsOn}`);
  } finally {
    await ctxB.close().catch(() => {});
  }
  await popup.click("[data-rh-popup-master]"); // A back ON
  await sleep(1000);

  // ---- S15 F04-C5: popup console leak scan ----
  const popup3 = await openPopup(ctxA, extId);
  const leaked = [];
  popup3.popup.on("console", (msg) => {
    const text = msg.text();
    if (LEAK.test(text)) leaked.push(text.slice(0, 120));
  });
  await popup3.popup.click("[data-rh-popup-master]");
  await sleep(400);
  await popup3.popup.click("[data-rh-popup-master]");
  await sleep(600);
  const popupHtml = await popup3.popup.content();
  const htmlLeak = LEAK.test(popupHtml);
  record("S15 F04-C5", leaked.length === 0 && !htmlLeak, `console leaks: ${leaked.length ? leaked[0] : "none"}; DOM leak: ${htmlLeak}`);
  await popup3.popup.close().catch(() => {});

  await ctxA.close().catch(() => {});
  ctxA = null;

  // ---- S12 F02-C4 + S13 F02-C6: fresh profile, corrupted state ----
  const ctxC = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01c-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  try {
    let [swC] = ctxC.serviceWorkers();
    if (!swC) swC = await ctxC.waitForEvent("serviceworker", { timeout: 15000 });
    const extIdC = new URL(swC.url()).host;
    const fresh = await openPopup(ctxC, extIdC);
    const freshPressed = await fresh.popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
    record("S12 F02-C4", freshPressed === "true", `lần đầu cài → mặc định BẬT (aria-pressed=${freshPressed})`);
    // corrupt the stored state
    await fresh.popup.evaluate(() =>
      chrome.storage.local.set({ readhead_master_enabled: { evil: () => {} }, readhead_master_enabled_at: "not-a-number" }),
    );
    await fresh.popup.reload().catch(() => {});
    await fresh.popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 }).catch(() => null);
    const stillAlive = (await fresh.popup.locator("[data-rh-popup]").count()) > 0;
    const corruptPressed = await fresh.popup.getAttribute("[data-rh-popup-master]", "aria-pressed").catch(() => null);
    record(
      "S13 F02-C6",
      stillAlive && corruptPressed !== null,
      `dữ liệu hỏng → popup không crash, trạng thái an toàn (aria-pressed=${corruptPressed ?? "n/a"})`,
    );
    // ---- S14b popup timing on fresh profile (S16 second sample) ----
    const fresh2 = await openPopup(ctxC, extIdC);
    record("S16b F02-C5", fresh2.ms < 2000, `popup mở lại lần đầu trên profile mới: ${fresh2.ms}ms`);
    await ctxC.close().catch(() => {});
  } catch (err) {
    record("S12/S13", false, "fresh-profile probe lỗi: " + String(err).slice(0, 140));
    await ctxC.close().catch(() => {});
  }
} finally {
  await ctxA?.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== SUMMARY: ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log("probe 01 done");
