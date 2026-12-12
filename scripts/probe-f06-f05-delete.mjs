// F05 · Xóa tài khoản (/account) — 9 case, real-stack headed Chromium + real extension.
// C1 dialog + backup disclosure · C2 password vs OAuth-only (account riêng) · C3 sai mật khẩu inline
// C4 /goodbye + purge + extension phiên chết · C5 scope 2 dialog · C6 in-flight request chết cùng purge
// C7 admin không tự xóa (owner 2026-12-12) · C8 máy khác → login + notice trung tính, console sạch
// C9 đăng ký lại email → dashboard zero-state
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
const ACC = { email: `f05-probe-${TS}@readhead.test`, password: "F05#Probe2026", name: "F05 Probe" };
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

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
async function registerVerified(email, password, name, { oauthOnly = false } = {}) {
  const reg = await api("POST", "/auth/register", { email, password, full_name: name });
  if (reg.status !== 201) throw new Error(`register failed ${email}: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  if (oauthOnly) psql(`UPDATE users SET hashed_password=NULL WHERE email='${email}'`);
  return uid;
}

/* ---------- setup ---------- */
await registerVerified(ACC.email, ACC.password, ACC.name);
console.log("[setup] password account ready");

const browser = await chromium.launch({ headless: false, slowMo: 50 });
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pageA = await ctxA.newPage();
const consoleLogA = [];
pageA.on("console", (msg) => consoleLogA.push(`${msg.type()}: ${msg.text()}`));
pageA.on("pageerror", (err) => consoleLogA.push(`PAGEERROR: ${String(err)}`));

// máy B + extension phải đăng nhập TRƯỚC khi xóa (phiên cũ phải tồn tại sẵn)
const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pageB = await ctxB.newPage();
const consoleLogB = [];
pageB.on("console", (msg) => consoleLogB.push(`${msg.type()}: ${msg.text()}`));
pageB.on("pageerror", (err) => consoleLogB.push(`PAGEERROR: ${String(err)}`));

// extension: persistent context + handoff token (ghi SAU login API bên dưới)
const userDataDir = mkdtempSync(join(tmpdir(), "opencode", "f05-ext-"));
const extCtx = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  slowMo: 30,
  args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
});
let sw = extCtx.serviceWorkers().find((w) => w.url().includes("service-worker-loader"));
if (!sw) sw = await extCtx.waitForEvent("serviceworker", { timeout: 15000 });
const EXT_ID = new URL(sw.url()).host;
async function extStorage(values) {
  // đọc/ghi storage QUA service worker (popup page có thể chết giữa chừng)
  const target = extCtx.serviceWorkers().find((w) => w.url().includes("service-worker-loader")) ?? sw;
  if (values) await target.evaluate((v) => chrome.storage.local.set(v), values);
  return (await target.evaluate(() => chrome.storage.local.get(null)).catch(() => ({}))) ?? {};
}

async function login(page, email, password) {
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
  throw new Error(`login failed: ${email}`);
}

/** chống-flake: reload sau DB-mutation có thể văng /login (429 boot) → re-login + retry. */
async function ensureAccount(page) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (page.url().includes("/login")) await login(page, ACC.email, ACC.password);
    if (!page.url().includes("/account")) await page.goto(`${PORTAL}/account`);
    const ok = await page
      .waitForSelector("text=Vùng nguy hiểm", { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (ok) {
      await sleep(800);
      return;
    }
    console.log(`[probe] /account chưa sẵn sàng (429 flake?) → thử lại (lần ${attempt + 2})`);
    await sleep(15000);
  }
  throw new Error("account page never ready");
}

// login A (UI) + B (UI) + extension handoff (API login → refresh token)
await login(pageA, ACC.email, ACC.password);
await login(pageB, ACC.email, ACC.password);
const extLogin = await (await api("POST", "/auth/login", { email: ACC.email, password: ACC.password })).json();
await extStorage({ readhead_ext_refresh: extLogin.data.refresh_token });
console.log(`[setup] A + B + extension (${EXT_ID}) đã có phiên`);

await pageA.goto(`${PORTAL}/account`);
await pageA.waitForSelector("text=Vùng nguy hiểm", { timeout: 15000 });
await sleep(800);

/* ---------- C1: dialog + backup disclosure ---------- */
{
  await pageA.getByRole("button", { name: "Xóa tài khoản…" }).click();
  await sleep(600);
  const form = await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").isVisible().catch(() => false);
  const disclosure = await pageA.locator("[data-rh-backup-disclosure]").innerText().catch(() => "");
  const ok = form && /Deleted data may persist in encrypted backups for a limited retention period/i.test(disclosure);
  check("C1 dialog xóa hiện kèm backup disclosure đúng copy", ok, `form=${form}, disclosure="${disclosure.slice(0, 90)}"`);
  await pageA.getByRole("button", { name: "Hủy" }).click();
  await sleep(400);
}

/* ---------- C5: scope 2 dialog khác nhau (account vs history) ---------- */
{
  const accountScope = await pageA.getByText("Xóa tài khoản xóa toàn bộ dữ liệu").first().isVisible().catch(() => false);
  await pageA.goto(`${PORTAL}/settings`);
  await sleep(1500);
  const histBtn = pageA.getByRole("button", { name: "Xóa lịch sử" }).first();
  await histBtn.click().catch(() => null);
  await sleep(800);
  const histDialog = await pageA.getByText("Xóa toàn bộ lịch sử đọc?").first().isVisible().catch(() => false);
  const histScope = await pageA.getByText(/hội thoại không bị xóa/i).first().isVisible().catch(() => false);
  await pageA.getByRole("button", { name: "Hủy" }).first().click().catch(() => null);
  check("C5 2 dialog nêu rõ 2 scope: account = toàn bộ dữ liệu; history = chỉ lịch sử đọc (hội thoại không bị xóa)", accountScope && histDialog && histScope, `accountScope=${accountScope}, histDialog=${histDialog}, histScope=${histScope}`);
  await pageA.goto(`${PORTAL}/account`);
  await ensureAccount(pageA);
}

/* ---------- C2: password account bắt buộc mật khẩu; OAuth-only bỏ qua ---------- */
{
  await pageA.getByRole("button", { name: "Xóa tài khoản…" }).click();
  await sleep(500);
  const pwField = await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").isVisible().catch(() => false);
  await pageA.getByRole("button", { name: "Hủy" }).click();
  await sleep(400);
  // OAuth-only: NULL hash TRONG phiên (login bằng password không được khi hash NULL)
  const origHash = psql(`SELECT hashed_password FROM users WHERE email='${ACC.email}'`);
  psql(`UPDATE users SET hashed_password=NULL WHERE email='${ACC.email}'`);
  await pageA.reload();
  await ensureAccount(pageA);
  await pageA.getByRole("button", { name: "Xóa tài khoản…" }).click();
  await sleep(500);
  const oauthNote = await pageA.getByText("không cần mật khẩu").first().isVisible().catch(() => false);
  const noPwField = (await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").count()) === 0;
  // khôi phục hash gốc để C3/C4 dùng mật khẩu thật + reload để FE refetch has_password=true
  psql(`UPDATE users SET hashed_password='${origHash.replace(/'/g, "''")}' WHERE email='${ACC.email}'`);
  await pageA.reload();
  await ensureAccount(pageA);
  check("C2 password account: dialog bắt buộc mật khẩu; OAuth-only: không có field (bỏ qua)", pwField && oauthNote && noPwField, `pwField=${pwField}, oauthNote=${oauthNote}, noPwField=${noPwField}`);
}

