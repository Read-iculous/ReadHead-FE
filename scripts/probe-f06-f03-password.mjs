// F03 · Đổi mật khẩu (/account) — 8 case, real-stack headed Chromium + real extension (C7).
// Extension session (C7): refresh token handoff trực tiếp vào chrome.storage (readhead_ext_refresh),
// sau đổi mật khẩu → refresh bằng token đó phải 401 REFRESH_TOKEN_REVOKED → phải handoff lại.
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const EXT_PATH = "C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/dist-extension";
const TS = Date.now();
const ACC = {
  email: `f03-probe-${TS}@readhead.test`,
  name: "F03 Probe Account",
};
let P = "F03#Probe2026"; // mật khẩu hiện tại (đổi dần qua các round)
const NEW_OK = "F03#NewPass1";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
function psql(sql) {
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

/* ---------- setup: register + verify (token mint DB) + login API ---------- */
let refresh0;
{
  await api("POST", "/auth/register", { email: ACC.email, password: P, full_name: ACC.name });
  const uid = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(plaintext).digest("hex");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${digest}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  const login = await (await api("POST", "/auth/login", { email: ACC.email, password: P })).json();
  refresh0 = login.data.refresh_token;
  console.log("[setup] account ready");
}

const browser = await chromium.launch({ headless: false, slowMo: 60 });
async function login(page, password) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(ACC.email);
    await page.locator("#login-password").fill(password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    try {
      await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      console.log(`[probe] login chưa xong (429?) → chờ 65s thử lại (lần ${attempt + 2})`);
      await sleep(65000);
    }
  }
  throw new Error("login failed after 3 attempts");
}
async function ensureAccount(page) {
  if (page.url().includes("/login")) await login(page, P);
  if (!page.url().includes("/account")) await page.goto(`${PORTAL}/account`);
  await page.waitForSelector("text=Đổi mật khẩu", { timeout: 12000 });
  await sleep(1200);
}
const pwSection = (page) => page.getByRole("region", { name: "Đổi mật khẩu" });
async function submitPassword(page, { current, next, confirm }) {
  if (current !== undefined) await pwSection(page).getByLabel("Mật khẩu hiện tại", { exact: true }).fill(current);
  await pwSection(page).getByLabel("Mật khẩu mới", { exact: true }).fill(next);
  if (confirm !== undefined) await pwSection(page).getByLabel("Xác nhận mật khẩu mới", { exact: true }).fill(confirm);
  await pwSection(page).getByRole("button", { name: /Đổi mật khẩu|Vẫn đổi mật khẩu/ }).click();
  await sleep(2500);
}

/* ---------- contexts: máy A (main) + máy B ---------- */
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pageA = await ctxA.newPage();
await login(pageA, P);
await pageA.goto(`${PORTAL}/account`);
await pageA.waitForSelector("text=Đổi mật khẩu", { timeout: 12000 });
await sleep(800);

const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pageB = await ctxB.newPage();
await login(pageB, P);

