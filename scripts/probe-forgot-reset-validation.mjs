/**
 * probe-forgot-reset-validation.mjs — F04 real-stack (portal :5174 + BE :8000).
 *
 * Reset-token plaintext only ever lives inside the email, so this probe mints
 * token rows DIRECTLY in PostgreSQL with the exact SHA-256 hash the BE writes
 * (app/core/security.token_hash) — everything else is the real flow: real
 * pages, real BE endpoints, real session revocation.
 *
 *   C1   forgot-password: existing + nonexistent email → the SAME neutral note
 *   C2   full reset E2E: device A logged in → reset via device B → device A
 *        session 401, old password dead, /login?reset=ok shows the success
 *        notice naming the sign-out (F-L5 fix), new password logs in
 *   C3   expired token → neutral invalid-link banner + way back
 *   C4   replayed token → the SAME banner; second use impossible
 *   C5   the email link origin — /reset-password renders on the PORTAL
 *        (APP_BASE_URL now points at :5174, was the BE :8000 → F-L4 fix)
 *   C9   forgot-password spam → 429 budget (3/hour shared) → neutral countdown
 *   C10  the reset page loads ZERO third-party resources — the token URL
 *        never leaves the page
 *
 * Cleanup restores reader's password to the canonical probe credential and
 * clears the per-email Redis budgets.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const READER = "reader@readhead.test";
const OLD_PASSWORD = "User#2026Test";
const TEMP_PASSWORD = "Temp#2026Reset!";
const CHAIN_A = "Temp#2026Reset!y"; // C4 first use (≠ TEMP after C6's change)
const CHAIN_B = "Temp#2026Reset!z"; // C3 expired attempt (≠ CHAIN_A)
const RESTORED_PASSWORD = "User#2026Test";
const CONTAINER = "readhead_postgres";
const DB = "-U readhead_user -d readhead_db";

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const psql = (sql) =>
  execSync(`docker exec ${CONTAINER} psql ${DB} -t -A -c "${sql}"`, {
    encoding: "utf8",
  }).trim();

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true });

async function clearBudgets() {
  execSync(`docker exec readhead_redis redis-cli --scan --pattern "rate:email_budget:*"`, {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .forEach((k) =>
      execSync(`docker exec readhead_redis redis-cli DEL "${k}"`),
    );
}

async function mintToken(plaintext, userId, sqlInterval) {
  psql(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) ` +
      `VALUES ('${userId}', '${sha256(plaintext)}', now() ${sqlInterval})`,
  );
  return plaintext;
}

const readerId = psql(`SELECT id FROM users WHERE email = '${READER}'`);
if (!readerId) {
  console.error(`[probe] FATAL: ${READER} not found in DB`);
  process.exit(1);
}

/* setup — make the canonical password current (a crashed earlier run may have
   left the temp one behind); exercises the same real reset endpoint. With the
   F04-C6 policy a same-password reset is REFUSED — that outcome means the
   password is already canonical, so both endings are fine here. */
{
  const t = `probe-setup-${Date.now()}`;
  await mintToken(t, readerId, "+ interval '30 minutes'");
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(t)}`);
  await page.waitForSelector("h1");
  await page.fill("#reset-password", OLD_PASSWORD);
  await page.fill("#reset-confirm", OLD_PASSWORD);
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  const done = await page
    .waitForURL(/\/login\?reset=ok/, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!done) {
    const banner = await page.locator('[role="alert"]').first().textContent().catch(() => "");
    if (!/trùng/.test(banner ?? "")) {
      console.error(`[probe] FATAL: setup failed unexpectedly: ${banner}`);
      process.exit(1);
    }
    console.log("[probe] setup: password already canonical (SAME_PASSWORD refused)");
  } else {
    console.log("[probe] setup: reader password is canonical");
  }
  await page.context().close();
}

/* ---------- C1 — forgot-password neutrality ---------- */
await clearBudgets();
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/forgot-password`);
  await page.waitForSelector("h1");
  await page.fill("#forgot-email", READER);
  await page.getByRole("button", { name: "Gửi liên kết đặt lại" }).click();
  const existingNote = await page
    .waitForSelector("text=Nếu địa chỉ email này trùng", { timeout: 8000 })
    .then(() => page.locator("text=Nếu địa chỉ email này trùng").first().textContent())
    .catch(() => null);
  check(Boolean(existingNote), "C1a existing email → neutral 'if an account exists' note");

  await page.goto(`${PORTAL}/forgot-password`);
  await page.waitForSelector("h1");
  await page.fill("#forgot-email", "ghost-no-account@readhead.test");
  await page.getByRole("button", { name: "Gửi liên kết đặt lại" }).click();
  const ghostNote = await page
    .waitForSelector("text=Nếu địa chỉ email này trùng", { timeout: 8000 })
    .then(() => page.locator("text=Nếu địa chỉ email này trùng").first().textContent())
    .catch(() => null);
  check(
    Boolean(ghostNote) && ghostNote === existingNote,
    "C1b nonexistent email → the EXACT same note (anti-enumeration)",
  );
  await page.context().close();
}

