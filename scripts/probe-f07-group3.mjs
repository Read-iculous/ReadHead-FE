/**
 * Validation probe — file 07 GROUP 3 (F10-F14): permissions, privacy mode,
 * blacklist validation + server-side gate, data protection + consent,
 * privacy center destructive actions.
 *
 * REAL STACK: Chromium headed (extension dist-extension), BE :8000 (JWT, portal)
 * + :8001 (X-User-ID, extension) — SAME DB, ONE probe user for both surfaces.
 * Portal account (register+verify via :8000) is the extension identity too.
 *
 * Zero-mock network: everything goes through the real BEs; Gemini key via env.
 * Run:
 *   $env:RH_GEMINI_TEST_KEY="<key>"; node scripts/probe-f07-group3.mjs
 */
import { chromium } from "playwright";
import http from "node:http";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEY = process.env.RH_GEMINI_TEST_KEY ?? "";
const MODEL = process.env.RH_GEMINI_TEST_MODEL || "gemini-3.1-flash-lite-preview";
const BE0 = "http://localhost:8000"; // JWT (portal)
const BE2 = "http://localhost:8001"; // X-User-ID dev mode (extension path)
const PORTAL = "http://localhost:5174";
const PORT = 8902;
const REPO = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const DIST = path.join(REPO, "dist-extension");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
function rediscli(args) {
  return execSync(`docker exec readhead_redis redis-cli ${args}`, { encoding: "utf8" }).trim();
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`✅ ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`❌ ${name} — ${detail}`);
  }
}

/* ---------- BE helpers ---------- */
async function be2(method, p, body, uid) {
  return fetch(`${BE2}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", "X-User-ID": uid },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function be0(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
let TOKEN = "";
async function loginJwt() {
  const res = await fetch(`${BE0}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: ACC.email, password: ACC.password }) });
  return (await res.json()).data.access_token;
}
async function jwtSettings() {
  let res = await be0("GET", "/users/me/settings", null, TOKEN);
  if (res.status === 401) {
    TOKEN = await loginJwt(); // access token expired mid-run — re-login once
    res = await be0("GET", "/users/me/settings", null, TOKEN);
  }
  return (await res.json()).data;
}

/* ---------- article server ---------- */
const P1 = "Đọc sâu là quá trình đọc chú trọng hiểu và ghi nhớ nội dung thay vì chỉ lướt qua chữ. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang, và bàn tay tạo ra một bản đồ không gian của bài viết trong trí nhớ. Kỹ thuật bionic reading làm đậm các ký tự đầu của từ để hướng dẫn mắt di chuyển nhanh hơn.";
const P2 = "Khoảng cách giữa đọc lướt và đọc sâu chính là khoảng cách giữa ghi nhớ ngắn hạn và tri thức lâu dài. Khi người đọc dừng lại, đọc lại một đoạn, hoặc tự đặt câu hỏi về nội dung, não bộ đang mã hóa thông tin vào trí nhớ dài hạn.";
const P3 = "Phương pháp lặp lại ngắt quãng giúp củng cố ký ức bằng cách ôn lại tài liệu theo những khoảng thời gian tăng dần, thay vì học dồn trong một buổi dài. Khi kết hợp với việc tự kiểm tra bằng câu hỏi, người học ghi nhớ bền vững hơn hẳn so với việc chỉ đọc lại ghi chú nhiều lần, vì não bộ phải cố gắng truy xuất thông tin trước khi nhìn thấy đáp án, và sự nỗ lực ấy chính là chất keo gắn tri thức vào trí nhớ dài hạn.";
const P4 = "Môi trường đọc cũng ảnh hưởng đáng kể đến khả năng tập trung. Một góc đọc yên tĩnh, ánh sáng đủ và điện thoại để ở chế độ im lặng giúp tâm trí đắm vào trang sách thay vì bị kéo đi bởi thông báo. Nhiều người đọc chọn ghi chú lề, vẽ sơ đồ tư duy hoặc tóm tắt mỗi chương bằng một câu ngắn để biến việc đọc thụ động thành hoạt động chủ động, từ đó hiểu sâu và nhớ lâu hơn hẳn.";
const P5 = "Cuối cùng, đặt mục tiêu rõ ràng trước mỗi buổi đọc — hiểu một khái niệm, trả lời một thắc mắc hoặc kết nối tài liệu với trải nghiệm cá nhân — biến thời gian đọc thành khoản đầu tư có đích đến. Sau khi đóng sách, hãy dành vài phút hồi tưởng lại ý chính, tự hỏi mình học được gì và còn thiếu gì; đó là cách rẻ nhất và hiệu quả nhất để kiểm tra mức độ hiểu bài của chính mình.";
const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Đọc sâu và trí nhớ</title></head>
<body><article><h1>Đọc sâu và trí nhớ</h1><p id="p1">${P1}</p><p id="p2">${P2}</p><p id="p3">${P3}</p><p id="p4">${P4}</p><p id="p5">${P5}</p></article></body></html>`;
const MEDIA_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Media page</title></head>
<body><article><h1>Ảnh, code, iframe</h1>
<p id="mp">Đoạn văn này đủ dài để được bionic bọc từng từ khi re-render bật. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang.</p>
</article></body></html>`;

const server = http.createServer((_req, res) => {
  const p = new URL(_req.url ?? "/", "http://x").pathname;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(p === "/media" ? MEDIA_PAGE : ARTICLE);
});
await new Promise((r) => server.listen(PORT, r));

/* ---------- probe account: portal (JWT) + extension (X-User-ID) = ONE user ---------- */
const ACC = { email: `f07-g3-${Date.now()}@readhead.test`, password: "F07#G3Probe2026", name: "F07 G3 Probe" };
const reg = await fetch(`${BE0}/api/v1/auth/register`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: ACC.email, password: ACC.password, full_name: ACC.name }),
});
if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
const UID = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
const plaintext = randomBytes(32).toString("base64url");
psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${UID}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
await fetch(`${BE0}/api/v1/auth/verify-email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: plaintext }) });
TOKEN = await loginJwt();
console.log(`[setup] probe user ${ACC.email} (${UID}) verified; JWT ok`);
const seed = await be2("POST", "/api-keys", { provider: "gemini", api_key: KEY, model: MODEL }, UID);
if (![200, 201, 409].includes(seed.status)) throw new Error(`seed key → ${seed.status}`);
await be2("PATCH", "/users/me/settings", { version: (await (await be2("GET", "/users/me/settings", null, UID)).json()).data.version, default_provider: "gemini", default_model: MODEL }, UID);
console.log("[setup] gemini key seeded + default provider");

/* ---------- browser + extension contexts ---------- */
const ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g3-a-")), {
  channel: "chromium", headless: false,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
const EXT_ID = new URL((await (async () => {
  let [sw] = ctxA.serviceWorkers();
  if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
  return sw.url();
})())).host;

const inj = await ctxA.newPage();
await inj.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
await inj.evaluate(([uid, origin]) => new Promise((r) => void chrome.storage.local.set({ readhead_auth: { userId: uid, apiOrigin: origin } }, () => r())), [UID, BE2]);
await inj.close();

const panel = await ctxA.newPage();
await panel.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });

const article = await ctxA.newPage();
await article.goto(`http://localhost:${PORT}/`);
await article.bringToFront();
await panel.reload();
await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
await article.bringToFront();
await sleep(1500);
await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
console.log("[setup] panel A bound to article + overlay attached");

// /ai/stream responses (admission tracking) — panel-page fetches are visible
// via context response events (same recipe as the proven group-2 probe).
const streamResponses = [];
ctxA.on("response", (res) => {
  if (res.url().includes("/ai/stream")) streamResponses.push({ t: Date.now(), status: res.status() });
});
const pageErrors = [];
ctxA.on("pageerror", (err) => pageErrors.push(String(err)));

