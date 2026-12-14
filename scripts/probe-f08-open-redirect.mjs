/**
 * probe-f08-open-redirect.mjs — F08 anti-open-redirect E2E, HEADED browser.
 *
 * Real stack: portal :5174 + BE :8000. Every route that accepts `?redirect=`
 * is driven through the REAL UI with attacker payloads; the assertion is
 * always: the final browser location stays on the portal origin.
 *
 *   C1  /login?redirect=https://evil.com → login → default route, never evil
 *   C2  /login?redirect=%2Fdashboard     → login → EXACTLY /dashboard
 *   C3  tricky variants on /login: //evil.com, %2F%2Fevil.com,
 *       javascript:alert(1), /\evil.com → ALL blocked (default route)
 *   C4  OAuth callback tampering: /oauth/github/callback?code=x&state=y
 *       &redirect=https://evil.com → state-mismatch error, NO navigation
 *   C5  the same hostile payloads across the other redirect-bearing routes:
 *       /register (UI register → fixed /verify-email?email=…),
 *       /verify-email (minted token → stays, ok state, link to /login),
 *       /reset-password (minted token → fixed /login?reset=ok)
 *
 * Guard under test: safeInternalRedirect (RequireAuth.tsx) — only strings
 * starting with a single "/" are honored; everything else falls back to the
 * route's default. Cleanup: probe accounts deleted through the real API.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const PASSWORD = "Probe#2026F08!x";

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const docker = (sql) =>
  execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql}"`,
    { encoding: "utf8" },
  ).trim();

async function makeAccount(api, tag, { verify = true } = {}) {
  const email = `f08-${tag}-${Date.now().toString(36)}@probe.test`;
  await api.post(`${BE}/api/v1/auth/register`, { data: { email, password: PASSWORD } });
  const uid = docker(`SELECT id FROM users WHERE email = '${email}'`);
  if (verify) {
    const plain = `f08-${tag}-${Date.now().toString(36)}`;
    docker(
      `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plain).digest("hex")}', now() + interval '30 minutes')`,
    );
    await api.post(`${BE}/api/v1/auth/verify-email`, { data: { token: plain } });
  }
  return { email, uid };
}

async function deleteAccount(api, email, password) {
  const login = await api.post(`${BE}/api/v1/auth/login`, { data: { email, password } });
  if (!login.ok()) return;
  const token = (await login.json()).data.access_token;
  await api.delete(`${BE}/api/v1/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { confirmation: "DELETE_ACCOUNT", password },
  });
}

/** Final location after a flow must stay on the portal origin. */
const onPortal = (url) => {
  try {
    return new URL(url).origin === "http://localhost:5174";
  } catch {
    return false;
  }
};

const browser = await chromium.launch({ headless: false, slowMo: 60 });
const api = (await browser.newContext()).request;

// Any dialog = a javascript: payload actually executed — instant fail signal.
let dialogFired = false;

const accMain = await makeAccount(api, "main");
const accReset = await makeAccount(api, "reset");

/** UI login from a FRESH context; returns the final URL. */
async function loginWithRedirect(redirectParam) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("dialog", async (d) => {
    dialogFired = true;
    await d.dismiss().catch(() => {});
  });
  await page.goto(`${PORTAL}/login?redirect=${redirectParam}`);
  await page.getByLabel(/^Email/).fill(accMain.email);
  await page.getByLabel(/^Mật khẩu/).fill(PASSWORD);
  // Pacing: the login endpoint rate-limits bursts (F02 khóa dồn cụm).
  await sleep(3500);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page
    .waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 })
    .catch(() => {});
  const finalUrl = page.url();
  if (String(finalUrl).includes("/login")) {
    const banner = await page
      .locator("main")
      .textContent()
      .catch(() => "");
    console.log(`[probe][diag] login did not navigate: ${banner?.slice(0, 160)}`);
  }
  await ctx.close();
  return finalUrl;
}

/* ---------------- C1: absolute external URL blocked ---------------- */
{
  const final = await loginWithRedirect("https://evil.com");
  check(
    onPortal(final) && !final.includes("evil.com"),
    "C1 /login?redirect=https://evil.com → default route, never leaves the portal",
    final.replace(PORTAL, "") || "/",
  );
}

/* ---------------- C2: internal redirect honored ---------------- */
{
  const final = await loginWithRedirect("%2Fdashboard");
  check(
    final === `${PORTAL}/dashboard`,
    "C2 /login?redirect=%2Fdashboard → EXACTLY /dashboard",
    final.replace(PORTAL, ""),
  );
}

/* ---------------- C3: tricky variants all blocked ---------------- */
for (const [label, payload] of [
  ["//evil.com (protocol-relative)", "//evil.com"],
  ["%2F%2Fevil.com (encoded protocol-relative)", "%2F%2Fevil.com"],
  ["javascript:alert(1)", encodeURIComponent("javascript:alert(1)")],
  ["/\\evil.com (backslash scheme-relative)", "/\\evil.com"],
]) {
  const final = await loginWithRedirect(payload);
  check(
    onPortal(final) && !final.includes("evil.com") && !final.includes("javascript"),
    `C3 ${label} → blocked (default route)`,
    final.replace(PORTAL, "") || "/",
  );
}
check(!dialogFired, "C3 no javascript: dialog ever fired across all payloads");

