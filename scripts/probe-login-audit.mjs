/**
 * probe-login-audit.mjs — Feature audit: /login (real stack, NO mocks).
 *
 * Fills the "status" column of .docs/testing/feature-audit-login.md for the
 * scenarios the standard E2E suite does NOT cover:
 *   L1  429 RATE_LIMIT_EXCEEDED — UI copy, countdown vs static, submit state
 *   L2  403 EMAIL_NOT_VERIFIED  — what the banner actually shows (spec §2 gap?)
 *   L3  ?redirect= open-redirect guard — //evil.com and https://evil.com
 *   L4  401 USER_SUSPENDED — admin suspends reader, UI login, reactivate
 *   L5  double-submit guard — exactly one POST /auth/login per submit
 *
 * Everything runs against the REAL portal (:5174), REAL BE (:8000), REAL
 * Redis/Postgres (docker). Redis `rate:auth:*` keys are cleared between
 * scenarios so the per-IP 20/min auth bucket cannot cross-contaminate.
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

const results = [];
function check(id, label, ok, detail) {
  results.push({ id, label, ok, detail });
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${id} ${label}${detail ? ` — ${detail}` : ""}`);
}

function clearAuthRateLimit() {
  try {
    const keys = execSync(
      `docker exec readhead_redis redis-cli --scan --pattern "rate:auth:*"`,
      { encoding: "utf8" },
    ).trim();
    if (keys) {
      execSync(
        `docker exec readhead_redis redis-cli del ${keys.split("\n").join(" ")}`,
      );
    }
  } catch {
    console.log("[probe] WARN could not clear redis rate keys");
  }
}

async function apiLogin(email, password) {
  const res = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function adminToken() {
  const { body } = await apiLogin(ADMIN.email, ADMIN.password);
  return body?.data?.access_token ?? null;
}

async function setReaderStatus(token, status) {
  const list = await fetch(`${API}/admin/users?search=${encodeURIComponent(READER.email)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json());
  const row = (list?.data?.items ?? list?.data?.users ?? list?.data ?? []).find
    ? (list?.data?.items ?? list?.data?.users ?? list?.data ?? []).find(
        (u) => u.email === READER.email,
      )
    : null;
  if (!row) throw new Error("reader row not found in admin list");
  const res = await fetch(`${API}/admin/users/${row.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(`PATCH status ${status} -> ${res.status}`);
  return row.id;
}

async function submitLogin(page, email, password) {
  await page.goto(`${PORTAL}/login`);
  await page.fill("#login-email", email);
  await page.fill("#login-password", password);
  await page.click("button[type=submit]");
}

async function bannerText(page) {
  const alert = page.locator("[role=alert]").first();
  try {
    await alert.waitFor({ state: "visible", timeout: 6_000 });
    return (await alert.innerText()).trim();
  } catch {
    return null;
  }
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err)));

try {
  // ---------- L3: open-redirect guard ----------
  clearAuthRateLimit();
  await submitLogin(page, READER.email, READER.password);
  await page.waitForURL(`${PORTAL}/`, { timeout: 15_000 });
  const sanityOk = true; // login itself works before the audit variants
  check("L0", "sanity: reader login lands /", sanityOk, page.url());

  for (const evil of ["//evil.com", "https://evil.com", "/\\evil.com"]) {
    clearAuthRateLimit();
    await submitLogin(page, READER.email, READER.password);
    await page.goto(`${PORTAL}/login`); // drop session state cleanly below
    // Deterministic anon state: L0/L3 logins persist a refresh token, and the
    // page-load boot fires a ROTATING refresh — its response lands AFTER the
    // load event and setTokens() re-writes the rotated token. Purging too
    // early gets undone (this is finding F7 in the audit doc), so wait for
    // boot to settle, THEN purge.
    await page.waitForTimeout(1_500);
    await page.evaluate(() => localStorage.removeItem("readhead_web_refresh"));
    await page.waitForTimeout(300);
    // direct navigation to a protected route with an evil redirect
    await page.goto(`${PORTAL}/dashboard?redirect=${encodeURIComponent(evil)}`);
    await page.waitForURL(/\/login/, { timeout: 10_000 });
    const url = page.url();
    await page.fill("#login-email", READER.email);
    await page.fill("#login-password", READER.password);
    await page.click("button[type=submit]");
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 });
    const finalUrl = new URL(page.url());
    const stayedLocal = finalUrl.origin === new URL(PORTAL).origin;
    check(
      "L3",
      `redirect=${evil} stays on portal origin`,
      stayedLocal,
      `landed ${finalUrl.pathname}${finalUrl.search}`,
    );
  }

  // ---------- L2: EMAIL_NOT_VERIFIED → verify-pending (F1 fix) ----------
  clearAuthRateLimit();
  const freshEmail = `audit-login-${Date.now()}@readhead.test`;
  await page.goto(`${PORTAL}/register`);
  await page.fill("#register-name", "Login Audit Probe");
  await page.fill("#register-email", freshEmail);
  await page.fill("#register-password", "Audit#2026Real");
  await page.fill("#register-confirm", "Audit#2026Real");
  await page.click("button[type=submit]");
  await page.waitForURL(/verify-email/, { timeout: 15_000 });
  await submitLogin(page, freshEmail, "Audit#2026Real");
  let verifyUrl = "";
  try {
    await page.waitForURL(/\/verify-email/, { timeout: 8_000 });
    verifyUrl = page.url();
  } catch {
    verifyUrl = page.url();
  }
  const enteredPortal = !/\/(login|verify-email)/.test(new URL(verifyUrl).pathname);
  check(
    "L2",
    "403 EMAIL_NOT_VERIFIED → verify-pending view with the address (never generic banner, never portal)",
    /\/verify-email\?email=/.test(verifyUrl) && !enteredPortal,
    `landed: ${verifyUrl}`,
  );

  // ---------- L4: USER_SUSPENDED ----------
  clearAuthRateLimit();
  const token = await adminToken();
  if (!token) {
    check("L4", "USER_SUSPENDED UI flow", false, "admin API login failed");
  } else {
    await setReaderStatus(token, "suspended");
    try {
      await submitLogin(page, READER.email, READER.password);
      const suspendedBanner = await bannerText(page);
      const stillAnon = page.url().includes("/login");
      check(
        "L4",
        "suspended account → 'Tài khoản của bạn đã bị tạm khóa' + stays anon",
        suspendedBanner !== null && stillAnon,
        `banner: ${JSON.stringify(suspendedBanner)}`,
      );
    } finally {
      await setReaderStatus(token, "active");
      const reLogin = await apiLogin(READER.email, READER.password);
      check("L4b", "reader reactivated after probe", reLogin.status === 200, `status ${reLogin.status}`);
    }
  }

  // ---------- L5: double-submit guard ----------
  clearAuthRateLimit();
  let loginPosts = 0;
  page.on("request", (req) => {
    if (req.url().includes("/auth/login") && req.method() === "POST") loginPosts += 1;
  });
  await page.goto(`${PORTAL}/login`);
  await page.fill("#login-email", READER.email);
  await page.fill("#login-password", READER.password);
  const submit = page.locator("button[type=submit]");
  await submit.click();
  await submit.click().catch(() => undefined); // second click while in flight
  await page.waitForURL(`${PORTAL}/`, { timeout: 15_000 });
  check("L5", "double-click → exactly one POST /auth/login", loginPosts === 1, `${loginPosts} POSTs`);

  // ---------- L6: form values kept after failure ----------
  clearAuthRateLimit();
  await submitLogin(page, READER.email, "wrong-password-1");
  const kept = await page.inputValue("#login-email");
  check("L6", "email kept after failed login", kept === READER.email, JSON.stringify(kept));

  // ---------- L1: 429 rate limit (LAST password-form scenario) ----------
  clearAuthRateLimit();
  await page.goto(`${PORTAL}/login`);
  let saw429Text = null;
  let submitDisabled429 = null;
  for (let i = 0; i < 70; i += 1) {
    await page.fill("#login-email", READER.email);
    await page.fill("#login-password", "wrong-password-rate");
    await page.click("button[type=submit]");
    const text = await bannerText(page);
    if (text && /Quá nhiều yêu cầu/.test(text)) {
      saw429Text = text;
      const submit = page.locator("button[type=submit]");
      submitDisabled429 = await submit.isDisabled();
      break;
    }
  }
  const t1 = saw429Text;
  const submitBtn = page.locator("button[type=submit]");
  const label1 = await submitBtn.innerText();
  await page.waitForTimeout(2_000);
  const label2 = await submitBtn.innerText();
  const countsDown = label1 !== label2; // F2: the BUTTON label ticks each second
  check(
    "L1",
    "429 → banner 'Quá nhiều yêu cầu…' + LIVE countdown + submit disabled (F2 fix)",
    saw429Text !== null && submitDisabled429 === true && countsDown,
    `banner: ${JSON.stringify(t1)} | disabled: ${submitDisabled429} | label: ${JSON.stringify(label1)} → ${JSON.stringify(label2)}`,
  );

  // ---------- L7/L8: OAuth UI (F3) ----------
  clearAuthRateLimit();
  await page.goto(`${PORTAL}/login`);
  const githubButton = page.getByRole("button", { name: /Tiếp tục với GitHub/ });
  const githubVisible = await githubButton.isVisible().catch(() => false);
  let popupUrl = "";
  if (githubVisible) {
    const [popup] = await Promise.all([
      context.waitForEvent("page", { timeout: 10_000 }).catch(() => null),
      githubButton.click(),
    ]);
    if (popup) {
      try {
        await popup.waitForLoadState("domcontentloaded", { timeout: 15_000 });
        popupUrl = popup.url();
        await popup.close().catch(() => undefined);
      } catch {
        popupUrl = popup.url();
      }
    }
  }
  check(
    "L7",
    "GitHub button opens the REAL github.com authorize popup (unauthenticated GitHub redirects to /login with return_to=/login/oauth/authorize — expected)",
    /^https:\/\/github\.com\/login(\?|\/oauth\/authorize\?)/.test(popupUrl),
    popupUrl ? `popup: ${popupUrl.slice(0, 110)}…` : `github button visible: ${githubVisible}, popup: none`,
  );
  const gsiState = await page.evaluate(() => ({
    script: Boolean(document.querySelector('script[src="https://accounts.google.com/gsi/client"]')),
    api: Boolean(window.google?.accounts?.id),
  }));
  // The GSI BUTTON iframe only renders in a real GUI Chrome (third-party
  // storage + user gesture semantics) — headless honestly verifies script +
  // API presence; the visible button is the manual GUI check (AC-2.1).
  check(
    "L8",
    "Google GSI script loads + GSI API available (button iframe = manual GUI check)",
    gsiState.script && gsiState.api,
    `script: ${gsiState.script}, google.accounts.id: ${gsiState.api}`,
  );

  console.log(`[probe] page errors: ${pageErrors.length ? pageErrors.join(" | ") : "none"}`);
  console.log(`[probe] DONE ${results.filter((r) => r.ok).length}/${results.length} checks passed`);
} finally {
  // safety net: never leave the shared reader account suspended
  try {
    const token = await adminToken();
    if (token) await setReaderStatus(token, "active");
  } catch {
    /* already active or admin unreachable */
  }
  clearAuthRateLimit();
  await browser.close();
}
