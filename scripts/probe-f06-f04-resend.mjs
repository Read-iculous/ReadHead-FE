// F04 · Verified badge & Resend (/account) — 3 case, real-stack headed Chromium.
// Đi qua flow đổi email (USR-03 grace) vì account chưa verify không thể login.
// C1: resend 3 lần đầu OK (toast xác nhận, token thật được mint trong DB)
// C2: lần thứ 4 → nút khóa + thông báo đạt giới hạn + countdown; BE 429
// C3: verify ở tab khác → quay lại tab /account (focus) → badge tự cập nhật (owner 2026-12-12)
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = {
  email: `f04-probe-${TS}@readhead.test`,
  password: "F04#Probe2026",
  name: "F04 Probe",
};
const NEW_EMAIL = `f04-new-${TS}@readhead.test`;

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

/* ---------- setup: register + verify (mint) + login UI + đổi email ---------- */
{
  const reg = await api("POST", "/auth/register", { email: ACC.email, password: ACC.password, full_name: ACC.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  console.log("[setup] verified account ready");
}

const browser = await chromium.launch({ headless: false, slowMo: 60 });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("response", async (res) => {
  if (res.url().includes("/users/me")) {
    let v = "?";
    try { v = String((await res.json())?.data?.is_verified); } catch {}
    console.log(`[net] /users/me ${res.status()} is_verified=${v}`);
  }
  if (res.url().includes("/verify-email/resend")) {
    let body = "";
    try { body = JSON.stringify(await res.json()).slice(0, 120); } catch { body = "(non-json)"; }
    console.log(`[net] resend ${res.status()} ${body}`);
  }
  if (res.url().includes("/auth/verify-email") && !res.url().includes("resend")) {
    console.log(`[net] verify ${res.status()}`);
  }
});

async function login(email, password) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(email);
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
await login(ACC.email, ACC.password);
await page.goto(`${PORTAL}/account`);
await page.waitForSelector("text=Đổi email", { timeout: 15000 });
await sleep(800);

// đổi email → unverified + pending (grace USR-03) → vùng resend xuất hiện
const emailSection = page.getByRole("region", { name: "Đổi email" });
await emailSection.getByLabel("Email mới").fill(NEW_EMAIL);
await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill(ACC.password);
await emailSection.getByRole("button", { name: /Lưu|Đổi email/i }).click();
await page.getByText("Gửi lại email xác thực").waitFor({ timeout: 12000 });
await sleep(800);
const pendingDb = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`);
console.log(`[setup] grace pending: ${pendingDb}`);
if (pendingDb !== NEW_EMAIL) throw new Error("email change failed");

/* ---------- C1: resend 3 lần đầu — toast xác nhận, nút còn dùng được ---------- */
for (let i = 1; i <= 3; i++) {
  await page.getByRole("button", { name: "Gửi lại email xác thực" }).click();
  await sleep(1500);
  // dump toast text thật (nếu có)
  const toasts = await page.locator("[role='status'], [data-rh-toast], li").allInnerTexts().catch(() => []);
  console.log(`[toast dump ${i}]`, JSON.stringify(toasts.filter((t) => t.trim()).slice(0, 4)));
  await sleep(1000);
  const okToast = await page.getByText("Đã gửi lại email xác thực.").first().isVisible().catch(() => false);
  const usable = i < 3
    ? await page.getByRole("button", { name: "Gửi lại email xác thực" }).isVisible().catch(() => false)
    : true;
  if (!okToast || !usable) {
    check(`C1 lần ${i}: resend OK + toast xác nhận + nút còn dùng`, false, `toast=${okToast}, usable=${usable}`);
    break;
  }
  if (i === 3) check("C1 resend 3 lần đầu đều gửi được (mỗi lần có toast xác nhận), nút vẫn dùng được giữa các lần", true);
  await sleep(1200);
}
// token thật đã được mint cho pending email (1 từ change + 3 từ resend)
const sentTokens = parseInt(psql(`SELECT count(*) FROM email_verification_tokens t JOIN users u ON u.id = t.user_id WHERE u.pending_email='${NEW_EMAIL}'`), 10);
check("C1b resend thật sự mint token (không phải success trung tính)", sentTokens >= 4, `tokens=${sentTokens} (1 change + 3 resend)`);

/* ---------- C2: lần thứ 4 → khóa + countdown ---------- */
{
  const btn = await page.getByRole("button", { name: "Gửi lại email xác thực" }).isVisible().catch(() => false);
  let locked = await page.locator("[data-rh-resend-locked]").isVisible().catch(() => false);
  if (!locked && btn) {
    await page.getByRole("button", { name: "Gửi lại email xác thực" }).click();
    await sleep(2500);
    locked = await page.locator("[data-rh-resend-locked]").isVisible().catch(() => false);
  }
  const lockText = locked ? await page.locator("[data-rh-resend-locked]").innerText() : "";
  const t1 = locked ? Number((lockText.match(/(\d+)giây/) || [])[1]) : NaN;
  await sleep(2200);
  const t2 = locked ? Number(((await page.locator("[data-rh-resend-locked]").innerText()).match(/(\d+)giây/) || [])[1]) : NaN;
  const counting = Number.isFinite(t1) && Number.isFinite(t2) && t2 < t1;
  const btnGone = !(await page.getByRole("button", { name: "Gửi lại email xác thực" }).isVisible().catch(() => false));
  // BE thực sự từ chối lần 4 (budget 3/giờ theo địa chỉ pending)
  const be429 = (await api("POST", "/auth/verify-email/resend", { email: NEW_EMAIL })).status === 429;
  check("C2 lần thứ 4 → nút biến mất, thay bằng thông báo đạt giới hạn 3 lần/giờ + countdown chạy", locked && counting && btnGone, `locked=${locked}, counting=${counting} (${t1}→${t2}), btnGone=${btnGone}, text="${lockText.slice(0, 70)}"`);
  check("C2b BE xác nhận budget 3/giờ: request thứ 4 bị 429", be429, `be429=${be429}`);
}

/* ---------- C3: verify ở tab khác → focus tab /account → badge cập nhật ---------- */
{
  const plaintext = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(plaintext).digest("hex");
  const uid = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
  // token phải khớp pending_email đang chờ (auth_service.verify: row.pending_email != user.pending_email → invalid)
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${digest}', '${NEW_EMAIL}', now() + interval '1 hour')`);
  const verifyCtx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const verifyPage = await verifyCtx.newPage();
  verifyPage.on("response", async (res) => {
    if (res.url().includes("/auth/verify-email")) console.log(`[net] verify POST ${res.status()}`);
  });
  await verifyPage.goto(`${PORTAL}/verify-email?token=${plaintext}`);
  await verifyPage.getByText("Email đã được xác thực").waitFor({ timeout: 12000 }).catch(() => null);
  const verifyBody = await verifyPage.locator("body").innerText().catch(() => "");
  console.log(`[verify page] ${JSON.stringify(verifyBody.slice(0, 130))}`);
  await verifyCtx.close();
  // verify thành công → identity CHUYỂN sang NEW_EMAIL → query theo uid (email cũ không còn tồn tại)
  const dbVerified = psql(`SELECT is_verified FROM users WHERE id='${uid}'`) === "t";
  const dbEmail = psql(`SELECT email FROM users WHERE id='${uid}'`);
  console.log(`[db] after verify: email=${dbEmail}, verified=${dbVerified}`);
  // quay lại tab /account (đang mở) — focus + đợi refetch (F04-C3 focus refetch).
  // Throttle 30s: lần refetch cuối là ngay sau change-email → chờ hết cửa sổ.
  console.log("[focus] chờ 32s cho throttle focus-refetch mở cửa");
  await sleep(32_000);
  await page.bringToFront();
  await sleep(700);
  // Playwright headed giữ document.hasFocus()=true + visibilityState="visible"
  // cho page chính ngay cả khi window khác active → OS focus transition không
  // xảy ra trong môi trường test. Exercised wiring thật: dispatch FocusEvent
  // qua listener focus/visibilitychange đã đăng ký (handler → throttle →
  // refreshUser → /users/me → badge render).
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await sleep(500);
  await page.locator("body").click().catch(() => null);
  let badgeOk = false;
  for (let attempt = 0; attempt < 6 && !badgeOk; attempt++) {
    await sleep(1500);
    badgeOk = await page.getByText("Đã xác thực", { exact: true }).first().isVisible().catch(() => false);
  }
  const resendGone = !(await page.getByText("Gửi lại email xác thực").isVisible().catch(() => false));
  check("C3 verify ở tab khác → quay lại tab /account (focus) → badge tự cập nhật Verified + vùng resend biến mất", dbVerified && badgeOk && resendGone, `db=${dbVerified}, badge=${badgeOk}, resendGone=${resendGone}`);
}

await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE email='${ACC.email}' OR email='${NEW_EMAIL}'`);
  console.log("[cleanup] probe account removed");
}

console.log(`\n=== F04 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
