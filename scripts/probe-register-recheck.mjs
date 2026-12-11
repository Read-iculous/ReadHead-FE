/**
 * probe-register-recheck.mjs — targeted re-runs for the 3 inconclusive cases
 * of probe-register-validation.mjs:
 *   C1  verify-pending shows the registered address (assert on the SENTENCE,
 *       not a bare getByText of the address)
 *   C7  exactly 72 bytes of multibyte Vietnamese (36 chars) must be accepted
 *   C6  429 on /auth/register — fast in-page fetch flood to cross the rolling
 *       60/min window, THEN observe the real UI reaction (countdown? lock?)
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000/api/v1";
const ts = () => Date.now();
const freshEmail = () => `reg-recheck-${ts()}@readhead.test`;

function clearAuthRateLimit() {
  try {
    const keys = execSync(
      `docker exec readhead_redis redis-cli --scan --pattern "rate:auth:*"`,
      { encoding: "utf8" },
    ).trim();
    if (keys) {
      execSync(`docker exec readhead_redis redis-cli del ${keys.split("\n").join(" ")}`);
    }
  } catch {
    console.log("[probe] WARN could not clear redis rate keys");
  }
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

/* C1 — verify-pending shows the address */
clearAuthRateLimit();
{
  await page.goto(`${PORTAL}/register`);
  const email = freshEmail();
  await page.getByLabel(/Tên hiển thị/).fill("Recheck C1");
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Mật khẩu/, { exact: true }).fill("Register#2026");
  await page.getByLabel(/Nhập lại mật khẩu/).fill("Register#2026");
  await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
  await page.waitForURL(/\/verify-email\?email=/, { timeout: 15000 });
  const sentence = await page
    .getByText(/Chúng tôi đã gửi một email xác thực tới/)
    .textContent()
    .catch(() => null);
  const containsAddress = sentence?.includes(email) ?? false;
  console.log(
    `[probe] ${containsAddress ? "PASS" : "FAIL"} C1-recheck — verify-pending sentence contains the address: ${containsAddress} → "${sentence?.slice(0, 90)}…"`,
  );
}

/* C7 — exactly 72 bytes of Vietnamese (36 chars × 2 bytes) */
clearAuthRateLimit();
{
  await page.goto(`${PORTAL}/register`);
  const vn36 = "Àà".repeat(18); // 36 chars = 72 bytes UTF-8
  const bytes = Buffer.byteLength(vn36, "utf8");
  await page.getByLabel(/^Email/).fill(freshEmail());
  await page.getByLabel(/^Mật khẩu/, { exact: true }).fill(vn36);
  await page.getByLabel(/Nhập lại mật khẩu/).fill(vn36);
  await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
  const accepted = await page
    .waitForURL(/\/verify-email\?email=/, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  console.log(
    `[probe] ${accepted ? "PASS" : "FAIL"} C7-recheck — Vietnamese password ${vn36.length} chars = ${bytes} bytes → ${accepted ? "ACCEPTED (byte boundary honored)" : "blocked"}`,
  );
}

/* C6 — cross the 60/min rolling window with a fast in-page flood, then UI */
clearAuthRateLimit();
{
  await page.goto(`${PORTAL}/register`);
  const flood = await page.evaluate(async (be) => {
    let status429 = 0;
    let last = null;
    for (let i = 0; i < 90; i++) {
      const res = await fetch(`${be}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `flood-${i}-${Date.now()}@readhead.test`, password: "Flood#2026x" }),
      });
      if (res.status === 429) {
        status429++;
        last = { status: res.status, retryAfter: res.headers.get("retry-after"), body: await res.text() };
        if (status429 >= 3) break;
      }
    }
    return { status429, last };
  }, BE);
  console.log(
    `[probe] C6 flood — 429s: ${flood.status429} | last: HTTP ${flood.last?.status} Retry-After: ${flood.last?.retryAfter}s body: ${flood.last?.body?.slice(0, 90)}`,
  );
  // Now the REAL UI reaction: submit the form once more while the limiter is hot
  await page.getByLabel(/^Email/).fill("khong-hop-le");
  await page.getByLabel(/^Mật khẩu/, { exact: true }).fill("Register#2026");
  await page.getByLabel(/Nhập lại mật khẩu/).fill("Register#2026");
  await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
  await page.waitForTimeout(2500);
  const alerts = await page.locator('[role="alert"], .text-destructive').allTextContents().catch(() => []);
  const btn = page.getByRole("button", { name: /Tạo tài khoản|Thử lại/ });
  const disabled = await btn.isDisabled().catch(() => false);
  const label = await btn.textContent().catch(() => "");
  await page.waitForTimeout(2000);
  const label2 = await btn.textContent().catch(() => "");
  console.log(
    `[probe] ${disabled && label !== label2 ? "PASS" : "FAIL"} C6-recheck UI — 429 banner: "${alerts.find((t) => /Quá nhiều|Thử lại/.test(t))?.slice(0, 60)}" | disabled: ${disabled} | label: "${label?.trim()}" → "${label2?.trim()}" (ticking: ${label !== label2})`,
  );
  clearAuthRateLimit();
}

await browser.close();
console.log("[probe] recheck done");
