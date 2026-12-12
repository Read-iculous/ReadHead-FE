// F01 · Profile (/account) — 10 case, real-stack headed Chromium (portal :5174 + BE :8000 + PostgreSQL docker).
// DB reads/writes via docker exec chỉ dùng để: đọc full_name/is_verified, set/restore avatar_url
// (không có API upload — response-only), restore tên gốc. Pacing chống 429 auth-bucket.
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const PORTAL = "http://localhost:5174";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✅" : "❌";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}

function psql(sql) {
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}

const browser = await chromium.launch({ headless: false, slowMo: 60 });

async function login(page, creds) {
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/Email/i).fill(creds.email);
  await page.locator("#login-password").fill(creds.password);
  await page.getByRole("button", { name: /Đăng nhập/i }).click();
  try {
    await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
  } catch {
    // transient 429 (per-email 6/15min) → chờ bucket 15-phút mở rồi thử lại
    console.log("[probe] login chưa xong (429?) → chờ 65s rồi thử lại");
    await sleep(65000);
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(creds.email);
    await page.locator("#login-password").fill(creds.password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 20000 });
  }
  await sleep(800);
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const dialogs = [];
let pageErrors = 0;
page.on("dialog", async (d) => { dialogs.push(d.message()); await d.dismiss(); });
page.on("pageerror", () => pageErrors++);

// 429 trên /users/me → apiClient sign-out phiên (gotcha: auth bucket dùng chung).
// Helper đảm bảo mỗi bước bắt đầu ở /account với phiên còn sống + pacing.
async function ensureAccount() {
  if (page.url().includes("/login")) {
    console.log("[probe] phiên bị sign-out (429?) → đăng nhập lại");
    await login(page, READER);
  }
  if (!page.url().includes("/account")) {
    await page.goto(`${PORTAL}/account`);
  }
  await page.waitForSelector("text=Tài khoản", { timeout: 12000 });
  await sleep(1200);
}

await login(page, READER);
await ensureAccount();

const ORIGINAL_NAME = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
console.log(`[probe] original name (db): "${ORIGINAL_NAME}"`);

// Lưu tên qua form kèm verify-DB + retry (429 PATCH /users/me xảy ra khi probe dày đặc)
async function saveName(value) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await ensureAccount();
    const input = page.getByLabel("Tên hiển thị");
    await input.fill(value);
    await page.getByRole("button", { name: "Lưu", exact: true }).click();
    await sleep(2500);
    if (psql(`SELECT full_name FROM users WHERE email='${READER.email}'`) === value) return true;
    console.log(`[probe] save "${value.slice(0, 24)}…" chưa tới (429?) → thử lại lần ${attempt + 2}`);
    await sleep(6000);
  }
  return false;
}

// đảm bảo cuối probe trả về tên gốc (viết thẳng DB — tránh rate-limit ở bước dọn dẹp)
function restoreNameDb() {
  psql(`UPDATE users SET full_name='${ORIGINAL_NAME.replace(/'/g, "''")}' WHERE email='${READER.email}'`);
}

/* ---- C1: đổi tên → hiển thị NGAY (không reload) ---- */
{
  const saved = await saveName("Reader A. F01-Probe");
  const dbNow = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
  const toastShown = await page.getByText("Đã cập nhật tên hiển thị.").first().isVisible().catch(() => false);
  // không reload — giá trị mới vẫn đứng trong form (store đã refresh)
  const stillShown = (await page.getByLabel("Tên hiển thị").inputValue()) === "Reader A. F01-Probe";
  await ensureAccount();
  const persisted = (await page.getByLabel("Tên hiển thị").inputValue()) === "Reader A. F01-Probe";
  check("C1 đổi tên → hiển thị ngay + persist không cần thao tác thêm", saved && toastShown && stillShown && persisted && dbNow === "Reader A. F01-Probe", `toast=${toastShown}, db=${dbNow}`);
}

/* ---- C2: không có upload avatar; avatar hiển thị khi có avatar_url ---- */
{
  await ensureAccount();
  const fileInputs = await page.locator("input[type='file']").count();
  const uploadText = await page.getByText(/tải.*avatar|upload.*avatar/i).count();
  // set avatar_url trực tiếp DB (response-only field — không có API nào set)
  psql(`UPDATE users SET avatar_url='data:image/svg+xml;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><rect width='8' height='8' fill='%237c3aed'/></svg>").toString("base64")}' WHERE email='${READER.email}'`);
  await page.reload();
  await page.waitForSelector("text=Tài khoản", { timeout: 12000 });
  await sleep(600);
  const avatarShown = (await page.locator("[data-rh-avatar]").count()) === 1;
  psql(`UPDATE users SET avatar_url=NULL WHERE email='${READER.email}'`);
  await page.reload();
  await page.waitForSelector("text=Tài khoản", { timeout: 12000 });
  const avatarGone = (await page.locator("[data-rh-avatar]").count()) === 0;
  check("C2 KHÔNG có form/khu upload avatar trên trang", fileInputs === 0 && uploadText === 0, `fileInputs=${fileInputs}`);
  check("C2 avatar hiển thị khi account có avatar_url (response-only), ẩn khi NULL", avatarShown && avatarGone, `shown=${avatarShown}, goneAfterNull=${avatarGone}`);
}

