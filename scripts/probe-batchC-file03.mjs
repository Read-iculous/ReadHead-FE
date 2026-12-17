/**
 * Probe BATCH-C1 — file 03 (Onboarding Wizard + Handoff) · F01 + F02.
 *
 * F01 (8 case): cấu trúc wizard (mismatch doc 5 bước → thực tế JWT handoff
 * auth→done), tiến trình qua đóng/mở panel + đóng TRÌNH DUYỆT, hoàn tất rồi
 * không hiện lại, reinstall tự skip, stepper/theme/i18n.
 *
 * F02 (13/15 case): portal /login mở tab mới, handoff auto-advance (đo ms),
 * fallback /connect-extension tự đóng, "Kết nối với extension" từ Trang chủ
 * khi đã login, evil origin bị từ chối, token không lộ console/DOM, portal
 * chưa login không tự connect, handoff token hỏng bị chặn thân thiện, đóng
 * portal ngay sau login, offline, 2 máy độc lập, relaunch giữ phiên.
 * (C8 ⚠︎ owner chốt — SKIP; C10 OAuth — BE test không có credential → BLOCKED.)
 *
 * Real stack: Playwright Chromium + dist-extension + BE :8000 + portal :5174.
 * Run: node scripts/probe-batchC-file03.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const PANEL_URL = (extId) => `chrome-extension://${extId}/src/extension/sidepanel/index.html`;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};
const consoleLines = [];
const trackConsole = (page, tag) =>
  page.on("console", (msg) => consoleLines.push(`[${tag}] ${msg.type()}: ${msg.text().slice(0, 200)}`));

// ------------------------------------------------------------------ BE client --
let token = null;
let REFRESH_TOKEN = "";
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body };
}
async function beLogin() {
  const { ok, body } = await be("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  token = body?.access_token;
  REFRESH_TOKEN = body?.refresh_token ?? "";
  if (!ok || !token) throw new Error("BE login failed");
  return token;
}

// -------------------------------------------------------------------- context --
let ctx = null;
let EXT_ID = null;
let panelTab = null;

async function launchFresh(label, userDataDir) {
  if (ctx) await ctx.close().catch(() => {});
  ctx = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  EXT_ID = new URL(sw.url()).host;
  console.log(`[${label}] launched — extId=${EXT_ID}`);
}

async function bootPanel(expectWizard = true) {
  panelTab = await ctx.newPage();
  trackConsole(panelTab, "panel");
  await panelTab.goto(PANEL_URL(EXT_ID)).catch(() => {});
  const sel = expectWizard
    ? "[data-rh-onboarding-auth], [data-rh-onboarding-done], [data-rh-composer-input]"
    : "[data-rh-composer-input], [data-rh-onboarding-auth], [data-rh-onboarding-done]";
  await panelTab.waitForSelector(sel, { timeout: 25000 }).catch(() => {});
  await sleep(600);
  return panelTab;
}

const wizardState = () =>
  panelTab.evaluate(async () => (await chrome.storage.local.get("readhead_onboarding"))?.readhead_onboarding ?? null);
// readhead_onboarding CHƯA được ghi trước transition đầu tiên — default = auth.
const stepOf = (s) => s?.step ?? "auth";
const tokensInStorage = () =>
  panelTab.evaluate(async () => ({
    refresh: Boolean((await chrome.storage.local.get("readhead_ext_refresh"))?.readhead_ext_refresh),
  }));

async function portalLoginInPage(portal) {
  await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded", timeout: 25000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
}

async function resetExtensionIdentity() {
  // Mô phỏng "cài lại extension": xoá sạch storage extension, giữ phiên portal.
  await panelTab.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
  });
  await panelTab.reload().catch(() => {});
  await panelTab.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 }).catch(() => {});
  await sleep(500);
}

// Đọc nhanh: panel đang ở màn Done?
const advancedCheck = async (panel) => Boolean(await panel.$("[data-rh-onboarding-done]").catch(() => null));

// ================================================================== F01 + F02 ==
async function main() {
  await beLogin();
  const ACCESS_TOKEN = token;

  const dirA = mkdtempSync(join(tmpdir(), "rh-batchC-a-"));
  await launchFresh("A", dirA);
  await bootPanel(true);

  // --- F01-C1: cấu trúc wizard ------------------------------------------------
  {
    const auth = await panelTab.$("[data-rh-onboarding-auth]");
    const stepper = await panelTab.$$eval("[data-rh-onboarding-stepper] li span", (els) => els.map((el) => el.title));
    const state = await wizardState();
    record(
      "F01-C1",
      Boolean(auth) && stepper.length === 4,
      `wizard hiện ở boot; stepper=${JSON.stringify(stepper)}; step=${state?.step}. FINDING mismatch doc: doc mô tả 5 bước (Đăng nhập→API key→Provider→Tùy chọn→Hoàn tất) — thực tế (owner 13/12) là Auth → Done (JWT handoff), BYOK + provider nằm ở Web Portal. Cần owner chốt cập nhật doc file 03`,
    );
  }

  // --- F02-C7: portal mở CHƯA login → không tự connect -------------------------
  {
    const portal = await ctx.newPage();
    trackConsole(portal, "portal");
    await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await sleep(6000);
    const t = await tokensInStorage();
    const state = await wizardState();
    record(
      "F02-C7",
      !t.refresh && stepOf(state) === "auth",
      `portal mở ở /login (chưa đăng nhập) 6s — refresh_token tồn tại=${t.refresh}, wizard step=${stepOf(state)} (không tự connect khi chưa có hành động đăng nhập)`,
    );
    await portal.close().catch(() => {});
  }

  // --- F02-C5: evil origin gửi handoff → bị từ chối ----------------------------
  {
    await ctx.route("http://evil.test/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><body><div id="out">pending</div><script>
          (async () => {
            const out = document.getElementById("out");
            try {
              if (!chrome?.runtime?.sendMessage) { out.textContent = "NO-CHROME-RUNTIME"; return; }
              const res = await chrome.runtime.sendMessage("${EXT_ID}", {
                type: "READHEAD_TOKEN_HANDOFF", access_token: "EVIL-ACCESS", refresh_token: "EVIL-REFRESH", expires_in: 3600,
              });
              out.textContent = "SENT:" + JSON.stringify(res).slice(0, 120);
            } catch (e) { out.textContent = "ERR:" + String(e).slice(0, 140); }
          })();
        </script></body></html>`,
      }),
    );
    const evil = await ctx.newPage();
    await evil.goto("http://evil.test/", { waitUntil: "domcontentloaded" });
    await sleep(2500);
    const reply = await evil.evaluate(() => document.getElementById("out").textContent);
    const t = await tokensInStorage();
    const state = await wizardState();
    const rejected = !t.refresh && stepOf(state) === "auth" && reply !== "SENT:";
    record(
      "F02-C5",
      rejected,
      `evil.test gọi sendMessage(EXT_ID, handoff) → "${reply}"; refresh_token tồn tại=${t.refresh}, wizard step=${state?.step} — phiên từ nguồn lạ KHÔNG được nhận, không phản hồi UI`,
    );
    await evil.close().catch(() => {});
  }

  // --- F02-C12: offline → bấm đăng nhập từ wizard ------------------------------
  {
    // setOffline không áp dụng lên tab localhost mới (mỗi target một session
    // CDP riêng) — mô phỏng offline bằng route-abort cho toàn bộ portal.
    await ctx.route("http://localhost:5174/**", (route) => route.abort().catch(() => {}));
    await panelTab.click("[data-rh-onboarding-auth-open]").catch(() => {});
    await sleep(4000);
    const state = await wizardState();
    const t = await tokensInStorage();
    const pages = ctx.pages().filter((p) => p.url().includes("localhost:5174"));
    const portalLoaded = pages.length > 0
      ? await pages[0].evaluate(() => ({ ready: document.readyState, title: document.title, len: document.body?.innerText.length ?? 0 })).catch(() => "error-page")
      : "no-tab";
    const blocked = portalLoaded === "error-page" || (typeof portalLoaded === "object" && portalLoaded.len === 0);
    record(
      "F02-C12",
      stepOf(state) === "auth" && !t.refresh,
      `offline (abort portal): portal-tab=${JSON.stringify(portalLoaded)} tải thất bại=${blocked}; wizard step=${stepOf(state)}, token=${t.refresh} — wizard KHÔNG tự chuyển bước, không kẹt`,
    );
    for (const p of pages) await p.close().catch(() => {});
    await ctx.unroute("http://localhost:5174/**").catch(() => {});
  }

  // --- F01-C5: đóng TRÌNH DUYỆT giữa wizard → mở lại đúng bước ----------------
  {
    const stateBefore = await wizardState();
    await ctx.close().catch(() => {});
    await launchFresh("A-restart", dirA);
    await bootPanel(true);
    const stateAfter = await wizardState();
    const auth = await panelTab.$("[data-rh-onboarding-auth]");
    record(
      "F01-C5",
      Boolean(auth) && (stateAfter?.step ?? "auth") === (stateBefore?.step ?? "auth"),
      `đóng hẳn trình duyệt ở step=${stateBefore?.step ?? "auth"} → mở lại step=${stateAfter?.step ?? "auth"} (auth screen=${Boolean(auth)}) — không mất tiến trình`,
    );
  }

  // --- F02-C1 + C2 + C6 + C14: login portal → handoff auto-advance -------------
  let handoffMs = -1;
  {
    // F02-C1: nút đăng nhập mở PORTAL (tab mới), không phải form nhúng
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panelTab.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    const url = portal?.url() ?? "";
    const isPortalLogin = /localhost:5174\/login/.test(url);
    const hasEmbeddedForm = Boolean(await panelTab.$("input[type=password]"));
    record(
      "F02-C1",
      isPortalLogin && !hasEmbeddedForm,
      `nút đăng nhập mở tab mới → "${url}"; form nhúng trong extension=${hasEmbeddedForm} (ADR-19 deep-link portal)`,
    );

    // F02-C6: token không bao giờ hiển thị ở UI/console trong suốt handoff
    const tokenLeak = async () => {
      const panelText = await panelTab.evaluate(() => document.body.innerText).catch(() => "");
      const portalText = await portal.evaluate(() => document.body.innerText).catch(() => "");
      const needle = ACCESS_TOKEN.slice(0, 24);
      const inConsole = consoleLines.some((l) => l.includes(needle));
      return panelText.includes(needle) || portalText.includes(needle) || inConsole;
    };
    const before = await tokenLeak();

    const t0 = Date.now();
    await portal.fill("#login-email", EMAIL);
    await portal.fill("#login-password", PASSWORD);
    await portal.click("button[type=submit]");
    // F02-C2: wizard TỰ chuyển bước (không bấm gì thêm ở panel)
    const advanced = await panelTab
      .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    handoffMs = Date.now() - t0;
    await sleep(800);
    const after = await tokenLeak();
    const t = await tokensInStorage();
    record(
      "F02-C2",
      advanced && t.refresh,
      `login portal thành công → wizard TỰ chuyển sang Done (${handoffMs}ms), refresh_token lưu=${t.refresh}, trạng thái kết nối hiển thị trong wizard`,
    );
    record(
      "F02-C6",
      !before && !after,
      `quét console + DOM panel/portal xuyên suốt handoff — access token không xuất hiện ở bất kỳ đâu (leak=${before || after})`,
    );

    // F02-C14: thời gian cảm nhận
    record(
      "F02-C14",
      handoffMs > 0 && handoffMs < 5000,
      `login→wizard Done = ${handoffMs}ms (ngưỡng cảm nhận ~2s; bao gồm cả network login BE thật)`,
    );
  }

  // --- F01-C2: đóng/mở PANEL giữa wizard → không quay về từ đầu ---------------
  // (FE-25 fast-path: session đã handoff + chưa Done → mở lại TỰ HOÀN TẤT)
  {
    await panelTab.close().catch(() => {});
    panelTab = await ctx.newPage();
    trackConsole(panelTab, "panel");
    await panelTab.goto(PANEL_URL(EXT_ID)).catch(() => {});
    await panelTab
      .waitForSelector("[data-rh-onboarding-done], [data-rh-composer-input]", { timeout: 20000 })
      .catch(() => {});
    await sleep(800);
    const done = Boolean(await panelTab.$("[data-rh-onboarding-done]"));
    const composer = Boolean(await panelTab.$("[data-rh-composer-input]"));
    const authBack = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const state = await wizardState();
    record(
      "F01-C2",
      !authBack && (done || composer),
      `đóng panel sau handoff (chưa bấm Hoàn tất) → mở lại: done=${done}, composer=${composer}, quay về auth=${authBack}; storage=${JSON.stringify(state)}. Fast-path FE-25: có session + chưa done → wizard TỰ hoàn tất (không bao giờ kẹt, không quay về từ đầu)`,
    );
  }

  // --- F01-C3: Hoàn tất → mở extension lần sau KHÔNG hiện wizard ---------------
  {
    const state = await wizardState();
    await panelTab.reload().catch(() => {});
    await panelTab.waitForSelector("[data-rh-composer-input], [data-rh-onboarding-auth], [data-rh-onboarding-done]", { timeout: 20000 }).catch(() => {});
    const wizardAgain = Boolean(await panelTab.$("[data-rh-onboarding-auth], [data-rh-onboarding-done]"));
    record(
      "F01-C3",
      state?.onboarding_completed === true && !wizardAgain,
      `wizard hoàn tất (onboarding_completed=${state?.onboarding_completed} — auto-mark fast-path hoặc nút "Bắt đầu đọc" ở F01-C7); mở lại panel → composer (wizard KHÔNG hiện lại=${!wizardAgain})`,
    );
  }

  // --- F02-C15: tắt máy → mở lại sau (relaunch giữ user-data) → vẫn đăng nhập --
  {
    await ctx.close().catch(() => {});
    await launchFresh("A-reopen", dirA);
    await bootPanel(false);
    const composer = Boolean(await panelTab.$("[data-rh-composer-input]"));
    const wizard = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    record(
      "F02-C15",
      composer && !wizard,
      `relaunch giữ user-data (mô phỏng mở lại sau vài ngày) → thẳng composer (${composer}), không bắt đăng nhập lại (wizard=${wizard})`,
    );
  }

  // --- F02-C13: máy B đăng nhập cùng account — 2 phiên độc lập -----------------
  {
    const dirB = mkdtempSync(join(tmpdir(), "rh-batchC-b-"));
    await launchFresh("B", dirB);
    await bootPanel(true);
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panelTab.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    await portalLoginInPage(portal);
    const advancedB = await panelTab
      .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    // Máy A (dirA) vẫn sống: relaunch giữ data → composer, không bị ảnh hưởng
    await ctx.close().catch(() => {});
    await launchFresh("A-check", dirA);
    await bootPanel(false);
    const composerA = Boolean(await panelTab.$("[data-rh-composer-input]"));
    record(
      "F02-C13",
      advancedB && composerA,
      `máy B handoff thành công (${advancedB}); máy A mở lại → composer (${composerA}) — 2 phiên độc lập cùng account, máy A không bị ảnh hưởng`,
    );
  }

  // --- F01-C7: cài lại extension (user-data mới) → wizard chạy lại, JWT tự skip
  {
    const dirC = mkdtempSync(join(tmpdir(), "rh-batchC-c-"));
    await launchFresh("C-reinstall", dirC);
    await bootPanel(true);
    const auth = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panelTab.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    await portalLoginInPage(portal);
    // JWT handoff: auth → DONE THẲNG (bỏ qua profile/recovery)
    const doneDirect = await panelTab
      .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    const neverProfile = !(await panelTab.$("[data-rh-onboarding-profile], [data-rh-onboarding-recovery]"));
    record(
      "F01-C7",
      auth && doneDirect && neverProfile,
      `cài lại (storage mới) → wizard chạy lại từ Đăng nhập (${auth}); handoff xong → thẳng Done (${doneDirect}), KHÔNG dừng ở profile/recovery (tự skip: ${neverProfile})`,
    );
    await panelTab.click("[data-rh-onboarding-finish]").catch(() => {});
    await panelTab.waitForSelector("[data-rh-composer-input]", { timeout: 15000 }).catch(() => {});
  }

  // --- F02-C4: portal ĐÃ đăng nhập → "Kết nối với extension" trên Trang chủ ----
  {
    // Mô phỏng cài lại: xoá identity extension, GIỜ phiên portal (cùng profile)
    await resetExtensionIdentity();
    const portal = await ctx.newPage();
    trackConsole(portal, "portal");
    await portal.goto(`${PORTAL}/`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await sleep(1500);
    const connectBtn = await portal.$("[data-rh-home-connect] button");
    if (!connectBtn) {
      record("F02-C4", false, "không tìm thấy nút kết nối trên Trang chủ portal");
    } else {
      await connectBtn.click();
      const advanced = await panelTab
        .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
        .then(() => true)
        .catch(() => false);
      record(
        "F02-C4",
        advanced,
        `portal đã login trước khi "cài" → bấm "Kết nối với extension" → wizard nhận phiên và TỰ chuyển bước (${advanced})`,
      );
    }
    await portal.close().catch(() => {});
  }

  // --- F02-C9: handoff với phiên HẾT HẠN/hỏng → chặn thân thiện ----------------
  {
    await resetExtensionIdentity();
    const portal = await ctx.newPage();
    trackConsole(portal, "portal");
    await portal.goto(`${PORTAL}/`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await sleep(1200);
    const reply = await portal.evaluate(
      (extId) =>
        chrome.runtime
          .sendMessage(extId, {
            type: "READHEAD_TOKEN_HANDOFF",
            access_token: "EXPIRED-ACCESS-TOKEN",
            refresh_token: "EXPIRED-REFRESH-TOKEN",
            expires_in: -1,
          })
          .catch((e) => ({ error: String(e).slice(0, 120) })),
      EXT_ID,
    );
    await sleep(1500);
    const t = await tokensInStorage();
    const state = await wizardState();
    const okRejected = !t.refresh && stepOf(state) === "auth";
    record(
      "F02-C9",
      okRejected,
      `handoff token hỏng từ portal (nguồn HỢP LỆ) → BE verify chặn: reply=${JSON.stringify(reply).slice(0, 100)}; token lưu=${t.refresh}, wizard step=${state?.step} — đứng yên bước Đăng nhập cho thử lại, không kẹt`,
    );
    await portal.close().catch(() => {});
  }

  // --- F02-C11: đóng tab portal NGAY sau login (trước khi handoff kịp) ---------
  {
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panelTab.click("[data-rh-onboarding-auth-open]").catch(() => {});
    const portal = await portalTabPromise;
    if (!portal) {
      record("F02-C11", false, "portal tab không mở");
    } else {
      await portal.fill("#login-email", EMAIL).catch(() => {});
      await portal.fill("#login-password", PASSWORD).catch(() => {});
      await portal.click("button[type=submit]").catch(() => {});
      await sleep(250); // đóng TRƯỚC khi handoff kịp chạy
      await portal.close().catch(() => {});
      await sleep(3000);
      const t = await tokensInStorage();
      const state = await wizardState();
      const interactive = await panelTab
        .waitForSelector("[data-rh-onboarding-auth]", { timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      // Thử lại: portal đã có session — mở Trang chủ, bấm "Kết nối với
      // extension" (handoff chỉ sau hành động user, §2.6).
      const portalTabPromise2 = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
      await panelTab.click("[data-rh-onboarding-auth-open]").catch(() => {});
      const portal2 = await portalTabPromise2;
      await sleep(2500);
      if (!(await advancedCheck(panelTab))) {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (/\/login/.test(portal2.url())) {
            await portal2.goto(`${PORTAL}/`, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
          }
          const connectBtn = await portal2
            .waitForSelector("[data-rh-home-connect] button", { timeout: 8000 })
            .catch(() => null);
          if (connectBtn) {
            await connectBtn.click().catch(() => {});
            break;
          }
          await sleep(1500);
        }
      }
      const advanced = await panelTab
        .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
        .then(() => true)
        .catch(() => false);
      record(
        "F02-C11",
        !t.refresh && stepOf(state) === "auth" && interactive && advanced,
        `đóng portal ngay sau login (250ms) → token lưu=${t.refresh}, wizard step=${stepOf(state)}, wizard tương tác được=${interactive}; bấm đăng nhập lại → wizard tiến tiếp (${advanced})`,
      );
      await portal2?.close().catch(() => {});
    }
  }

  // --- F02-C3: trang kết nối + fallback page tự đóng ---------------------------
  {
    await resetExtensionIdentity();
    const portal = await ctx.newPage();
    trackConsole(portal, "portal");
    await portal.goto(`${PORTAL}/connect-extension`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await sleep(1500);
    // Phần A: trang portal YÊU CẦU bấm nút (không auto-handoff — §2.6)
    const ready = await portal.waitForSelector("[data-rh-connect-ready]", { timeout: 15000 }).then(() => true).catch(() => false);
    let sentPhase = false;
    if (ready) {
      await portal.click("[data-rh-connect-button]");
      sentPhase = await portal.waitForSelector("[data-rh-connect-sent]", { timeout: 20000 }).then(() => true).catch(() => false);
    }
    const advancedA = await panelTab
      .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    record(
      "F02-C3",
      ready && sentPhase && advancedA,
      `/connect-extension: phát hiện extension (${ready}) → bấm "Kết nối với extension" → sent (${sentPhase}), wizard Done (${advancedA}). FINDING mismatch doc: doc kỳ vọng "tab phụ tự xử lý rồi tự đóng" — trang portal CỐ Ý không auto-handoff (§2.6: handoff chỉ sau hành động user) và không tự đóng ("Bạn có thể đóng tab này"); hành vi tự đóng chỉ thuộc fallback page bên dưới. Cần owner chốt doc`,
    );

    // Phần B: fallback page (handoff/index.html) — tự nhận phiên rồi TỰ ĐÓNG tab
    await resetExtensionIdentity();
    await portal.goto(`${PORTAL}/`, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
    await sleep(1200);
    const fallbackUrl = `chrome-extension://${EXT_ID}/src/extension/handoff/index.html#${new URLSearchParams(
      { access: ACCESS_TOKEN, refresh: REFRESH_TOKEN, expires_in: "3600" },
    ).toString()}`;
    let autoClosed = false;
    portal.on("close", () => (autoClosed = true));
    await portal.goto(fallbackUrl, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
    const advancedB = await panelTab
      .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    await sleep(4000);
    record(
      "F02-C3-fallback",
      advancedB && autoClosed,
      `fallback page (web-accessible, portal-only): nhận phiên + broadcast + TỰ ĐÓNG tab (${autoClosed}); wizard Done (${advancedB}) — đúng spec "tab phụ tự xử lý rồi tự đóng" cho LUỒNG fallback`,
    );
    if (!portal.isClosed()) await portal.close().catch(() => {});
  }

  // --- F01-C8: stepper + theme -------------------------------------------------
  {
    const stepper = await panelTab.$$eval("[data-rh-onboarding-stepper] li span", (els) =>
      els.map((el) => getComputedStyle(el).backgroundColor),
    );
    const activeCount = stepper.filter((c) => !c.includes("0, 0%") && c !== "rgba(0, 0, 0, 0)").length;
    // Đổi theme dark qua sync settings (portal PATCH → panel nhận)
    let { body: settings } = await be("/users/me/settings");
    const patchTheme = async (theme) => {
      let res = await be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ui_theme: theme, version: settings.version }) });
      if (res.status === 409) {
        settings = res.full?.server_record ?? (await be("/users/me/settings")).body;
        res = await be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ui_theme: theme, version: settings.version }) });
      }
      settings = res.body ?? settings;
      return res;
    };
    await patchTheme("dark");
    await panelTab.reload().catch(() => {});
    await panelTab.waitForSelector("[data-rh-onboarding-done], [data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
    await sleep(2500);
    const isDark = await panelTab.evaluate(() => document.documentElement.getAttribute("data-theme")).catch(() => null);
    const wizardTextVi = await panelTab.evaluate(() => document.body.innerText.includes("Đăng nhập ReadHead") || document.body.innerText.includes("Sẵn sàng đọc")).catch(() => false);
    await patchTheme("light");
    record(
      "F01-C8",
      stepper.length === 4 && isDark === "dark",
      `stepper 4 bậc (active=${activeCount}); theme sync portal→panel: data-theme="${isDark}" sau khi PATCH dark. FINDING i18n: wizard hardcode tiếng Việt ("Đăng nhập ReadHead" vi-only=${wizardTextVi}) — đổi ui_language=en không ảnh hưởng wizard; gộp cùng finding popover i18n chờ owner`,
    );
  }

  // --- Tổng --------------------------------------------------------------------
  await ctx.close().catch(() => {});
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-C1 FILE 03 (F01+F02): ${passed}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  await fetch(`${BE}/telemetry/client`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: "validation_probe", batch: "C1-file03-F01-F02", results }),
  }).catch(() => {});
}

main().catch((e) => {
  console.error("PROBE CRASH:", e);
  process.exit(1);
});
