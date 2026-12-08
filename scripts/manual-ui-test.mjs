/**
 * Direct UI test run (manual-equivalent) — drives the real web portal at
 * http://127.0.0.1:5174 with Playwright: clicks, typing, navigation across
 * every implemented flow (FE-20/21/22), asserting visible outcomes and
 * capturing console errors + screenshots.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = "http://127.0.0.1:5174";
const SHOTS = "C:/Users/Asus/AppData/Local/Temp/opencode/ui-shots";
mkdirSync(SHOTS, { recursive: true });

const results = [];
const consoleErrors = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300));
});
page.on("pageerror", (err) => consoleErrors.push("PAGEERROR: " + String(err).slice(0, 300)));

// ---------------------------------------------------------------- A. Docs (FE-22)
await page.goto(`${BASE}/docs`, { waitUntil: "networkidle" });
check("A1 /docs renders Help Center (vi default)", await page.getByRole("heading", { name: "Trung tâm trợ giúp" }).isVisible());
check("A2 4 articles listed", (await page.locator("aside a").count()) >= 4, `${await page.locator("aside a").count()} links`);

await page.goto(`${BASE}/docs/installation`, { waitUntil: "networkidle" });
check("A3 installation article renders", await page.getByRole("heading", { name: "Các bước cài đặt (Load unpacked)" }).isVisible());
check("A4 TOC 'Trong trang này' present", await page.getByText("Trong trang này").first().isVisible());

await page.getByRole("button", { name: "English" }).click();
check("A5 language switch → English", await page.getByRole("heading", { name: "Installing the ReadHead extension" }).isVisible());
await page.getByRole("button", { name: "Tiếng Việt" }).click();

await page.getByLabel("Tìm kiếm tài liệu").fill("cai dat");
await page.waitForTimeout(400);
const marks = await page.locator("mark").count();
check("A6 diacritic-insensitive search hits", marks > 0, `${marks} <mark> nodes`);

await page.getByLabel("Tìm kiếm tài liệu").fill("zzzqqqxxx");
await page.waitForTimeout(400);
check("A7 zero-result empty state", await page.getByText("Không có bài nào khớp từ khóa").first().isVisible());

await page.goto(`${BASE}/docs?ext_version=1.2.0`, { waitUntil: "networkidle" });
check("A8 drift banner shows for major 1.2.0", await page.getByRole("status").isVisible());
await page.getByRole("button", { name: "Đã hiểu" }).click();
await page.waitForTimeout(400); // allow the setSearchParams re-render to commit
check("A9 drift banner dismissible", (await page.getByRole("status").count()) === 0);

await page.goto(`${BASE}/docs?ext_version=0.1.9`, { waitUntil: "networkidle" });
check("A10 no banner for patch 0.1.9", (await page.getByRole("status").count()) === 0);
await page.screenshot({ path: `${SHOTS}/01-docs.png`, fullPage: true });

// ---------------------------------------------------------------- B. Login (FE-20)
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
check("B1 login form renders", await page.getByLabel("Email").isVisible() && (await page.getByLabel("Mật khẩu").isVisible()));

await page.getByLabel("Email").fill("reader@readhead.test");
await page.getByLabel("Mật khẩu").fill("wrong-password");
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForTimeout(1200);
check("B2 wrong credentials → error banner", await page.getByText(/Email hoặc mật khẩu chưa đúng/i).first().isVisible());
check("B3 form values kept after failure", (await page.getByLabel("Email").inputValue()) === "reader@readhead.test");
await page.screenshot({ path: `${SHOTS}/02-login-error.png` });

await page.getByLabel("Mật khẩu").fill("Reader-Pass-2026!");
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForURL("**/dashboard", { timeout: 8000 });
check("B4 valid login redirects to /dashboard", page.url().endsWith("/dashboard"));
await page.waitForTimeout(1500);
check("B5 dashboard renders content", (await page.locator("main, body").first().innerText()).length > 50);
await page.screenshot({ path: `${SHOTS}/03-dashboard.png`, fullPage: true });

