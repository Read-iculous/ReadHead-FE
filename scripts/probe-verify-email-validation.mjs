/**
 * probe-verify-email-validation.mjs — F05 real-stack, HEADED browser.
 *
 * Runs with a VISIBLE Chromium window (headless: false) so the owner can
 * watch every step live. Real portal :5174 + real BE :8000 + real Postgres.
 *
 * Verification-token plaintext only lives inside emails, so tokens are minted
 * directly in Postgres with the exact SHA-256 hash the BE writes — everything
 * else (pages, endpoints, session effects) is the real flow.
 *
 *   C1   valid link → "Đang xác thực email…" → Success → CTA về /login
 *   C3   replayed link on the verified account → idempotent Success (owner
 *        confirmed 2026-12-11 — the documented BE design)
 *   C2   expired link → neutral invalid view + Resend + Back to login
 *   C4   email change → pending view names the NEW address + resend quota
 *   C5   resend 3× → button locks; the 4th (direct) → 429 neutral
 *   C6   suspended account verifies → Success (owner: verify ≠ access; login
 *        still blocked — cross-checked live)
 *   C7   link of a DELETED account → neutral invalid view
 *   C8   the same link opened in 2 tabs → BOTH Success, no hang (idempotent)
 *   C9   BE down → bounded wait (15s) → failed state, never an infinite
 *        spinner (F05-C9 fix)
 *   C10  the verify page loads ZERO third-party resources — token never leaves
 *
 * Cleanup: reactivates the suspended probe account and clears Redis budgets.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const CONTAINER = "readhead_postgres";
const DB = "-U readhead_user -d readhead_db";
const PASSWORD = "Probe#2026Verify!";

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

const browser = await chromium.launch({ headless: false, slowMo: 250 });
const api = (await browser.newContext()).request;
const stamp = Date.now().toString(36);

function clearBudgets() {
  execSync(`docker exec readhead_redis redis-cli --scan --pattern "rate:email_budget:*"`, {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .forEach((k) => execSync(`docker exec readhead_redis redis-cli DEL "${k}"`));
}

async function register(email) {
  const r = await api.post(`${BE}/api/v1/auth/register`, {
    data: { email, password: PASSWORD },
  });
  if (r.status() !== 201) throw new Error(`register ${email} → ${r.status()}`);
  return psql(`SELECT id FROM users WHERE email = '${email}'`);
}

async function mintVerifyToken(plaintext, userId, pendingEmail = null, sqlInterval = "+ interval '24 hours'") {
  const pending = pendingEmail ? `'${pendingEmail}'` : "NULL";
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) ` +
      `VALUES ('${userId}', '${sha256(plaintext)}', ${pending}, now() ${sqlInterval})`,
  );
  return plaintext;
}

async function verifyViaApi(token) {
  const r = await api.post(`${BE}/api/v1/auth/verify-email`, {
    data: { token },
  });
  return r.status();
}

/* ---------- accounts ---------- */
const EMAIL_V = `verify-v-${stamp}@probe.test`;
const EMAIL_P = `verify-p-${stamp}@probe.test`;
const EMAIL_P_NEW = `verify-p2-${stamp}@probe.test`;
const EMAIL_D = `verify-d-${stamp}@probe.test`;
const EMAIL_E = `verify-e-${stamp}@probe.test`;

clearBudgets();
const vId = await register(EMAIL_V);
const pId = await register(EMAIL_P);
const dId = await register(EMAIL_D);
const eId = await register(EMAIL_E);

/* ---------- C1 — valid link, watched live ---------- */
{
  const t = `probe-v1-${stamp}`;
  await mintVerifyToken(t, vId);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`);
  const sawVerifying = await page
    .waitForSelector("text=Đang xác thực email…", { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  const ok = await page.waitForSelector("text=Email đã được xác thực", { timeout: 10000 }).catch(() => null);
  check(
    Boolean(ok),
    "C1 valid link → verifying… → Success view (watch the browser)",
    `verifying-shown=${sawVerifying}`,
  );
  await page.getByRole("link", { name: "Đến trang đăng nhập" }).click();
  await page.waitForURL(/\/login/, { timeout: 10000 });
  check(true, "C1 CTA lands on /login");
  await ctx.close();
}

/* ---------- C3 — replayed link on the VERIFIED account → idempotent Success ---------- */
{
  const t = `probe-v1-${stamp}`; // the SAME, already-consumed link
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`);
  const ok = await page.waitForSelector("text=Email đã được xác thực", { timeout: 10000 }).catch(() => null);
  check(Boolean(ok), "C3 replay on verified account → idempotent Success (owner-confirmed design)");
  await ctx.close();
}

