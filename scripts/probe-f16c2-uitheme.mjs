/**
 * Validation probe — F16-C2 (BE-37): `ui_theme` sync từ portal/BE sang
 * extension surfaces + portal adopt theme đã lưu trên máy khác.
 *
 * REAL STACK: Chromium headed (extension dist-extension cho sidepanel/popup),
 * BE :8000 (JWT, portal legs) + :8001 (X-User-ID, extension auth), portal
 * :5174 (Vite dev), PostgreSQL docker. Yêu cầu `npm run build` TRƯỚC khi chạy
 * (dist-extension phải chứa SettingsThemeSync).
 * Run: node scripts/probe-f16c2-uitheme.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BE0 = "http://localhost:8000"; // JWT (portal)
const BE2 = "http://localhost:8001"; // X-User-ID (extension auth)
const PORTAL = "http://localhost:5174";
const REPO = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const DIST = path.join(REPO, "dist-extension");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

/* ---------- account (verified, JWT) ---------- */
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f16c2-%'"`);
const ACC = { email: `f16c2-${Date.now()}@readhead.test`, password: "F16#C2Probe2026", name: "F16 C2 Probe" };
const reg = await fetch(`${BE0}/api/v1/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: ACC.email, password: ACC.password, full_name: ACC.name }),
});
if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
const UID = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
const plaintext = randomBytes(32).toString("base64url");
psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${UID}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
await fetch(`${BE0}/api/v1/auth/verify-email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: plaintext }) });
const login = await fetch(`${BE0}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: ACC.email, password: ACC.password }) });
const TOKEN = (await login.json()).data.access_token;
console.log(`[setup] ${ACC.email} (${UID}) verified; JWT ok`);

/* ---------- C1: BE contract ---------- */
const seedRes = await be0("GET", "/users/me/settings", null, TOKEN);
const seed = (await seedRes.json()).data;
check("C1a GET settings trả ui_theme default 'light' (BE-37 live)", seed.ui_theme === "light", `ui_theme=${JSON.stringify(seed.ui_theme)}`);

const patchRes = await be0("PATCH", "/users/me/settings", { version: seed.version, ui_theme: "dark" }, TOKEN);
const patched = (await patchRes.json()).data;
check("C1b PATCH ui_theme=dark → 200, persist version+1", patchRes.status === 200 && patched.ui_theme === "dark" && patched.version === seed.version + 1, `HTTP ${patchRes.status}, ui_theme=${patched.ui_theme}, version ${seed.version}→${patched.version}`);

const badRes = await be0("PATCH", "/users/me/settings", { version: patched.version, ui_theme: "purple" }, TOKEN);
const badBody = await badRes.json();
check("C1c PATCH ui_theme='purple' → 422 VALIDATION_ERROR field=ui_theme, không lưu", badRes.status === 422 && badBody.code === "VALIDATION_ERROR" && badBody.field === "ui_theme", `HTTP ${badRes.status} ${badBody.code} field=${badBody.field}`);

const pullRes = await be0("POST", "/sync/pull", { cursor: null }, TOKEN);
const pullBody = await pullRes.json();
check("C1d sync/pull mang ui_theme (kênh extension sẽ đọc)", pullBody.data?.updated_settings?.ui_theme === "dark", `updated_settings.ui_theme=${JSON.stringify(pullBody.data?.updated_settings?.ui_theme)}`);

/* ---------- browser: device A mang extension ---------- */
const ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-f16c2-a-")), {
  channel: "chromium", headless: false,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
const pageErrorsA = [];
ctxA.on("pageerror", (err) => pageErrorsA.push(String(err)));
const EXT_ID = new URL((await (async () => {
  let [sw] = ctxA.serviceWorkers();
  if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
  return sw.url();
})())).host;

// sign the extension in (X-User-ID dev mode trên :8001 — cùng DB với :8000)
const inj = await ctxA.newPage();
await inj.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
await inj.evaluate(([uid, origin]) => new Promise((r) => void chrome.storage.local.set({ readhead_auth: { userId: uid, apiOrigin: origin } }, () => r())), [UID, BE2]);
await inj.close();

/** Mở surface với retry — lần boot đầu sau khi load extension có thể chậm. */
async function openSurface(page, _url, selector) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (attempt > 1) await page.reload().catch(() => undefined);
    try {
      await page.waitForSelector(selector, { timeout: 12000 });
      return true;
    } catch { /* retry */ }
  }
  return false;
}

/* ---------- C2: sidepanel + popup theo theme account ---------- */
const panel = await ctxA.newPage();
await panel.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
const panelBooted = await openSurface(panel, null, "[data-rh-panel]");
let panelTheme = null;
if (panelBooted) {
  try {
    await panel.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", null, { timeout: 15000, polling: 200 });
    panelTheme = "dark";
  } catch { /* timeout */ }
}
const panelLs = panelBooted ? await panel.evaluate(() => window.localStorage.getItem("rh.theme")) : null;
check("C2a sidepanel theo account ui_theme=dark (SettingsThemeSync, sau hydrate)", panelBooted && panelTheme === "dark", `booted=${panelBooted}, data-theme=${panelTheme}, rh.theme=${panelLs}${panelBooted ? "" : `, pageErrors=${JSON.stringify(pageErrorsA.slice(0, 2))}`}`);

const popup = await ctxA.newPage();
await popup.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
let popupTheme = null;
try {
  await popup.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", null, { timeout: 20000, polling: 200 });
  popupTheme = "dark";
} catch { /* timeout */ }
check("C2b popup cũng theo account ui_theme=dark", popupTheme === "dark", `data-theme=${popupTheme}`);
await popup.close();

/* ---------- C3: đổi theme từ thiết bị khác → panel follow sau reload ---------- */
const curS = (await (await be0("GET", "/users/me/settings", null, TOKEN)).json()).data;
const c3res = await be0("PATCH", "/users/me/settings", { version: curS.version, ui_theme: "light" }, TOKEN);
const c3body = await c3res.json().catch(() => ({}));
console.log(`[C3] PATCH light (base v${curS.version}) → HTTP ${c3res.status} ${c3body.code ?? ""} ui_theme=${c3body.data?.ui_theme ?? "?"} version=${c3body.data?.version ?? "?"}`);
await panel.reload();
const panelBooted2 = await openSurface(panel, null, "[data-rh-panel]");
let panelTheme2 = null;
if (panelBooted2) {
  try {
    await panel.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light", null, { timeout: 15000, polling: 200 });
    panelTheme2 = "light";
  } catch {
    panelTheme2 = `stuck:${await panel.evaluate(() => document.documentElement.getAttribute("data-theme")).catch(() => "?")}/ls:${await panel.evaluate(() => window.localStorage.getItem("rh.theme")).catch(() => "?")}`;
  }
}
check("C3 BE ui_theme=light → panel reload về light (không kẹt bản cache dark)", panelBooted2 && panelTheme2 === "light", `booted=${panelBooted2}, data-theme=${panelTheme2}`);
await panel.close();
await ctxA.close();

/* ---------- C4: portal (máy B, không extension) adopt + đổi theme ---------- */
const ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-f16c2-b-")), {
  channel: "chromium", headless: false,
});
const portalPatches = [];
ctxB.on("response", (res) => {
  if (res.request().method() === "PATCH" && res.url().includes("/users/me/settings")) portalPatches.push(res.status());
});
const p1 = await ctxB.newPage();
await p1.goto(`${PORTAL}/login`);
await p1.getByLabel(/Email/i).fill(ACC.email);
await p1.locator("#login-password").fill(ACC.password);
await p1.getByRole("button", { name: "Đăng nhập" }).click();
await p1.waitForURL(/dashboard|\/$/, { timeout: 20000 });

await p1.goto(`${PORTAL}/preferences`);
await p1.waitForSelector("[data-rh-preferences]", { timeout: 20000 });
let adopted = null;
try {
  await p1.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light", null, { timeout: 15000, polling: 200 });
  adopted = "light";
} catch {
  adopted = `stuck:${await p1.evaluate(() => document.documentElement.getAttribute("data-theme")).catch(() => "?")}/ls:${await p1.evaluate(() => window.localStorage.getItem("rh.theme")).catch(() => "?")}`;
}
check("C4a portal máy B adopt ui_theme=light từ BE khi mở /preferences", adopted === "light", `data-theme=${adopted} (BE vừa bị C3 đổi sang light)`);

// máy B đổi sang dark → PATCH 200 + áp tức thời + reload giữ
await p1.getByRole("button", { name: "Tối" }).click();
let patchOk = false;
try {
  await p1.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", null, { timeout: 10000, polling: 200 });
  patchOk = true;
} catch { /* timeout */ }
await sleep(600); // đợi PATCH resolve
const patchStatuses = portalPatches.filter((s) => s !== 0);
check("C4b portal đổi Tối → áp tức thời + PATCH settings 200", patchOk && patchStatuses.includes(200), `data-theme-dark=${patchOk}, settingsPatches=${JSON.stringify(portalPatches)}`);

await p1.reload();
await p1.waitForSelector("[data-rh-preferences]", { timeout: 20000 });
let persisted = null;
try {
  await p1.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", null, { timeout: 15000, polling: 200 });
  persisted = "dark";
} catch { /* timeout */ }
check("C4c reload giữ dark (persist qua BE, không flash light)", persisted === "dark", `data-theme=${persisted}`);
await ctxB.close();

/* ---------- cleanup ---------- */
psql(`DELETE FROM users WHERE email='${ACC.email}'`);

console.log(`\n===== F16-C2 probe: ${passed} PASS / ${failed} FAIL =====`);
process.exit(failed === 0 ? 0 : 1);