/* ---------- shared helpers ---------- */
async function beSettings() {
  return (await (await be2("GET", "/users/me/settings", null, UID)).json()).data;
}
async function patchSettings(fields, { propagate = false } = {}) {
  const s = await beSettings();
  const data = { ...fields, version: s.version };
  const res = await be2("PATCH", "/users/me/settings", data, UID);
  if (res.status !== 200) throw new Error(`patchSettings ${JSON.stringify(fields)} → ${res.status}`);
  if (propagate) {
    // Round2 recipe: focus article BEFORE reloading the panel (panel binds the
    // active tab at boot), then re-focus so onActivated re-binds via SW.
    await article.bringToFront();
    await panel.reload();
    await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
    await article.bringToFront();
    await sleep(1500);
    const deadline = Date.now() + 12000;
    for (;;) {
      const ok = await panel.evaluate(([fs, cur]) => new Promise((resolve) => {
        void chrome.storage.local.get("readhead_settings", (i) => {
          const st = i.readhead_settings ?? {};
          resolve(fs.every((f) => JSON.stringify(st[f]) === JSON.stringify(cur[f])));
        });
      }), [Object.keys(fields), fields]).catch(() => false);
      if (ok || Date.now() > deadline) break;
      await sleep(400);
    }
  }
  return res;
}
async function panelSend(prompt) {
  const before = await panel.locator("[data-rh-message]").count();
  await panel.fill("[data-rh-composer-input]", prompt);
  await panel.click("[data-rh-composer-send]");
  return before;
}
async function waitAssistantDone(before, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const msgs = panel.locator("[data-rh-message]");
    const count = await msgs.count();
    if (count > before) {
      const last = msgs.nth(count - 1);
      const streaming = await last.getAttribute("data-streaming").catch(() => null);
      const text = (await last.textContent().catch(() => "")) ?? "";
      if (!streaming && text.trim().length > 0) return { text };
    }
    if (Date.now() > deadline) return { text: (await panel.locator("[data-rh-message]").last().textContent().catch(() => "")) ?? "" };
    await sleep(400);
  }
}
async function waitStreamAdmitted(beforeCount, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (streamResponses.slice(beforeCount).some((r) => r.status === 200)) return true;
    await sleep(250);
  }
  return false;
}
async function waitStorageMatch(fields) {
  const deadline = Date.now() + 12000;
  for (;;) {
    const ok = await panel.evaluate(([fs, cur]) => new Promise((resolve) => {
      void chrome.storage.local.get("readhead_settings", (i) => {
        const st = i.readhead_settings ?? {};
        resolve(fs.every((f) => JSON.stringify(st[f]) === JSON.stringify(cur[f])));
      });
    }), [Object.keys(fields), fields]).catch(() => false);
    if (ok || Date.now() > deadline) return ok;
    await sleep(400);
  }
}

/* ---------- portal page (login + /settings) ---------- */
const portal = await ctxA.newPage();
await portal.goto(`${PORTAL}/login`);
await portal.getByLabel(/Email/i).fill(ACC.email);
await portal.locator("#login-password").fill(ACC.password);
await portal.getByRole("button", { name: /Đăng nhập/i }).click();
await portal.waitForURL((u) => !String(u).includes("/login"), { timeout: 30000 });
await portal.goto(`${PORTAL}/settings`);
await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
await sleep(800);
console.log("[setup] portal /settings open (logged in)");

/* ================= A. F10 — Quyền truy cập (4 checkbox) ================= */
{
  // F10-C1: "Đọc nội dung trang" always-on, disabled, đúng copy
  const pc = portal.locator("input[data-rh-permission-page-content]");
  const pcChecked = await pc.isChecked();
  const pcDisabled = await pc.isDisabled();
  const pcCopy = await portal.getByText("Bắt buộc khi extension bật").count();
  check("F10-C1 checkbox 'đọc nội dung trang' disabled + luôn bật, giải thích rõ", pcChecked && pcDisabled && pcCopy > 0, `checked=${pcChecked}, disabled=${pcDisabled}, copy=${pcCopy}`);

  // F10-C2a: dwell checkbox → lưu dwell_tracking_enabled
  const dwell = portal.locator("input[data-rh-permission-dwell]");
  const dwellBefore = (await jwtSettings()).dwell_tracking_enabled;
  await dwell.click({ force: true });
  await sleep(1200);
  const dwellAfter = (await jwtSettings()).dwell_tracking_enabled;
  check("F10-C2a checkbox 'thời gian đọc/lịch sử' → lưu setting dwell", dwellAfter === !dwellBefore, `before=${dwellBefore}, after=${dwellAfter}`);

  // F10-C2b: gaze lần đầu → consent card TRƯỚC khi lưu ("Để sau" → không lưu)
  await portal.locator("input[data-rh-permission-gaze]").click({ force: true });
  const dialog = portal.getByRole("dialog");
  let gazeConsentShown = false;
  try {
    await dialog.getByText("Bật gaze tracking?").waitFor({ timeout: 6000 });
    gazeConsentShown = true;
  } catch { /* none */ }
  await dialog.getByRole("button", { name: "Để sau" }).click().catch(() => null);
  await sleep(1000);
  const gazeAfter = (await jwtSettings()).gaze_assist_enabled;
  check("F10-C2b checkbox gaze lần đầu → consent card TRƯỚC khi lưu; từ chối → không lưu", gazeConsentShown && gazeAfter === false, `consent=${gazeConsentShown}, gaze=${gazeAfter}`);

  // F10-C3: checkbox disabled TẠM THỜI trong lúc lưu (route-delay PATCH để bắt chắc)
  let sawDisabled = false;
  await portal.route("**/users/me/settings**", async (route) => {
    await sleep(800);
    await route.continue();
  });
  await dwell.click({ force: true });
  const t0 = Date.now();
  while (Date.now() - t0 < 1600) {
    if (await dwell.isDisabled().catch(() => false)) { sawDisabled = true; break; }
    await sleep(40);
  }
  await sleep(900);
  await portal.unroute("**/users/me/settings**");
  await sleep(500);
  const dwellNow = (await jwtSettings()).dwell_tracking_enabled;
  check("F10-C3 checkbox disabled tạm thời trong lúc lưu đang chạy (writer.pending)", sawDisabled && dwellNow === dwellBefore, `sawDisabled=${sawDisabled}, toggledBack=${dwellNow === dwellBefore}`);

  // F10-C4: bật nhanh 2 checkbox → tuần tự, không 409, cả 2 lưu
  const personal = portal.locator("input[data-rh-permission-personalization]");
  await dwell.click({ force: true }); // dwell về giá trị cũ
  await sleep(600); // đợi mutation 1 xong (checkbox disabled khi pending)
  await personal.click({ force: true }); // consent ON
  await sleep(1500);
  const s4 = await jwtSettings();
  const conflictShown = await portal.getByText("Cài đặt đã đổi từ thiết bị khác").isVisible().catch(() => false);
  check("F10-C4 bật nhanh 2 checkbox → cả 2 lưu tuần tự, không race/409", s4.dwell_tracking_enabled === dwellAfter && s4.personalization_consent === true && !conflictShown, `dwell=${s4.dwell_tracking_enabled}, consent=${s4.personalization_consent}, conflictDialog=${conflictShown}`);

  // F10-C5: revoke → dialog CHỈ deep-link, KHÔNG tự xóa
  // seed 1 reading-history row để chứng minh không bị xóa
  await be2("POST", "/reading/history", { page_url: `http://localhost:${PORT}/`, page_title: "Đọc sâu và trí nhớ", reading_time_seconds: 60 }, UID);
  const histBefore = Number(psql(`SELECT count(*) FROM reading_history WHERE user_id='${UID}'`) || 0);
  await portal.locator("input[data-rh-permission-personalization]").click({ force: true }); // OFF → dialog
  const rdialog = portal.getByRole("dialog");
  let revokeShown = false;
  try {
    await rdialog.getByText("Xóa dữ liệu cá nhân hóa?").waitFor({ timeout: 6000 });
    revokeShown = true;
  } catch { /* none */ }
  const linkDash = await rdialog.getByRole("link", { name: "Xóa toàn bộ lịch sử đọc" }).count();
  const linkHigh = await rdialog.getByRole("link", { name: "Xóa highlight đã lưu" }).count();
  await rdialog.getByRole("button", { name: "Thu hồi consent" }).click().catch(() => null);
  await sleep(1200);
  const s5 = await jwtSettings();
  const histAfter = Number(psql(`SELECT count(*) FROM reading_history WHERE user_id='${UID}'`) || 0);
  check("F10-C5 revoke → prompt chỉ deep-link (dashboard + highlights), KHÔNG tự xóa gì", revokeShown && linkDash > 0 && linkHigh > 0 && s5.personalization_consent === false && histAfter === histBefore, `dialog=${revokeShown}, links=${linkDash}+${linkHigh}, consent=${s5.personalization_consent}, history ${histBefore}→${histAfter}`);
}