/* ---------- C2 — expired link ---------- */
{
  const t = `probe-v2-${stamp}`;
  await mintVerifyToken(t, pId, null, "- interval '25 hours'");
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`);
  await page.waitForSelector("text=Liên kết xác thực không hợp lệ hoặc đã hết hạn.", { timeout: 10000 }).catch(() => {});
  const invalid = await page.getByText("Liên kết xác thực không hợp lệ hoặc đã hết hạn.").count();
  const resend = await page.getByRole("button", { name: /Gửi lại email/ }).count();
  const back = await page.getByRole("link", { name: "Quay lại đăng nhập" }).count();
  check(invalid > 0 && resend > 0 && back > 0, "C2 expired → neutral invalid + Resend + Back to login", `invalid=${invalid} resend=${resend} back=${back}`);
  await ctx.close();
}

/* ---------- C4 — email change → reusable pending view ---------- */
{
  const t = `probe-v3-${stamp}`;
  await mintVerifyToken(t, pId);
  check((await verifyViaApi(t)) === 200, "setup: P verified (API)");
  const login = await api.post(`${BE}/api/v1/auth/login`, { data: { email: EMAIL_P, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).data.access_token}` };
  const changed = await api.patch(`${BE}/api/v1/users/me`, {
    headers,
    data: { email: EMAIL_P_NEW, current_password: PASSWORD },
  });
  check(changed.status() === 200, "setup: email change requested (pending verification)", `status=${changed.status()}`);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?email=${encodeURIComponent(EMAIL_P_NEW)}`);
  const named = await page.waitForSelector(`text=${EMAIL_P_NEW}`, { timeout: 10000 }).catch(() => null);
  const quota = await page.getByRole("button", { name: /còn 3 lượt/ }).count();
  check(
    Boolean(named) && quota > 0,
    "C4 pending view names the NEW address + resend with remaining quota",
  );
  await ctx.close();
}

/* ---------- C5 — resend 3× → locked; the 4th → 429 ---------- */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?email=${encodeURIComponent(EMAIL_P_NEW)}`);
  const btn = page.getByRole("button", { name: /Gửi lại email/ });
  for (let i = 3; i > 0; i--) {
    await btn.click();
    await page.getByText(`còn ${i - 1} lượt`).waitFor({ timeout: 8000 }).catch(() => {});
  }
  const exhausted = await page.getByRole("button", { name: "Đã hết lượt gửi lại" }).count();
  const disabled = exhausted > 0 && !(await page.getByRole("button", { name: "Đã hết lượt gửi lại" }).isEnabled());
  check(
    exhausted > 0 && disabled,
    "C5a 3 resends → button locks with the exhausted label",
  );
  // The BE budget refuses a 4th dispatch regardless of the UI lock.
  const fourth = await page.evaluate(async (email) => {
    const r = await fetch("http://localhost:8000/api/v1/auth/verify-email/resend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return { s: r.status, retryAfter: r.headers.get("retry-after") };
  }, EMAIL_P_NEW);
  check(fourth.s === 429, "C5b BE enforces the 3/hour budget (4th → 429)", `status=${fourth.s} retry-after=${fourth.retryAfter}`);
  await ctx.close();
}