/* ---------- C9 — forgot-password spam → 429 budget ---------- */
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/forgot-password`);
  await page.waitForSelector("h1");
  // reader has 1/3 used; two more hit the cap, the fourth is refused.
  for (let i = 0; i < 2; i++) {
    await page.fill("#forgot-email", READER);
    await page.getByRole("button", { name: "Gửi liên kết đặt lại" }).click();
    await page
      .waitForSelector("text=Nếu địa chỉ email này trùng", { timeout: 8000 })
      .catch(() => {});
    await page.goto(`${PORTAL}/forgot-password`);
    await page.waitForSelector("h1");
  }
  await page.fill("#forgot-email", READER);
  await page.getByRole("button", { name: "Gửi liên kết đặt lại" }).click();
  const banner = await page
    .waitForSelector('[role="alert"]', { timeout: 8000 })
    .then(() => page.locator('[role="alert"]').first().textContent())
    .catch(() => null);
  check(
    /Thử lại sau|thử lại/.test(banner ?? "") && !/địa chỉ email này trùng/.test(banner ?? ""),
    "C9a 4th request → rate-limited notice (countdown, still neutral)",
    (banner ?? "").slice(0, 80),
  );
  const samePath = banner?.includes("Thử lại sau");
  check(Boolean(samePath), "C9b notice carries the retry countdown");
  await page.context().close();
}

/* ---------- C5 + C10 — the reset page on the PORTAL, no third parties ---------- */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const foreign = [];
  page.on("request", (req) => {
    const origin = new URL(req.url()).origin;
    if (origin !== "http://localhost:5174") foreign.push(req.url());
  });
  await page.goto(`${PORTAL}/reset-password?token=probe-origin-check`);
  const h1 = await page.locator("h1").textContent();
  check(
    h1 === "Đặt lại mật khẩu",
    "C5 /reset-password renders on the PORTAL origin (F-L4: APP_BASE_URL was :8000)",
    h1 ?? "",
  );
  check(
    foreign.length === 0,
    "C10 page loads ZERO third-party resources — token URL never leaves",
    foreign.join(", ") || "clean",
  );
  await ctx.close();
}

/* ---------- C2 — full reset E2E with real session revocation ---------- */
{
  // Device A: real login, capture the access token from the wire.
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  let accessToken = null;
  pageA.on("response", async (res) => {
    if (res.url().includes("/auth/login") && res.status() === 200) {
      const body = await res.json().catch(() => null);
      accessToken = body?.data?.access_token ?? null;
    }
  });
  await pageA.goto(`${PORTAL}/login`);
  await pageA.waitForSelector("h1");
  await pageA.fill("#login-email", READER);
  await pageA.fill("#login-password", OLD_PASSWORD);
  await pageA.getByRole("button", { name: "Đăng nhập" }).click();
  await pageA.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
  check(Boolean(accessToken), "setup: device A logged in, access token captured");

  // Device B: mint a fresh token, reset the password through the REAL page.
  const token1 = `probe-valid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await mintToken(token1, readerId, "+ interval '30 minutes'");
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await pageB.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(token1)}`);
  await pageB.waitForSelector("h1");
  await pageB.fill("#reset-password", TEMP_PASSWORD);
  await pageB.fill("#reset-confirm", TEMP_PASSWORD);
  await pageB.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await pageB.waitForURL(/\/login\?reset=ok/, { timeout: 15000 });
  const notice = await pageB
    .waitForSelector('[role="status"]', { timeout: 5000 })
    .then(() => pageB.locator('[role="status"]').first().textContent())
    .catch(() => null);
  check(
    /đặt lại|đăng xuất/.test(notice ?? ""),
    "C2a reset via device B → /login?reset=ok + success notice naming the sign-out",
    (notice ?? "(none)").slice(0, 80),
  );

  // Device A: the old session must be dead right now.
  const stale = await pageA.evaluate(async (token) => {
    const r = await fetch(`http://localhost:8000/api/v1/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return r.status;
  }, accessToken);
  check(stale === 401, "C2b device A session revoked immediately (401)", `status=${stale}`);

  // Old password dead, new password alive.
  const oldDead = await pageA.evaluate(async () => {
    const r = await fetch(`http://localhost:8000/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "reader@readhead.test", password: "User#2026Test" }),
    });
    return r.status;
  });
  check(oldDead === 401, "C2c OLD password rejected after reset", `status=${oldDead}`);
  const newAlive = await pageB.evaluate(async () => {
    const r = await fetch(`http://localhost:8000/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "reader@readhead.test", password: "Temp#2026Reset!" }),
    });
    return r.status;
  });
  check(newAlive === 200, "C2d NEW password logs in", `status=${newAlive}`);
  await ctxA.close();
  await ctxB.close();
}