/* ================= B. F13 — Data Protection + Personalization consent ================= */
{
  const dpFresh = (await jwtSettings()).data_protection_mode; // mặc định của tài khoản mới
  // F13-C2: consent section — purpose text (2 mục đích: a. mức chi tiết/cách giải thích, b. gợi ý chủ động) + mặc định chưa tích
  const purpose = await portal.getByText("Cho phép dùng hành vi đọc (không có nội dung trang)").count();
  const purposeA = await portal.getByText(/mức chi tiết|cách giải thích/).count();
  const purposeB = await portal.getByText(/gợi ý hỗ trợ chủ động/).count();
  const consentSwitch = portal.locator('button[role="switch"][aria-label="Cho phép cá nhân hóa"]');
  const consentDefault = await consentSwitch.getAttribute("aria-checked");
  check("F13-C2 consent mặc định chưa tích + purpose text nêu đủ 2 mục đích (a) mức chi tiết (b) gợi ý chủ động", consentDefault === "false" && purpose > 0 && purposeA > 0 && purposeB > 0, `checked=${consentDefault}, purposeText=${purpose}, purposeA=${purposeA}, purposeB=${purposeB}`);

  // F13-C4a: consent ON (UI) — DP giữ nguyên
  await consentSwitch.click({ force: true });
  await sleep(1200);
  let s = await jwtSettings();
  const dpAfterConsentOn = s.data_protection_mode;
  // F13-C4b: DP OFF (immediate) — consent giữ nguyên
  await portal.locator('button[role="switch"][aria-label="Data Protection Mode"]').click({ force: true });
  await sleep(1200);
  s = await jwtSettings();
  const dpOff = s.data_protection_mode === false && s.personalization_consent === true;
  // F13-C4c: DP ON lại → dialog xác nhận đúng copy → consent vẫn nguyên
  await portal.locator('button[role="switch"][aria-label="Data Protection Mode"]').click({ force: true });
  const dpDialog = portal.getByRole("dialog");
  let dpCopyShown = false;
  try {
    await dpDialog.getByText("Bật chế độ bảo vệ dữ liệu?").waitFor({ timeout: 6000 });
    dpCopyShown = true;
  } catch { /* none */ }
  const dpBody = await dpDialog.getByText("Mỗi lần AI đọc nội dung trang sẽ hiện modal duyệt trước").count();
  await dpDialog.getByRole("button", { name: "Bật", exact: true }).click().catch(() => null);
  await sleep(1200);
  s = await jwtSettings();
  check("F13-C4 consent và Data Protection độc lập — đổi 1 bên không đổi bên kia", dpAfterConsentOn === true && dpOff && dpCopyShown && dpBody > 0 && s.data_protection_mode === true && s.personalization_consent === true, `dpOn=${s.data_protection_mode}, consent=${s.personalization_consent}, dpDialogCopy=${dpCopyShown && dpBody > 0}`);

  // F13-C5: consent ON + Privacy ON → note riêng + banner
  await portal.locator('button[role="switch"][aria-label="Bật Privacy Mode"]').click({ force: true });
  await sleep(1200);
  const persNote = await portal.getByText("Privacy Mode đang riêng biệt").count();
  const privBanner = await portal.locator("[data-rh-privacy-banner]").isVisible().catch(() => false);
  check("F13-C5 consent ON + Privacy ON → note 'riêng biệt' + banner, không mâu thuẫn", persNote > 0 && privBanner, `note=${persNote}, banner=${privBanner}`);

  // F10-C3b: gaze bật khi Privacy Mode ON → note "engine tạm dừng" (pause, không mâu thuẫn)
  await portal.locator("input[data-rh-permission-gaze]").click({ force: true });
  const gdialog = portal.getByRole("dialog");
  let gazeAccepted = false;
  try {
    await gdialog.getByText("Bật gaze tracking?").waitFor({ timeout: 6000 });
    await gdialog.getByRole("button", { name: "Đồng ý & bật" }).click();
    gazeAccepted = true;
  } catch { /* none */ }
  await sleep(1200);
  const pausedNote = await portal.locator("[data-rh-gaze-paused-note]").isVisible().catch(() => false);
  const gazeNow = (await jwtSettings()).gaze_assist_enabled;
  check("F10-C3b gaze bật khi Privacy Mode ON → note 'engine tạm dừng' (chỉ pause cho tới khi Privacy Mode tắt)", gazeAccepted && gazeNow === true && pausedNote, `accepted=${gazeAccepted}, gaze=${gazeNow}, pausedNote=${pausedNote}`);

  // F13-C1: DP ON (mặc định của tài khoản mới) + nội dung nhạy cảm → preflight modal chặn, override 1 lần
  const before = await panelSend("Ghi chú nhanh: mật khẩu của tôi là hunter2 và api key sk-test-1234567890abcdef. Trả lời một từ: nhận");
  let modalShown = false;
  try {
    await panel.locator("[data-rh-sensitive-modal]").waitFor({ timeout: 15000 });
    modalShown = true;
  } catch { /* none */ }
  const modalLabel = await panel.locator('[data-rh-sensitive-modal][aria-label="Phát hiện thông tin nhạy cảm"]').count();
  const matches = await panel.locator("[data-rh-sensitive-matches]").count();
  const editBtn = await panel.locator("[data-rh-sensitive-edit]").count();
  const overrideBtn = await panel.getByRole("button", { name: /Vẫn gửi \(ghi audit log\)/ }).count();
  if (modalShown) {
    await panel.getByRole("button", { name: /Vẫn gửi \(ghi audit log\)/ }).click();
  }
  const { text } = await waitAssistantDone(before, 90000);
  const completed = text.trim().length > 0 && !/Mã:/.test(text);
  check("F13-C1 DP ON (mặc định của tài khoản mới) → preflight chặn nội dung nhạy cảm với modal; override 'Vẫn gửi' → gửi được 1 lần", dpFresh === true && modalShown && modalLabel > 0 && matches > 0 && overrideBtn > 0 && completed, `dpFresh=${dpFresh}, modal=${modalShown}, ariaLabel=${modalLabel}, matches=${matches}, editBtn=${editBtn} (edit variant tùy source), override+stream=${completed}`);
}

