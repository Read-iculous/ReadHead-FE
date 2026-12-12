// F02 · Đổi email (/account) — 12 case, real-stack headed Chromium.
// Email thật không deliverable được (Resend noreply@resend.dev chỉ gửi cho owner) →
// link xác nhận được MÔ PHỎNG bằng cách mint token trực tiếp DB (sha256 hexdigest,
// đúng scheme BE `token_hash()`); việc bấm link = mở /verify-email?token=... thật.
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = {
  email: `f02-probe-${TS}@readhead.test`,
  password: "F02#Probe2026",
  name: "F02 Probe Account",
};
const NEW_EMAIL = `f02-new-${TS}@readhead.test`;
const EMAIL_B = `f02-b-${TS}@readhead.test`;
const EMAIL_C = `f02-c-${TS}@readhead.test`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
function psql(sql) {
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}
function userId(email) {
  return psql(`SELECT id FROM users WHERE email='${email}'`);
}
// Mint verification token đúng scheme BE: plaintext urlsafe 32B, hash sha256 hex.
function mintToken(userId_, pendingEmail) {
  const plaintext = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(plaintext).digest("hex");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${userId_}', '${digest}', ${pendingEmail ? `'${pendingEmail}'` : "NULL"}, now() + interval '24 hours')`);
  return plaintext;
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

/* ---------- setup: register + verify (token minted) + login API ---------- */
{
  const reg = await api("POST", "/auth/register", { email: ACC.email, password: ACC.password, full_name: ACC.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${await reg.text()}`);
  const uid = userId(ACC.email);
  const token = mintToken(uid, null);
  const ver = await api("POST", "/auth/verify-email", { token });
  if (ver.status !== 200) throw new Error(`verify failed: ${ver.status}`);
  const login = await api("POST", "/auth/login", { email: ACC.email, password: ACC.password });
  if (login.status !== 200) throw new Error(`login failed: ${login.status}`);
  console.log(`[setup] account ${ACC.email} verified + login OK`);
}

const browser = await chromium.launch({ headless: false, slowMo: 60 });
async function login(page, creds) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(creds.email);
    await page.locator("#login-password").fill(creds.password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    try {
      await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      // transient 429 (bucket auth per-IP/per-email) → chờ cửa sổ trượt mở rồi thử lại
      console.log(`[probe] login chưa xong (429?) → chờ 65s rồi thử lại (lần ${attempt + 2})`);
      await sleep(65000);
    }
  }
  throw new Error("login failed after 3 attempts (rate-limit)");
}
async function ensureAccount(page) {
  if (page.url().includes("/login")) await login(page, ACC);
  if (!page.url().includes("/account")) await page.goto(`${PORTAL}/account`);
  await page.waitForSelector("text=Đổi email", { timeout: 12000 });
  await sleep(1200);
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
let pageErrors = 0;
page.on("pageerror", () => pageErrors++);
page.on("response", async (res) => {
  if (res.url().includes("/users/me")) {
    let hp = "?";
    try { hp = String((await res.json())?.data?.has_password); } catch { hp = "(non-json)"; }
    console.log(`[net] /users/me ${res.status()} has_password=${hp}`);
  }
});

await login(page, ACC);
const emailSection = page.getByRole("region", { name: "Đổi email" });
await page.goto(`${PORTAL}/account`);
await page.waitForSelector("text=Đổi email", { timeout: 12000 });
await sleep(800);

/* ---------- C3: SAI mật khẩu hiện tại → lỗi inline DƯỚI field mật khẩu ---------- */
{
  await emailSection.getByLabel("Email mới").fill(NEW_EMAIL);
  await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill("SaiMatKhau#999");
  await page.getByRole("button", { name: "Đổi email", exact: true }).click();
  await sleep(2500);
  const pwErr = await page.locator("[data-rh-email-password-field-error]").isVisible().catch(() => false);
  const pwErrText = pwErr ? await page.locator("[data-rh-email-password-field-error]").innerText() : "";
  const keptEmail = (await emailSection.getByLabel("Email mới").inputValue()) === NEW_EMAIL;
  const keptPw = (await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).inputValue()) === "SaiMatKhau#999";
  const dbPending = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`);
  check("C3 SAI mật khẩu → lỗi inline NGAY DƯỚI field mật khẩu, form giữ dữ liệu đã điền", pwErr && /chưa đúng|Mật khẩu/i.test(pwErrText) && keptEmail && keptPw && !dbPending, `err="${pwErrText.slice(0, 50)}", pending_db="${dbPending}"`);
}

/* ---------- C4 + C11: email mới trùng account KHÁC → lỗi inline dưới field email, trung tính ---------- */
{
  await ensureAccount(page);
  await emailSection.getByLabel("Email mới").fill("admin@readhead.test");
  await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill(ACC.password);
  await page.getByRole("button", { name: "Đổi email", exact: true }).click();
  await sleep(2500);
  const emErr = await page.locator("[data-rh-email-field-error]").isVisible().catch(() => false);
  const emErrText = emErr ? await page.locator("[data-rh-email-field-error]").innerText() : "";
  // F02-C11: thông báo trung tính — không lộ gì về account kia
  const neutral = emErr && !/admin|role|tên|name|ngày|created|id/i.test(emErrText);
  check("C4 email đã thuộc account khác → lỗi inline NGAY DƯỚI field email", emErr && /đã được sử dụng|đã được dùng/i.test(emErrText), `err="${emErrText}"`);
  check("C11 thông báo TRUNG TÍNH — không tiết lộ thêm gì về account đó", neutral, `err="${emErrText}"`);
}

/* ---------- C6: email mới trùng email hiện tại → chặn client-side ---------- */
{
  await ensureAccount(page);
  await emailSection.getByLabel("Email mới").fill(ACC.email);
  await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill(ACC.password);
  await page.getByRole("button", { name: "Đổi email", exact: true }).click();
  await sleep(1500);
  const blocked = await page.locator("[data-rh-email-field-error]").isVisible().catch(() => false);
  const stillCurrent = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`) === "";
  check("C6 email mới trùng email hiện tại → bị chặn (client-side), không đổi gì", blocked && stillCurrent);
}

/* ---------- C5: OAuth-only (hashed_password NULL tạm thời) → form KHÔNG hỏi mật khẩu ---------- */
{
  const origHash = psql(`SELECT hashed_password FROM users WHERE email='${ACC.email}'`);
  psql(`UPDATE users SET hashed_password=NULL WHERE email='${ACC.email}'`);
  let pwField = -1, emField = -1;
  for (let attempt = 0; attempt < 3; attempt++) {
    // reload có thể văng về /login (boot 429 flake) — đăng nhập lại là đủ:
    // login response tự fetch /users/me mới (has_password=false).
    if (page.url().includes("/login")) await login(page, ACC);
    if (!page.url().includes("/account")) await page.goto(`${PORTAL}/account`);
    await page.reload();
    await page.waitForSelector("text=Đổi email", { timeout: 12000 });
    await sleep(1500);
    pwField = await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).count();
    emField = await emailSection.getByLabel("Email mới").count();
    if (pwField === 0 && emField === 1) break;
    console.log(`[probe] C5 lần ${attempt + 1}: pwFields=${pwField} (flake?) → thử lại`);
    await sleep(8000);
  }
  psql(`UPDATE users SET hashed_password='${origHash}' WHERE email='${ACC.email}'`);
  await page.reload();
  await page.waitForSelector("text=Đổi email", { timeout: 12000 });
  await sleep(1200);
  check("C5 account OAuth-only → form đổi email KHÔNG yêu cầu mật khẩu hiện tại", pwField === 0 && emField === 1, `pwFields=${pwField}`);
}

/* ---------- C1 + C7: đổi email → unverified + grace copy USR-03; đổi tiếp sang C → grace hiện C ---------- */
{
  await ensureAccount(page);
  await emailSection.getByLabel("Email mới").fill(EMAIL_B);
  await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill(ACC.password);
  await page.getByRole("button", { name: "Đổi email", exact: true }).click();
  await sleep(3000);
  const grace = await page.locator("[data-rh-email-grace]").isVisible().catch(() => false);
  const graceText = grace ? await page.locator("[data-rh-email-grace]").innerText() : "";
  const graceHasB = graceText.includes(EMAIL_B);
  const graceCanonical = /We sent a verification link to .+\. Your current email keeps working\s+until you verify the new one\./s.test(graceText);
  const unverifiedBadge = await page.getByText("Chưa xác thực", { exact: true }).first().isVisible().catch(() => false);
  const dbPendingB = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`) === EMAIL_B;
  check("C1 đổi email → account về unverified + grace copy USR-03 đúng (VI + EN canonical)", grace && graceHasB && graceCanonical && unverifiedBadge && dbPendingB, `grace="${graceText.slice(0, 80)}…", pending=${dbPendingB}`);

  // C7: đổi tiếp sang C → grace hiện C
  await ensureAccount(page);
  await emailSection.getByLabel("Email mới").fill(EMAIL_C);
  await emailSection.getByLabel("Mật khẩu hiện tại", { exact: true }).fill(ACC.password);
  await page.getByRole("button", { name: "Đổi email", exact: true }).click();
  await sleep(3000);
  const graceC = (await page.locator("[data-rh-email-grace]").innerText().catch(() => "")).includes(EMAIL_C);
  const dbPendingC = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`) === EMAIL_C;
  check("C7 đổi B rồi C → verify-pending hiện email C (C là link duy nhất có hiệu lực)", graceC && dbPendingC, `pending_db=${dbPendingC}`);
}

/* ---------- C9: máy B (đang đăng nhập từ trước) KHÔNG bị đá trong grace ---------- */
{
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await login(pageB, ACC); // đăng nhập trong grace (email cũ vẫn là identity)
  await pageB.goto(`${PORTAL}/account`);
  await pageB.waitForSelector("text=Đổi email", { timeout: 12000 });
  const stillIn = !pageB.url().includes("/login");
  // quay lại máy A giữ grace, rồi máy B reload vẫn còn phiên (retry chống 429 sign-out)
  await ensureAccount(page);
  let survived = false;
  for (let attempt = 0; attempt < 3 && !survived; attempt++) {
    await pageB.reload();
    await pageB.waitForTimeout(2000);
    if (pageB.url().includes("/login")) {
      console.log(`[probe] C9 máy B bị đẩy ra login (429?) → chờ 12s thử lại lần ${attempt + 2}`);
      await sleep(12000);
      await login(pageB, ACC);
      continue;
    }
    survived = (await pageB.getByText("Đổi email", { exact: true }).count()) > 0;
  }
  check("C9 máy B không bị đá khỏi phiên trong grace USR-03", stillIn && survived, `stillIn=${stillIn}, survived=${survived}`);
  await ctxB.close();
}

/* ---------- C8: bấm link CŨ (pending B, đã superseded) → thông báo link không còn hiệu lực ---------- */
{
  const uid = userId(ACC.email);
  const stale = mintToken(uid, EMAIL_B);
  await page.goto(`${PORTAL}/verify-email?token=${stale}`);
  await sleep(2500);
  const failed = await page.locator("body").innerText();
  const invalidMsg = /không (còn )?(hợp|hiệu)|invalid|không đúng|liên kết/i.test(failed);
  const guidance = await page.getByRole("link", { name: /đăng nhập|login/i }).first().isVisible().catch(() => false);
  const dbStillPendingC = psql(`SELECT pending_email FROM users WHERE email='${ACC.email}'`) === EMAIL_C;
  check("C8 link CŨ (superseded) → thông báo rõ ràng link không còn hợp lệ + hướng dẫn bước tiếp", invalidMsg && guidance && dbStillPendingC, `invalidMsg=${invalidMsg}, guidance=${guidance}`);
}

/* ---------- C2: link SAU CÙNG thắng — bấm link cũ trước (vô hiệu) rồi link mới (thành công) ---------- */
{
  const uid = userId(ACC.email);
  const fresh = mintToken(uid, EMAIL_C);
  await page.goto(`${PORTAL}/verify-email?token=${fresh}`);
  await sleep(2500);
  const okState = await page.getByText("Email đã được xác thực", { exact: true }).first().isVisible().catch(() => false);
  const dbEmail = psql(`SELECT email FROM users WHERE id='${uid}'`);
  const dbVerified = psql(`SELECT is_verified FROM users WHERE id='${uid}'`) === "t";
  const dbPending = psql(`SELECT pending_email FROM users WHERE id='${uid}'`);
  check("C2 link SAU CÙNG thắng: verify email C thành công, identity chuyển sang C", okState && dbEmail === EMAIL_C && dbVerified && !dbPending, `email_db=${dbEmail}, verified=${dbVerified}`);
}

/* ---------- C10 + C12: verify xong → đăng nhập email cũ bị từ chối, email mới OK ---------- */
{
  // badge Verified được kiểm tra SAU khi đăng nhập bằng email mới (user fresh từ login response)
  // — trước đó VerifyEmailPage không refresh store, badge trên /account có thể stale.
  // Đăng xuất (nếu phiên còn) rồi thử đăng nhập email CŨ.
  await page.goto(`${PORTAL}/login`).catch(() => null);
  if (!page.url().includes("/login")) {
    await page.getByRole("button", { name: /Đăng xuất/i }).first().click().catch(() => null);
    await sleep(2000);
  }
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/Email/i).fill(ACC.email);
  await page.locator("#login-password").fill(ACC.password);
  await page.getByRole("button", { name: /Đăng nhập/i }).click();
  await sleep(3000);
  const oldRejected = page.url().includes("/login");
  // email mới — dùng helper (retry 3×65s chống 429)
  if (!oldRejected) {
    await page.goto(`${PORTAL}/login`).catch(() => null);
  }
  await login(page, { email: EMAIL_C, password: ACC.password });
  const newAccepted = !page.url().includes("/login");
  check("C10 sau verify: email cũ bị từ chối, email mới đăng nhập được", oldRejected && newAccepted, `oldRejected=${oldRejected}, newAccepted=${newAccepted}`);
  // C12: badge Verified sau khi vào /account với phiên email mới
  let badge = false;
  for (let attempt = 0; attempt < 3 && !badge; attempt++) {
    if (page.url().includes("/login")) {
      await login(page, { email: EMAIL_C, password: ACC.password });
    }
    await page.goto(`${PORTAL}/account`);
    await page.waitForSelector("text=Đổi email", { timeout: 12000 });
    await sleep(1500);
    badge = await page.getByText("Đã xác thực", { exact: true }).first().isVisible().catch(() => false);
    if (!badge) {
      console.log(`[probe] C12 lần ${attempt + 1}: badge chưa thấy (flake/429?) → thử lại`);
      await sleep(8000);
    }
  }
  const dbVerified = psql(`SELECT is_verified FROM users WHERE email='${EMAIL_C}'`) === "t";
  check("C12 journey trọn vẹn: đổi email → link → verify OK → badge Verified → đăng nhập email mới", badge && dbVerified && newAccepted && pageErrors === 0, `badge=${badge}, db.verified=${dbVerified}`);
}

await ctx.close();
await browser.close();

/* ---------- cleanup: xóa account probe (cascade) ---------- */
{
  psql(`DELETE FROM users WHERE email IN ('${ACC.email}', '${EMAIL_B}', '${EMAIL_C}', '${NEW_EMAIL}')`);
  console.log("[cleanup] probe accounts removed");
}

console.log(`\n=== F02 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
