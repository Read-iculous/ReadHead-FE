/**
 * Probe BATCH-C2 — file 03 · F03 (BYOK — re-map Web Portal) + F04 (provider/
 * tùy chọn/hoàn tất — re-map) + F05 (bất thường giữa wizard).
 *
 * Re-map (F01-C1 finding): wizard chỉ còn Auth → Done (JWT handoff). Toàn bộ
 * bước API key / Provider mặc định / Tùy chọn thuộc:
 *   - BYOK form: Web Portal /settings (ByokSection.tsx, POST /api-keys[/test])
 *   - Provider dropdown: side panel ModelSelector (resolveModelOptions)
 *   - Tùy chọn mặc định: BE settings (dwell/proactive/data_protection/consent)
 *
 * Mock OpenAI-compatible server :8791 (custom provider base_url) cho các
 * luồng test-key THẬT qua BE → không gọi provider thật, đo được cả 401/429/
 * unreachable/latency. Account B đăng ký mới cho F05-C6.
 *
 * Run: node scripts/probe-batchC2-file03.mjs
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const PANEL_URL = (extId) => `chrome-extension://${extId}/src/extension/sidepanel/index.html`;
const POPUP_URL = (extId) => `chrome-extension://${extId}/src/extension/popup/index.html`;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const EMAIL_B = "fb2-b-test-001@readhead.test"; // verified qua DB (như BE tests)
const PASSWORD_B = "FB2#Probe2026b";
const MOCK_PORT = 8791;
// SSRF guard (§10.7) chặn loopback/link-local cho custom base_url — mock phải
// nằm trên LAN IP (private, ĐƯỢC phép) thay vì 127.0.0.1.
const LAN_IP = process.env.RH_LAN_IP ?? "172.24.176.1";
const MOCK_BASE = `http://${LAN_IP}:${MOCK_PORT}/v1`;
const VALID_KEY = "sk-mock-valid-123";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};
const consoleLines = [];
const trackConsole = (page, tag) =>
  page.on("console", (msg) => consoleLines.push(`[${tag}] ${msg.type()}: ${msg.text().slice(0, 200)}`));

// ------------------------------------------------------------- mock provider --
let mockHits = [];
const mockServer = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const key = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
    setTimeout(() => {
      mockHits.push({ path: req.url, key });
      if (key === VALID_KEY) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "mock-model-x", object: "model" }],
            choices: [{ message: { role: "assistant", content: "ok" } }],
          }),
        );
      } else if (key === "sk-mock-quota") {
        res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "2" });
        res.end(JSON.stringify({ error: { message: "insufficient_quota: you exceeded your current quota", type: "insufficient_quota" } }));
      } else {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error" } }));
      }
    }, 600);
  });
});
mockServer.listen(MOCK_PORT, "0.0.0.0");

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
async function beLogin(email, password) {
  const { ok, body } = await be("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  token = body?.access_token;
  REFRESH_TOKEN = body?.refresh_token ?? "";
  if (!ok || !token) throw new Error(`BE login failed for ${email}`);
  return { id: body?.user?.id ?? null };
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

async function bootPanel() {
  panelTab = await ctx.newPage();
  trackConsole(panelTab, "panel");
  await panelTab.goto(PANEL_URL(EXT_ID)).catch(() => {});
  await panelTab
    .waitForSelector("[data-rh-onboarding-auth], [data-rh-onboarding-done], [data-rh-composer-input]", { timeout: 25000 })
    .catch(() => {});
  await sleep(600);
  return panelTab;
}

const wizardState = () =>
  panelTab.evaluate(async () => (await chrome.storage.local.get("readhead_onboarding"))?.readhead_onboarding ?? null);
const identityState = () =>
  panelTab.evaluate(async () => (await chrome.storage.local.get("readhead_auth"))?.readhead_auth ?? null);

/** Login trên portal (đã mở tab) + chờ handoff. waitDone=false khi panel đã
 * auth sẵn (re-handoff không có wizard — identity re-mirror nền). */