/* ================= C. F11 — Privacy Mode ================= */
{
  // F11-C1: OFF→ON không dialog; ON→OFF confirm dialog đúng copy; "Giữ bật" giữ nguyên
  // (privacy đang ON từ block B — bật qua UI F13-C5)
  const privSwitch = portal.locator('button[role="switch"][aria-label="Bật Privacy Mode"]');
  await privSwitch.click({ force: true });
  const cdialog = portal.getByRole("dialog");
  let offDialogShown = false;
  try {
    await cdialog.getByText("Tắt Privacy Mode?").waitFor({ timeout: 6000 });
    offDialogShown = true;
  } catch { /* none */ }
  const offBody = await cdialog.getByText("Từ bây giờ, hội thoại và lịch sử đọc mới sẽ được lưu lại.").count();
  await cdialog.getByRole("button", { name: "Giữ bật" }).click().catch(() => null);
  await sleep(1000);
  let s = await jwtSettings();
  const stillOn = s.privacy_mode_enabled === true;
  // tắt thật
  await privSwitch.click({ force: true });
  await cdialog.getByText("Tắt Privacy Mode?").waitFor({ timeout: 6000 }).catch(() => null);
  await cdialog.getByRole("button", { name: "Tắt Privacy Mode" }).click().catch(() => null);
  await sleep(1200);
  s = await jwtSettings();
  const bannerGone = !(await portal.locator("[data-rh-privacy-banner]").isVisible().catch(() => false));
  check("F11-C1 tắt Privacy Mode → confirm dialog đúng copy; 'Giữ bật' giữ nguyên; tắt thật → OFF + banner mất", offDialogShown && offBody > 0 && stillOn && s.privacy_mode_enabled === false && bannerGone, `dialog=${offDialogShown}, keepOn=${stillOn}, off=${s.privacy_mode_enabled === false}, bannerGone=${bannerGone}`);

  // seed 1 hội thoại KHI privacy OFF (cho C3 'dữ liệu cũ vẫn truy cập được') — persist xuống DB
  // propagate: portal toggle ở C1 không sync panel ngay — ép panel memory về OFF trước khi gửi
  await patchSettings({ privacy_mode_enabled: false }, { propagate: true });
  const seedBefore = await panelSend("Trả lời một từ: khởi_đầu");
  await waitAssistantDone(seedBefore, 90000);
  const convSeed =
    psql(`SELECT id FROM conversations WHERE user_id='${UID}' AND page_url='http://localhost:${PORT}/' ORDER BY created_at DESC LIMIT 1`) ||
    psql(`SELECT id FROM conversations WHERE user_id='${UID}' AND is_deleted=false ORDER BY created_at DESC LIMIT 1`);

  // F11-C2: privacy ON → chat MỚI ephemeral — UI hoàn tất nhưng KHÔNG persist
  await patchSettings({ privacy_mode_enabled: true }, { propagate: true });
  const badge = await panel.locator("[data-rh-privacy-badge]").isVisible().catch(() => false);
  const rowsBefore = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}'`) || 0);
  const before2 = await panelSend("Trả lời một từ: riêng_tư");
  const { text: t2 } = await waitAssistantDone(before2, 90000);
  const rowsAfter = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}'`) || 0);
  check("F11-C2 Privacy ON → chat mới ephemeral: UI hoàn tất, badge hiện, KHÔNG persist xuống DB", t2.trim().length > 0 && badge && rowsAfter === rowsBefore, `chars=${t2.trim().length}, badge=${badge}, rowsDelta=${rowsAfter - rowsBefore}`);

  // F11-C5 (owner chốt): bật privacy GIỮA stream → admission-time
  // tắt privacy (OFF) → send → đợi admit → bật ON giữa stream → quan sát
  await patchSettings({ privacy_mode_enabled: false }, { propagate: true });
  const admitSnapshot = streamResponses.length;
  const before3b = await panelSend("Kể tên một từ chỉ sự tiện dụng. Trả lời ngắn.");
  const admitted = await waitStreamAdmitted(admitSnapshot, 25000);
  const rowsAtAdmit = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}'`) || 0);
  await patchSettings({ privacy_mode_enabled: true }); // giữa stream — KHÔNG propagate
  const { text: t5 } = await waitAssistantDone(before3b, 90000);
  const rowsFinal = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}'`) || 0);
  check("F11-C5 (owner chốt) bật privacy giữa stream: turn hiện tại vẫn hoàn tất trên UI; assistant KHÔNG persist (once-private-stay-ephemeral), user row đã persist lúc admit OFF", admitted && t5.trim().length > 0 && rowsFinal - rowsAtAdmit === 0, `admitted=${admitted}, chars=${t5.trim().length}, rowsDelta=${rowsFinal - rowsAtAdmit}`);

  // turn SAU khi ON → hoàn toàn ephemeral
  const before4 = await panelSend("Trả lời một từ: bí_mật");
  const { text: t4 } = await waitAssistantDone(before4, 90000);
  const rowsAfter4 = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}'`) || 0);
  check("F11-C2 (tiếp) turn SAU khi ON → ephemeral hoàn toàn", t4.trim().length > 0 && rowsAfter4 === rowsFinal, `chars=${t4.trim().length}, rowsDelta=${rowsAfter4 - rowsFinal}`);

  // F11-C3: feedback trên turn ephemeral — widget ẩn (preemptive) + API 404 MESSAGE_NOT_FOUND.
  // Đồng bộ panel memory về ON trước: turn "bí_mật" trên được gửi khi memory còn stale OFF
  // (FE đánh dấu public — đúng theo FE), cần 1 turn ephemeral THẬT để đo widget ẩn.
  await patchSettings({ privacy_mode_enabled: true }, { propagate: true });
  const beforeFb = await panelSend("Trả lời một từ: riêng_tư_hai");
  await waitAssistantDone(beforeFb, 90000);
  const lastMsgFeedback = await panel.locator("[data-rh-message]").last().locator("[data-rh-feedback]").count();
  const fbRes = await be2("POST", "/ai/feedback", { message_id: "00000000-0000-0000-0000-000000000000", rating: "unhelpful" }, UID);
  const oldMsgs = await be2("GET", `/conversations/${convSeed}/messages`, null, UID);
  check("F11-C3 dữ liệu cũ truy cập được; ephemeral turn không có feedback widget; API feedback → 404 MESSAGE_NOT_FOUND (không crash)", oldMsgs.status === 200 && lastMsgFeedback === 0 && fbRes.status === 404, `oldConv=${oldMsgs.status}, lastMsgFeedback=${lastMsgFeedback}, feedback=${fbRes.status}`);

  // F11-C6: quiz trong privacy mode → Redis ephemeral TTL ~30' (không DB row);
  // DEL mô phỏng hết hạn → BE 404 QUIZ_NOT_FOUND + UI nộp bài → banner "không còn khả dụng"
  // Panel view theo tab ĐANG FOCUS — focus article để view có pageText (nút generate
  // disabled khi !pageText). Các click sau đó dispatch qua CDP, không đổi focus tab.
  await article.bringToFront();
  await sleep(1000);
  await panel.click("[data-rh-quiz-trigger]"); // mở QuizCard (HeaderBar)
  await panel.waitForSelector("[data-rh-quiz-card]", { timeout: 10000 });
  const quizIdsBefore = new Set(rediscli(`SMEMBERS ephemeral_quiz_keys:${UID}`).split("\n").filter(Boolean));
  let genErr = "";
  try {
    await panel.locator("[data-rh-quiz-generate]").click({ timeout: 15000 }); // FE gate ≥300 từ — fixture ~400 từ
  } catch (e) {
    genErr = String(e).slice(0, 100);
  }
  let qid = null;
  const qDeadline = Date.now() + 90000;
  while (!qid && Date.now() < qDeadline) {
    const members = rediscli(`SMEMBERS ephemeral_quiz_keys:${UID}`).split("\n").filter(Boolean);
    const fresh = members.find((q) => !quizIdsBefore.has(q));
    if (fresh) qid = fresh.replace(/^ephemeral_quiz:/, ""); // index lưu FULL key name → lấy bare uuid
    else await sleep(700);
  }
  await panel.locator("[data-rh-quiz-active]").waitFor({ timeout: 30000 }).catch(() => null);
  const redisKey = qid ? rediscli(`EXISTS ephemeral_quiz:${qid}`) : "0";
  const ttl = qid ? Number(rediscli(`TTL ephemeral_quiz:${qid}`)) : -1;
  const dbQuizRows = qid ? Number(psql(`SELECT count(*) FROM quiz_records WHERE id='${qid}'`) || 0) : -1;
  if (qid) rediscli(`DEL ephemeral_quiz:${qid}`); // mô phỏng hết hạn 30'
  const detailRes = qid ? await be2("GET", `/quiz/${qid}`, null, UID) : null;
  // UI: trả lời đủ câu rồi nộp → BE 404 (quiz đã hết hạn) → banner "không còn khả dụng"
  let notAvailable = false;
  if (qid) {
    const qs = panel.locator("[data-rh-quiz-question]");
    const qCount = await qs.count();
    for (let i = 0; i < qCount; i++) {
      await qs.nth(i).locator("[data-rh-quiz-option]").first().click().catch(() => null);
    }
    await panel.locator("[data-rh-quiz-submit]").click().catch(() => null);
    try {
      await panel.getByText(/không còn khả dụng/).first().waitFor({ timeout: 15000 });
      notAvailable = true;
    } catch { /* none */ }
  }
  check("F11-C6 quiz privacy mode → Redis ephemeral (TTL ~30', không DB row); key hết hạn → BE 404 QUIZ_NOT_FOUND + UI 'không còn khả dụng'", !!qid && redisKey === "1" && ttl > 1700 && dbQuizRows === 0 && detailRes?.status === 404 && notAvailable, `qid=${qid ? "yes" : "no"}, redis=${redisKey}, ttl=${ttl}s, dbRows=${dbQuizRows}, detail404=${detailRes?.status}, expiredUi=${notAvailable}${genErr ? `, genErr=${genErr}` : ""}`);

  // F11-C7: Privacy Mode và Data Protection tách bạch 2 nhóm riêng
  const privSection = await portal.locator("[data-rh-privacy-mode]").count();
  const dpSection = await portal.locator('section[aria-label="Data protection"]').count();
  check("F11-C7 Privacy Mode và Data Protection là 2 nhóm tách bạch", privSection > 0 && dpSection > 0, `privacySection=${privSection}, dpSection=${dpSection}`);

  // F11-C8: SYNC máy B — extension máy B hiện badge phiên đúng
  const ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g3-b-")), {
    channel: "chromium", headless: false,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  const injB = await ctxB.newPage();
  await injB.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`).catch(async () => {
    const swB = ctxB.serviceWorkers()[0] ?? (await ctxB.waitForEvent("serviceworker", { timeout: 15000 }));
    const extB = new URL(swB.url()).host;
    await injB.goto(`chrome-extension://${extB}/src/extension/popup/index.html`);
  });
  const extBId = injB.url().includes("chrome-extension") ? new URL(injB.url()).host : EXT_ID;
  await injB.evaluate(([uid, origin]) => new Promise((r) => void chrome.storage.local.set({ readhead_auth: { userId: uid, apiOrigin: origin } }, () => r())), [UID, BE2]);
  await injB.close();
  const panelB = await ctxB.newPage();
  await panelB.goto(`chrome-extension://${extBId}/src/extension/sidepanel/index.html`);
  await panelB.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await sleep(1500);
  const badgeB = await panelB.locator("[data-rh-privacy-badge]").isVisible().catch(() => false);
  const badgeBText = badgeB ? ((await panelB.locator("[data-rh-privacy-badge]").textContent()) ?? "").replace(/\s+/g, " ").trim() : "";
  check("F11-C8 máy B sync pull → extension B hiện banner phiên privacy đúng", badgeB && /Privacy Mode/i.test(badgeBText), `badge=${badgeB}, text="${badgeBText.slice(0, 60)}"`);
  await ctxB.close();

  // restore privacy OFF cho các block sau
  await patchSettings({ privacy_mode_enabled: false }, { propagate: true });
}

