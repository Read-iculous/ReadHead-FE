/**
 * probe-goodbye-validation.mjs — F06 real-stack, HEADED browser.
 *
 * Real portal :5174 + real BE :8000 + real Postgres. The account is deleted
 * through the REAL AccountSettingsPage dialog; everything after that is the
 * real /goodbye page under session-less conditions.
 *
 *   C1  delete via the real dialog → lands on /goodbye (neutral + backup nudge)
 *   C2  /goodbye exposes NO link into the signed-in portal (only /register)
 *   C3  Back/Forward from /goodbye cannot re-enter the portal (auth gate → /login)
 *   C4  refresh /goodbye → still the goodbye page, no odd redirect
 *   C5  re-registering the same email yields a CLEAN account (fresh id,
 *       default profile — none of the old account's data survives)
 *
 * Cleanup: removes the re-registered probe account and clears budgets.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const PASSWORD = "Probe#2026Goodbye!";

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

const browser = await chromium.launch({ headless: false, slowMo: 200 });
const api = (await browser.newContext()).request;
const stamp = Date.now().toString(36);
const EMAIL = `goodbye-${stamp}@probe.test`;
const MARKER_NAME = `F06-Marker-${stamp}`;

function clearBudgets() {
  execSync(`docker exec readhead_redis redis-cli --scan --pattern "rate:email_budget:*"`, {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .forEach((k) => execSync(`docker exec readhead_redis redis-cli DEL "${k}"`));
}
clearBudgets();

/* ---------- setup: verified account with a data marker ---------- */
{
  await api.post(`${BE}/api/v1/auth/register`, {
    data: { email: EMAIL, password: PASSWORD, full_name: MARKER_NAME },
  });
  const uid = execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "SELECT id FROM users WHERE email = '${EMAIL}'"`,
    { encoding: "utf8" },
  ).trim();
  const plain = `setup-${stamp}`;
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(plain).digest("hex");
  execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${uid}', '${hash}', now() + interval '30 minutes')"`,
    { encoding: "utf8" },
  );
  const v = await api.post(`${BE}/api/v1/auth/verify-email`, { data: { token: plain } });
  if (v.status() !== 200) throw new Error(`setup verify failed: ${v.status()}`);
  console.log(`[probe] setup: account ${EMAIL} verified (id=${uid})`);
  globalThis.oldUid = uid;
}

/* ---------- login on the portal, delete via the REAL dialog ---------- */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/^Email/).fill(EMAIL);
  await page.getByLabel(/^Mật khẩu/).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });

  await page.goto(`${PORTAL}/account`);
  await page.getByRole("button", { name: "Xóa tài khoản…" }).click();
  // F-L7 fix must be visible BEFORE the destructive step (backup nudge).
  const nudge = await page.getByText(/Xuất dữ liệu trên Dashboard/).count();
  check(nudge > 0, "C1a delete dialog reminds to export data BEFORE deleting");
  await page.getByLabel("Xác nhận mật khẩu để xóa tài khoản").fill(PASSWORD);
  await page.getByRole("button", { name: "Xóa vĩnh viễn tài khoản" }).click();
  await page.waitForURL(/\/goodbye/, { timeout: 15000 });
  const h1 = await page.textContent("h1");
  check(
    h1?.includes("Tài khoản đã được xóa"),
    "C1b real deletion lands on /goodbye with the neutral farewell",
    h1 ?? "",
  );

  /* ---------- C2 — the only way out is /register ---------- */
  const hrefs = await page.$$eval("a", (as) => as.map((a) => a.getAttribute("href")));
  const intoPortal = (hrefs ?? []).filter(
    (h) => h && h !== "/register" && !h.startsWith("#") && !h.startsWith("http"),
  );
  check(
    (hrefs ?? []).includes("/register") && intoPortal.length === 0,
    "C2 /goodbye links: /register only — zero entries into the signed-in portal",
    JSON.stringify(hrefs),
  );

  /* ---------- C3 — Back cannot re-enter the portal ---------- */
  await page.goBack();
  await page.waitForTimeout(1500);
  const urlAfterBack = page.url();
  // The purged session must bounce any protected route back to /login.
  await page.goto(`${PORTAL}/account`);
  await page.waitForTimeout(1500);
  const urlAfterDirect = page.url();
  check(
    !urlAfterDirect.includes("/account") || urlAfterDirect.includes("/login"),
    "C3 back-then-protected-route cannot re-enter — auth gate sends to /login",
    `back→${urlAfterBack} direct→${urlAfterDirect}`,
  );

  /* ---------- C4 — refresh /goodbye stays put ---------- */
  await page.goto(`${PORTAL}/goodbye`);
  await page.reload();
  await page.waitForTimeout(1200);
  const h1After = await page.textContent("h1");
  const stillGoodbye = page.url().includes("/goodbye") && h1After?.includes("Tài khoản đã được xóa");
  check(Boolean(stillGoodbye), "C4 refresh keeps the goodbye page, no odd redirect", page.url());
  await ctx.close();
}

/* ---------- C5 — re-register the same email → clean account ---------- */
{
  const re = await api.post(`${BE}/api/v1/auth/register`, {
    data: { email: EMAIL, password: PASSWORD, full_name: "Fresh Owner" },
  });
  const reUid = execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "SELECT id FROM users WHERE email = '${EMAIL}'"`,
    { encoding: "utf8" },
  ).trim();
  // The fresh account is unverified — verify through the REAL endpoint first.
  const plain2 = `re-${stamp}`;
  const { createHash } = await import("node:crypto");
  execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${reUid}', '${createHash("sha256").update(plain2).digest("hex")}', now() + interval '30 minutes')"`,
    { encoding: "utf8" },
  );
  await api.post(`${BE}/api/v1/auth/verify-email`, { data: { token: plain2 } });
  const login = await api.post(`${BE}/api/v1/auth/login`, {
    data: { email: EMAIL, password: PASSWORD },
  });
  let profile = null;
  if (login.status() === 200) {
    const r = await api.get(`${BE}/api/v1/users/me`, {
      headers: { Authorization: `Bearer ${(await login.json()).data.access_token}` },
    });
    profile = await r.json();
  }
  check(
    re.status() === 201 &&
      login.status() === 200 &&
      reUid !== globalThis.oldUid &&
      profile?.data?.full_name !== MARKER_NAME,
    "C5 same email re-registers as a CLEAN account — new id, no old marker data",
    `old=${globalThis.oldUid} new=${reUid} name=${profile?.data?.full_name}`,
  );

  /* ---------- cleanup: delete the re-registered probe account ---------- */
  if (login.status() === 200) {
    const del = await api.delete(`${BE}/api/v1/users/me`, {
      headers: { Authorization: `Bearer ${(await login.json()).data.access_token}` },
      data: { confirmation: "DELETE_ACCOUNT", password: PASSWORD },
    });
    console.log(`[probe] cleanup: re-registered account deleted (${del.status()})`);
  }
}

clearBudgets();
await browser.close();
console.log(`[probe] F06 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