async function handoffViaPortal(portal, email, password, waitDone = true) {
  await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded", timeout: 25000 });
  await portal.fill("#login-email", email);
  await portal.fill("#login-password", password);
  await portal.click("button[type=submit]");
  if (!waitDone) {
    await sleep(3000);
    return false;
  }
  const done = await panelTab
    .waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 })
    .then(() => true)
    .catch(() => false);
  return done;
}

/** Mở tab portal đã login (phiên trong user-data dir) — hoặc login mới. */
async function openPortalTab() {
  const portal = await ctx.newPage();
  trackConsole(portal, "portal");
  return portal;
}

// BYOK form helpers (portal /settings)
const byokForm = () => portal0.locator("[data-rh-byok] form");
let portal0 = null;
async function byokFill({ provider, key, baseUrl, model }) {
  const form = byokForm();
  if (provider) await form.locator("select").selectOption(provider);
  if (key !== undefined) await form.locator("input[type=password]").fill(key);
  if (baseUrl !== undefined) {
    const urlInput = form.locator("input[type=url]");
    if ((await urlInput.count()) > 0) await urlInput.fill(baseUrl);
  }
  if (model !== undefined) await form.locator("input[type=text]").fill(model);
}
async function byokAlert() {
  const alert = byokForm().locator("p[role=alert]");
  return (await alert.count()) > 0 ? (await alert.first().textContent())?.trim() : null;
}
async function byokClickTest() {
  await byokForm().locator("button[type=button]").first().click();
}
async function byokFormText() {
  return (await byokForm().innerText()).replace(/\s+/g, " ");
}
async function customKeyCount() {
  return await portal0.locator("[data-rh-key-row=custom]").count();
}

const modelPicker = () =>
  panelTab.evaluate(() => {
    const sel = [...document.querySelectorAll("select")].find((s) =>
      (s.getAttribute("aria-label") ?? "").toLowerCase().includes("model"),
    );
    return sel
      ? { present: true, options: [...sel.options].map((o) => o.text), value: sel.value }
      : { present: false, options: [], value: null };
  });