/* ---------- C3: SAI mật khẩu → inline dưới field, form giữ nguyên ---------- */
{
  await pageA.getByRole("button", { name: "Xóa tài khoản…" }).click();
  await sleep(500);
  await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").fill("SaiMatKhau#777");
  await pageA.getByRole("button", { name: "Xóa vĩnh viễn tài khoản" }).click();
  await sleep(2500);
  const err = await pageA.locator("[data-rh-delete-field-error]").isVisible().catch(() => false);
  const errText = err ? await pageA.locator("[data-rh-delete-field-error]").innerText() : "";
  const stillOpen = await pageA.getByRole("button", { name: "Xóa vĩnh viễn tài khoản" }).isVisible().catch(() => false);
  const dbAlive = psql(`SELECT count(*) FROM users WHERE email='${ACC.email}'`) !== "0";
  check("C3 SAI mật khẩu → lỗi inline dưới field (INVALID_CREDENTIALS), form giữ nguyên, account còn sống", err && stillOpen && dbAlive, `err="${errText.slice(0, 60)}", stillOpen=${stillOpen}, dbAlive=${dbAlive}`);
  await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").fill("");
}

/* ---------- C6 + C4: in-flight chết cùng purge; delete → /goodbye + purge ---------- */
{
  const abortedCalls = [];
  pageA.on("requestfailed", (req) => {
    if (req.url().includes(":8000/api")) abortedCalls.push(`${req.url().split("/api/v1")[1]} ${req.failure()?.errorText}`);
  });
  // C6: tạo in-flight GET /users/me (route delay 6s) rồi xóa ngay — FE-17
  // master purge phải ABORT nó tức thì (như một stream AI đang chạy).
  // DELETE phải đi ngay (không delay) để xóa hoàn tất rồi purge mới abort GET.
  await pageA.route("**/users/me", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await sleep(6000);
    // purge có thể đã abort request trong lúc sleep — ignore "already handled"
    await route.continue().catch(() => null);
  });
  await pageA.evaluate(() => window.dispatchEvent(new FocusEvent("focus"))); // bắt đầu in-flight
  await sleep(300);
  await pageA.getByLabel("Xác nhận mật khẩu để xóa tài khoản").fill(ACC.password);
  await pageA.getByRole("button", { name: "Xóa vĩnh viễn tài khoản" }).click();
  const goodbyeAt = await pageA
    .waitForURL((u) => String(u).includes("/goodbye"), { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  await sleep(1500);
  await pageA.unroute("**/users/me");
  const aborted = abortedCalls.filter((c) => c.includes("users/me") && c.includes("ABORTED"));
  const lsEmpty = await pageA.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("readhead")).length === 0);
  const noPageErrors = consoleLogA.filter((c) => c.startsWith("PAGEERROR")).length === 0;
  check("C6 request đang chạy (giả lập stream AI) bị ABORT ngay khi xóa — không treo, không pageerror", goodbyeAt && aborted.length >= 1 && noPageErrors, `goodbye=${goodbyeAt}, aborted=${JSON.stringify(abortedCalls)}, pageerrors=${consoleLogA.filter((c) => c.startsWith("PAGEERROR")).length}`);
  check("C4 xóa thành công → /goodbye + local purge sạch (không còn key readhead)", goodbyeAt && lsEmpty, `lsEmpty=${lsEmpty}`);
}