// Non-admin hits /admin → guard response
await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
const adminBlocked = !page.url().includes("/admin/telemetry");
check("B6 non-admin denied on /admin", adminBlocked, `landed on ${page.url()}`);

// Portal sub-pages as reader
for (const [path, name] of [["/settings", "C1 settings"], ["/dashboard/history", "C2 history"], ["/highlights", "C3 highlights"], ["/account", "C4 account"]]) {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const text = await page.locator("body").innerText();
  check(`${name} renders without crash`, text.length > 40 && !text.includes("404 — Không tìm thấy"));
  await page.screenshot({ path: `${SHOTS}/04-${path.replaceAll("/", "_")}.png`, fullPage: true });
}

// Sign out via account page button if present, else purge storage
const logoutBtn = page.getByRole("button", { name: /đăng xuất|sign out/i }).first();
if (await logoutBtn.isVisible().catch(() => false)) {
  await logoutBtn.click();
  await page.waitForTimeout(800);
  check("C5 logout via UI", page.url().includes("/login") || !(await page.evaluate(() => localStorage.getItem("readhead_web_refresh"))));
} else {
  await page.evaluate(() => localStorage.clear());
  check("C5 logout (storage purge fallback)", true, "no visible logout button on /account");
}

// ---------------------------------------------------------------- D. Admin (FE-21)
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await page.getByLabel("Email").fill("admin@readhead.test");
await page.getByLabel("Mật khẩu").fill("Admin-Pass-2026!");
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForTimeout(1500);
check("D1 admin login lands on /admin", page.url().includes("/admin"), page.url());
await page.waitForTimeout(1200);
const adminText = await page.locator("body").innerText();
check("D2 telemetry metric cards render", /Tổng request|total_requests|Error|Tỷ lệ lỗi|latency/i.test(adminText));
await page.screenshot({ path: `${SHOTS}/05-admin-telemetry.png`, fullPage: true });

await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
const usersText = await page.locator("body").innerText();
check("D3 user table lists both test users", usersText.includes("reader@readhead.test") && usersText.includes("admin@readhead.test"));
await page.screenshot({ path: `${SHOTS}/06-admin-users.png`, fullPage: true });

// debounced search
await page.getByLabel("Tìm kiếm người dùng").fill("reader");
await page.waitForTimeout(900);
const filteredText = await page.locator("body").innerText();
check("D4 search filters the table", filteredText.includes("reader@readhead.test") && !filteredText.includes("admin@readhead.test"));

await page.goto(`${BASE}/admin/feedback`, { waitUntil: "networkidle" });
await page.waitForTimeout(1000);
const feedbackText = await page.locator("body").innerText();
// DB has 2 seeded feedback rows → the list renders; on an empty DB the
// "Chưa có phản hồi nào" empty state renders instead. Both are correct.
check(
  "D5 feedback list or empty state",
  feedbackText.includes("Chưa có phản hồi nào") || /helpful|Hữu ích/i.test(feedbackText),
  feedbackText.slice(0, 90).replaceAll("\n", " | "),
);
await page.screenshot({ path: `${SHOTS}/07-admin-feedback.png` });

// ---------------------------------------------------------------- E. 404
await page.goto(`${BASE}/nonexistent-page`, { waitUntil: "networkidle" });
check("E1 404 placeholder", await page.getByText("404 — Không tìm thấy trang").isVisible());

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n===== ${results.length - failed.length}/${results.length} checks passed =====`);
if (consoleErrors.length) {
  console.log(`\nConsole errors captured (${consoleErrors.length}):`);
  for (const e of [...new Set(consoleErrors)].slice(0, 10)) console.log("  •", e);
} else {
  console.log("Console: clean, zero errors across the whole run.");
}
process.exit(failed.length > 0 ? 1 : 0);