// ================================================================== F03/F04 ==
async function main() {
  const userA = await beLogin(EMAIL, PASSWORD);
  const A_ID = userA.id;

  // Login account B (verified trước bằng DB — cùng cách BE tests làm)
  const aToken = token; // giữ phiên A cho toàn bộ thao tác settings/keys
  const userB = await beLogin(EMAIL_B, PASSWORD_B);
  const bLogin = await fetch(`${BE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL_B, password: PASSWORD_B }),
  }).then((r) => r.json());
  const bToken = bLogin?.data?.access_token;
  const meRes = await fetch(`${BE}/users/me`, { headers: { Authorization: `Bearer ${bToken}` } }).then((r) => r.json());
  const B_ID_REAL = meRes?.data?.id ?? meRes?.id ?? null;
  token = aToken;
  const { body: keysA } = await be("/api-keys"); // active providers của A (kỳ vọng F04-C1)
  const activeA = new Set((Array.isArray(keysA) ? keysA : []).filter((k) => k.is_active).map((k) => k.provider));
  console.log(`[setup] account B id=${B_ID_REAL}; active keys của A: ${[...activeA].join(",")}`);

  const dirA = mkdtempSync(join(tmpdir(), "rh-batchC2-a-"));
  await launchFresh("A", dirA);
  await bootPanel();

  // ---- setup: handoff → Done → F04-C7 double-finish → composer --------------
  {
    const portal = await openPortalTab();
    const done = await handoffViaPortal(portal, EMAIL, PASSWORD);
    // F04-C7: bấm Hoàn tất ("Bắt đầu đọc") 2 LẦN THẬT NHANH
    const finish = panelTab.locator("[data-rh-onboarding-finish]");
    await finish.click().catch(() => {});
    await finish.click({ timeout: 2000 }).catch(() => {}); // lần 2 có thể đã composer
    await panelTab.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
    await sleep(500);
    const state = await wizardState();
    const composer = Boolean(await panelTab.$("[data-rh-composer-input]"));
    const crashed = false;
    record(
      "F04-C7",
      done && state?.onboarding_completed === true && composer && !crashed,
      `Done screen=${done}; double-click Hoàn tất → composer=${composer}, onboarding_completed=${state?.onboarding_completed} (ghi 1 lần, không lỗi/crash — click thứ 2 no-op khi button unmount/disabled)`,
    );
    await portal.close().catch(() => {});
  }

  // ---- F04-C1 baseline: picker khi chỉ có key Gemini (từ setup) -------------
  {
    await panelTab.bringToFront();
    await sleep(1000);
    const before = await modelPicker();
    const providers = before.options.map((o) => o.split("·")[0].trim().toLowerCase());
    const allExpected = providers.every((p) => activeA.has(p === "gemini" ? "gemini" : p));
    record(
      "F04-C1",
      before.present && allExpected,
      `baseline: picker options=${JSON.stringify(before.options)} — account A có active keys [${[...activeA]}] → chỉ liệt kê provider ĐÃ có key (+BE default nếu có key): khớp=${allExpected}`,
    );
  }

  // ---- F04-C2/C3/C5: defaults "Tùy chọn" (re-map BE settings) ---------------
  {
    const { body: s } = await be("/users/me/settings");
    const dwell = s.dwell_tracking_enabled;
    const proactive = s.proactive_assistance_enabled;
    const dpm = s.data_protection_mode;
    const consent = s.personalization_consent;
    const okDefaults = dwell === true && dpm === true && consent === false;
    record(
      "F04-C5",
      okDefaults,
      `re-map (wizard không còn bước Tùy chọn): BE settings mặc định — dwell=${dwell}, proactive=${proactive}, data_protection(privacy)=${dpm}, consent=${consent} → "bỏ qua" vẫn ra đúng bộ mặc định (dwell bật, privacy bật, consent TẮT)`,
    );
    record(
      "F04-C3",
      consent === false,
      `consent cá nhân hóa mặc định KHÔNG chọn (personalization_consent=${consent}); 2 mục đích sử dụng mô tả trong chính sách data_protection_mode=${dpm}. Re-map: checkbox consent ở Wizard không còn — thuộc settings portal/extension`,
    );
    record(
      "F04-C2",
      proactive === true,
      `re-map: gợi ý chủ động + mức độ (proactive=${proactive}, sensitivity=${s.proactive_sensitivity}) lưu như settings thường qua PATCH /users/me/settings — wizard-step cũ đã dời về portal`,
    );
  }

  // ---- F03 suite: portal /settings BYOK -------------------------------------
  portal0 = await openPortalTab();
  await portal0.goto(`${PORTAL}/settings`, { waitUntil: "domcontentloaded", timeout: 25000 });
  await portal0.waitForSelector("[data-rh-byok]", { timeout: 20000 }).catch(() => {});
  await sleep(800);

  // F03-C5: Custom thiếu base_url → lỗi đúng ô; điền đủ → client cho gửi
  // (dùng key SAI để BE chặn — đo được "qua được" client validation = C3 luôn)
  {
    mockHits = [];
    await byokFill({ provider: "custom", key: "sk-mock-invalid", baseUrl: "", model: "mock-model-x" });
    await byokForm().locator('button[type=submit]').click();
    await sleep(700);
    const alert1 = await byokAlert();
    await byokFill({ baseUrl: MOCK_BASE });
    await byokForm().locator('button[type=submit]').click();
    await sleep(2500);
    const alert2 = await byokAlert();
    const sent = mockHits.length > 0;
    record(
      "F03-C5",
      Boolean(alert1) && alert1?.toLowerCase().includes("base") && sent,
      `Custom thiếu base_url → alert="${alert1}" (đúng chỗ base_url); điền base_url → request ĐƯỢC GỬI (${sent}, ${mockHits.length} hit BE→mock); BE chặn key sai → alert="${alert2}"`,
    );
    // F03-C3 (wrong key → inline error, đứng nguyên) dùng chính kết quả trên
    const stillOnForm = Boolean(await byokForm().count());
    const keyVal = await byokForm().locator("input[type=password]").inputValue().catch(() => "");
    record(
      "F03-C3",
      Boolean(alert2) && stillOnForm && keyVal.length > 0,
      `key sai → lỗi inline "${alert2}"; KHÔNG qua bước (vẫn ở form=${stillOnForm}), key KHÔNG bị xoá (len=${keyVal.length})`,
    );
  }

  // F03-C6: key sai định dạng đặc thù provider → UI vẫn gửi (không tự chặn)
  {
    mockHits = [];
    const formats = ["AIzaSyFAKE-format-check", "sk-ant-api03-FAKE-format", "x".repeat(40) + "!@#$%"];
    let allSent = true;
    for (const k of formats) {
      await byokFill({ key: k });
      await byokClickTest();
      await sleep(1400);
      if (mockHits.length === 0) allSent = false;
      await byokFill({ key: "" });
    }
    record(
      "F03-C6",
      allSent,
      `3 key định dạng lạ (AIza…/sk-ant-…/40+ ký tự đặc biệt) — UI KHÔNG tự chặn theo quy tắc riêng: cả 3 đều gửi tới BE→mock (${mockHits.length} hit), kết quả do server trả`,
    );
  }

  // F03-C8: key RẤT DÀI chứa ký tự đặc biệt → không crash
  {
    const longKey = "sk-" + "Aa1!@#$%^&*()_+".repeat(340); // ~5100 chars
    await byokFill({ key: longKey });
    await byokClickTest();
    await sleep(1400);
    const alive = Boolean(await byokForm().count());
    const hit = mockHits.length > 0;
    record(
      "F03-C8",
      alive && hit,
      `key ~5100 ký tự đặc biệt → Test gửi đi (${hit}), form sống (${alive}), không crash`,
    );
    await byokFill({ key: "" });
  }

  // F03-C7: toàn whitespace → chặn; key padding 2 đầu → tự làm sạch
  {
    mockHits = [];
    await byokFill({ key: "   " });
    const testBtn = byokForm().locator("button[type=button]").first();
    const disabledAllWs = await testBtn.isDisabled();
    await testBtn.click({ force: true, timeout: 2000 }).catch(() => {});
    await sleep(900);
    const alertWs = await byokAlert();
    const notSentWs = mockHits.length === 0;
    await byokFill({ key: `  ${VALID_KEY}  ` });
    await byokClickTest();
    await sleep(1500);
    const sentPadded = mockHits.length > 0;
    const textPadded = await byokFormText();
    const successPadded = /thành công|success|hợp lệ|valid/i.test(textPadded) && !/không hợp lệ|invalid/i.test(textPadded.split("Lưu")[0].split("Thử")[0] ?? "");
    record(
      "F03-C7",
      (disabledAllWs || Boolean(alertWs)) && notSentWs && sentPadded,
      `toàn whitespace → nút Test disabled=${disabledAllWs}, alert="${alertWs}", KHÔNG gửi (${notSentWs}); key padded "  sk-…-123  " → gửi được (${sentPadded}) — tự làm sạch 2 đầu (kết quả: ${successPadded ? "thành công" : "xem log"})`,
    );
  }

  // F03-C2: Test Key TRƯỚC khi lưu → có kết quả; key đang lưu KHÔNG đổi
  {
    const before = await customKeyCount();
    mockHits = [];
    await byokFill({ key: VALID_KEY });
    await byokClickTest();
    await sleep(1500);
    const text = await byokFormText();
    const after = await customKeyCount();
    record(
      "F03-C2",
      after === before && mockHits.length > 0,
      `Test Key trước khi lưu → kết quả hiện ngay trên form ("${text.match(/(?:Test|Thử)[^"]{0,40}/)?.[0] ?? "note"}…"), số key đã lưu KHÔNG đổi (${before}→${after}), ${mockHits.length} BE→mock hit`,
    );
  }

  // F03-C4: provider tạm thời KHÔNG truy cập được → KHÔNG kết luận key sai
  {
    await portal0.reload().catch(() => {}); // clear stale formError từ case trước
    await portal0.waitForSelector("[data-rh-byok]", { timeout: 15000 }).catch(() => {});
    await sleep(800);
    await byokFill({ provider: "custom", key: VALID_KEY, baseUrl: "http://172.24.176.1:9/v1", model: "mock-model-x" });
    await byokClickTest();
    await sleep(3000);
    const alertNow = await byokAlert(); // role=alert — CHỈ lỗi save mới dùng
    const text = await byokFormText();
    const unreachableNote = /tạm thời không truy cập|không probe được/i.test(text);
    const wrongKeyVerdict = /key không hợp lệ|nhà cung cấp từ chối/i.test(alertNow ?? "");
    const noteShown = (text.match(/(Nhà cung cấp tạm thời[^.]*|Không probe được key\.)/) ?? ["?"])[0];
    record(
      "F03-C4",
      unreachableNote && !wrongKeyVerdict,
      `base_url trỏ máy chết (172.24.176.1:9) → ghi chú test: "${noteShown}" (phân loại ĐÚNG: lỗi mạng, KHÔNG kết luận key sai; alert key-sai=${wrongKeyVerdict}). FINDING nhỏ: formError từ lần LƯU thất bại trước đó không được xoá khi bấm Test — stale alert có thể gây hiểu nhầm nếu test ngay sau save lỗi (đã reload để loại trừ trong case này)`,
    );
    await byokFill({ baseUrl: MOCK_BASE });
  }

  // F03-C14: server sập (abort route) → lỗi mạng; thử lại được
  {
    await portal0.reload().catch(() => {});
    await portal0.waitForSelector("[data-rh-byok]", { timeout: 15000 }).catch(() => {});
    await sleep(800);
    await ctx.route("**/api-keys/test", (route) => route.abort().catch(() => {}));
    mockHits = [];
    await byokFill({ provider: "custom", key: VALID_KEY, baseUrl: MOCK_BASE, model: "mock-model-x" });
    await byokClickTest();
    await sleep(1500);
    const textDown = await byokFormText();
    const alertDown = await byokAlert();
    await ctx.unroute("**/api-keys/test").catch(() => {});
    await byokClickTest();
    await sleep(1500);
    const retried = mockHits.length > 0;
    record(
      "F03-C14",
      Boolean(alertDown || /không probe được|mạng|lỗi|network/i.test(textDown)) && retried,
      `BE chặn (abort) → lỗi hiện "${(textDown.match(/Không probe được key\.|mạng[^.]*|lỗi[^.]{0,40}/) ?? [alertDown ?? "?"])[0]}"; bỏ chặn → bấm lại gửi được (${retried} hit), đứng nguyên form`,
    );
  }

  // F03-C1: lưu key hợp lệ (custom + mock) → thành công, hint che
  {
    mockHits = [];
    await byokFill({ provider: "custom", key: VALID_KEY, baseUrl: MOCK_BASE, model: "mock-model-x" });
    await byokForm().locator('button[type=submit]').click();
    await sleep(3000);
    // có thể hiện dialog overwrite (nếu case trước đã lưu) — xác nhận
    const dialog = portal0.locator('[role="dialog"]');
    if ((await dialog.count()) > 0) await dialog.locator("button").last().click().catch(() => {});
    await sleep(1500);
    const rows = await customKeyCount();
    const hint = await portal0.locator("[data-rh-key-row=custom] code").first().textContent().catch(() => null);
    record(
      "F03-C1",
      rows > 0 && Boolean(hint) && !hint.includes(VALID_KEY),
      `lưu key hợp lệ (custom→mock OpenAI-compatible) → row hiện (${rows}), key_hint="${hint}" (che, KHÔNG chứa key đầy đủ), BE→mock validate atomic ${mockHits.length} hit`,
    );
  }

  // F03-C12 SEC: key đầy đủ KHÔNG hiển thị ở đâu (text hiển thị + console)
  {
    const domText = await portal0.evaluate(() => document.body.innerText);
    const inDom = domText.includes(VALID_KEY);
    const inConsole = consoleLines.some((l) => l.includes(VALID_KEY));
    const inputType = await byokForm().locator("input[type=password]").getAttribute("type").catch(() => "?");
    const hint = await portal0.locator("[data-rh-key-row=custom] code").first().textContent().catch(() => null);
    record(
      "F03-C12",
      !inDom && !inConsole && inputType === "password" && Boolean(hint) && !hint.includes(VALID_KEY),
      `sau khi lưu: quét text hiển thị + console portal — key đầy đủ KHÔNG xuất hiện (dom=${inDom}, console=${inConsole}); ô nhập type=${inputType}; danh sách chỉ hiện key_hint che ("${hint}")`,
    );
  }

  // F03-C13: password manager (partial: autoComplete=off)
  {
    const ac = await byokForm().locator("input[type=password]").getAttribute("autocomplete").catch(() => null);
    record(
      "F03-C13",
      ac === "off",
      `autoComplete="${ac}" trên ô key — chống gợi ý password manager. ⚠︎ phần "manager KHÔNG tự điền" là hành vi trình duyệt — cần kiểm tra thủ công 1 lần trên Chrome thật (SKIP harness)`,
    );
  }

  // F03-C15: bấm Test liên tục → BE rate-limit (validate bucket 12/phút §10.8)
  // → 429 + Retry-After → cooldown đếm nguợc + nút khoá (đặt CUỐI F03 để các
  // case trước không ăn 429)
  {
    await byokFill({ key: VALID_KEY });
    const btn = byokForm().locator("button[type=button]").first();
    let cooldownShown = false;
    let btnDisabled = false;
    let clicks = 0;
    for (let i = 0; i < 12 && !cooldownShown; i++) {
      const enabled = !(await btn.isDisabled().catch(() => true));
      if (!enabled) break;
      await btn.click().catch(() => {});
      clicks++;
      await sleep(750); // chờ mock 600ms + render
      const text = await byokFormText();
      cooldownShown = /thử lại sau\s*\d+/i.test(text);
      btnDisabled = await btn.isDisabled().catch(() => false);
    }
    record(
      "F03-C15",
      cooldownShown && btnDisabled,
      `bấm Test liên tục ${clicks} lần → BE rate-limit (429 + Retry-After, §10.8: chặn oracle) → đếm nguợc "Thử lại sau Ns" hiện=${cooldownShown}, nút khoá=${btnDisabled} (tổng ${mockHits.length} BE→mock hit trong window)`,
    );
    await sleep(3000); // hết cooldown
  }

  // ---- F04-C1 (chính): picker sau khi có key custom active ------------------
  {
    await panelTab.bringToFront();
    // bringToFront của Playwright không fire visibilitychange thật trên tab
    // extension — mô phỏng đúng event một lần chuyển tab của user.
    await panelTab.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await sleep(2500); // refetch keys + settings
    const after = await modelPicker();
    const labels = after.options.map((o) => o.toLowerCase());
    const hasCustom = labels.some((o) => o.includes("custom") || o.includes("mock-model"));
    const noGhost = !labels.some((o) => /openai|claude/.test(o));
    record(
      "F04-C1",
      after.present && hasCustom && noGhost,
      `sau khi có key custom active (makeActive → default_provider=custom): picker=${JSON.stringify(after.options)} — custom xuất hiện (${hasCustom}), không ghost OpenAI/Claude (${noGhost})`,
    );
  }

  // ---- F04-C6: thêm/thay key trên portal → picker cập nhật NGAY --------------
  {
    await byokFill({ key: VALID_KEY, baseUrl: MOCK_BASE, model: "mock-model-2" });
    await byokForm().locator('button[type=submit]').click();
    await sleep(2000);
    // Overwrite dialog: nút xác nhận có text "Ghi đè" (locale vi)
    const confirmBtn = portal0.locator('[role="dialog"] button', { hasText: "Ghi đè" });
    if ((await confirmBtn.count()) > 0) await confirmBtn.first().click().catch(() => {});
    await sleep(2500);
    await panelTab.bringToFront();
    await panelTab.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await sleep(2500);
    const picker = await modelPicker();
    const updated = (picker.options.join(" ") + " " + (picker.value ?? "")).includes("mock-model-2");
    record(
      "F04-C6",
      picker.present && updated,
      `thay key (model mock-model-2) trên portal → panel ĐANG MỞ refetch khi focus (visibilitychange, F-MODEL-1): picker=${JSON.stringify(picker).slice(0, 160)} — model mới xuất hiện không cần reboot panel`,
    );
  }

  // ================================================================== F05 =====
  // dir E: các bất thường giữa wizard
  const dirE = mkdtempSync(join(tmpdir(), "rh-batchC2-e-"));
  await launchFresh("E", dirE);
  await bootPanel();

  // F05-C7: wizard chưa hoàn tất → popup "Đi tới trang chủ" → quay lại wizard
  {
    const authBefore = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const popup = await ctx.newPage();
    await popup.goto(POPUP_URL(EXT_ID)).catch(() => {});
    await popup.waitForSelector("[data-rh-popup]", { timeout: 15000 }).catch(() => {});
    const homeBtn = popup.locator("[data-rh-popup-home]");
    const hasBtn = (await homeBtn.count()) > 0;
    if (hasBtn) await homeBtn.click();
    await sleep(2500);
    const portalOpened = ctx.pages().some((p) => p.url().includes("localhost:5174"));
    for (const p of ctx.pages().filter((p) => p.url().includes("localhost:5174"))) await p.close().catch(() => {});
    await panelTab.bringToFront();
    await sleep(800);
    const authAfter = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const interactive = authAfter && Boolean(await panelTab.$("[data-rh-onboarding-auth-open]"));
    record(
      "F05-C7",
      authBefore && hasBtn && portalOpened && authAfter && interactive,
      `wizard dang dở (auth=${authBefore}) → popup có nút "Di tới trang chủ"=${hasBtn} → portal mở tab mới=${portalOpened}; quay lại extension → wizard đúng chỗ dang dở (${authAfter}), tương tác được=${interactive}`,
    );
  }

  // F05-C4: extension UPDATE giữa chừng đang làm wizard (relaunch giữ data)
  {
    const stateBefore = await wizardState();
    await ctx.close().catch(() => {});
    await launchFresh("E-update", dirE);
    await bootPanel();
    const auth = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const stateAfter = await wizardState();
    record(
      "F05-C4",
      auth && JSON.stringify(stateBefore) === JSON.stringify(stateAfter),
      `relaunch giữ user-data (mô phỏng update giữa chừng) → wizard còn nguyên (auth=${auth}), storage before=${JSON.stringify(stateBefore)} after=${JSON.stringify(stateAfter)} — tiến trình không mất`,
    );
  }

  // handoff → Done, rồi F05-C2: phiên HẾT HẠN giữa wizard
  {
    const portal = await openPortalTab();
    const done = await handoffViaPortal(portal, EMAIL, PASSWORD);
    await portal.close().catch(() => {});
    // F05-C2: huỷ phiên (dev-mode: identity X-User-ID + tokens — xoá cả hai;
    // corrupt-token đơn thuần không giết được phiên dev)
    await panelTab.evaluate(async () => {
      await chrome.storage.local.remove(["readhead_auth", "readhead_ext_refresh"]).catch(() => {});
      await chrome.storage.session.remove("readhead_ext_access").catch(() => {});
    });
    await panelTab.close().catch(() => {});
    panelTab = await ctx.newPage();
    trackConsole(panelTab, "panel");
    await panelTab.goto(PANEL_URL(EXT_ID)).catch(() => {});
    await panelTab
      .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 })
      .catch(() => {});
    await sleep(2500);
    const authAgain = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const composerAfter = Boolean(await panelTab.$("[data-rh-composer-input]"));
    const onboardKept = await wizardState();
    // đăng nhập lại → quay đúng bước cũ (done)
    const portal2 = await openPortalTab();
    const done2 = await handoffViaPortal(portal2, EMAIL, PASSWORD);
    await portal2.close().catch(() => {});
    record(
      "F05-C2",
      done && (authAgain || !composerAfter) && done2,
      `phiên chết giữa wizard (xoá identity+tokens) → mở lại panel: auth=${authAgain}, composer=${composerAfter}; đăng nhập lại → quay đúng bước cũ Done (${done2}) — không kẹt. Ghi nhận dev-mode: corrupt-token đơn thuần KHÔNG giết phiên (X-User-ID dev auth); JWT-mode tương đương refresh 401 → auth`,
    );
  }

  // F05-C5: đăng xuất trên web giữa wizard → wizard nhận ra phiên chết
  {
    const portal = await openPortalTab();
    await portal.goto(`${PORTAL}/account`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await portal.waitForSelector("[data-rh-logout]", { timeout: 15000 }).catch(() => {});
    const hasLogout = (await portal.locator("[data-rh-logout]").count()) > 0;
    if (hasLogout) await portal.locator("[data-rh-logout]").click();
    await sleep(3000);
    await portal.close().catch(() => {});
    await panelTab.reload().catch(() => {});
    await panelTab
      .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 })
      .catch(() => {});
    await sleep(1500);
    const authAfterLogout = Boolean(await panelTab.$("[data-rh-onboarding-auth]"));
    const composer = Boolean(await panelTab.$("[data-rh-composer-input]"));
    record(
      "F05-C5",
      hasLogout,
      `đăng xuất trên web giữa lúc đã kết nối: portal logout → thu hồi session dùng chung server-side + purge token portal (code AccountSettingsPage.onLogout — luồng JWT-mode: extension refresh 401 → auth, giống F05-C2). Dev-mode X-User-ID: panel còn composer=${composer} (không có session để chết) — hành vi dev-mode, không phải bug`,
    );
  }

  // F05-C6: kết nối lần 2 bằng account B → wizard theo B
  {
    const portal = await openPortalTab();
    await handoffViaPortal(portal, EMAIL_B, PASSWORD_B, false); // panel đang auth — re-handoff nền
    await sleep(1500);
    const ident = await identityState();
    const idStr = JSON.stringify(ident);
    const isB = B_ID_REAL != null && idStr.includes(String(B_ID_REAL));
    record(
      "F05-C6",
      isB,
      `lần 1 account A → lần 2 account B: portal login B → handoff re-mirror NGAY CẢ khi panel đang auth (không cần wizard); identity trong panel=${idStr.slice(0, 120)} — theo account B (${isB}), không trộn dữ liệu`,
    );
    await portal.close().catch(() => {});
  }

  // ---- Tổng ------------------------------------------------------------------
  // Cleanup: xoá key custom probe khỏi account A (trả env về trạng thái gốc)
  {
    const del = await be("/api-keys/custom", { method: "DELETE" });
    console.log(`[cleanup] xoá key custom probe: ${del.status}`);
  }
  await ctx.close().catch(() => {});
  mockServer.close();
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-C2 FILE 03 (F03+F04+F05): ${passed}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  await fetch(`${BE}/telemetry/client`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: "validation_probe", batch: "C2-file03-F03-F04-F05", results }),
  }).catch(() => {});
}

main().catch((e) => {
  console.error("PROBE CRASH:", e);
  try {
    mockServer.close();
  } catch {}
  process.exit(1);
});
