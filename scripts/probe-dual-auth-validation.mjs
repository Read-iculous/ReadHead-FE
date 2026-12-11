/**
 * probe-dual-auth-validation.mjs — BE-29 dual-auth E2E, HEADED browser.
 *
 * Owner decision 2026-12-11: an OAuth-only account MUST be able to set a
 * first-time password from Account settings (previously a dead end:
 * NO_PASSWORD_SET + informational-only email).
 *
 * Real portal :5174 + real BE :8000 + real Postgres. The OAuth-only state is
 * simulated by clearing `hashed_password` in the DB of a fully registered,
 * UI-logged-in account (an OAuth account holds no password hash either).
 *
 *   C1  /users/me reports has_password=false after the switch
 *   C2  /account renders the FIRST-TIME form: "Đặt mật khẩu", NO
 *       current-password input
 *   C3  submitting → the caller is SIGNED OUT too (owner 2026-12-11) —
 *       redirected to /login?password-set=ok with a success notice
 *   C4  the new password really works: email/password login → 200
 *   C5  the pre-set session is really revoked (old token → 401)
 *
 * Cleanup: deletes the probe account through the real API.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const OLD_PASSWORD = "Probe#2026Dual!a";
const NEW_PASSWORD = "Probe#2026Dual!b";

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

const browser = await chromium.launch({ headless: false, slowMo: 200 });
const api = (await browser.newContext()).request;
const stamp = Date.now().toString(36);
const EMAIL = `dual-auth-${stamp}@probe.test`;

/* setup: registered + verified + UI-logged-in password account */
await api.post(`${BE}/api/v1/auth/register`, {
  data: { email: EMAIL, password: OLD_PASSWORD },
});
const uid = execSync(
  `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "SELECT id FROM users WHERE email = '${EMAIL}'"`,
  { encoding: "utf8" },
).trim();
const plain = `dual-${stamp}`;
execSync(
  `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plain).digest("hex")}', now() + interval '30 minutes')"`,
  { encoding: "utf8" },
);
await api.post(`${BE}/api/v1/auth/verify-email`, { data: { token: plain } });
// API session minted while the password still exists (its token outlives the
// DB switch — sessions are not revoked by it).
const setupLogin = await api.post(`${BE}/api/v1/auth/login`, {
  data: { email: EMAIL, password: OLD_PASSWORD },
});
const accessBefore = (await setupLogin.json()).data.access_token;

const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(`${PORTAL}/login`);
await page.getByLabel(/^Email/).fill(EMAIL);
await page.getByLabel(/^Mật khẩu/).fill(OLD_PASSWORD);
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });

/* simulate the OAuth-only state */
execSync(
  `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "UPDATE users SET hashed_password = NULL WHERE id = '${uid}'"`,
  { encoding: "utf8" },
);

/* C1 — profile flag (reloaded UI boots through the silent refresh) */
await page.goto(`${PORTAL}/account`);
await page.waitForLoadState("networkidle");
const me = await api.get(`${BE}/api/v1/users/me`, {
  headers: { Authorization: `Bearer ${accessBefore}` },
});
const hasFlag = (await me.json()).data.has_password;
check(
  me.status() === 200 && hasFlag === false,
  "C1 /users/me reports has_password=false (no hash leaves the server)",
  `status=${me.status()} has_password=${hasFlag}`,
);

/* C2 — first-time form (scoped to the password section; the email-change
   form has its own "Mật khẩu hiện tại" input) */
const setPasswordSection = page.locator('section[aria-label="Đặt mật khẩu"]');
const currentInSet = await setPasswordSection.getByLabel("Mật khẩu hiện tại").count();
const dualNote = await setPasswordSection.getByText(/dual-auth/).count();
check(
  (await setPasswordSection.count()) === 1 && currentInSet === 0 && dualNote > 0,
  "C2 first-time form: 'Đặt mật khẩu' section + dual-auth note + NO current-password input",
  `sections=${await setPasswordSection.count()} current=${currentInSet}`,
);

/* C3 — submit → the BE signs the caller out too (owner 2026-12-11): the
   fresh password must be exercised through a fresh sign-in, and the cached
   profile (has_password) is stale the moment the flag flips. */
await setPasswordSection.getByLabel("Mật khẩu mới").fill(NEW_PASSWORD);
await setPasswordSection.getByRole("button", { name: "Đặt mật khẩu" }).click();
await page.waitForURL(/\/login\?password-set=ok/, { timeout: 15000 });
const notice = await page
  .getByText(/Hãy đăng nhập bằng email và mật khẩu mới/)
  .first()
  .waitFor({ timeout: 5000 })
  .then(() => true)
  .catch(() => false);
check(
  Boolean(notice),
  "C3 submit → auto sign-out → /login?password-set=ok + success notice",
);

/* C4 — the new password works on the real login endpoint */
const login = await api.post(`${BE}/api/v1/auth/login`, {
  data: { email: EMAIL, password: NEW_PASSWORD },
});
check(
  login.status() === 200,
  "C4 email/password login with the NEW password → 200",
  `status=${login.status()}`,
);

/* C5 — the stale session is REALLY dead: the old setup token gets 401. */
const stale = await api.get(`${BE}/api/v1/users/me`, {
  headers: { Authorization: `Bearer ${accessBefore}` },
});
check(
  stale.status() === 401,
  "C5 the pre-set OAuth-equivalent session is revoked (401)",
  `status=${stale.status()}`,
);

/* cleanup */
if (login.status() === 200) {
  const del = await api.delete(`${BE}/api/v1/users/me`, {
    headers: { Authorization: `Bearer ${(await login.json()).data.access_token}` },
    data: { confirmation: "DELETE_ACCOUNT", password: NEW_PASSWORD },
  });
  console.log(`[probe] cleanup: probe account deleted (${del.status()})`);
}
await ctx.close();
await browser.close();
console.log(`[probe] dual-auth probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