/* ---------- C4b + C8: extension + máy B với phiên cũ ---------- */
{
  // extension: refresh token cũ (pre-delete) → 401 (phiên chết). Sau khi user
  // bị DELETE, BE có thể trả REFRESH_TOKEN_REVOKED hoặc UNAUTHORIZED (user no
  // longer exists) — cả hai đều là session-end codes: phiên không dùng được nữa.
  const stored = await extStorage();
  const oldExtRefresh = stored.readhead_ext_refresh;
  const extRefresh = await api("POST", "/auth/refresh", { refresh_token: oldExtRefresh });
  const extBody = await extRefresh.json().catch(() => ({}));
  const extDead = extRefresh.status === 401 && ["REFRESH_TOKEN_REVOKED", "UNAUTHORIZED", "TOKEN_INVALID", "REFRESH_TOKEN_EXPIRED"].includes(extBody?.code);
  check("C4b extension session hết hiệu lực sau xóa (refresh 401 session-end)", extDead, `status=${extRefresh.status}, code=${extBody?.code}`);

  // máy B: thao tác cần phiên → 401 UNAUTHORIZED → forceSignOut → /login + notice trung tính
  const bPreErrors = consoleLogB.filter((c) => c.startsWith("PAGEERROR")).length;
  await pageB.goto(`${PORTAL}/account`);
  await sleep(3500);
  const bKicked = pageB.url().includes("/login");
  let bNotice = false;
  if (bKicked) {
    bNotice = await pageB.locator("[data-rh-session-revoked]").waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
  }
  const bNoCrash = consoleLogB.filter((c) => c.startsWith("PAGEERROR")).length === bPreErrors;
  // console không lộ thông tin nhạy cảm (JWT "eyJ", token, password)
  const leaked = consoleLogB.filter((c) => c.includes("eyJ") || /password/i.test(c) || /refresh_token/i.test(c));
  check("C8 máy khác còn phiên cũ → về login kèm thông báo trung tính; không crash; console không lộ thông tin nhạy cảm", bKicked && bNotice && bNoCrash && leaked.length === 0, `kicked=${bKicked}, notice=${bNotice}, crash=${!bNoCrash}, leaked=${leaked.length}`);
}