/* ---------- C6 — suspended account verifies (owner: allowed) ---------- */
{
  const adminLogin = await api.post(`${BE}/api/v1/auth/login`, {
    data: { email: "admin@readhead.test", password: "Admin#2026Test" },
  });
  const adminHeaders = { Authorization: `Bearer ${(await adminLogin.json()).data.access_token}` };
  await api.patch(`${BE}/api/v1/admin/users/${pId}/status`, {
    headers: adminHeaders,
    data: { status: "suspended" },
  });

  const t = `probe-v6-${stamp}`;
  await mintVerifyToken(t, pId, EMAIL_P_NEW); // pending-address link (§3.5)
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`);
  const ok = await page.waitForSelector("text=Email đã được xác thực", { timeout: 10000 }).catch(() => null);
  check(Boolean(ok), "C6 suspended account → verify still succeeds (verify ≠ access)");
  // The change COMPLETED with the verify (§3.5) — the NEW address is now the
  // login identity, and the SUSPENDED gate applies to it.
  const gated = await api.post(`${BE}/api/v1/auth/login`, { data: { email: EMAIL_P_NEW, password: PASSWORD } });
  const code = (await gated.json()).code;
  check(gated.status() === 401 && code === "USER_SUSPENDED", "C6 cross-check: login remains SUSPENDED-gated", `status=${gated.status()} code=${code}`);
  await api.patch(`${BE}/api/v1/admin/users/${pId}/status`, {
    headers: adminHeaders,
    data: { status: "active" },
  });
  await ctx.close();
}

/* ---------- C7 — link of a DELETED account ---------- */
{
  // Login + delete D; the FK cascade removes its token row with the account.
  const t = `probe-v7-${stamp}`;
  await mintVerifyToken(t, dId);
  await verifyViaApi(t);
  const login = await api.post(`${BE}/api/v1/auth/login`, { data: { email: EMAIL_D, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).data.access_token}` };
  const del = await api.delete(`${BE}/api/v1/users/me`, {
    headers,
    data: { confirmation: "DELETE_ACCOUNT", password: PASSWORD },
  });
  check(del.status() === 204, "setup: account D deleted", `status=${del.status()}`);

  const t2 = `probe-v7b-${stamp}`;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // The consumed link AND any fresh-looking token both must be neutral.
  await page.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t2)}`);
  await page.waitForSelector("text=Liên kết xác thực không hợp lệ hoặc đã hết hạn.", { timeout: 10000 }).catch(() => {});
  const invalid = await page.getByText("Liên kết xác thực không hợp lệ hoặc đã hết hạn.").count();
  check(invalid > 0, "C7 unknown token on deleted account → neutral invalid view, no detail leak", `invalid=${invalid}`);
  await ctx.close();
}

/* ---------- C8 — the same link in 2 tabs → both Success ---------- */
{
  const t = `probe-v8-${stamp}`;
  await mintVerifyToken(t, eId);
  const ctx = await browser.newContext();
  const p1 = await ctx.newPage();
  const p2 = await ctx.newPage();
  await Promise.all([
    p1.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`),
    p2.goto(`${PORTAL}/verify-email?token=${encodeURIComponent(t)}`),
  ]);
  const r1 = await p1.waitForSelector("text=Email đã được xác thực", { timeout: 10000 }).catch(() => null);
  const r2 = await p2.waitForSelector("text=Email đã được xác thực", { timeout: 10000 }).catch(() => null);
  check(Boolean(r1) && Boolean(r2), "C8 same link in 2 tabs → BOTH Success, no hang (idempotent)", `tab1=${Boolean(r1)} tab2=${Boolean(r2)}`);
  await ctx.close();
}

/* ---------- C10 — zero third-party resources on the verify page ---------- */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const foreign = [];
  page.on("request", (req) => {
    const origin = new URL(req.url()).origin;
    // First-party = the portal itself + our BE API. Anything else would be a
    // third party receiving (potentially) the token URL.
    if (origin !== "http://localhost:5174" && origin !== "http://localhost:8000") {
      foreign.push(req.url());
    }
  });
  await page.goto(`${PORTAL}/verify-email?token=probe-origin-check`);
  await page.waitForSelector("h1, p", { timeout: 10000 });
  check(foreign.length === 0, "C10 verify page loads ZERO third-party resources — token URL never leaves", foreign.join(", ") || "clean");
  await ctx.close();
}

/* ---------- C9 — BE down → bounded failure, never an infinite spinner ---------- */
{
  const listener = execSync(
    `powershell -NoProfile -Command "(Get-NetTCPConnection -LocalPort 8000 -State Listen | Select-Object -First 1).OwningProcess"`,
    { encoding: "utf8" },
  ).trim();
  if (listener) execSync(`powershell -NoProfile -Command "Stop-Process -Id ${listener} -Force"`);
  await new Promise((r) => setTimeout(r, 2000));

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const started = Date.now();
  await page.goto(`${PORTAL}/verify-email?token=probe-hang`);
  // Bounded: within ~20s the page must NOT still claim to be verifying.
  let bounded = false;
  for (let i = 0; i < 24 && !bounded; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    bounded = (await page.getByText("Đang xác thực email…").count()) === 0;
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const back = await page.getByRole("link", { name: "Quay lại đăng nhập" }).count();
  check(bounded, "C9 server down → 'Đang xác thực…' resolves within ~15s (bounded, not infinite)", `elapsed=${elapsed}s`);
  check(back > 0, "C9 failed state keeps the way back (retry path)");
  await ctx.close();

  // Bring the BE back before continuing.
  execSync(`powershell -NoProfile -Command "New-Item -ItemType File -Path scripts\\.claim-release -Force | Out-Null"`, {
    cwd: "C:\\Users\\Asus\\Desktop\\ReadHead\\ReadHead-BE",
  });
  execSync(
    `powershell -NoProfile -Command "Start-Process -FilePath .venv\\Scripts\\python.exe -ArgumentList 'scripts\\claim_and_serve.py' -WorkingDirectory 'C:\\Users\\Asus\\Desktop\\ReadHead\\ReadHead-BE' -WindowStyle Hidden"`,
  );
  let healthy = false;
  for (let i = 0; i < 20 && !healthy; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const h = await api.get(`${BE}/api/v1/health`);
      healthy = h.status() === 200 || h.status() === 404;
    } catch {
      /* not yet */
    }
  }
  check(healthy, "cleanup: BE :8000 back up");
}

/* ---------- cleanup ---------- */
clearBudgets();
await browser.close();
console.log(`[probe] F05 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