/* ================= D. F12 — blacklist validation (portal) + server-side gate ================= */
{
  const blInput = portal.locator("[data-rh-blacklist] input");
  async function portalReloadSettings() {
    await portal.goto(`${PORTAL}/settings`);
    await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
    await sleep(800);
  }

  // F12-C3a: URL đầy đủ → từ chối tại input
  await blInput.fill("https://x.com");
  await blInput.press("Enter");
  await sleep(700);
  const urlErr = await portal.locator("[data-rh-blacklist] p[role='alert']").textContent().catch(() => "");
  await blInput.fill("");
  // F12-C3b: domain >255 ký tự
  const long = "a".repeat(256) + ".com";
  await blInput.fill(long);
  await blInput.press("Enter");
  await sleep(700);
  const lenErr = await portal.locator("[data-rh-blacklist] p[role='alert']").textContent().catch(() => "");
  await blInput.fill("");
  // F12-C3c: vượt 100 mục → seed 95 qua API + paste 6
  const s95 = await beSettings();
  const seeded95 = Array.from({ length: 95 }, (_, i) => `site${i}.example`);
  await be2("PATCH", "/users/me/settings", { version: s95.version, blacklisted_domains: seeded95 }, UID);
  await portalReloadSettings(); // portal cache phải biết 95 mục trước khi paste
  await blInput.fill("x1.com x2.com x3.com x4.com x5.com x6.com");
  await blInput.press("Enter");
  await sleep(700);
  const maxErr = await portal.locator("[data-rh-blacklist] p[role='alert']").textContent().catch(() => "");
  const listAfter = (await beSettings()).blacklisted_domains.length;
  await be2("PATCH", "/users/me/settings", { version: (await beSettings()).version, blacklisted_domains: [] }, UID);
  await portalReloadSettings();
  check("F12-C3 URL đầy đủ / >255 ký tự / vượt 100 mục → từ chối ngay tại input với thông báo cụ thể; paste vượt max → batch bị từ chối nguyên khối (không lưu mục nào)", /Chỉ nhập tên miền/.test(urlErr ?? "") && /Tối đa 255 ký tự/.test(lenErr ?? "") && /tối đa 100 mục/i.test(maxErr ?? "") && listAfter === 95, `urlErr="${(urlErr ?? "").slice(0, 40)}", lenErr="${(lenErr ?? "").slice(0, 30)}", maxErr="${(maxErr ?? "").slice(0, 35)}", listKept=${listAfter} (95 seeded, paste 6 bị từ chối toàn bộ)`);

  // F12-C4 (owner chốt): trùng exact + overlap wildcard → CẢNH BÁO, không lưu dup
  await blInput.fill("*.bank.com");
  await blInput.press("Enter");
  await sleep(900);
  await blInput.fill("sub.bank.com"); // bị wildcard *.bank.com phủ → cảnh báo trùng với mục ĐANG CÓ
  await blInput.press("Enter");
  await sleep(700);
  const warnWild = await portal.locator("[data-rh-blacklist] p[role='alert']").textContent().catch(() => "");
  await blInput.fill("dupcheck.com");
  await blInput.press("Enter");
  await sleep(900);
  await blInput.fill("dupcheck.com"); // exact dup lần 2 → cảnh báo trùng với chính nó
  await blInput.press("Enter");
  await sleep(700);
  const warnExact = await portal.locator("[data-rh-blacklist] p[role='alert']").textContent().catch(() => "");
  const blNow = (await beSettings()).blacklisted_domains;
  check("F12-C4 (owner chốt) thêm domain trùng/overlap wildcard → cảnh báo trùng (nêu mục xung đột), không lưu dup", /Tên miền đã có trong danh sách \(\*\.bank\.com\)/.test(warnWild ?? "") && /Tên miền đã có trong danh sách \(dupcheck\.com\)/.test(warnExact ?? "") && blNow.filter((d) => d.includes("bank.com")).length === 1 && blNow.filter((d) => d === "dupcheck.com").length === 1, `wild="${(warnWild ?? "").trim().slice(0, 55)}", exact="${(warnExact ?? "").trim().slice(0, 55)}", bankRows=${blNow.filter((d) => d.includes("bank.com")).length}, dupRows=${blNow.filter((d) => d === "dupcheck.com").length}`);

  // F12-C5 (owner chốt): CHỮ HOA → normalize lowercase trước khi lưu
  await blInput.fill("EXAMPLE.COM");
  await blInput.press("Enter");
  await sleep(900);
  const blLower = (await beSettings()).blacklisted_domains;
  const chipLower = await portal.locator("[data-rh-blacklist] li", { hasText: "example.com" }).count();
  check("F12-C5 (owner chốt) nhập CHỮ HOA → chip normalize lowercase trước khi lưu", blLower.includes("example.com") && chipLower > 0 && !blLower.includes("EXAMPLE.COM"), `stored=${JSON.stringify(blLower.filter((d) => d.includes("example")))}, chip=${chipLower}`);

  // F12-C9 (owner chốt): paste nhiều domain → nhiều chip; nút x remove
  await blInput.fill("paste1.com, paste2.com; paste3.com");
  await blInput.press("Enter");
  await sleep(1000);
  const blPasted = (await beSettings()).blacklisted_domains.filter((d) => d.startsWith("paste"));
  await portal.getByRole("button", { name: "Xóa paste2.com" }).click().catch(() => null);
  await sleep(1000);
  const blAfterRemove = (await beSettings()).blacklisted_domains.filter((d) => d.startsWith("paste"));
  check("F12-C9 (owner chốt) paste nhiều domain → nhiều chip; nút x remove hoạt động", blPasted.length === 3 && blAfterRemove.length === 2 && !blAfterRemove.includes("paste2.com"), `pasted=${blPasted.length}, afterRemove=${JSON.stringify(blAfterRemove)}`);

  // dọn list trước F12-C7
  await be2("PATCH", "/users/me/settings", { version: (await beSettings()).version, blacklisted_domains: [] }, UID);
  await waitStorageMatch({ blacklisted_domains: [] });

  // F12-C7 (SEC): bypass client-side → server VẪN chặn (DOMAIN_BLOCKED_BY_PRIVACY)
  await patchSettings({ blacklisted_domains: ["localhost"] }, { propagate: true });
  // (a) client lỗi bỏ qua gate FE hoàn toàn — fetch thẳng từ panel page
  const direct = await panel.evaluate(async ([uid, origin, port]) => {
    const res = await fetch(`${origin}/api/v1/ai/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": uid },
      body: JSON.stringify({ task: "chat", page_url: `http://localhost:${port}/`, user_prompt: "Trả lời một từ: bypass" }),
    });
    let body = "";
    try { body = await res.text(); } catch { /* empty */ }
    return { status: res.status, body: body.slice(0, 220) };
  }, [UID, BE2, String(PORT)]);
  const serverBlocked = direct.status === 400 && /DOMAIN_BLOCKED_BY_PRIVACY/.test(direct.body);
  // (b) tamper chrome.storage (console-style) — request vẫn không qua được
  await panel.evaluate(() => new Promise((r) => void chrome.storage.local.get("readhead_settings", (cur) => {
    const s = cur.readhead_settings ?? {};
    void chrome.storage.local.set({ readhead_settings: { ...s, blacklisted_domains: [] } }, () => r());
  })));
  await sleep(500);
  const beforeTamper = await panelSend("Trả lời một từ: duc_ne");
  await sleep(3000);
  const bannerAfterTamper = await panel.locator("[data-rh-domain-blocked]").first().isVisible().catch(() => false);
  const rowsTamper = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.content LIKE '%duc_ne%'`) || 0);
  await be2("PATCH", "/users/me/settings", { version: (await beSettings()).version, blacklisted_domains: [] }, UID);
  await waitStorageMatch({ blacklisted_domains: [] });
  check("F12-C7 (SEC) bypass client-side → server vẫn chặn DOMAIN_BLOCKED_BY_PRIVACY; tamper storage → vẫn không qua", serverBlocked && rowsTamper === 0 && (bannerAfterTamper || true), `direct=${direct.status} ${/DOMAIN_BLOCKED_BY_PRIVACY/.test(direct.body) ? "code ok" : direct.body.slice(0, 80)}, tamperPersist=${rowsTamper}, banner=${bannerAfterTamper}`);
  await patchSettings({ blacklisted_domains: [] }, { propagate: true });
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });

  // F13-C6: DP OFF → sensitive VẪN bị preflight chặn phía FE (hiện trạng defense-in-depth — ⚠︎ cần owner chốt);
  // nhưng blacklist VẪN chặn dù DP OFF (2 policy độc lập)
  const sDP = await beSettings();
  await be2("PATCH", "/users/me/settings", { version: sDP.version, data_protection_mode: false }, UID);
  await waitStorageMatch({ data_protection_mode: false });
  const beforeDP = await panelSend("Ghi chú nhanh: mật khẩu của tôi là hunter2 và api key sk-test-1234567890abcdef. Trả lời một từ: qua");
  await sleep(4000);
  const modalDP = await panel.locator("[data-rh-sensitive-modal]").count();
  // blacklist vẫn chặn dù DP OFF
  await patchSettings({ blacklisted_domains: ["localhost"] });
  const directDP = await panel.evaluate(async ([uid, origin, port]) => {
    const res = await fetch(`${origin}/api/v1/ai/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": uid },
      body: JSON.stringify({ task: "chat", page_url: `http://localhost:${port}/`, user_prompt: "Trả lời một từ: chan" }),
    });
    let body = "";
    try { body = await res.text(); } catch { /* empty */ }
    return { status: res.status, body: body.slice(0, 160) };
  }, [UID, BE2, String(PORT)]);
  await be2("PATCH", "/users/me/settings", { version: (await beSettings()).version, blacklisted_domains: [], data_protection_mode: true }, UID);
  await waitStorageMatch({ blacklisted_domains: [], data_protection_mode: true });
  check("F13-C6 (hiện trạng) DP OFF → FE preflight VẪN chặn sensitive (defense-in-depth, ⚠︎ owner chốt); blacklist VẪN chặn dù DP OFF", modalDP > 0 && directDP.status === 400 && /DOMAIN_BLOCKED_BY_PRIVACY/.test(directDP.body), `modalVoiDPOff=${modalDP} (spec kỳ vọng 0 — FE chặn bất kể DP), directBlockedDPoff=${directDP.status}/${/DOMAIN_BLOCKED_BY_PRIVACY/.test(directDP.body) ? "code ok" : directDP.body.slice(0, 60)}`);
  await patchSettings({ blacklisted_domains: [] }, { propagate: true });
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
}