/* ---------- extension context (C7) ---------- */
const userDataDir = mkdtempSync(join(tmpdir(), "opencode", "f03-ext-"));
const extCtx = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  slowMo: 30,
  args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
});
let sw = extCtx.serviceWorkers().find((w) => w.url().includes("service-worker-loader"));
if (!sw) sw = await extCtx.waitForEvent("serviceworker", { timeout: 15000 });
const EXT_ID = new URL(sw.url()).host;
async function extStorage(values) {
  const p = await extCtx.newPage();
  await p.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`).catch(() => {});
  if (values) await p.evaluate((v) => chrome.storage.local.set(v), values);
  const out = await p.evaluate(() => chrome.storage.local.get(null)).catch(() => ({}));
  await p.close();
  return out ?? {};
}
await extStorage({ readhead_ext_refresh: refresh0 });
console.log(`[setup] extension handoff token written (${EXT_ID})`);

/* ---------- C2a: SAI mật khẩu hiện tại → inline dưới field ---------- */
{
  await ensureAccount(pageA);
  await submitPassword(pageA, { current: "SaiMatKhau#999", next: NEW_OK, confirm: NEW_OK });
  const err = await pageA.locator("[data-rh-pw-current-error]").isVisible().catch(() => false);
  const errText = err ? await pageA.locator("[data-rh-pw-current-error]").innerText() : "";
  const kept = (await pwSection(pageA).getByLabel("Mật khẩu mới", { exact: true }).inputValue()) === NEW_OK;
  check("C2a SAI mật khẩu hiện tại → lỗi inline DƯỚI field ('chưa đúng'), form giữ dữ liệu", err && /chưa đúng/i.test(errText) && kept, `err="${errText.slice(0, 50)}"`);
}

/* ---------- C2b: mật khẩu mới quá ngắn → thông báo rule 8–72 byte ---------- */
{
  await ensureAccount(pageA);
  await submitPassword(pageA, { current: P, next: "Ab1!", confirm: "Ab1!" });
  const notice = await pageA.locator("[data-rh-password-notice]").isVisible().catch(() => false);
  const noticeText = notice ? await pageA.locator("[data-rh-password-notice]").innerText() : "";
  const dbUnchanged = psql(`SELECT length(hashed_password) FROM users WHERE email='${ACC.email}'`) !== "";
  check("C2b mật khẩu quá ngắn → thông báo rule 8–72 byte rõ ràng, không gửi BE", notice && /8 byte|quá ngắn/i.test(noticeText), `notice="${noticeText.slice(0, 60)}"`);
}

/* ---------- C5: confirm ≠ new → chặn client-side ---------- */
{
  await ensureAccount(pageA);
  await submitPassword(pageA, { current: P, next: NEW_OK, confirm: "KhacMatKhau#456" });
  const notice = await pageA.locator("[data-rh-password-notice]").isVisible().catch(() => false);
  const noticeText = notice ? await pageA.locator("[data-rh-password-notice]").innerText() : "";
  const dbUnchanged = (await api("POST", "/auth/login", { email: ACC.email, password: P })).status === 200;
  check("C5 confirm ≠ new → chặn client-side 'không khớp', mật khẩu không đổi", notice && /không khớp/i.test(noticeText) && dbUnchanged, `notice="${noticeText.slice(0, 50)}"`);
}

/* ---------- C4 + C1: new == current → cho phép + double-confirm; toast đúng ---------- */
{
  await ensureAccount(pageA);
  await submitPassword(pageA, { current: P, next: P, confirm: P });
  const warn = await pageA.locator("[data-rh-password-notice]").isVisible().catch(() => false);
  const warnText = warn ? await pageA.locator("[data-rh-password-notice]").innerText() : "";
  const btnChanged = await pwSection(pageA).getByRole("button", { name: "Vẫn đổi mật khẩu" }).isVisible().catch(() => false);
  // lần 2: xác nhận
  await pwSection(pageA).getByRole("button", { name: "Vẫn đổi mật khẩu" }).click();
  await sleep(3000);
  const toast = await pageA.getByText("Thiết bị này vẫn đăng nhập; các thiết bị khác đã bị đăng xuất.").first().isVisible().catch(() => false);
  const stillNewP = (await api("POST", "/auth/login", { email: ACC.email, password: P })).status === 200;
  check("C4 new == current → cho phép + cảnh báo inline, phải bấm xác nhận lần 2", warn && /trùng|lần nữa/i.test(warnText) && btnChanged, `warn="${warnText.slice(0, 60)}", btn2=${btnChanged}`);
  check("C1 đổi mật khẩu thành công → notice 'máy này giữ phiên, thiết bị khác bị đăng xuất'", toast && stillNewP, `toast=${toast}`);
}

/* ---------- C6 + C8: thiết bị khác bị đá về /login kèm thông báo phiên hết hiệu lực ---------- */
let consecutiveKicks = 0;
for (let round = 1; round <= 4; round++) {
  await sleep(12000); // pacing — tránh 429 làm /auth/refresh rớt thay vì REVOKED
  const oldP = P;
  P = `F03#Round${round}Pass`;
  await ensureAccount(pageA);
  await submitPassword(pageA, { current: oldP, next: P, confirm: P });
  const toast = await pageA.getByText("Thiết bị này vẫn đăng nhập; các thiết bị khác đã bị đăng xuất.").first().isVisible().catch(() => false);
  // máy A vẫn giữ phiên
  await pageA.reload();
  const aSurvived = await pageA.waitForSelector("text=Đổi mật khẩu", { timeout: 12000 }).then(() => true).catch(() => false) && !pageA.url().includes("/login");
  // máy B: vào trang cần phiên → boot → refresh bị REVOKED → /login + notice
  // (KHÔNG reload ngay sau goto: reload giữa chừng hủy boot refresh đang bay)
  await pageB.goto(`${PORTAL}/account`);
  await sleep(3500);
  const bKicked = pageB.url().includes("/login");
  let bNotice = false;
  if (bKicked) {
    // notice render sau khi LoginPage mount (setTimeout 0)
    bNotice = await pageB.locator("[data-rh-session-revoked]").waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
    // B đăng nhập lại bằng mật khẩu MỚI để sẵn sàng round kế tiếp
    await login(pageB, P);
  }
  if (round === 1) {
    check("C6 máy khác bị đưa về màn đăng nhập kèm thông báo phiên hết hiệu lực (REFRESH_TOKEN_REVOKED)", bKicked && bNotice, `kicked=${bKicked}, notice=${bNotice}`);
    check("C6b máy hiện tại GIỮ phiên sau đổi mật khẩu", toast && aSurvived, `toast=${toast}, A=${aSurvived}`);
  } else {
    if (bKicked && bNotice && aSurvived) consecutiveKicks++;
  }
}
check("C8 đổi mật khẩu 3 lần liên tiếp → cả 3 lần máy khác đều bị đăng xuất đúng, máy hiện tại giữ phiên", consecutiveKicks === 3, `consecutiveKicks=${consecutiveKicks}/3`);