/* ---------------- C4: OAuth callback tampering ---------------- */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("dialog", async (d) => {
    dialogFired = true;
    await d.dismiss().catch(() => {});
  });
  await page.goto(
    `${PORTAL}/oauth/github/callback?code=forged&state=forged&redirect=https://evil.com`,
  );
  // The mismatch state renders the failure heading + a back-to-login link —
  // NO exchange, NO navigation anywhere.
  const mismatchShown = await page
    .locator("a[href='/login']")
    .first()
    .waitFor({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  check(
    mismatchShown && onPortal(page.url()) && page.url().includes("/oauth/github/callback"),
    "C4 tampered OAuth callback (forged state + external redirect) → error state, NO navigation",
    page.url().replace(PORTAL, ""),
  );
  await ctx.close();
}
check(!dialogFired, "C4 no javascript: dialog fired via OAuth callback");

/* ---------------- C5: register / verify-email / reset-password ---------------- */
{
  // register — hostile redirect must not survive the flow
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("dialog", async (d) => {
    dialogFired = true;
    await d.dismiss().catch(() => {});
  });
  const regEmail = `f08-reg-${Date.now().toString(36)}@probe.test`;
  await page.goto(`${PORTAL}/register?redirect=https://evil.com`);
  await page.locator("#register-name").fill("F08 Probe");
  await page.locator("#register-email").fill(regEmail);
  await page.locator("#register-password").fill(PASSWORD);
  await page.locator("#register-confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page
    .waitForURL((u) => String(u).includes("/verify-email"), { timeout: 15000 })
    .catch(() => {});
  check(
    page.url().includes("/verify-email") && onPortal(page.url()) && !page.url().includes("evil.com"),
    "C5 /register?redirect=evil → fixed /verify-email?email=… (redirect ignored)",
    page.url().replace(PORTAL, "").split("&")[0],
  );

  // verify-email — minted REAL token, hostile redirect param alongside
  const uid = docker(`SELECT id FROM users WHERE email = '${regEmail}'`);
  const plain = `f08-v-${Date.now().toString(36)}`;
  docker(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plain).digest("hex")}', now() + interval '30 minutes')`,
  );
  await page.goto(
    `${PORTAL}/verify-email?email=${encodeURIComponent(regEmail)}&token=${plain}&redirect=${encodeURIComponent("https://evil.com")}`,
  );
  await page
    .locator("a[href='/login']")
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => {});
  await sleep(800);
  check(
    page.url().includes("/verify-email") && onPortal(page.url()),
    "C5 /verify-email?token=…&redirect=evil → verifies in place, stays on the portal (redirect param ignored)",
  );
  await ctx.close();

  // reset-password — minted REAL reset token, hostile redirect param
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  page2.on("dialog", async (d) => {
    dialogFired = true;
    await d.dismiss().catch(() => {});
  });
  const rPlain = `f08-r-${Date.now().toString(36)}`;
  docker(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ('${accReset.uid}', '${createHash("sha256").update(rPlain).digest("hex")}', now() + interval '30 minutes')`,
  );
  const NEW_PASSWORD = "Probe#2026F08!y";
  await page2.goto(
    `${PORTAL}/reset-password?token=${rPlain}&redirect=${encodeURIComponent("https://evil.com")}`,
  );
  await page2.locator("#reset-password").fill(NEW_PASSWORD);
  await page2.locator("#reset-confirm").fill(NEW_PASSWORD);
  await page2.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await page2
    .waitForURL((u) => String(u).includes("/login"), { timeout: 15000 })
    .catch(() => {});
  check(
    page2.url().startsWith(`${PORTAL}/login?reset=ok`) && !page2.url().includes("evil.com"),
    "C5 /reset-password?token=…&redirect=evil → fixed /login?reset=ok",
    page2.url().replace(PORTAL, ""),
  );
  await ctx2.close();
}
check(!dialogFired, "C5 no javascript: dialog fired on any auth route");

/* ---------------- cleanup ---------------- */
await deleteAccount(api, accMain.email, PASSWORD);
await deleteAccount(api, accReset.email, "Probe#2026F08!y");
// The register-flow account was never verified; remove it (and any
// leftover f08-reg accounts from earlier aborted runs) directly.
{
  const uids = docker(
    `SELECT id FROM users WHERE email LIKE 'f08-reg-%' AND email LIKE '%@probe.test'`,
  )
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const uid of uids) {
    docker(`DELETE FROM users WHERE id = '${uid}'`);
  }
  if (uids.length) console.log(`[probe] cleanup: ${uids.length} unverified register account(s) removed (db)`);
}
await browser.close();
console.log(`[probe] F08 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0 || dialogFired) process.exitCode = 1;