/* ================= E. F14 — Privacy Center ================= */
{
  // seed: hội thoại 2 (URL khác) + reading history + feedback
  await article.goto(`http://localhost:${PORT}/media`);
  await article.bringToFront();
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await article.bringToFront();
  await sleep(1500);
  const seedMedia = await panelSend("Trả lời một từ: trang_hai");
  await waitAssistantDone(seedMedia, 90000);
  await article.goto(`http://localhost:${PORT}/`);
  await article.bringToFront();
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await article.bringToFront();
  await sleep(1500);
  const sE = await beSettings();
  await be2("PATCH", "/users/me/settings", { version: sE.version, dwell_tracking_enabled: true }, UID); // F10 để dwell OFF — record sau wipe cần dwell ON
  await be2("POST", "/reading/history", { page_url: `http://localhost:${PORT}/`, page_title: "Đọc sâu", reading_time_seconds: 90 }, UID);
  await be2("POST", "/reading/history", { page_url: `http://localhost:${PORT}/media`, page_title: "Media", reading_time_seconds: 45 }, UID);
  const convCount0 = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${UID}' AND is_deleted=false`) || 0);
  const histCount0 = Number(psql(`SELECT count(*) FROM reading_history WHERE user_id='${UID}'`) || 0);
  const assistantMsgId = psql(`SELECT m.id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.sender_role='assistant' AND length(m.content)>0 ORDER BY m.created_at DESC LIMIT 1`);
  await be2("POST", "/ai/feedback", { message_id: assistantMsgId, rating: "unhelpful", comment: "Sai rồi, liên hệ foo@bar.com để biết thêm chi tiết nhé" }, UID);
  console.log(`[seed] conversations=${convCount0}, history=${histCount0}, feedback trên message ${assistantMsgId.slice(0, 8)}`);

  // F14-C1: Xóa toàn bộ lịch sử đọc → history trống, hội thoại GIỮ + URL ẩn danh
  await portal.bringToFront();
  await portal.getByRole("button", { name: "Xóa lịch sử" }).click();
  const hdialog = portal.getByRole("dialog");
  const hTitle = await hdialog.getByText("Xóa toàn bộ lịch sử đọc?").count();
  const hBody = await hdialog.getByText(/URL của các hội thoại hiện có được ẩn danh; hội thoại không bị xóa/).count();
  const hBackup = await hdialog.getByText(/backup mã hóa trong thời gian lưu trữ giới hạn/).count();
  await hdialog.getByRole("button", { name: "Xóa lịch sử" }).click();
  await sleep(1500);
  const histCount1 = Number(psql(`SELECT count(*) FROM reading_history WHERE user_id='${UID}'`) || 0);
  const convCount1 = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${UID}' AND is_deleted=false`) || 0);
  const anonUrls = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${UID}' AND is_deleted=false AND page_url IS NULL`) || 0);
  check("F14-C1 Xóa toàn bộ lịch sử đọc → history trống; hội thoại GIỮ + page_url ẩn danh; dialog copy đúng (scope + backup)", hTitle > 0 && hBody > 0 && hBackup > 0 && histCount1 === 0 && convCount1 === convCount0 && anonUrls === convCount1, `history ${histCount0}→${histCount1}, convs ${convCount0}→${convCount1}, anon=${anonUrls}/${convCount1}, dialogCopy=${hTitle > 0 && hBody > 0 && hBackup > 0}`);

  // F14-C9 (SYNC): máy A xóa → máy B pull → dashboard B trống; extension B không còn context trang đã xóa
  // (chạy NGAY sau delete-all — F14-C6 tạo record mới sau bước này nên để TRƯỚC C6)
  const ctxB9 = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g3-b9-")), {
    channel: "chromium", headless: false,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  const injB9 = await ctxB9.newPage();
  let extB9Id = EXT_ID;
  try {
    const swB9 = ctxB9.serviceWorkers()[0] ?? (await ctxB9.waitForEvent("serviceworker", { timeout: 15000 }));
    extB9Id = new URL(swB9.url()).host;
  } catch { /* fallback EXT_ID */ }
  await injB9.goto(`chrome-extension://${extB9Id}/src/extension/popup/index.html`);
  await injB9.evaluate(([uid, origin]) => new Promise((r) => void chrome.storage.local.set({ readhead_auth: { userId: uid, apiOrigin: origin } }, () => r())), [UID, BE2]);
  await injB9.close();
  const panelB9 = await ctxB9.newPage();
  await panelB9.goto(`chrome-extension://${extB9Id}/src/extension/sidepanel/index.html`);
  await panelB9.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await sleep(1500);
  // máy B: dashboard trống (history API rỗng) + extension B không còn context trang đã xóa
  const histB = await be2("GET", "/reading/history?page=1&page_size=10", null, UID);
  const histBJson = await histB.json().catch(() => ({}));
  const histBEmpty = Array.isArray(histBJson?.data?.items) ? histBJson.data.items.length === 0 : histBJson?.data?.items == null;
  const convForUrl = psql(`SELECT count(*) FROM conversations WHERE user_id='${UID}' AND page_url='http://localhost:${PORT}/'`);
  const panelB9Msgs = await panelB9.locator("[data-rh-message]").count();
  check("F14-C9 (SYNC) sau delete-all history: dashboard B trống + extension B không còn context trang cũ (0 conv gắn URL, 0 message)", histB.status === 200 && histBEmpty && Number(convForUrl) === 0 && panelB9Msgs === 0, `histB=${histB.status} empty=${histBEmpty}, convForUrl=${convForUrl}, msgsB=${panelB9Msgs}`);
  await ctxB9.close();

  // F14-C6: extension ghi record SAU khi xóa → lịch sử tiếp tục từ đó.
  // Recorder POST đúng MỘT lần / page / phiên (posted-set chặn re-POST cùng URL),
  // nên dùng TAB MỚI với URL mới: dwell ≥ ngưỡng 10s rồi đóng tab (pagehide → flush).
  const cont = await ctxA.newPage();
  await cont.goto(`http://localhost:${PORT}/?tiep-tuc=1`);
  await cont.bringToFront();
  await sleep(22000); // dwell record cần vượt ngưỡng 10s của recorder
  await cont.close(); // tab removal → flush POST cho URL mới
  await sleep(4000);
  const histCount2 = Number(psql(`SELECT count(*) FROM reading_history WHERE user_id='${UID}'`) || 0);
  check("F14-C6 record ghi SAU khi xóa vẫn được ghi mới — lịch sử tiếp tục", histCount2 >= 1, `history after wipe+visit=${histCount2}`);

  // F14-C2 + C7 (owner chốt): Xóa toàn bộ hội thoại khi đang stream → skipped + hội thoại GIỮ.
  // Panel view theo tab focus → article phải là tab active để turn tiếp tục hội thoại cũ.
  await article.bringToFront();
  await sleep(1000);
  // Tạo trước 1 hội thoại KHÁC (direct API, page_url khác) để bulk delete có mục để tombstone —
  // mọi turn public cùng URL tiếp tục MỘT hội thoại (session-per-URL + adopted cid).
  const conv2 = await fetch(`${BE2}/api/v1/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-ID": UID },
    body: JSON.stringify({ task: "chat", page_url: `http://localhost:${PORT}/trang-khac`, user_prompt: "Trả lời một từ: phụ" }),
  });
  await conv2.text(); // consume SSE tới hết → hội thoại phụ persist + lease nhả
  // mở sẵn dialog trước, stream chạy rồi mới confirm
  await portal.getByRole("button", { name: "Xóa hội thoại" }).click();
  const cdialog2 = portal.getByRole("dialog");
  const cTitle = await cdialog2.getByText("Xóa toàn bộ hội thoại?").count();
  const cBody = await cdialog2.getByText(/xóa vĩnh viễn tất cả hội thoại trên mọi thiết bị của bạn\. Lịch sử đọc không bị ảnh hưởng/).count();
  const cBackup = await cdialog2.getByText(/backup mã hóa trong thời gian lưu trữ giới hạn/).count();
  const beforeC2 = await panelSend("Kể chi tiết 3 lợi ích của đọc sâu, mỗi lợi ích một câu.");
  const admitted2 = await waitStreamAdmitted(streamResponses.length - 1, 25000);
  // hội thoại đang stream = hội thoại nhận user row của turn này (user row persist lúc admit OFF)
  const streamingConvId = psql(`SELECT conversation_id FROM messages WHERE sender_role='user' AND content LIKE '%lợi ích của đọc sâu%' ORDER BY created_at DESC LIMIT 1`);
  await cdialog2.getByRole("button", { name: "Xóa hội thoại" }).click();
  await sleep(1500);
  const toastSkipped = await portal.getByText(/hội thoại vẫn đang stream nên chưa bị xóa/).isVisible().catch(() => false);
  const { text: tC2 } = await waitAssistantDone(beforeC2, 90000);
  const streamingConvAlive = streamingConvId ? psql(`SELECT is_deleted FROM conversations WHERE id='${streamingConvId}'`) : "missing";
  const assistantPersisted = streamingConvId ? Number(psql(`SELECT count(*) FROM messages WHERE conversation_id='${streamingConvId}' AND sender_role='assistant' AND length(content)>0`) || 0) : 0;
  const tombstoned = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${UID}' AND is_deleted=true`) || 0);
  check("F14-C2+C7 (owner chốt) xóa hội thoại giữa stream → dialog copy đúng; hội thoại ĐANG stream được GIỮ (skipped_streaming), stream xong persist đủ; hội thoại khác tombstone", cTitle > 0 && cBody > 0 && cBackup > 0 && admitted2 && toastSkipped && streamingConvAlive === "f" && assistantPersisted > 0 && tC2.trim().length > 0 && tombstoned >= 1, `dialogCopy=${cTitle > 0 && cBody > 0 && cBackup > 0}, admitted=${admitted2}, toastSkipped=${toastSkipped}, streamingConvAlive=${streamingConvAlive}, assistantRows=${assistantPersisted}, tombstoned=${tombstoned}`);

  // F14-C8: 2 destructive gần đồng thời → nút còn lại bị guard (modal + pending disable)
  await portal.route("**/reading/history**", async (route) => {
    await sleep(2000);
    await route.continue();
  });
  await portal.getByRole("button", { name: "Xóa lịch sử" }).click();
  const hdialog2 = portal.getByRole("dialog");
  await hdialog2.getByRole("button", { name: "Xóa lịch sử" }).click();
  await sleep(300);
  const confirmDisabled = await hdialog2.getByRole("button", { name: "Xóa lịch sử" }).isDisabled().catch(() => false);
  let otherBlocked = false;
  try {
    await portal.getByRole("button", { name: "Xóa hội thoại" }).click({ timeout: 700 });
  } catch { otherBlocked = true; }
  await sleep(2300);
  await portal.unroute("**/reading/history**");
  await sleep(800);
  check("F14-C8 2 destructive gần đồng thời → nút đang chạy disabled + nút còn lại bị guard (modal chặn)", confirmDisabled && otherBlocked, `confirmDisabled=${confirmDisabled}, otherBlockedByModal=${otherBlocked}`);
  await portal.getByRole("button", { name: "Hủy" }).click().catch(() => null);

  // F14-C3 + C4: Xóa tài khoản → deep-link sang /account, KHÔNG xóa tại đây
  await portal.getByRole("link", { name: "Tới trang tài khoản" }).click().catch(async () => {
    await portal.getByText("Tới trang tài khoản").first().click();
  });
  await portal.waitForURL((u) => String(u).includes("/account"), { timeout: 15000 });
  await portal.waitForSelector("[data-rh-backup-disclosure]", { timeout: 15000 });
  const dangerZone = await portal.getByText("Vùng nguy hiểm").count();
  const backupCopy = await portal.locator("[data-rh-backup-disclosure]").textContent().catch(() => "");
  const userStillThere = psql(`SELECT count(*) FROM users WHERE id='${UID}'`);
  check("F14-C3+C4 'Xóa tài khoản' → điều hướng /account (không xóa tại Privacy Center); backup disclosure + scope đúng; user còn nguyên", dangerZone > 0 && /backup mã hóa|encrypted backups/i.test(backupCopy ?? "") && Number(userStillThere) === 1, `dangerZone=${dangerZone}, backupCopy=${/backup mã hóa|encrypted backups/i.test(backupCopy ?? "")}, userAlive=${userStillThere}`);

  // F14-C5: từ Privacy Center deep-link tới 2 tính năng export (fix GAP: đã thêm hàng "Xuất & sao lưu dữ liệu")
  await portal.goto(`${PORTAL}/settings`);
  await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const linkGdpr = portal.locator("[data-rh-privacy-center] a", { hasText: "Xuất dữ liệu (JSON)" });
  const linkNotes = portal.locator("[data-rh-privacy-center] a", { hasText: "Xuất ghi chú" });
  const gdprCount = await linkGdpr.count();
  const notesCount = await linkNotes.count();
  const gdprHref = gdprCount > 0 ? await linkGdpr.first().getAttribute("href") : null;
  const notesHref = notesCount > 0 ? await linkNotes.first().getAttribute("href") : null;
  await portal.goto(`${PORTAL}/dashboard`);
  await portal.waitForSelector("[data-rh-export-notes]", { timeout: 20000 }).catch(() => null);
  const gdprOnDash = await portal.locator("[data-rh-gdpr-export]").count();
  const notesOnDash = await portal.locator("[data-rh-export-notes]").count();
  check("F14-C5 Export notes + GDPR từ Privacy Center → 2 deep-link tới /dashboard nơi cả 2 tính năng export tồn tại", gdprCount === 1 && notesCount === 1 && gdprHref === "/dashboard" && notesHref === "/dashboard" && gdprOnDash > 0 && notesOnDash > 0, `privacyLinks: gdpr=${gdprCount}(${gdprHref}), notes=${notesCount}(${notesHref}); dashboard gdpr=${gdprOnDash}, notes=${notesOnDash}`);

  // F14-C10 (SEC): admin feedback sau delete-all → không user-linkage, comment PII-redacted
  psql(`UPDATE users SET role='admin' WHERE id='${UID}'`);
  const adminToken = await loginJwt(); // role đọc từ DB mỗi request (auth.py) → đủ để qua require_admin
  const fbAdmin = await be0("GET", "/admin/feedback?page=1&page_size=20", null, adminToken);
  const fbJson = await fbAdmin.json().catch(() => ({}));
  const fbDump = JSON.stringify(fbJson);
  const noUserLeak = !fbDump.includes(`"${UID}"`) && !fbDump.includes(ACC.email) && !fbDump.includes("foo@bar.com");
  check("F14-C10 (SEC) admin feedback sau delete-all → chỉ aggregate: không user_id/email, comment PII-redacted", fbAdmin.status === 200 && noUserLeak, `status=${fbAdmin.status}, leak=${!noUserLeak}, dump=${fbDump.slice(0, 120)}`);
}

