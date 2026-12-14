/**
 * Validation probe — file 07 GROUP 4 (F15-F17): rules PATCH settings (409
 * SETTINGS_VERSION_CONFLICT resolve dialog), theme (F16), UI language (F17).
 *
 * REAL STACK: Chromium headed (extension dist-extension for F16-C2), BE :8000
 * (JWT, portal) + :8001 (X-User-ID, API legs), portal :5174 (Vite dev),
 * PostgreSQL/Redis docker. Zero-mock network; Gemini key via env for the
 * stream legs (F15-C3 default-model + F16-C4 usage seed).
 * Run:
 *   $env:RH_GEMINI_TEST_KEY="<key>"; node scripts/probe-f07-group4.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const KEY = process.env.RH_GEMINI_TEST_KEY ?? "";
const MODEL = process.env.RH_GEMINI_TEST_MODEL || "gemini-3.1-flash-lite-preview";
const BE0 = "http://localhost:8000"; // JWT (portal)
const BE2 = "http://localhost:8001"; // X-User-ID dev mode (API legs)
const PORTAL = "http://localhost:5174";
const REPO = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const DIST = path.join(REPO, "dist-extension");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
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

/* ---------- probe accounts (user1 + user2, both verified) ---------- */
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f07-g4-%'"`);

const ACC = { email: `f07-g4-${Date.now()}@readhead.test`, password: "F07#G4Probe2026", name: "F07 G4 Probe" };
const ACC2 = { email: `f07-g4b-${Date.now()}@readhead.test`, password: "F07#G4Probe2B", name: "F07 G4 Probe B" };

async function createVerifiedAccount(acc) {
  const reg = await fetch(`${BE0}/api/v1/auth/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: acc.email, password: acc.password, full_name: acc.name }),
  });
  if (reg.status !== 201) throw new Error(`register ${acc.email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${acc.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await fetch(`${BE0}/api/v1/auth/verify-email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: plaintext }) });
  const login = await fetch(`${BE0}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: acc.email, password: acc.password }) });
  const token = (await login.json()).data.access_token;
  return { uid, token };
}

const U1 = await createVerifiedAccount(ACC);
const U2 = await createVerifiedAccount(ACC2);
console.log(`[setup] user1 ${ACC.email} (${U1.uid}) + user2 ${ACC2.email} (${U2.uid}) verified`);

// seed gemini key + default provider for user1 (stream legs)
const seed = await be2("POST", "/api-keys", { provider: "gemini", api_key: KEY, model: MODEL }, U1.uid);
if (![200, 201, 409].includes(seed.status)) throw new Error(`seed key → ${seed.status}`);
await be2("PATCH", "/users/me/settings", { version: (await (await be2("GET", "/users/me/settings", null, U1.uid)).json()).data.version, default_provider: "gemini", default_model: MODEL }, U1.uid);
console.log("[setup] gemini key seeded + default provider");