/* ---------- C6 — reset refused when the new password equals the current one ---------- */
{
  // Current secret at this point: TEMP_PASSWORD (set by C2). Submitting it
  // again must be refused WITHOUT consuming the link, which then still works
  // for a genuinely different password.
  const t6 = `probe-same-${Date.now()}`;
  await mintToken(t6, readerId, "+ interval '30 minutes'");
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(t6)}`);
  await page.waitForSelector("h1");
  await page.fill("#reset-password", TEMP_PASSWORD);
  await page.fill("#reset-confirm", TEMP_PASSWORD);
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  const banner = await page
    .waitForSelector('[role="alert"]', { timeout: 8000 })
    .then(() => page.locator('[role="alert"]').first().textContent())
    .catch(() => null);
  check(
    /trùng/.test(banner ?? ""),
    "C6a same-password reset → refused with the localized SAME_PASSWORD copy",
    (banner ?? "").slice(0, 70),
  );
  await page.fill("#reset-password", "Temp#2026Reset!x");
  await page.fill("#reset-confirm", "Temp#2026Reset!x");
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  const kept = await page
    .waitForURL(/\/login\?reset=ok/, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  check(
    kept,
    "C6b the refusal did NOT consume the link — a different password succeeds on it",
  );
  await page.context().close();
}

/* ---------- C4 — replay of a used token ---------- */
{
  const used = `probe-used-${Date.now()}`;
  await mintToken(used, readerId, "+ interval '30 minutes'");
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(used)}`);
  await page.waitForSelector("h1");
  await page.fill("#reset-password", CHAIN_A);
  await page.fill("#reset-confirm", CHAIN_A);
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await page.waitForURL(/\/login\?reset=ok/, { timeout: 15000 });
  // (first use also advances the password chain — cleanup folds in later)
  await page.context().close();

  const page2 = await (await browser.newContext()).newPage();
  await page2.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(used)}`);
  await page2.waitForSelector("h1");
  await page2.fill("#reset-password", CHAIN_A);
  await page2.fill("#reset-confirm", CHAIN_A);
  await page2.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  const banner = await page2
    .waitForSelector('[role="alert"]', { timeout: 8000 })
    .then(() => page2.locator('[role="alert"]').first().textContent())
    .catch(() => null);
  const backLink = await page2.getByRole("link", { name: "Yêu cầu liên kết mới" }).count();
  check(
    /không hợp lệ/.test(banner ?? "") && backLink === 1,
    "C4a replayed token → neutral invalid banner + way back to /forgot-password",
    (banner ?? "").slice(0, 70),
  );
  await page2.context().close();
}

/* ---------- C3 — expired token ---------- */
{
  const expired = `probe-expired-${Date.now()}`;
  await mintToken(expired, readerId, "- interval '5 minutes'");
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(expired)}`);
  await page.waitForSelector("h1");
  await page.fill("#reset-password", CHAIN_B);
  await page.fill("#reset-confirm", CHAIN_B);
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  const banner = await page
    .waitForSelector('[role="alert"]', { timeout: 8000 })
    .then(() => page.locator('[role="alert"]').first().textContent())
    .catch(() => null);
  const backLink = await page.getByRole("link", { name: "Yêu cầu liên kết mới" }).count();
  check(
    /không hợp lệ/.test(banner ?? "") && backLink === 1,
    "C3 expired token → THE SAME neutral banner + way back (never stuck)",
    (banner ?? "").slice(0, 70),
  );
  await page.context().close();
}

/* ---------- restore reader's canonical password + budgets ---------- */
await clearBudgets();
execSync(`docker exec readhead_redis redis-cli --scan --pattern "loginfail:*"`, {
    encoding: "utf8",
  })
  .split("\n")
  .filter(Boolean)
  .forEach((k) => execSync(`docker exec readhead_redis redis-cli DEL "${k}"`));
{
  const restore = `probe-restore-${Date.now()}`;
  await mintToken(restore, readerId, "+ interval '30 minutes'");
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/reset-password?token=${encodeURIComponent(restore)}`);
  await page.waitForSelector("h1");
  await page.fill("#reset-password", RESTORED_PASSWORD);
  await page.fill("#reset-confirm", RESTORED_PASSWORD);
  await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await page.waitForURL(/\/login\?reset=ok/, { timeout: 15000 });
  const alive = await page.evaluate(async () => {
    const r = await fetch(`http://localhost:8000/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "reader@readhead.test", password: "User#2026Test" }),
    });
    return r.status;
  });
  check(alive === 200, "cleanup: reader password restored to canonical", `status=${alive}`);
  await page.context().close();
}

await browser.close();
console.log(`[probe] F04 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