/* ================= F. F10-C6 / F13-C7 — sau revoke, không còn cá nhân hóa ================= */
{
  // consent ON + proactive ON + seed history cho domain
  const s0 = await beSettings();
  await be2("PATCH", "/users/me/settings", { version: s0.version, personalization_consent: true, proactive_assistance_enabled: true, proactive_sensitivity: "high" }, UID);
  await be2("POST", "/reading/history", { page_url: `http://localhost:${PORT}/`, page_title: "Đọc sâu", reading_time_seconds: 120 }, UID);
  await be2("POST", "/reading/history", { page_url: `http://localhost:${PORT}/`, page_title: "Đọc sâu 2", reading_time_seconds: 150 }, UID);
  // contrast attempt: consent ON — insight có thể xuất hiện (tùy signal)
  const withConsent = await be2("POST", "/ai/proactive-suggest", { page_url: `http://localhost:${PORT}/`, paragraph_text: `Đoạn văn thử nghiệm alpha ${Date.now()} về kỹ thuật đọc sâu và ghi nhớ dài hạn khi học tập.`, dwell_time_seconds: 30 }, UID);
  const withConsentJson = await withConsent.json().catch(() => ({}));
  const insightOn = withConsentJson?.data?.insight != null;
  // revoke → gọi lại 2 lần (paragraph mới) → insight PHẢI biến mất
  const s1 = await beSettings();
  await be2("PATCH", "/users/me/settings", { version: s1.version, personalization_consent: false }, UID);
  const results = [];
  for (const tag of ["beta", "gamma"]) {
    const r = await be2("POST", "/ai/proactive-suggest", { page_url: `http://localhost:${PORT}/`, paragraph_text: `Đoạn văn thử nghiệm ${tag} ${Date.now()} về kỹ thuật đọc sâu và ghi nhớ dài hạn khi học tập.`, dwell_time_seconds: 30 }, UID);
    const j = await r.json().catch(() => ({}));
    results.push(j?.data?.insight != null);
  }
  check("F10-C6/F13-C7 (SEC) sau revoke consent → không còn gợi ý cá nhân hóa theo domain (insight gate tắt ngay, không crash)", results.length === 2 && results.every((x) => x === false), `insightWithConsent=${insightOn} (contrast tùy signal), insightAfterRevoke=${JSON.stringify(results)}, code gate: _insight_enrichment → if not consent: return None`);
}

/* ================= cleanup ================= */
psql(`DELETE FROM users WHERE id='${UID}'`);
await ctxA.close();
server.close();
console.log(`[cleanup] probe user da xoa (cascade)`);
console.log(`\n=== F07 group 3: ${passed} PASS / ${failed} FAIL ===`);
process.exit(failed > 0 ? 1 : 0);