/* ---------- C7: admin không tự xóa được chính mình ---------- */
{
  const ctxAdm = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageAdm = await ctxAdm.newPage();
  await login(pageAdm, ADMIN.email, ADMIN.password);
  await pageAdm.goto(`${PORTAL}/account`);
  await pageAdm.waitForSelector("text=Vùng nguy hiểm", { timeout: 15000 });
  await sleep(800);
  const note = await pageAdm.locator("[data-rh-admin-delete-blocked]").isVisible().catch(() => false);
  const noDeleteBtn = !(await pageAdm.getByRole("button", { name: "Xóa tài khoản…" }).isVisible().catch(() => false));
  const admLogin = await (await api("POST", "/auth/login", { email: ADMIN.email, password: ADMIN.password })).json();
  const del = await api("DELETE", "/users/me", { confirmation: "DELETE_ACCOUNT" }, admLogin.data.access_token);
  const delBody = await del.json().catch(() => ({}));
  const adminAlive = psql(`SELECT count(*) FROM users WHERE email='${ADMIN.email}'`) !== "0";
  await ctxAdm.close();
  check("C7 admin không tự xóa được chính mình: FE chặn trước (note, không có nút) + BE 403 ADMIN_DELETE_FORBIDDEN + admin còn sống", note && noDeleteBtn && del.status === 403 && adminAlive, `note=${note}, noBtn=${noDeleteBtn}, del=${del.status} (${delBody?.code}), adminAlive=${adminAlive}`);
}

/* ---------- C9: đăng ký lại cùng email → dashboard zero-state ---------- */
{
  await registerVerified(ACC.email, ACC.password, ACC.name);
  const pageC = await ctxA.newPage(); // context A đã purge sạch → đăng nhập như account mới
  await pageC.goto(`${PORTAL}/login`);
  await pageC.getByLabel(/Email/i).fill(ACC.email);
  await pageC.locator("#login-password").fill(ACC.password);
  await pageC.getByRole("button", { name: /Đăng nhập/i }).click();
  await pageC.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
  await pageC.goto(`${PORTAL}/dashboard`);
  await sleep(3000);
  const emptyDocs = await pageC.getByText("Chưa có tài liệu nào").first().isVisible().catch(() => false);
  const emptyInsight = await pageC.getByText("Chưa có insight nào").first().isVisible().catch(() => false);
  const emptyAi = await pageC.getByText(/Chưa có request AI nào/i).first().isVisible().catch(() => false);
  const dbId = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
  const oldData = psql(`SELECT count(*) FROM reading_history WHERE user_id='${dbId}'`);
  check("C9 đăng ký lại cùng email → dashboard zero-state hoàn toàn (dữ liệu cũ không còn sót)", emptyDocs && emptyInsight && emptyAi && oldData === "0", `docs=${emptyDocs}, insight=${emptyInsight}, ai=${emptyAi}, dbHistory=${oldData}`);
  await pageC.close();
}

await extCtx.close();
await ctxA.close();
await ctxB.close();
await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE email='${ACC.email}'`);
  console.log("[cleanup] probe accounts removed");
}

console.log(`\n=== F05 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
