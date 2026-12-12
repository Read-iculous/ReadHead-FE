// File 07 · F01-F04 — BYOK vault (/settings).
// Real-stack headed Chromium + BE :8000 + portal :5174. Provider "custom"
// được mock bằng một server OpenAI-compatible chạy trong probe (LAN IP —
// qua SSRF guard vì không phải loopback/link-local).
// F01: C1 masked · C2 độc lập + last-write-wins · C3 skeleton/empty · C4 4 row · C5 sync
// F02: C1 save+active · C2 base_url · C3 key fail atomic · C4 unreachable · C5 overwrite
//      C6 console · C7 unsupported · C8 format sai · C9 trim · C10 model · C11 http
//      C12 SSRF · C13 rate-limit · C14 spinner/double-submit
// F03: C1 Test Key · C2 stale badge · C3 spam revalidate · C4 valid · C5 revoked · C6 form key
// F04: C1 delete default · C3 404 gentle (máy B) · C4 non-default · C5 re-add sạch
// (F04-C2/C6 — extension stream/deep-link — probe extension riêng.)
import { chromium } from "playwright";
import { createServer } from "node:http";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f07-byok-${TS}@readhead.test`, password: "F07#Byok2026", name: "F07 Byok" };
// LAN IP — BE gọi được, SSRF guard cho qua (RFC1918 ≠ loopback/link-local).
const MOCK_PORT = 18555;
const MOCK_BASE = "http://192.168.1.5:18555/v1";
const GOOD_KEY = "sk-good-key-0001";
const SECOND_KEY = "sk-second-key-0002";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Ngủ đến ranh giới phút mới — bucket validate (5/phút) là fixed window. */
const sleepToNextMinute = async (extraMs = 8000) => sleep(60_000 - (Date.now() % 60_000) + extraMs);

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
function psql(sql) {
  const oneLine = sql.replace(/\r?\n/g, " ");
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${oneLine.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

/* ---------- mock provider (OpenAI-compatible) ---------- */
const mock = { mode: "ok", delayMs: 0, testPosts: 0, storePosts: 0, modelsGets: 0 };
function mockAccepts(key) {
  if (mock.mode === "rejectAll") return false;
  if (mock.mode === "only-second") return key === SECOND_KEY;
  return key.startsWith("sk-") && key !== "sk-bad";
}
const sse = (res, model) => {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const chunk = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  const base = { id: "chatcmpl-1", object: "chat.completion.chunk", created: 1, model };
  chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "pong" } }] });
  chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  chunk({ ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  res.write("data: [DONE]\n\n");
  res.end();
};
const mockServer = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", async () => {
    if (mock.delayMs) await sleep(mock.delayMs);
    const key = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (req.url.includes("/chat/completions")) {
      const model = (() => { try { return JSON.parse(body).model; } catch { return "?"; } })();
      if (!mockAccepts(key)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }));
        return;
      }
      if (model === "bad-model") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "The model 'bad-model' does not exist", type: "invalid_request_error" } }));
        return;
      }
      sse(res, model);
      return;
    }
    // GET /v1/models (validate_key)
    if (!mockAccepts(key)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model", object: "model" }] }));
  });
});
await new Promise((r) => mockServer.listen(MOCK_PORT, "0.0.0.0", r));
console.log(`[setup] mock provider trên :${MOCK_PORT} (base ${MOCK_BASE})`);

/* ---------- setup account ---------- */
async function makeVerifiedAccount(creds) {
  const reg = await api("POST", "/auth/register", { email: creds.email, password: creds.password, full_name: creds.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${creds.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  return uid;
}
await makeVerifiedAccount(ACC);
const UID = await (async () => psql(`SELECT id FROM users WHERE email='${ACC.email}'`))();
const TOKEN = await (async () => {
  for (let i = 0; i < 4; i++) {
    const res = await api("POST", "/auth/login", { email: ACC.email, password: ACC.password });
    const json = await res.json().catch(() => ({}));
    if (json?.data?.access_token) return json.data.access_token;
    await sleep(20000);
  }
  throw new Error("api login failed");
})();

/* ---------- browser ---------- */
const browser = await chromium.launch({ headless: false, slowMo: 15 });
async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  const consoleTexts = [];
  const state = { errors, consoleTexts, stats: { keyStorePosts: 0 } };
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => consoleTexts.push(msg.text()));
  // đếm POST /api/v1/api-keys (store) — dùng cho double-submit (F02-C14)
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().replace(/\/+$/, "").endsWith("/api/v1/api-keys")) state.stats.keyStorePosts++;
  });
  // trace mọi POST liên quan api-keys (store/test/validate) — chẩn đoán lỗi mapping
  page.on("response", async (res) => {
    const req = res.request();
    if (req.method() === "POST" && res.url().includes("/api-keys")) {
      const body = await res.text().catch(() => "?");
      console.log(`[net] POST ${res.url().replace("http://localhost:8000/api/v1", "")} → ${res.status()} ${body.slice(0, 150)}`);
    }
  });
  return { ctx, page, ...state, stats: state.stats };
}
async function login(page, creds) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    try {
      await page.getByLabel(/Email/i).fill(creds.email, { timeout: 20000 });
    } catch {
      console.log(`[probe] /login chưa render field email (lần ${attempt + 1}) — load lại`);
      continue; // dev bundle chậm → load lại trang
    }
    await page.locator("#login-password").fill(creds.password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    try {
      await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
      await sleep(600);
      return;
    } catch {
      console.log(`[probe] login 429? → chờ 30s (lần ${attempt + 2})`);
      await sleep(30000);
    }
  }
  throw new Error("login failed");
}
async function gotoSettings(ctx) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ctx.page.goto(`${PORTAL}/settings`);
      await ctx.page.waitForSelector('[data-rh-settings]', { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      console.log(`[probe] settings chưa sẵn sàng (lần ${attempt + 1}) — url=${ctx.page.url()}`);
      if (ctx.page.url().includes("/login")) { await sleep(8000); await login(ctx.page, ACC); }
      else await sleep(8000);
    }
  }
  throw new Error("settings never ready");
}
const main = await newContext();
await login(main.page, ACC);
await gotoSettings(main);
const byok = main.page.locator('[data-rh-byok]');
const provider = byok.getByLabel("Nhà cung cấp");
const keyInput = byok.getByLabel("API key", { exact: true });
const baseUrl = byok.getByLabel(/Base URL/);
const modelInput = byok.getByLabel(/Model/);
const activeBox = byok.getByLabel("Đặt làm key mặc định");
const saveBtn = byok.getByRole("button", { name: "Lưu key" });
// marker phát hiện reload giữa chừng (Vite HMR/refresh) — debug dùng
await main.page.evaluate(() => { window.__probeMark = true; });

/** Đợi vault render xong (row hoặc empty-state) — keysQuery.data phải có
 *  trước khi submit để overwrite-confirm hoạt động đúng. */
async function waitVaultHydrated(ctxPage = main.page, section = byok) {
  for (let i = 0; i < 40; i++) {
    if ((await ctxPage.locator("[data-rh-key-row]").count()) > 0) return;
    if (await section.getByText("Chưa có key nào").isVisible().catch(() => false)) return;
    await sleep(250);
  }
}

async function fillForm({ prov, key, url, model, active = true }) {
  await waitVaultHydrated();
  await provider.selectOption(prov);
  await keyInput.fill(key);
  if (prov === "custom") {
    await baseUrl.fill(url ?? "");
    await modelInput.fill(model ?? "");
  }
  await activeBox.setChecked(active);
}
async function submitWithOverwrite() {
  await saveBtn.click();
  const dialog = main.page.getByRole("dialog");
  if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
    await dialog.getByRole("button", { name: "Ghi đè" }).click();
  }
  await main.page.getByText("Đã lưu API key").waitFor({ timeout: 20000 }).catch(() => null);
  await sleep(600);
}
/** Submit (qua overwrite dialog nếu có) KHÔNG chờ toast thành công — dùng
 *  cho các case lỗi; caller tự waitFor text lỗi cụ thể (alert cũ đã được
 *  setFormError(null) dọn ngay khi click). */
async function submitExpectError() {
  await saveBtn.click();
  const dialog = main.page.getByRole("dialog");
  if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
    await dialog.getByRole("button", { name: "Ghi đè" }).click();
  }
}
function rowHint(prov) {
  return main.page.locator(`[data-rh-key-row="${prov}"] code`).innerText();
}

/* ================= F01-C3: skeleton + empty state ================= */
{
  // Lần load đầu: chặn /api-keys 1.2s để thấy skeleton shimmer của vault.
  let delayed = false;
  await main.ctx.route("**/api/v1/api-keys*", async (route) => {
    try {
      if (delayed) return route.fallback().catch(() => {});
      delayed = true;
      await sleep(1200);
      await route.continue().catch(() => {}); // request có thể bị abort khi nav lại
    } catch { /* route đã handled — bỏ qua */ }
  });
  const nav = gotoSettings(main);
  let hasSkeleton = false;
  for (let i = 0; i < 14 && !hasSkeleton; i++) {
    await sleep(150);
    hasSkeleton = (await main.page.locator('[aria-label="API keys"] .animate-rh-shimmer').count()) > 0;
  }
  await nav;
  const empty = byok.getByText("Chưa có key nào");
  await empty.waitFor({ timeout: 8000 }).catch(() => null);
  const emptyText = await empty.isVisible().catch(() => false);
  await main.ctx.unroute("**/api/v1/api-keys*");
  check("F01-C3 vault tải riêng: skeleton shimmer khi chờ + empty state khi chưa có key", hasSkeleton && emptyText, `skeleton=${hasSkeleton}, empty=${emptyText}`);
}

/* ================= F02-C2a: custom thiếu base_url → chặn client ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: "", model: "mock-model" });
  await saveBtn.click();
  const err = await main.page.getByText("Provider custom bắt buộc có Base URL").isVisible({ timeout: 4000 }).catch(() => false);
  check("F02-C2 custom thiếu base_url → chặn lưu, lỗi ngay dưới form (không POST)", err, `blocked=${err}`);
}

/* ================= F02-C1 + F02-C2b: custom hợp lệ → lưu, badge Đang dùng ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: MOCK_BASE, model: "mock-model" });
  await submitWithOverwrite();
  const badge = await main.page.locator('[data-rh-key-row="custom"]').getByText("Đang dùng").isVisible().catch(() => false);
  check("F02-C1 key hợp lệ (custom, mock OpenAI-compatible) → lưu + badge 'Đang dùng'", badge, `badge=${badge}, hint=${await rowHint("custom").catch(() => "?")}`);
}

/* ================= F01-C1: key luôn masked ================= */
{
  const hint = await rowHint("custom");
  const content = await main.page.content();
  const hintOk = /^\S{1,3}\.\.\.\S{1,4}$/.test(hint);
  const leaked = content.includes(GOOD_KEY);
  check("F01-C1 key chỉ hiện dạng che (hint sk-…xxxx), không bao giờ hiện đủ chuỗi", hintOk && !leaked, `hint="${hint}", leakedInDOM=${leaked}`);
}

/* ================= F02-C9: trim khoảng trắng ================= */
{
  await fillForm({ prov: "custom", key: `  ${GOOD_KEY}  `, url: MOCK_BASE, model: "mock-model" });
  await submitWithOverwrite();
  const hint = await rowHint("custom");
  check("F02-C9 key có khoảng trắng đầu/cuối → trim rồi lưu (hint của key đã trim)", hint === "sk-...0001", `hint="${hint}"`);
  await fillForm({ prov: "custom", key: "    ", url: MOCK_BASE, model: "mock-model" });
  await saveBtn.click();
  const err = await main.page.getByText("Nhập API key.").isVisible({ timeout: 4000 }).catch(() => false);
  check("F02-C9 key toàn khoảng trắng → chặn lưu với thông báo", err, `blocked=${err}`);
}

/* ================= F02-C5: overwrite confirm — Hủy → không đổi gì ================= */
{
  const before = await rowHint("custom");
  const beforePosts = main.stats.keyStorePosts;
  await fillForm({ prov: "custom", key: SECOND_KEY, url: MOCK_BASE, model: "mock-model" });
  await saveBtn.click();
  const dialog = main.page.getByRole("dialog");
  let shown = await dialog.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  if (!shown) {
    const reloaded = !(await main.page.evaluate(() => window.__probeMark === true).catch(() => false));
    const rows = await main.page.locator("[data-rh-key-row]").count();
    console.log(`[debug] C5: dialog không mở → reloaded=${reloaded}, rows=${rows} → thử lại`);
    await main.page.screenshot({ path: ".test-reports/f02-c5-no-dialog.png", fullPage: true }).catch(() => null);
    await saveBtn.click().catch(() => null);
    shown = await dialog.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  }
  if (shown) await dialog.getByRole("button", { name: "Hủy" }).click();
  await sleep(800);
  const after = await rowHint("custom");
  check("F02-C5 ghi đè: dialog hiện TRƯỚC khi lưu; Hủy → không POST, key cũ giữ nguyên", shown && after === before && main.stats.keyStorePosts === beforePosts, `dialog=${shown}, hintSame=${after === before}, posts=${main.stats.keyStorePosts - beforePosts}`);
}

/* ================= F02-C3: key bị từ chối → atomic, form giữ giá trị ================= */
{
  mock.mode = "rejectAll";
  const before = await rowHint("custom");
  // key >= 8 ký tự (schema min_length=8) để đi tới provider thật thay vì 422 schema
  await fillForm({ prov: "custom", key: "sk-bad-invalid-key-0000", url: MOCK_BASE, model: "mock-model" });
  await submitExpectError();
  const err = await main.page.getByText(/Key không hợp lệ — nhà cung cấp từ chối/).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  const kept = (await keyInput.inputValue()) === "sk-bad-invalid-key-0000";
  const after = await rowHint("custom");
  mock.mode = "ok";
  check("F02-C3 provider từ chối → inline lỗi, key cũ giữ nguyên (atomic), form không mất giá trị", err && kept && after === before, `inline=${err}, formKept=${kept}, hintSame=${after === before}`);
}

/* ================= F02-C4 + F02-C11: endpoint không truy cập được ================= */
{
  const before = await rowHint("custom");
  await fillForm({ prov: "custom", key: GOOD_KEY, url: "http://192.168.1.5:18999/v1", model: "mock-model" });
  await submitExpectError();
  const err = await main.page.getByText(/tạm thời không truy cập được/).first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  const after = await rowHint("custom");
  check("F02-C4/C11 base_url không truy cập được (http, port đóng) → 'provider tạm thời không truy cập được', key không bị đánh dấu sai", err && after === before, `msg=${err}, hintSame=${after === before}`);
}

/* ================= F02-C12: SSRF — localhost/metadata bị chặn ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: "http://localhost:9999/v1", model: "mock-model" });
  await submitExpectError();
  await main.page.getByText("Request validation failed").first().waitFor({ timeout: 10000 }).catch(() => null);
  const errText1 = await main.page.locator('[data-rh-byok] [role="alert"]').innerText().catch(() => "");
  await fillForm({ prov: "custom", key: GOOD_KEY, url: "http://169.254.169.254/latest", model: "mock-model" });
  await submitExpectError();
  await sleep(1500);
  const errText2 = await main.page.locator('[data-rh-byok] [role="alert"]').innerText().catch(() => "");
  const leakFree = !errText1.includes("localhost") && !errText1.includes("169.254") && !errText2.includes("localhost") && !errText2.includes("169.254");
  const blocked = /Request validation failed/.test(errText1) && /Request validation failed/.test(errText2);
  const hint = await rowHint("custom");
  check("F02-C12 base_url trỏ nội bộ (localhost/metadata) → chặn, thông báo KHÔNG tiết lộ hạ tầng", blocked && leakFree && hint === "sk-...0001", `msg1="${errText1.slice(0, 60)}", msg2="${errText2.slice(0, 60)}", leakFree=${leakFree}`);
}

/* ================= F02-C10: model trống / model tự chế ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: MOCK_BASE, model: "" });
  await submitExpectError();
  // alert cũ của C12 cùng text → đợi detach trước rồi mới đợi text mới
  await main.page.locator('[data-rh-byok] [role="alert"]').waitFor({ state: "detached", timeout: 3000 }).catch(() => null);
  const blocked = await main.page.getByText(/bắt buộc có Model/).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  await fillForm({ prov: "custom", key: GOOD_KEY, url: MOCK_BASE, model: "totally-made-up-9x" });
  await submitWithOverwrite();
  const saved = await rowHint("custom").then((h) => h === "sk-...0001").catch(() => false);
  check("F02-C10 model trống (custom) → chặn lưu; model tự chế → chấp nhận lưu (whitelist đã bỏ)", blocked && saved, `blankBlocked=${blocked}, weirdSaved=${saved}`);
}

/* ================= F02-C8: key format sai của từng built-in provider ================= */
{
  const cases = [
    ["gemini", "sk-not-a-gemini-key"],
    ["openai", "AIzaFakeInvalidKey000000000"],
    ["claude", "sk-ant-fake-invalid-000000"],
  ];
  let allRejected = true; const details = [];
  for (const [prov, key] of cases) {
    await fillForm({ prov, key });
    await saveBtn.click();
    // alert của provider trước (cùng text) phải detach trước khi đợi text mới
    await main.page.locator('[data-rh-byok] [role="alert"]').waitFor({ state: "detached", timeout: 3000 }).catch(() => null);
    const rejected = await main.page.getByText(/Key không hợp lệ/).first().waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
    allRejected = allRejected && rejected; details.push(`${prov}:${rejected ? "rejected" : "NO-MESSAGE"}`);
    await sleep(400);
  }
  const rows = await main.page.locator("[data-rh-key-row]").count();
  check("F02-C8 key format sai từng provider → thông báo validate riêng, không lưu (không row rác)", allRejected && rows === 1, details.join(", "));
}

/* ================= F02-C7: provider không hỗ trợ (client lỗi → API trực tiếp) ================= */
{
  const res = await api("POST", "/api-keys", { provider: "copilot", api_key: "sk-xxx-unsupported" }, TOKEN);
  const json = await res.json().catch(() => ({}));
  await main.page.reload();
  await byok.waitFor({ timeout: 15000 });
  const rows = await main.page.locator("[data-rh-key-row]").count();
  check("F02-C7 provider không hỗ trợ → 400 UNSUPPORTED_PROVIDER, vault không sinh row rác", (res.status === 400 || res.status === 422) && rows === 1, `status=${res.status}, code=${json?.code}, rows=${rows} (UI chỉ có 4 provider — gửi enum sai phải từ client lỗi)`);
}

/* ================= F01-C2: vault độc lập + last-write-wins, không 409 ================= */
{
  for (const key of ["sk-key-one-0001", "sk-key-two-0002", "sk-key-three-0003"]) {
    await fillForm({ prov: "custom", key, url: MOCK_BASE, model: "mock-model" });
    await submitWithOverwrite();
  }
  const hint = await rowHint("custom");
  const conflictShown = await main.page.getByText(/giữ bản của tôi|xung đột phiên bản/).isVisible().catch(() => false);
  check("F01-C2 lưu liên tiếp 3 key cùng provider → lần sau cùng thắng, KHÔNG dialog xung đột", hint === "sk-...0003" && !conflictShown, `hint="${hint}", conflict=${conflictShown}`);
}

/* ================= F02-C14: spinner + double-submit ================= */
{
  await sleepToNextMinute(); // window /test riêng (bucket validate 5/phút)
  mock.mode = "rejectAll"; // cả test-key lẫn save phải THẤT BẠI (form giữ nguyên)
  mock.delayMs = 700;
  await fillForm({ prov: "custom", key: "sk-bad-reject-0000", url: MOCK_BASE, model: "mock-model" });
  await byok.getByRole("button", { name: "Test Key" }).click();
  const spinner = await byok.getByRole("button", { name: "Đang kiểm tra…" }).waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
  await main.page.getByText("Không probe được key").waitFor({ timeout: 8000 }).catch(() => null);
  mock.delayMs = 0;
  const kept = (await keyInput.inputValue()) === "sk-bad-reject-0000";
  // double-submit: dialog "Ghi đè" → click nhanh 2 lần → chỉ 1 POST store
  const beforePosts = main.stats.keyStorePosts;
  await saveBtn.click();
  const dialog = main.page.getByRole("dialog");
  await dialog.getByText("Ghi đè key hiện có?").waitFor({ timeout: 4000 }).catch(() => null);
  await dialog.getByRole("button", { name: "Ghi đè" }).click().catch(() => null);
  await dialog.getByRole("button", { name: "Ghi đè" }).click({ force: true, timeout: 1200 }).catch(() => null);
  await sleep(2500);
  const posts = main.stats.keyStorePosts - beforePosts;
  mock.mode = "ok"; // F03-C1 phía sau cần mock chấp nhận key
  check("F02-C14 spinner khi validate; fail → form giữ giá trị; double-submit chỉ lưu 1 lần", spinner && kept && posts === 1, `spinner=${spinner}, formKept=${kept}, stores=${posts}`);
}

/* ================= F03-C1: Test Key KHÔNG đổi vault ================= */
{
  await sleepToNextMinute();
  const rowsBefore = await main.page.locator("[data-rh-key-row]").count();
  await fillForm({ prov: "custom", key: SECOND_KEY, url: MOCK_BASE, model: "mock-model" });
  await byok.getByRole("button", { name: "Test Key" }).click();
  const note = await main.page.getByText(/Key hợp lệ: Connection test passed/).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  const rowsAfter = await main.page.locator("[data-rh-key-row]").count();
  const hint = await rowHint("custom");
  check("F03-C1 Test Key với form (chưa lưu) → kết quả tại form, vault KHÔNG đổi", note && rowsBefore === rowsAfter && hint === "sk-...0003", `note=${note}, rows=${rowsBefore}→${rowsAfter}, hint="${hint}"`);
}

/* ================= F02-C13: Test Key spam → 429 → disable + countdown ================= */
{
  await sleepToNextMinute();
  let cdSeen = false, disabledSeen = false;
  for (let i = 0; i < 6; i++) {
    const btn = byok.getByRole("button", { name: /Test Key|Thử lại sau/ });
    if (!(await btn.isEnabled().catch(() => false))) { disabledSeen = true; break; }
    await btn.click().catch(() => null);
    await sleep(350);
    const cdBtn = byok.getByRole("button", { name: /Thử lại sau \d+s/ });
    if (await cdBtn.isVisible().catch(() => false)) {
      cdSeen = true; disabledSeen = !(await cdBtn.isEnabled().catch(() => true));
      break;
    }
  }
  const note = await main.page.getByText(/Quá nhiều lần thử xác thực — thử lại sau \d+s/).isVisible().catch(() => false);
  check("F02-C13 validate liên tục quá hạn mức → nút disable + đếm ngược 'Thử lại sau Ns' + thông báo", cdSeen && disabledSeen && note, `countdown=${cdSeen}, disabled=${disabledSeen}, note=${note}`);
}

/* ================= F03-C2: stale badge (last_validated_at NULL) ================= */
{
  psql(`UPDATE user_api_keys SET last_validated_at = NULL WHERE provider='custom' AND user_id='${await psql(`SELECT id FROM users WHERE email='${ACC.email}'`)}'`);
  await main.page.reload();
  await byok.waitFor({ timeout: 15000 });
  const badge = await main.page.locator('[data-rh-key-row="custom"]').getByText("Chưa xác thực gần đây").isVisible({ timeout: 8000 }).catch(() => false);
  const revalBtn = await main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: "Xác thực lại" }).isVisible().catch(() => false);
  check("F03-C2 key chưa từng validate → badge 'Chưa xác thực gần đây' + nút Xác thực lại", badge && revalBtn, `badge=${badge}, revalidate=${revalBtn}`);
}

/* ================= F03-C3: spam Re-validate → 429 → disable + countdown ================= */
{
  mock.mode = "rejectAll"; // mỗi lần đều bị từ chối → badge/button còn đó để bấm tiếp
  await sleepToNextMinute();
  let cdSeen = false, disabledSeen = false, rejections = 0;
  for (let i = 0; i < 6; i++) {
    const btn = main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: /Xác thực lại|Thử lại sau/ });
    if (!(await btn.isEnabled().catch(() => false))) { disabledSeen = true; break; }
    await btn.click().catch(() => null);
    await sleep(350);
    if (await main.page.getByText("Key bị nhà cung cấp từ chối").isVisible().catch(() => false)) rejections++;
    const cdBtn = main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: /Thử lại sau \d+s/ });
    if (await cdBtn.isVisible().catch(() => false)) { cdSeen = true; disabledSeen = !(await cdBtn.isEnabled().catch(() => true)); break; }
  }
  check("F03-C3 Re-validate lặp lại quá hạn mức → nút disable + đếm ngược", cdSeen && disabledSeen, `countdown=${cdSeen}, disabled=${disabledSeen}, rejected=${rejections}`);
  // chờ cooldown mở nút (Retry-After ≤ 60s)
  const btn = main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: /Xác thực lại/ });
  for (let i = 0; i < 70 && !(await btn.isVisible().catch(() => false) && await btn.isEnabled().catch(() => false)); i++) await sleep(1000);
  mock.mode = "ok";
}

/* ================= F03-C4: Re-validate key còn hợp lệ → badge mất ================= */
{
  await sleepToNextMinute();
  await main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: "Xác thực lại" }).click();
  await main.page.getByText("Đã xác thực lại key").waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(1200); // refetch
  const badge = await main.page.locator('[data-rh-key-row="custom"]').getByText("Chưa xác thực gần đây").isVisible().catch(() => false);
  const validated = await psql(`SELECT last_validated_at IS NOT NULL FROM user_api_keys WHERE provider='custom' AND user_id='${await psql(`SELECT id FROM users WHERE email='${ACC.email}'`)}'`);
  check("F03-C4 Re-validate key hợp lệ → badge stale biến mất, ngày validate cập nhật", !badge && validated === "t", `badgeGone=${!badge}, dbValidated=${validated}`);
}

/* ================= F03-C5: key bị thu hồi → thông báo thay key ================= */
{
  await sleepToNextMinute();
  // F03-C4 vừa validate thành công → nút "Xác thực lại" đã biến mất. Tạo lại
  // trạng thái stale (last_validated_at = NULL) để có nút bấm.
  psql(`UPDATE user_api_keys SET last_validated_at = NULL WHERE provider='custom' AND user_id='${UID}'`);
  await main.page.reload();
  await byok.waitFor({ timeout: 15000 });
  await main.page.locator('[data-rh-key-row="custom"]').waitFor({ timeout: 15000 });
  // cooldown từ F03-C3 có thể còn tick → đợi nút enabled (tối đa 70s)
  const revalBtn = main.page.locator('[data-rh-key-row="custom"]').getByRole("button", { name: "Xác thực lại" });
  for (let i = 0; i < 70 && !(await revalBtn.isVisible().catch(() => false) && (await revalBtn.isEnabled().catch(() => false))); i++) await sleep(1000);
  mock.mode = "rejectAll";
  await revalBtn.click();
  const toast = await main.page.getByText("Key bị nhà cung cấp từ chối").first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  const guide = await main.page.getByText(/thêm key mới trong vault/).first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  const row = await main.page.locator('[data-rh-key-row="custom"]').isVisible().catch(() => false);
  mock.mode = "ok";
  check("F03-C5 key bị thu hồi → thông báo từ chối + hướng dẫn thay key; row giữ nguyên", toast && guide && row, `toast=${toast}, guide=${guide}, row=${row}`);
}

/* ================= F03-C6: probe ĐÚNG key trong form (không phải key vault) ================= */
{
  mock.mode = "only-second"; // vault đang giữ sk-good (sẽ bị từ chối), form nhập sk-second
  await fillForm({ prov: "custom", key: SECOND_KEY, url: MOCK_BASE, model: "mock-model" });
  await byok.getByRole("button", { name: "Test Key" }).click();
  const passNote = await main.page.getByText(/Key hợp lệ: Connection test passed/).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  mock.mode = "ok";
  check("F03-C6 Test Key probe đúng key ĐANG TRONG FORM (mock chỉ chấp nhận key form lúc này)", passNote, `note=${passNote}`);
}

/* ================= F04-C3 setup: máy B thấy row ================= */
const machineB = await newContext();
await login(machineB.page, ACC);
await gotoSettings(machineB);
const bRow = await machineB.page.locator('[data-rh-key-row="custom"]').isVisible({ timeout: 10000 }).catch(() => false);
check("F04-C3 setup: máy B thấy cùng key custom (sync vault)", bRow, `row=${bRow}`);

/* ================= F04-C1: xóa key default → warning + xóa ================= */
{
  const row = main.page.locator('[data-rh-key-row="custom"]');
  await row.getByRole("button", { name: "Xóa", exact: true }).click();
  const dialog = main.page.getByRole("dialog");
  const warn = await dialog.getByText(/mặc định về "None"|mặc định/).isVisible({ timeout: 4000 }).catch(() => false);
  await dialog.getByRole("button", { name: "Xóa key" }).click();
  await main.page.getByText("Đã xóa key").waitFor({ timeout: 10000 }).catch(() => null);
  await sleep(800);
  const gone = (await main.page.locator("[data-rh-key-row]").count()) === 0;
  check("F04-C1 xóa key đang default → warning 'default về None'; xác nhận → key mất", warn && gone, `warn=${warn}, gone=${gone}`);
}

/* ================= F04-C3: máy B xóa key đã bị xóa → 404 nhẹ nhàng ================= */
{
  const row = machineB.page.locator('[data-rh-key-row="custom"]');
  await row.getByRole("button", { name: "Xóa", exact: true }).click();
  await machineB.page.getByRole("dialog").getByRole("button", { name: "Xóa key" }).click();
  const gentle = await machineB.page.getByText("Key đã không còn trong vault.").first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  await sleep(1200);
  const gone = (await machineB.page.locator("[data-rh-key-row]").count()) === 0;
  const noCrash = machineB.errors.length === 0;
  check("F04-C3 máy B xóa key đã bị xóa (404) → màn sạch sẽ, key biến mất, không crash", gentle && gone && noCrash, `gentle=${gentle}, gone=${gone}, pageErrors=${machineB.errors.length}`);
}

/* ================= F04-C4: xóa key KHÔNG default → không warning ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: MOCK_BASE, model: "mock-model", active: false });
  await saveBtn.click();
  await main.page.getByText("Đã lưu API key").waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(600);
  const row = main.page.locator('[data-rh-key-row="custom"]');
  await row.getByRole("button", { name: "Xóa", exact: true }).click();
  const dialog = main.page.getByRole("dialog");
  const noWarn = !(await dialog.getByText(/mặc định về "None"/).isVisible({ timeout: 2500 }).catch(() => false));
  const plain = await dialog.getByText("Key sẽ bị xóa khỏi vault.").isVisible({ timeout: 2500 }).catch(() => false);
  await dialog.getByRole("button", { name: "Xóa key" }).click();
  await sleep(1000);
  const gone = (await main.page.locator("[data-rh-key-row]").count()) === 0;
  check("F04-C4 xóa key không default → không warning reset, chỉ 'Key sẽ bị xóa'", noWarn && plain && gone, `noWarn=${noWarn}, plain=${plain}, gone=${gone}`);
}

/* ================= F04-C5: xóa rồi thêm lại trong ~1 phút → state sạch ================= */
{
  await fillForm({ prov: "custom", key: GOOD_KEY, url: MOCK_BASE, model: "mock-model", active: true });
  await saveBtn.click();
  await main.page.getByText("Đã lưu API key").waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(1000);
  const badge = await main.page.locator('[data-rh-key-row="custom"]').getByText("Chưa xác thực gần đây").isVisible().catch(() => false);
  const rows = await main.page.locator("[data-rh-key-row]").count();
  check("F04-C5 xóa rồi thêm lại cùng provider → state sạch (không stale badge, không row mồ côi)", !badge && rows === 1, `staleBadge=${badge}, rows=${rows}`);
}

/* ================= F01-C5: SYNC 2 máy — đổi key máy A → máy B thấy ================= */
{
  await fillForm({ prov: "custom", key: SECOND_KEY, url: MOCK_BASE, model: "mock-model" });
  await submitWithOverwrite();
  const hintA = await rowHint("custom");
  await machineB.page.reload();
  await machineB.page.locator('[data-rh-byok]').waitFor({ timeout: 15000 });
  await sleep(800);
  const hintB = await machineB.page.locator('[data-rh-key-row="custom"] code').innerText().catch(() => "?");
  const rowsB = await machineB.page.locator("[data-rh-key-row]").count();
  check("F01-C5 đổi key máy A → máy B sync (reload) thấy đúng key mới, không trùng/lỗi", hintA === "sk-...0002" && hintB === hintA && rowsB === 1, `A="${hintA}", B="${hintB}", rowsB=${rowsB}`);
}

/* ================= F01-C4: đủ 4 provider render đúng row (fixture) ================= */
{
  const fx = await newContext();
  const now = new Date().toISOString();
  const rows = [
    { id: "11111111-1111-4111-8111-111111111111", provider: "gemini", key_hint: "AIz...Wxyz", is_active: true, last_validated_at: now, created_at: now, updated_at: now },
    { id: "22222222-2222-4222-8222-222222222222", provider: "openai", key_hint: "sk-...OpenAI", is_active: false, last_validated_at: null, created_at: now, updated_at: now },
    { id: "33333333-3333-4333-8333-333333333333", provider: "claude", key_hint: "sk-...Claude", is_active: false, last_validated_at: now, created_at: now, updated_at: now },
    { id: "44444444-4444-4444-8444-444444444444", provider: "custom", base_url: "https://gw.example.com/v1", key_hint: "sk-...Custo", is_active: false, last_validated_at: now, created_at: now, updated_at: now },
  ];
  await fx.ctx.route("**/api/v1/api-keys*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: rows }) }));
  await login(fx.page, ACC);
  await fx.page.goto(`${PORTAL}/settings`);
  await fx.page.locator("[data-rh-key-row]").first().waitFor({ timeout: 15000 });
  const found = {};
  for (const prov of ["gemini", "openai", "claude", "custom"]) {
    found[prov] = await fx.page.locator(`[data-rh-key-row="${prov}"]`).isVisible().catch(() => false);
  }
  const gemHint = await fx.page.locator('[data-rh-key-row="gemini"] code').innerText();
  const cusBase = await fx.page.locator('[data-rh-key-row="custom"]').getByText("https://gw.example.com/v1").isVisible().catch(() => false);
  check("F01-C4 4 provider → 4 row đúng provider, không trộn lẫn (fixture render)", Object.values(found).every(Boolean) && gemHint === "AIz...Wxyz" && cusBase, JSON.stringify(found));
  await fx.ctx.close();
}

/* ================= F02-C6: console không bao giờ log key ================= */
{
  const allSecrets = [GOOD_KEY, SECOND_KEY, "sk-bad", "sk-key-one-0001", "sk-key-two-0002", "sk-key-three-0003", "sk-ant-fake-invalid-000000", "AIzaFakeInvalidKey000000000", "sk-not-a-gemini-key"];
  const leaked = allSecrets.filter((s) => main.consoleTexts.some((t) => t.includes(s)));
  check("F02-C6 console KHÔNG có chuỗi key nào (suốt phiên)", leaked.length === 0, `consoleMsgs=${main.consoleTexts.length}, leaked=${JSON.stringify(leaked)}`);
}

/* ---------- cleanup ---------- */
psql(`DELETE FROM users WHERE email='${ACC.email}'`);
console.log("[cleanup] account + keys đã xóa khỏi DB");
await main.ctx.close();
await machineB.ctx.close();
mockServer.close();
await browser.close();
console.log(`\n=== F01-F04 BYOK: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail > 0 ? 1 : 0);