async function s1() {
  return (await (await be2("GET", "/users/me/settings", null, U1.uid)).json()).data;
}
async function s2() {
  return (await (await be2("GET", "/users/me/settings", null, U2.uid)).json()).data;
}
async function patchApi(uid, fields) {
  const cur = await (await be2("GET", "/users/me/settings", null, uid)).json().then((r) => r.data);
  const res = await be2("PATCH", "/users/me/settings", { ...fields, version: cur.version }, uid);
  if (res.status !== 200) throw new Error(`patchApi ${JSON.stringify(fields)} → ${res.status}`);
  return (await res.json()).data;
}
async function directStream(uid, pageUrl, prompt) {
  const res = await fetch(`${BE2}/api/v1/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-ID": uid },
    body: JSON.stringify({ task: "chat", page_url: pageUrl, user_prompt: prompt }),
  });
  const text = await res.text();
  return { status: res.status, text };
}
async function pollApi(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try { ok = await fn(); } catch { ok = false; }
    if (ok) return true;
    if (Date.now() > deadline) return false;
    await sleep(350);
  }
}

/* ---------- browser contexts ---------- */
// device A carries the extension (F16-C2 leg); portal + panel live here.
const ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-a-")), {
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
await inj.evaluate(([uid, origin]) => new Promise((r) => void chrome.storage.local.set({ readhead_auth: { userId: uid, apiOrigin: origin } }, () => r())), [U1.uid, BE2]);
await inj.close();

const panel = await ctxA.newPage();
await panel.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });

const i18nWarnings = [];
const pageErrorsA = [];
const apiKeysPosts = []; // chẩn đoán F15-C3: status từng POST /api-keys từ portal
const settingsPatches = []; // chẩn đoán F15-C8: status từng PATCH settings từ portal
ctxA.on("console", (msg) => {
  if (msg.text().includes("[i18n] missing key")) i18nWarnings.push(msg.text());
});
ctxA.on("pageerror", (err) => pageErrorsA.push(String(err)));
ctxA.on("response", (res) => {
  const m = res.request().method();
  if (m === "POST" && res.url().includes("/api-keys")) apiKeysPosts.push(res.status());
  if (m === "PATCH" && res.url().includes("/users/me/settings")) settingsPatches.push(res.status());
});

async function portalLogin(ctx, acc) {
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/Email/i).fill(acc.email);
  await page.locator("#login-password").fill(acc.password);
  await page.getByRole("button", { name: /Đăng nhập/i }).click();
  await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 30000 });
  return page;
}

const portal = await portalLogin(ctxA, ACC); // device A page
await portal.goto(`${PORTAL}/settings`);
await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
await sleep(800);
console.log("[setup] portal /settings open (user1, device A)");

/** Mở /preferences với recovery: nếu trang không render (token/query chết giữa
 *  run) → đăng nhập lại rồi thử lần nữa; trả về { ok, recovered }. */
async function openPreferences(page) {
  await page.goto(`${PORTAL}/preferences`);
  let ok = await page.waitForSelector("[data-rh-preferences]", { timeout: 12000 }).then(() => true).catch(() => false);
  if (ok) return { ok, recovered: false };
  const diag = await page.evaluate(() => ({
    url: location.pathname,
    skeleton: document.querySelectorAll(".animate-rh-shimmer").length,
    text: (document.body.innerText || "").slice(0, 200),
  })).catch(() => ({ url: "?", skeleton: -1, text: "eval-failed" }));
  console.log(`[recovery] /preferences không render: ${JSON.stringify(diag)}`);
  await page.goto(`${PORTAL}/login`);
  await sleep(1200);
  if (page.url().includes("/login")) {
    await page.getByLabel(/Email/i).fill(ACC.email);
    await page.locator("#login-password").fill(ACC.password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 30000 });
  }
  await page.goto(`${PORTAL}/preferences`);
  ok = await page.waitForSelector("[data-rh-preferences]", { timeout: 20000 }).then(() => true).catch(() => false);
  return { ok, recovered: true, diag };
}

/* ================= F15 — Rules PATCH settings ================= */

// F15-C2a: không ô nào nhập/hiện id / updated_at / version
{
  const text = await portal.locator("[data-rh-settings]").innerText();
  const badText = /updated_at|user_id|(^|\W)version(\W|$)/i.test(text);
  const fields = await portal.evaluate(() => {
    return [...document.querySelectorAll("[data-rh-settings] input, [data-rh-settings] select, [data-rh-settings] textarea")].map((el) => {
      const label = el.getAttribute("aria-label") || el.closest("label")?.textContent?.trim() || el.name || el.id || "";
      return label;
    });
  });
  const badField = fields.some((l) => /(^|\W)(id|version|updated_at|user_id)(\W|$)/i.test(l));
  check("F15-C2a toàn /settings không có ô nào nhập/hiện id, updated_at, version", !badText && !badField, `badText=${badText}, badField=${badField}, fields=${fields.length}`);
}

// F15-C5: hydration gate — skeleton TRƯỚC, không flash default (persona=researcher từ server)
{
  await patchApi(U1.uid, { persona: "researcher" });
  await portal.route("**/users/me/settings**", async (route) => {
    await sleep(3000); // đủ dài để quan sát cả khi Vite lạnh (boot chậm)
    await route.continue();
  });
  await portal.reload();
  // poll artifact render ĐẦU TIÊN (skeleton hoặc page) — sample cứng miss khi Vite lạnh (React chưa mount ở mốc cũ)
  let duringPending = null;
  const artDeadline = Date.now() + 8000; // nằm trong cửa sổ delay 3s → data chưa về
  while (Date.now() < artDeadline) {
    const s = await portal.evaluate(() => ({
      page: !!document.querySelector("[data-rh-settings]"),
      controls: document.querySelectorAll("[data-rh-settings] select, [data-rh-settings] [role=switch], [data-rh-settings] input[type=checkbox]").length,
      skeletons: document.querySelectorAll(".animate-rh-shimmer").length,
    })).catch(() => null);
    if (s && (s.page || s.skeletons > 0)) { duringPending = s; break; }
    await sleep(60);
  }
  await portal.waitForSelector("[data-rh-settings]", { timeout: 15000 });
  await sleep(500);
  const personaValue = await portal.locator('[aria-label="Persona"]').inputValue();
  await portal.unroute("**/users/me/settings**");
  const gated = duringPending && !duringPending.page && duringPending.controls === 0 && duringPending.skeletons > 0;
  check("F15-C5 hydration gate: control chờ data — skeleton trước, không flash giá trị default (persona=researcher render đúng bản server)", gated && personaValue === "researcher", `duringPending=${JSON.stringify(duringPending)}, personaAfter=${personaValue}`);
}

// F15-C1: 2 máy lưu khác nhau gần đồng thời → dialog resolve, KHÔNG ghi đè tự động; chọn "Áp dụng lại thay đổi"
{
  await patchApi(U1.uid, { persona: "student" }); // "máy B" lưu trước → version tăng
  await portal.locator('[aria-label="Mức giải thích"]').selectOption("expert"); // máy A lưu sau (stale version) → 409
  const dialog = portal.getByRole("dialog");
  let dialogShown = false;
  try {
    await dialog.getByText("Cài đặt đã đổi từ thiết bị khác").waitFor({ timeout: 8000 });
    dialogShown = true;
  } catch { /* none */ }
  const btnServer = await dialog.getByRole("button", { name: "Dùng bản trên server" }).count();
  const btnMine = await dialog.getByRole("button", { name: "Áp dụng lại thay đổi" }).count();
  const bodyCopy = await dialog.getByText(/Bản ghi cài đặt trên server mới hơn/).count();
  await dialog.getByRole("button", { name: "Áp dụng lại thay đổi" }).click();
  await pollApi(async () => (await dialog.count()) === 0, 8000);
  await sleep(800);
  const after = await s1();
  check("F15-C1 conflict → dialog 'Cài đặt đã đổi từ thiết bị khác' (2 lựa chọn), KHÔNG ghi đè tự động; 'Áp dụng lại thay đổi' ăn version mới — thay đổi cả 2 máy đều còn", dialogShown && btnServer === 1 && btnMine === 1 && bodyCopy > 0 && after.persona === "student" && after.explanation_level === "expert", `dialog=${dialogShown}, buttons=${btnServer}+${btnMine}, persona=${after.persona}, explanation=${after.explanation_level}`);
}

// F15-C2b: accessibility trio (font + spacing + bionic) lưu trọn vẹn sau reload
{
  const fontInput = portal.locator('[aria-label="Điều chỉnh cỡ chữ"]');
  await fontInput.fill("6");
  await pollApi(async () => (await s1()).accessibility_profile.font_size_delta === 6, 8000);
  await portal.locator('[aria-label="Giãn dòng"]').selectOption("2");
  await pollApi(async () => (await s1()).accessibility_profile.line_spacing === 2, 8000);
  await portal.locator('[aria-label="Bionic reading"]').click();
  await pollApi(async () => (await s1()).accessibility_profile.bionic_reading === true, 8000);
  await portal.reload();
  await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const uiFont = await portal.locator('[aria-label="Điều chỉnh cỡ chữ"]').inputValue();
  const uiSpacing = await portal.locator('[aria-label="Giãn dòng"]').inputValue();
  const uiBionic = await portal.locator('[aria-label="Bionic reading"]').getAttribute("aria-checked");
  const prof = (await s1()).accessibility_profile;
  check("F15-C2b bật font size + giãn dòng + bionic cùng lúc → cả 3 lưu (PATCH luôn gửi object trọn vẹn), sau reload không mất tùy chọn nào", uiFont === "6" && uiSpacing === "2" && uiBionic === "true" && prof.font_size_delta === 6 && prof.line_spacing === 2 && prof.bionic_reading === true, `ui=${uiFont}/${uiSpacing}/${uiBionic}, api=${prof.font_size_delta}/${prof.line_spacing}/${prof.bionic_reading}`);
}

// F15-C3: đổi CHỈ provider, để trống model → lưu OK (không "model không được hỗ trợ"), BE tự dùng model default khi stream
{
  const vaultBefore = (await (await be2("GET", "/api-keys", null, U1.uid)).json()).data.find((k) => k.provider === "gemini");
  await portal.locator('[data-rh-byok] form select').selectOption("gemini");
  await portal.locator('[data-rh-byok] form input[type="password"]').fill(KEY);
  // Model (tùy chọn) để TRỐNG — BE-33: không còn UNSUPPORTED_MODEL
  await portal.getByRole("button", { name: "Lưu key" }).click();
  const overwrite = portal.getByRole("dialog");
  await overwrite.getByText("Ghi đè key hiện có?").waitFor({ timeout: 8000 });
  await overwrite.getByRole("button", { name: "Ghi đè" }).click();
  // save thành công = vault row gemini được xác thực lại (last_validated_at mới) — toast có thể hiện trong cửa sổ này
  let vaultUpdated = false;
  let toastSeen = false;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const row = (await (await be2("GET", "/api-keys", null, U1.uid)).json()).data.find((k) => k.provider === "gemini");
    if (row?.last_validated_at && row.last_validated_at !== vaultBefore?.last_validated_at) { vaultUpdated = true; break; }
    toastSeen = toastSeen || (await portal.evaluate(() => (document.body.innerText || "").includes("Đã lưu API key")).catch(() => false));
    await sleep(500);
  }
  const formError = await portal.locator("[data-rh-byok] [role=alert]").textContent().catch(() => "");
  const pageText = await portal.locator("[data-rh-settings]").innerText();
  const unsupportedCopy = /model không được hỗ trợ|UNSUPPORTED_MODEL/i.test(pageText);
  const stream = await directStream(U1.uid, `${PORTAL}/settings`, "Trả lời một từ: ok");
  const streamed = stream.status === 200 && stream.text.includes("data:");
  check("F15-C3 lưu key không điền model → thành công (vault xác thực lại), không 'model không được hỗ trợ'; stream sau đó chạy bằng model default của provider (BE-33)", vaultUpdated && !unsupportedCopy && streamed, `vaultUpdated=${vaultUpdated}, toast=${toastSeen}, posts=${JSON.stringify(apiKeysPosts)}, formError=${formError ?? "none"}, unsupportedCopy=${unsupportedCopy}, stream=${stream.status}`);
}

// F15-C4: provider custom thiếu base_url — client gate + BE chặn + DB CHECK; cặp hỏng không thể tồn tại
{
  // (a) UI: custom + bỏ trống Base URL → chặn ngay tại form, không gửi request
  await portal.locator('[data-rh-byok] form select').selectOption("custom");
  await portal.locator('[data-rh-byok] form input[type="password"]').fill("sk-custom-gate-test");
  await portal.locator('[data-rh-byok] form input[type="text"]').fill("demo-model");
  await portal.getByRole("button", { name: "Lưu key" }).click();
  await sleep(500);
  const gateCopy = await portal.getByText("Provider custom bắt buộc có Base URL (endpoint OpenAI-compatible).").count();
  // (b) API: thiếu base_url / base_url loopback → BE 422 (Pydantic + SSRF guard)
  const missingRes = await be2("POST", "/api-keys", { provider: "custom", api_key: "sk-custom-no-bu" }, U1.uid);
  const loopbackRes = await be2("POST", "/api-keys", { provider: "custom", api_key: "sk-custom-loop", base_url: "http://localhost:9/v1" }, U1.uid);
  const missingBlocked = missingRes.status === 422;
  const loopbackBlocked = loopbackRes.status === 422;
  // (c) DB: CHECK constraint — custom KHÔNG THỂ tồn tại thiếu base_url → stream-time INVALID_PROVIDER_MODEL_PAIR không thể đạt được
  const dbGuard = Number(psql(`SELECT count(*) FROM pg_constraint WHERE conname='user_api_keys_custom_base_url'`) || 0);
  check("F15-C4 custom thiếu base_url hợp lệ: client gate tại form + BE 422 (schema + SSRF loopback) + DB CHECK constraint — cặp provider-model hỏng không thể được lưu để stream", gateCopy > 0 && missingBlocked && loopbackBlocked && dbGuard === 1, `uiGate=${gateCopy}, apiMissing=${missingRes.status}, apiLoopback=${loopbackRes.status}, dbCheck=${dbGuard}`);
}

// F15-C6: 2 thiết bị lưu gần như đồng thời → ĐÚNG 1 bên nhận dialog, thay đổi bên kia không mất im lặng
{
  await portal.reload(); // pageA fresh (version mới nhất)
  await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const pageB = await ctxA.newPage(); // "thiết bị B" — cache độc lập
  await pageB.goto(`${PORTAL}/settings`);
  await pageB.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  await portal.locator('[aria-label="Mức giải thích"]').selectOption("simple"); // A lưu trước → OK
  await pollApi(async () => (await s1()).explanation_level === "simple", 8000);
  await pageB.locator('[aria-label="Persona"]').selectOption("researcher"); // B lưu sau với version stale → 409
  const dialogB = pageB.getByRole("dialog");
  let dialogOnB = false;
  try {
    await dialogB.getByText("Cài đặt đã đổi từ thiết bị khác").waitFor({ timeout: 8000 });
    dialogOnB = true;
  } catch { /* none */ }
  const dialogOnA = await portal.getByText("Cài đặt đã đổi từ thiết bị khác").count();
  const midState = await s1(); // trước khi B resolve — thay đổi của A vẫn còn NGUYÊN
  await dialogB.getByRole("button", { name: "Áp dụng lại thay đổi" }).click();
  await pollApi(async () => (await dialogB.count()) === 0, 8000);
  await sleep(800);
  const finalState = await s1();
  await pageB.close();
  check("F15-C6 2 thiết bị lưu gần đồng thời → đúng 1 bên (B) nhận dialog; thay đổi của A không mất im lặng; B re-apply không đè mất simple", dialogOnB && dialogOnA === 0 && midState.explanation_level === "simple" && midState.persona === "student" && finalState.persona === "researcher" && finalState.explanation_level === "simple", `dialogB=${dialogOnB}, dialogA=${dialogOnA}, mid=${midState.persona}/${midState.explanation_level}, final=${finalState.persona}/${finalState.explanation_level}`);
}

// F15-C7: chọn "Dùng bản trên server" → thay đổi local mất CÓ CHỦ ĐÍCH, reload hiển thị đúng bản server
{
  const pageB = await ctxA.newPage();
  await pageB.goto(`${PORTAL}/settings`); // B load TRƯỚC — cache version hiện tại
  await pageB.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  await patchApi(U1.uid, { proactive_sensitivity: "high" }); // thiết bị khác vừa lưu → version tăng SAU khi B load
  const dwellBefore = (await s1()).dwell_tracking_enabled;
  await pageB.locator('[aria-label="Theo dõi thời gian đọc"]').click(); // ý định local (stale version) → 409
  const dialog = pageB.getByRole("dialog");
  await dialog.getByText("Cài đặt đã đổi từ thiết bị khác").waitFor({ timeout: 8000 });
  await dialog.getByRole("button", { name: "Dùng bản trên server" }).click();
  await pollApi(async () => (await dialog.count()) === 0, 8000);
  await sleep(1200); // invalidate + refetch
  const uiSensitivity = await pageB.locator('[aria-label="Độ nhạy gợi ý"]').inputValue();
  const uiDwell = await pageB.locator('[aria-label="Theo dõi thời gian đọc"]').getAttribute("aria-checked");
  await pageB.reload();
  await pageB.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const uiSensitivityAfterReload = await pageB.locator('[aria-label="Độ nhạy gợi ý"]').inputValue();
  const api = await s1();
  await pageB.close();
  const dwellIntact = api.dwell_tracking_enabled === dwellBefore && uiDwell === String(dwellBefore);
  check("F15-C7 chọn 'Dùng bản trên server' → bản local mất CÓ CHỦ ĐÍCH; UI + reload hiển thị đúng bản server (sensitivity=high, dwell nguyên)", uiSensitivity === "high" && uiSensitivityAfterReload === "high" && dwellIntact, `sensitivity=${uiSensitivity}/${uiSensitivityAfterReload}, dwell=${uiDwell} (api=${api.dwell_tracking_enabled})`);
}

// F15-C8: lưu liên tục ~20 lần → không khóa vĩnh viễn, không xung đột tự sinh, mỗi lần ăn bản mới nhất
{
  await portal.reload();
  await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const v0 = (await s1()).version;
  const aq0 = (await s1()).auto_quiz_enabled;
  const sw = portal.locator('[aria-label="Tự tạo quiz khi đọc"]');
  settingsPatches.length = 0; // chỉ đo cửa sổ 20 lần lưu
  let conflictDuring = 0;
  for (let i = 0; i < 20; i++) {
    await sw.click();
    // đợi mutation xong (switch disabled khi pending rồi enabled lại)
    await pollApi(async () => sw.isEnabled(), 10000);
    await sleep(150); // né race re-render — vẫn là lưu liên tục
    if ((await portal.getByText("Cài đặt đã đổi từ thiết bị khác").count()) > 0) conflictDuring++;
  }
  const after = await s1();
  check("F15-C8 lưu 20 lần liên tục → không khóa, không 409 tự sinh; mỗi lần lưu ăn theo bản mới nhất (version +20, giá trị cuối đúng)", conflictDuring === 0 && after.version === v0 + 20 && after.auto_quiz_enabled === aq0, `version ${v0}→${after.version} (delta=${after.version - v0}), conflict=${conflictDuring}, autoQuiz=${aq0}→${after.auto_quiz_enabled}, patches=${JSON.stringify(settingsPatches)}`);
}

// F15-C9: 2 user khác nhau → settings cách ly hoàn toàn
{
  const ctxU2 = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-u2-")), {
    channel: "chromium", headless: false,
  });
  const portalU2 = await portalLogin(ctxU2, ACC2);
  await portalU2.goto(`${PORTAL}/settings`);
  await portalU2.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(600);
  const personaU2Before = await portalU2.locator('[aria-label="Persona"]').inputValue();
  const apiU2Before = await s2();
  await portalU2.locator('[aria-label="Persona"]').selectOption("language_learner");
  await pollApi(async () => (await s2()).persona === "language_learner", 8000);
  const st2 = await s2();
  const st1 = await s1();
  const uiU1 = await portal.locator('[aria-label="Persona"]').inputValue();
  await ctxU2.close();
  const ownRecord = personaU2Before === apiU2Before.persona && apiU2Before.persona !== "researcher";
  check("F15-C9 2 user: user2 chỉ thấy/sửa settings của mình (UI khớp bản ghi user2, persona=language_learner), user1 nguyên researcher — không user nào thấy settings của nhau", ownRecord && st2.persona === "language_learner" && st1.persona === "researcher" && uiU1 === "researcher", `u2 ui=${personaU2Before} (api=${apiU2Before.persona}) → ${st2.persona}; u1 api=${st1.persona}, ui=${uiU1}`);
}

/* ================= F16 — Theme đen/trắng ================= */

// F16-C1: đổi theme → áp tức thời toàn portal + persist qua reload
{
  const prefs = await openPreferences(portal);
  if (!prefs.ok) throw new Error(`F16-C1: /preferences không render được (kể cả sau recovery)`);
  await sleep(500);
  await portal.evaluate(() => { window.__rhProbeMarker = 42; });
  await portal.getByRole("button", { name: "Tối", exact: true }).click();
  await portal.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", { timeout: 5000 });
  const stored = await portal.evaluate(() => localStorage.getItem("rh.theme"));
  const marker = await portal.evaluate(() => window.__rhProbeMarker); // KHÔNG reload
  await portal.goto(`${PORTAL}/dashboard`);
  await sleep(800);
  const dashDark = await portal.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await portal.goto(`${PORTAL}/preferences`);
  const prefsPersist = await portal.waitForSelector("[data-rh-preferences]", { timeout: 30000 }).then(() => true).catch(() => false);
  if (!prefsPersist) throw new Error("F16-C1: /preferences không render sau reload (persist leg)");
  await sleep(500);
  const persisted = await portal.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await portal.getByRole("button", { name: "Sáng", exact: true }).click();
  await portal.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light", { timeout: 5000 });
  const backLight = await portal.evaluate(() => localStorage.getItem("rh.theme"));
  check("F16-C1 theme Tối áp tức thời (không reload) toàn portal + persist qua reload; Sáng đổi lại được", stored === "dark" && marker === 42 && dashDark === "dark" && persisted === "dark" && backLight === "light", `stored=${stored}, marker=${marker}, dashboard=${dashDark}, persisted=${persisted}, back=${backLight}`);
}

// F16-C3: không FOUC — dark theme hiển thị ngay từ first paint (boot script trong index.html)
{
  const ctxC = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-c-")), {
    channel: "chromium", headless: false,
  });
  await ctxC.addInitScript(() => {
    try { localStorage.setItem("rh.theme", "dark"); } catch { /* ignore */ }
    window.__rhThemeSeq = [];
    window.__rhThemeRec = () => {
      const d = document.documentElement;
      if (!d) return;
      const v = d.getAttribute("data-theme");
      const s = window.__rhThemeSeq;
      if (s[s.length - 1] !== v) s.push(v);
    };
    const iv = setInterval(window.__rhThemeRec, 2);
    window.__rhThemeStop = () => clearInterval(iv);
    requestAnimationFrame(() => {
      const d = document.documentElement;
      window.__rhFirstPaintTheme = d ? d.getAttribute("data-theme") : null;
    });
  });
  const pageC = await ctxC.newPage();
  await pageC.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const darkLeg = await pageC.evaluate(() => ({ first: window.__rhFirstPaintTheme, seq: window.__rhThemeSeq }));
  await pageC.evaluate(() => window.__rhThemeStop?.());
  await ctxC.close();

  // light leg: user không lưu theme → không bao giờ flash dark
  const ctxD = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-d-")), {
    channel: "chromium", headless: false,
  });
  await ctxD.addInitScript(() => {
    window.__rhThemeSeq = [];
    window.__rhThemeRec = () => {
      const d = document.documentElement;
      if (!d) return;
      const v = d.getAttribute("data-theme");
      const s = window.__rhThemeSeq;
      if (s[s.length - 1] !== v) s.push(v);
    };
    const iv = setInterval(window.__rhThemeRec, 2);
    window.__rhThemeStop = () => clearInterval(iv);
    requestAnimationFrame(() => {
      const d = document.documentElement;
      window.__rhFirstPaintTheme = d ? d.getAttribute("data-theme") : null;
    });
  });
  const pageD = await ctxD.newPage();
  await pageD.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const lightLeg = await pageD.evaluate(() => ({ first: window.__rhFirstPaintTheme, seq: window.__rhThemeSeq }));
  await pageD.evaluate(() => window.__rhThemeStop?.());
  await ctxD.close();
  const darkOk = darkLeg.seq.find((v) => v !== null) === "dark" && !darkLeg.seq.includes("light");
  const lightOk = lightLeg.first !== "dark" && !(lightLeg.seq.includes("dark"));
  check("F16-C3 không FOUC: dark lưu sẵn → giá trị data-theme đầu tiên hiển thị là 'dark' (boot script trước paint, không flash light→dark); user mặc định không bao giờ flash dark", darkOk && lightOk, `dark: first=${darkLeg.first}, seq=${JSON.stringify(darkLeg.seq)}; light: first=${lightLeg.first}, seq=${JSON.stringify(lightLeg.seq)}`);
}

// F16-C4: dark mode → chart vẫn đọc được (fill/axis khác nền)
{
  // seed usage_daily trực tiếp bằng psql (recipe probe-f08-f09) — stream turn không đảm bảo usage ghi kịp;
  // DELETE trước vì turn stream ở F15-C3 đã tự ghi row hôm nay → unique (user_id, date, provider, model)
  psql(`DELETE FROM usage_daily WHERE user_id='${U1.uid}'`);
  for (let d = 0; d < 7; d++) {
    const day = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    psql(`INSERT INTO usage_daily (user_id, date, provider, model, request_count, input_tokens, output_tokens) VALUES ('${U1.uid}', '${day}', 'gemini', '${MODEL}', ${3 + d}, ${120 * (d + 1)}, ${60 * (d + 1)})`);
  }
  const prefsC4 = await openPreferences(portal);
  if (!prefsC4.ok) throw new Error("F16-C4: /preferences không render được");
  await portal.getByRole("button", { name: "Tối", exact: true }).click(); // dark ON
  await portal.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", { timeout: 5000 });
  await portal.goto(`${PORTAL}/dashboard`);
  await portal.waitForSelector('[aria-label="Biểu đồ AI usage"]', { timeout: 20000 });
  await sleep(1200);
  const chart = await portal.evaluate(() => {
    const root = document.querySelector('[aria-label="Biểu đồ AI usage"]');
    // đi lên tổ tiên tìm nền THẬT (không trong suốt) — card chứa chart
    let bg = "";
    for (let el = root; el; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") { bg = c; break; }
    }
    if (!bg) bg = getComputedStyle(document.body).backgroundColor;
    const bars = [...(root?.querySelectorAll(".recharts-bar-rectangle path, .recharts-bar-rectangle rect") ?? [])];
    const barFill = bars.length ? getComputedStyle(bars[0]).fill : null;
    const axisText = root?.querySelector("text");
    const textFill = axisText ? getComputedStyle(axisText).fill : null;
    return { bars: bars.length, bg, barFill, textFill };
  });
  const distinct = (a, b) => a && b && a !== b && a !== "none";
  const barReadable = distinct(chart.barFill, chart.bg);
  const textReadable = distinct(chart.textFill, chart.bg);
  check("F16-C4 dark mode: chart vẫn đọc được — cột usage render có data (psql seed 7 ngày) + màu cột & nhãn trục khác nền card", chart.bars > 0 && barReadable && textReadable, `bars=${chart.bars}, bg=${chart.bg}, bar=${chart.barFill}, text=${chart.textFill}`);
}

// F16-C2: extension surfaces — theme theo origin riêng, KHÔNG nhận theme portal (hiện trạng)
{
  const prefs2 = await openPreferences(portal);
  if (!prefs2.ok) throw new Error("F16-C2: /preferences không render được");
  await portal.getByRole("button", { name: "Tối", exact: true }).click();
  await portal.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", { timeout: 5000 });
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await sleep(800);
  const panelThemeFromPortal = await panel.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await panel.evaluate(() => localStorage.setItem("rh.theme", "dark"));
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await sleep(800);
  const panelThemeOwn = await panel.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await panel.evaluate(() => localStorage.removeItem("rh.theme")); // dọn
  // hiện trạng: settings BE không có trường theme → không có kênh đồng bộ
  const st = await s1();
  const hasThemeField = Object.keys(st).some((k) => /theme|appearance|color_scheme/i.test(k));
  check("F16-C2 (hiện trạng + ⚠︎ owner chốt): theme portal KHÔNG lan sang extension (origin riêng); extension có cơ chế theme riêng của nó (rh.theme trên chrome-extension://); BE settings không có trường theme", panelThemeFromPortal !== "dark" && panelThemeOwn === "dark" && !hasThemeField, `portal→panel=${panelThemeFromPortal}, own=${panelThemeOwn}, themeField=${hasThemeField}`);
}

// F16-C5: theme KHÔNG sync máy A → máy B (persist local per-device) — hiện trạng + owner chốt
{
  const ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-b-")), {
    channel: "chromium", headless: false,
  });
  const portalB = await portalLogin(ctxB, ACC);
  await portalB.goto(`${PORTAL}/preferences`);
  await portalB.waitForSelector("[data-rh-preferences]", { timeout: 30000 });
  await sleep(800);
  const themeB = await portalB.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const storedB = await portalB.evaluate(() => localStorage.getItem("rh.theme"));
  const themeA = await portal.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await ctxB.close();
  check("F16-C5 (hiện trạng + ⚠︎ owner chốt): máy A dark → máy B cùng user vẫn light (theme per-device localStorage, không có sync; spec §4.4 nói 'qua sync' cho extension surfaces)", themeA === "dark" && themeB !== "dark" && (storedB === null || storedB === "light"), `A=${themeA}, B=${themeB}, storedB=${storedB}`);
}

/* ================= F17 — UI Language ================= */

// F17-C1: đổi vi↔en runtime KHÔNG reload; /login + /register có copy 2 ngôn ngữ
{
  const prefsC1 = await openPreferences(portal);
  if (!prefsC1.ok) throw new Error("F17-C1: /preferences không render được");
  await sleep(500);
  await portal.evaluate(() => { window.__rhProbeMarker = 7; });
  // toast bắt bằng waitForFunction (poll DOM liên tục — locator.waitFor có thể chết ngay bởi
  // strict-violation khi language flip re-render cây, không retry) + retry VI→EN một vòng nếu vẫn miss
  const catchLangToast = () => portal.waitForFunction(
    () => (document.body.innerText || "").includes("Đã đổi ngôn ngữ giao diện"),
    null,
    { timeout: 6000 },
  ).then(() => true).catch(() => false);
  await portal.getByRole("button", { name: "English", exact: true }).click();
  let toast = await catchLangToast();
  if (!toast) {
    await portal.getByRole("button", { name: "Tiếng Việt", exact: true }).click();
    await pollApi(async () => (await s1()).ui_language === "vi", 8000);
    await sleep(1500);
    await portal.getByRole("button", { name: "English", exact: true }).click();
    toast = await catchLangToast();
  }
  const marker = await portal.evaluate(() => window.__rhProbeMarker);
  const lang = await portal.evaluate(() => document.documentElement.lang);
  const apiLang = (await s1()).ui_language;
  // hiện trạng scope: các trang portal (không auth) giữ bản Việt hardcoded
  await portal.goto(`${PORTAL}/preferences`);
  await sleep(600);
  const portalHeaderStillVi = await portal.getByText("Cài đặt hệ thống").count();

  // máy đăng xuất: auth pages có copy cả 2 ngôn ngữ + toggle
  const ctxD2 = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-d2-")), {
    channel: "chromium", headless: false,
  });
  const login = await ctxD2.newPage();
  await login.goto(`${PORTAL}/login`);
  await login.waitForSelector("form", { timeout: 20000 });
  await login.evaluate(() => { window.__rhProbeMarker = 7; });
  const viTitle = await login.getByText("Đăng nhập ReadHead").count();
  await login.getByRole("button", { name: "EN", exact: true }).click();
  await login.getByText("Sign in to ReadHead").waitFor({ timeout: 8000 });
  const enTitle = await login.getByText("Sign in to ReadHead").count();
  const markerLogin = await login.evaluate(() => window.__rhProbeMarker);
  await login.goto(`${PORTAL}/register`);
  await login.waitForSelector("form", { timeout: 20000 });
  // toggle auth KHÔNG persist qua navigation (by design — AuthLanguageToggle.tsx: signed-out không có settings record) → click lại EN trên chính trang này
  const regToggle = login.getByRole("group", { name: "Ngôn ngữ / Language" });
  if ((await regToggle.getByRole("button", { name: "EN", exact: true }).getAttribute("aria-pressed")) !== "true") {
    await regToggle.getByRole("button", { name: "EN", exact: true }).click();
  }
  await login.getByText("Create your ReadHead account").waitFor({ timeout: 8000 });
  const enRegister = await login.getByText("Create your ReadHead account").count();
  await ctxD2.close();

  // trả lại vi cho các check sau
  await portal.goto(`${PORTAL}/preferences`);
  await portal.waitForSelector("[data-rh-preferences]", { timeout: 30000 });
  await sleep(400);
  await portal.getByRole("button", { name: "Tiếng Việt", exact: true }).click();
  await pollApi(async () => (await s1()).ui_language === "vi", 8000);

  check("F17-C1 switch vi→en runtime KHÔNG reload (marker còn) + /login,/register copy 2 ngôn ngữ (toggle VI/EN, không reload); hiện trạng: portal pages giữ VI hardcoded (⚠︎ owner chốt phạm vi dịch)", toast && marker === 7 && lang.startsWith("en") && apiLang === "en" && viTitle > 0 && enTitle > 0 && markerLogin === 7 && enRegister > 0 && portalHeaderStillVi > 0, `toast=${toast}, marker=${marker}, lang=${lang}, api=${apiLang}, loginVi/Vi→En=${viTitle}/${enTitle}, registerEn=${enRegister}, portalHeaderVi=${portalHeaderStillVi}`);
}

// F17-C2: ui_language ngoài {vi,en} → 400 UNSUPPORTED_LANGUAGE, không lưu
{
  const cur = await s1();
  const res = await be2("PATCH", "/users/me/settings", { ui_language: "fr", version: cur.version }, U1.uid);
  const body = await res.json().catch(() => ({}));
  const after = await s1();
  const viLocale = JSON.parse(readFileSync(join(REPO, "src/shared/i18n/locales/vi.json"), "utf8"));
  const enLocale = JSON.parse(readFileSync(join(REPO, "src/shared/i18n/locales/en.json"), "utf8"));
  const mappedVi = viLocale?.web?.auth?.errors?.unsupportedLanguage;
  const mappedEn = enLocale?.web?.auth?.errors?.unsupportedLanguage;
  check("F17-C2 ui_language='fr' → BE 400 UNSUPPORTED_LANGUAGE, settings không đổi; FE có mapping copy cả 2 locale (vi/en)", res.status === 400 && body?.code === "UNSUPPORTED_LANGUAGE" && after.ui_language === "vi" && !!mappedVi && !!mappedEn, `status=${res.status}, code=${body?.code}, ui_language=${after.ui_language}, copyVi="${mappedVi}", copyEn="${mappedEn}"`);
}

// F17-C3: đổi UI language KHÔNG đổi target_language — 2 setting tách bạch
{
  await patchApi(U1.uid, { target_language: "ja" });
  const before = await s1();
  const prefsC3 = await openPreferences(portal);
  if (!prefsC3.ok) throw new Error("F17-C3: /preferences không render được");
  await sleep(500);
  const noteCopy = await portal.getByText(/Khác với ngôn ngữ dịch nội dung \(cài đặt riêng\)/).count();
  await portal.getByRole("button", { name: "English", exact: true }).click();
  await pollApi(async () => (await s1()).ui_language === "en", 8000);
  const after = await s1();
  // trả lại vi + ja giữ nguyên để assert đồng thời
  await portal.getByRole("button", { name: "Tiếng Việt", exact: true }).click();
  await pollApi(async () => (await s1()).ui_language === "vi", 8000);
  const final = await s1();
  check("F17-C3 đổi UI language (vi→en→vi) KHÔNG đụng target_language (ja) — 2 setting tách bạch; /preferences nêu rõ khác biệt", noteCopy > 0 && before.target_language === "ja" && after.target_language === "ja" && final.ui_language === "vi" && final.target_language === "ja", `note=${noteCopy}, target=${before.target_language}→${after.target_language}, final ui=${final.ui_language}/target=${final.target_language}`);
}

// F17-C4: đổi vi↔en liên tục thật nhanh → không kẹt, không lỗi key missing
{
  const prefsC4 = await openPreferences(portal);
  if (!prefsC4.ok) throw new Error("F17-C4: /preferences không render được");
  await sleep(500);
  const viBtn = portal.getByRole("button", { name: "Tiếng Việt", exact: true });
  const enBtn = portal.getByRole("button", { name: "English", exact: true });
  for (let i = 0; i < 10; i++) {
    await (i % 2 === 0 ? enBtn : viBtn).click();
    await pollApi(async () => enBtn.isEnabled() && viBtn.isEnabled(), 10000); // không kẹt pending
  }
  await sleep(800);
  const final = await s1(); // 10 clicks: EN,VI,...,VI → vi
  const lang = await portal.evaluate(() => document.documentElement.lang);
  const stuck = !(await viBtn.isEnabled()) || !(await enBtn.isEnabled());
  check("F17-C4 đổi vi↔en 10 lần liên tục → không kẹt giao diện (buttons enabled), không key missing (0 cảnh báo i18n), trạng thái cuối khớp API", !stuck && final.ui_language === "vi" && lang.startsWith("vi") && i18nWarnings.length === 0, `final=${final.ui_language}/${lang}, stuck=${stuck}, i18nWarnings=${i18nWarnings.length}`);
}

// F17-C5: quét toàn portal 2 ngôn ngữ — không key raw lộ màn hình
{
  const RAW_KEY = /\b(extension|sidepanel|web|admin|docs|common|auth)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+\b/g;
  const hits = [];
  const scan = async (page, label) => {
    const text = await page.evaluate(() => document.body.innerText);
    for (const m of text.matchAll(RAW_KEY)) hits.push(`${label}:${m[0]}`);
  };
  const routesA = ["/dashboard", "/settings", "/preferences", "/conversations", "/highlights", "/docs", "/quiz"];
  for (const lang of ["en", "vi"]) {
    const prefsScan = await openPreferences(portal);
    if (!prefsScan.ok) throw new Error(`F17-C5: /preferences không render được (${lang})`);
    await sleep(400);
    await portal.getByRole("button", { name: lang === "en" ? "English" : "Tiếng Việt", exact: true }).click();
    await pollApi(async () => (await s1()).ui_language === lang, 8000);
    for (const r of routesA) {
      await portal.goto(`${PORTAL}${r}`);
      await sleep(900);
      await scan(portal, `${r}@${lang}`);
    }
  }
  // máy đăng xuất: auth pages 2 ngôn ngữ
  const ctxD3 = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g4-d3-")), {
    channel: "chromium", headless: false,
  });
  const p3 = await ctxD3.newPage();
  for (const lang of ["en", "vi"]) {
    for (const r of ["/login", "/register", "/forgot-password"]) {
      await p3.goto(`${PORTAL}${r}`);
      await p3.waitForSelector("form", { timeout: 20000 }).catch(() => null);
      await sleep(400);
      // toggle auth KHÔNG persist (by design — AuthLanguageToggle.tsx) → đảm bảo ngôn ngữ trên TỪNG trang; bỏ qua click nếu nút đã active (disabled)
      const grp = p3.getByRole("group", { name: "Ngôn ngữ / Language" });
      const target = grp.getByRole("button", { name: lang === "en" ? "EN" : "VI", exact: true });
      const pressed = await target.getAttribute("aria-pressed").catch(() => null);
      if (pressed !== "true") {
        await target.click({ timeout: 5000 }).catch(() => null);
        await p3.waitForFunction((l) => document.documentElement.lang.startsWith(l), lang, { timeout: 5000 }).catch(() => null);
      }
      await sleep(300);
      await scan(p3, `${r}@${lang}`);
    }
  }
  await ctxD3.close();
  // trả lại vi
  const prefsFinal = await openPreferences(portal);
  if (!prefsFinal.ok) throw new Error("F17-C5: /preferences không render được (final)");
  await sleep(400);
  await portal.getByRole("button", { name: "Tiếng Việt", exact: true }).click();
  await pollApi(async () => (await s1()).ui_language === "vi", 8000);
  check("F17-C5 quét 7 route portal + 3 trang auth × 2 ngôn ngữ → không key raw nào lộ màn hình (0 hits, 0 page error)", hits.length === 0 && pageErrorsA.length === 0, `hits=${hits.length}${hits.length ? ` [${hits.slice(0, 5).join(", ")}]` : ""}, pageErrors=${pageErrorsA.length}, i18nWarnings=${i18nWarnings.length}`);
}

/* ---------- summary ---------- */
console.log(`\n=== GROUP 4 RESULT: ${passed} PASS / ${failed} FAIL / ${passed + failed} checks ===`);
await ctxA.close();
process.exit(failed === 0 ? 0 : 1);