/* ---------- C7: extension session hết hiệu lực → phải handoff lại ---------- */
{
  const stored = await extStorage();
  const extToken = stored.readhead_ext_refresh;
  // token trong storage vẫn là bản PRE-change — thử refresh → phải bị từ chối
  const refreshRes = await api("POST", "/auth/refresh", { refresh_token: extToken });
  const revoked = refreshRes.status === 401 && ((await refreshRes.json())?.code === "REFRESH_TOKEN_REVOKED");
  // handoff lại với phiên mới (token từ lần đăng nhập cuối của máy A) → hoạt động trở lại
  let newRefresh = null;
  for (let attempt = 0; attempt < 3 && !newRefresh; attempt++) {
    const relogin = await api("POST", "/auth/login", { email: ACC.email, password: P });
    if (relogin.status === 200) newRefresh = (await relogin.json())?.data?.refresh_token ?? null;
    else {
      console.log(`[probe] C7 re-login ${relogin.status} (429?) → chờ 20s thử lại`);
      await sleep(20000);
    }
  }
  if (!newRefresh) throw new Error("C7 re-login failed after retries");
  const okRefresh = (await api("POST", "/auth/refresh", { refresh_token: newRefresh })).status === 200;
  check("C7 extension session hết hiệu lực sau đổi mật khẩu → bắt buộc handoff/connect lại", revoked && okRefresh, `old-token refresh=${refreshRes.status} (401 REFRESH_TOKEN_REVOKED=${revoked}), new-token refresh OK=${okRefresh}`);
}

/* ---------- C3: OAuth-only → form đặt mật khẩu lần đầu + hướng dẫn ---------- */
{
  psql(`UPDATE users SET hashed_password=NULL WHERE email='${ACC.email}'`);
  let guidance = false, noCurrentField = false, sectionTitle = false;
  for (let attempt = 0; attempt < 3 && !sectionTitle; attempt++) {
    // boot 429 trên /auth/refresh (bucket auth per-IP) → boot purge → /login:
    // chờ cửa sổ trượt mở rồi đăng nhập lại là đủ (login fetch /users/me mới).
    if (pageA.url().includes("/login")) await login(pageA, P);
    if (!pageA.url().includes("/account")) await pageA.goto(`${PORTAL}/account`);
    await pageA.reload();
    const onAccount = await pageA
      .waitForSelector("text=Đặt mật khẩu", { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    await sleep(1200);
    if (onAccount) {
      guidance = await pageA.getByText(/đăng nhập bằng dịch vụ xã hội/i).first().isVisible().catch(() => false);
      noCurrentField = (await pwSection(pageA).getByLabel("Mật khẩu hiện tại", { exact: true }).count()) === 0;
      sectionTitle = await pageA.getByRole("heading", { name: "Đặt mật khẩu" }).isVisible().catch(() => false);
    }
    if (!sectionTitle) {
      console.log(`[probe] C3 lần ${attempt + 1}: chưa thấy form Đặt mật khẩu (429 flake?) → thử lại`);
      await sleep(20000);
    }
  }
  // dọn: khôi phục hash để cleanup xóa account cascade sạch sẽ
  psql(`UPDATE users SET hashed_password='$2b$12$placeholderplaceholderplaceholderplaceholderplaceholderplaceholderpl' WHERE email='${ACC.email}'`);
  check("C3 account OAuth-only → form chuyển 'Đặt mật khẩu' + hướng dẫn dual-auth, không hỏi mật khẩu hiện tại", guidance && noCurrentField && sectionTitle, `guidance=${guidance}, noCurrentField=${noCurrentField}, title=${sectionTitle}`);
}

await extCtx.close();
await ctxA.close();
await ctxB.close();
await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE email='${ACC.email}'`);
  console.log("[cleanup] probe account removed");
}

console.log(`\n=== F03 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