/* ---- C3: badge Verified khớp trạng thái thật ---- */
{
  await ensureAccount();
  const isVerified = psql(`SELECT is_verified FROM users WHERE email='${READER.email}'`) === "t";
  const badgeText = isVerified ? "Đã xác thực" : "Chưa xác thực";
  const badge = await page.getByText(badgeText, { exact: true }).first().isVisible().catch(() => false);
  check("C3 badge Verified/Unverified hiển thị đúng trạng thái thật", badge, `db.is_verified=${isVerified} → badge "${badgeText}"`);
}

/* ---- C4: 150 ký tự lưu được; 151 bị chặn có thông báo ---- */
{
  const n150 = "A".repeat(150);
  const ok150 = await saveName(n150) && psql(`SELECT full_name FROM users WHERE email='${READER.email}'`) === n150;
  await ensureAccount();
  await page.getByLabel("Tên hiển thị").fill("B".repeat(151));
  await page.getByRole("button", { name: "Lưu", exact: true }).click();
  await sleep(1200);
  const err151 = await page.locator("[data-rh-name-error]").isVisible().catch(() => false);
  const errText = err151 ? await page.locator("[data-rh-name-error]").innerText() : "";
  const dbUnchanged = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`) === n150;
  check("C4 tên đúng 150 ký tự lưu được", ok150, `db len=${ok150 ? 150 : "?"}`);
  check("C4 151 ký tự bị chặn + thông báo rõ ràng, tên không đổi", err151 && dbUnchanged && /150/.test(errText), `err="${errText.slice(0, 60)}", db giữ nguyên=${dbUnchanged}`);
}

/* ---- C5: emoji / RTL / CJK ---- */
{
  const exotic = "🦄 Đọc-Nihongo 中文 العربية";
  const saved = await saveName(exotic);
  const dbVal = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
  await ensureAccount();
  const shown = (await page.getByLabel("Tên hiển thị").inputValue()) === exotic;
  check("C5 emoji/RTL/CJK lưu và hiển thị đúng, không vỡ ký tự", saved && dbVal === exotic && shown, `db=${dbVal}`);
}

/* ---- C6: tên rỗng / chỉ khoảng trắng → chặn client-side ---- */
{
  await ensureAccount();
  const before = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
  await page.getByLabel("Tên hiển thị").fill("   ");
  await page.getByRole("button", { name: "Lưu", exact: true }).click();
  await sleep(1000);
  const err = await page.locator("[data-rh-name-error]").isVisible().catch(() => false);
  const dbVal = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
  check("C6 tên rỗng/chỉ khoảng trắng bị chặn ngay trên form, dữ liệu không đổi", err && dbVal === before && before !== "", `err=${err}, db giữ nguyên=${dbVal === before}`);
}

/* ---- C7: chỉ đổi tên → không bao giờ hiện lỗi "email đã tồn tại" ---- */
{
  const saved = await saveName("Reader A. F01-Probe");
  const bodyText = await page.locator("body").innerText();
  const noEmailError = !/đã được sử dụng|đã được dùng|EMAIL_ALREADY_EXISTS/i.test(bodyText);
  check("C7 chỉ đổi tên → không có thông báo kiểu 'email đã tồn tại'", saved && noEmailError && pageErrors === 0);
}

/* ---- C8: SYNC máy A đổi tên → máy B thấy ---- */
{
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await login(pageB, READER);
  await pageB.goto(`${PORTAL}/account`);
  await pageB.waitForSelector("text=Tài khoản", { timeout: 12000 });
  await sleep(800);
  const nameB = await pageB.getByLabel("Tên hiển thị").inputValue();
  check("C8 máy B (đăng nhập mới) hiển thị tên đã đổi trên máy A", nameB === "Reader A. F01-Probe", `máy B thấy "${nameB}"`);
  await ctxB.close();
}

/* ---- C9: tên mới hiển thị trong danh sách user admin ---- */
{
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await login(pageA, ADMIN);
  await pageA.goto(`${PORTAL}/admin/users`);
  await pageA.waitForSelector("text=Người dùng", { timeout: 12000 });
  await sleep(1500);
  // danh sách phân trang → dùng search server-side (BE-27 ILIKE)
  await pageA.getByLabel("Tìm kiếm người dùng").fill("Reader A. F01-Probe");
  await sleep(1200); // debounce 300ms + query
  const adminBody = await pageA.locator("body").innerText();
  const found = adminBody.includes("Reader A. F01-Probe");
  check("C9 tên mới hiển thị cả ở danh sách User của admin (search)", found, found ? "thấy 'Reader A. F01-Probe' qua search /admin/users" : "KHÔNG thấy");
  await ctxA.close();
}

/* ---- C10: payload <script> → render text thuần, không thực thi ---- */
{
  const xss = "<script>alert(1)</script>";
  const saved = await saveName(xss);
  await ensureAccount();
  const injected = await page
    .locator("script:not([src])")
    .evaluateAll((els) => els.filter((e) => e.textContent?.includes("alert(1)")).length);
  const asText = (await page.getByLabel("Tên hiển thị").inputValue()) === xss;
  check("C10 payload <script> render như text, không inject, không dialog, console sạch", saved && injected === 0 && asText && dialogs.length === 0 && pageErrors === 0, `injectedScripts=${injected}, dialogs=${dialogs.length}, pageErrors=${pageErrors}`);
}

/* ---- khôi phục tên gốc ---- */
restoreNameDb();
const finalName = psql(`SELECT full_name FROM users WHERE email='${READER.email}'`);
console.log(`[probe] restored name: "${finalName}"`);

await ctx.close();
await browser.close();
console.log(`\n=== F01 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
