/**
 * Validation probe — F17-C1 (Option B): core portal dịch runtime theo
 * `ui_language` (dashboard + settings + preferences + history).
 *
 * REAL STACK: BE :8000 (JWT), portal :5174 (Vite dev), PostgreSQL docker.
 * Run: node scripts/probe-f17c1-i18n.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`✅ ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`❌ ${name} — ${detail}`);
  }
}

async function be0(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/* ---------- account ---------- */
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f17c1-%'"`);
const ACC = { email: `f17c1-${Date.now()}@readhead.test`, password: "F17#C1Probe2026" };
const reg = await fetch(`${BE0}/api/v1/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: ACC.email, password: ACC.password }),
});
if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
const UID = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
const plaintext = randomBytes(32).toString("base64url");
psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${UID}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
await fetch(`${BE0}/api/v1/auth/verify-email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: plaintext }) });
const login = await fetch(`${BE0}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: ACC.email, password: ACC.password }) });
const TOKEN = (await login.json()).data.access_token;
console.log(`[setup] ${ACC.email} verified; JWT ok`);

/* ---------- browser ---------- */
const ctx = await chromium.launchPersistentContext(process.env.RH_TMP ?? `${process.env.TEMP}/rh-f17c1-${Date.now()}`, {
  channel: "chromium", headless: false,
});
const p1 = await ctx.newPage();
await p1.goto(`${PORTAL}/login`);
await p1.getByLabel(/Email/i).fill(ACC.email);
await p1.locator("#login-password").fill(ACC.password);
await p1.getByRole("button", { name: "Đăng nhập" }).click();
await p1.waitForURL(/dashboard|\/$/, { timeout: 20000 });

/* ---------- C1: vi mặc định trên dashboard ---------- */
await p1.goto(`${PORTAL}/dashboard`);
await p1.waitForSelector("[data-rh-history]", { timeout: 20000 });
let viText = "";
try {
  await p1.waitForFunction(() => document.body.innerText.includes("Lịch sử duyệt web"), null, { timeout: 15000, polling: 200 });
  viText = "vi";
} catch { /* timeout */ }
check("C1 dashboard mặc định tiếng Việt (Lịch sử duyệt web)", viText === "vi", `found=${viText}`);

/* ---------- C2: đổi sang English qua UI (/preferences) ---------- */
await p1.goto(`${PORTAL}/preferences`);
await p1.waitForSelector("[data-rh-preferences]", { timeout: 20000 });
await p1.getByRole("button", { name: "English" }).click();
let enPrefs0 = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("System settings"), null, { timeout: 10000, polling: 200 });
  enPrefs0 = "en";
} catch { /* timeout */ }
check("C2 /preferences nút English → tiếng Anh ngay lập tức", enPrefs0 === "en", `found=${enPrefs0}`);

/* ---------- C3: dashboard EN sau khi đổi ngôn ngữ ---------- */
await p1.goto(`${PORTAL}/dashboard`);
await p1.waitForSelector("[data-rh-history]", { timeout: 20000 });
let enDashboard = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("Browsing history") && document.body.innerText.includes("Delete all reading history"), null, { timeout: 15000, polling: 200 });
  enDashboard = "en";
} catch {
  enDashboard = (await p1.evaluate(() => document.body.innerText.slice(0, 200))).slice(0, 80);
}
check("C3 dashboard tiếng Anh (history + GDPR)", enDashboard === "en", `found=${JSON.stringify(enDashboard)}`);

/* ---------- C4: /settings EN ---------- */
await p1.goto(`${PORTAL}/settings`);
await p1.waitForSelector("[data-rh-settings]", { timeout: 20000 });
let enSettings = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("User settings") && document.body.innerText.includes("Access permissions"), null, { timeout: 15000, polling: 200 });
  enSettings = "en";
} catch {
  enSettings = (await p1.evaluate(() => document.body.innerText.slice(0, 200))).slice(0, 80);
}
check("C4 /settings tiếng Anh (User settings + Access permissions)", enSettings === "en", `found=${JSON.stringify(enSettings)}`);

/* ---------- C5: /preferences giữ EN sau reload (persist BE + cache) ---------- */
await p1.goto(`${PORTAL}/preferences`);
await p1.waitForSelector("[data-rh-preferences]", { timeout: 20000 });
let enPrefs = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("System settings"), null, { timeout: 15000, polling: 200 });
  enPrefs = "en";
} catch {
  enPrefs = (await p1.evaluate(() => document.body.innerText.slice(0, 200))).slice(0, 80);
}
check("C5 /preferences giữ tiếng Anh sau reload", enPrefs === "en", `found=${JSON.stringify(enPrefs)}`);

/* ---------- C6: đổi lại Tiếng Việt qua UI → dashboard vi ---------- */
await p1.getByRole("button", { name: "Tiếng Việt" }).click();
let viBack = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("Cài đặt hệ thống"), null, { timeout: 10000, polling: 200 });
  viBack = "vi";
} catch { /* timeout */ }
check("C6 đổi lại nút Tiếng Việt → /preferences vi ngay lập tức", viBack === "vi", `found=${viBack}`);

await p1.goto(`${PORTAL}/dashboard`);
await p1.waitForSelector("[data-rh-history]", { timeout: 20000 });
let viDashboard = null;
try {
  await p1.waitForFunction(() => document.body.innerText.includes("Lịch sử duyệt web"), null, { timeout: 15000, polling: 200 });
  viDashboard = "vi";
} catch { /* timeout */ }
check("C7 dashboard tiếng Việt trở lại sau khi đổi qua UI", viDashboard === "vi", `found=${viDashboard}`);

await ctx.close();
psql(`DELETE FROM users WHERE email='${ACC.email}'`);

console.log(`\n===== F17-C1 probe: ${passed} PASS / ${failed} FAIL =====`);
process.exit(failed === 0 ? 0 : 1);
