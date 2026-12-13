/**
 * LH-prep — tạo user thật + UI login vào persistent profile để Lighthouse
 * chạy trang AUTHED với token trong localStorage (không có cơ chế khác:
 * portal lưu token ở localStorage, không cookie).
 * Run: node scripts/probe-manual-lh-prep.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_USER = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-lh-user`;
const PROFILE_ADMIN = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-lh-admin`;
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function authFetch(path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BE0}/api/v1${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt >= 4) return res;
    await sleep(65000);
  }
}

async function uiLogin(page, account) {
  for (let attempt = 1; ; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(account.email);
    await page.locator("#login-password").fill(account.password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    const done = await page.waitForURL(/\/$|\/dashboard|\/admin/, { timeout: 12000 }).then(() => true).catch(() => false);
    if (done) return;
    if (attempt < 3) {
      await sleep(65000);
      continue;
    }
    throw new Error(`uiLogin fail ${page.url()}`);
  }
}

try {
  psql(`DELETE FROM users WHERE email LIKE 'flh-%'`);
  const email = `flh-${Date.now()}@readhead.test`;
  const password = "FLH#Probe2026a";
  const reg = await authFetch("/auth/register", { email, password });
  if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await authFetch("/auth/verify-email", { token: plaintext });

  const ctx = await chromium.launchPersistentContext(PROFILE_USER, { channel: "chromium", headless: false });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  await uiLogin(p, { email, password });
  await p.waitForSelector('[data-rh-conversations], [data-rh-settings], [aria-label="Chỉ số tổng quan"], main, body', { timeout: 15000 }).catch(() => {});
  await sleep(1500);
  await ctx.close();

  const ctxA = await chromium.launchPersistentContext(PROFILE_ADMIN, { channel: "chromium", headless: false });
  const pa = ctxA.pages()[0] ?? (await ctxA.newPage());
  await uiLogin(pa, ADMIN);
  await sleep(1500);
  await ctxA.close();

  console.log("LH-prep OK: 2 profile đã login (user + admin) — chạy lighthouse với --user-data-dir tương ứng");
} catch (error) {
  console.log(`LH-prep FATAL: ${error.message}`);
  process.exitCode = 1;
}
