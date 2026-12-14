/**
 * probe-auth-c21-c22.mjs — real-stack validation of the two new checklist
 * cases added during F01:
 *   C21  Dismiss on an auth error banner → banner closes, form usable again
 *        (driven through the REAL /login 401 path — same ErrorBanner).
 *   C22  verify-pending Resend: 3 clicks then the button locks with the
 *        exhausted label (UI contract; email dispatch cross-ref F05).
 */
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} C21/C22 — ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();

/* C21 — banner appears on a real 401, Dismiss closes it, submit works again */
await page.goto(`${PORTAL}/login`);
await page.waitForSelector("h1");
await page.getByLabel(/^Email/).fill("reader@readhead.test");
await page.getByLabel(/^Mật khẩu/, { exact: true }).fill("definitely-wrong-pass");
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForSelector('[role="alert"]', { timeout: 15000 });
const bannerText = await page.locator('[role="alert"]').first().textContent();
check(/chưa đúng|password/i.test(bannerText ?? ""), "C21a wrong-creds → banner", bannerText ?? "");
await page.getByRole("button", { name: /Bỏ qua|Dismiss|Đóng/ }).click();
check(
  (await page.locator('[role="alert"]').count()) === 0,
  "C21b Dismiss → banner closed",
);
check(
  await page.getByRole("button", { name: "Đăng nhập" }).isEnabled(),
  "C21c form usable again after dismiss",
);

/* C22 — verify-pending resend: 3 attempts, then locked */
await page.goto(`${PORTAL}/verify-email?email=c22-probe@readhead.test`);
await page.waitForSelector("h1");
for (let i = 3; i >= 1; i--) {
  const label = await page.locator("main button.outline, main button").filter({ hasText: /Gửi lại/ }).first().textContent();
  await page.getByRole("button", { name: /Gửi lại/ }).click();
  await page.waitForFunction(
    (left) => document.querySelector("main")?.textContent?.includes(`còn ${left - 1}`) ?? false,
    i,
    { timeout: 10000 },
  ).catch(() => {});
}
const resendBtn = page.getByRole("button", { name: /Gửi lại|Đã hết/ });
check(
  (await resendBtn.textContent())?.includes("Đã hết lượt gửi lại") &&
    !(await resendBtn.isEnabled()),
  "C22 resend ×3 → button locked with exhausted label",
  (await resendBtn.textContent()) ?? "",
);

await browser.close();
console.log(`[probe] done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
