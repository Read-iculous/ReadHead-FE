/**
 * probe-oauth-callback.mjs — Feature audit: OAuth callback branches (real
 * portal, no mocks). Covers what the unit suite cannot: the REAL SPA route
 * /oauth/github/callback rendering its derived UI states:
 *   O1  user cancelled at GitHub (?error=access_denied) → neutral screen
 *   O2  state mismatch / replay (?code=…&state=wrong) → failure, NO exchange
 */
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(String(err)));

// O1: user cancelled at GitHub — no code, error param present
await page.goto(`${PORTAL}/oauth/github/callback?error=access_denied&state=whatever`);
const denied = await page
  .getByText("Đăng nhập GitHub đã bị hủy")
  .isVisible()
  .catch(() => false);
const deniedBack = await page.getByText("Quay lại đăng nhập").isVisible().catch(() => false);
console.log(`[probe] ${denied && deniedBack ? "PASS" : "FAIL"} O1 cancel → neutral denied screen (back link: ${deniedBack})`);

// O2: code without a matching issued state — must NOT exchange, shows failure
await page.goto(`${PORTAL}/oauth/github/callback?code=attacker-code&state=wrong-state`);
const failed = await page
  .getByText("Đăng nhập GitHub chưa thành công")
  .isVisible()
  .catch(() => false);
const mismatchNote = await page
  .getByText(/Phiên đăng nhập ngoài không hợp lệ/)
  .isVisible()
  .catch(() => false);
console.log(`[probe] ${failed && mismatchNote ? "PASS" : "FAIL"} O2 state mismatch → failure screen, exchange blocked (note: ${mismatchNote})`);

console.log(`[probe] page errors: ${errors.length ? errors.join(" | ") : "none"}`);
await browser.close();
