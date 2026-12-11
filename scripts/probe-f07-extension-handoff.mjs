/**
 * probe-f07-extension-handoff.mjs — F07 token handoff E2E, HEADED browser.
 *
 * Real stack: portal :5174 + BE :8000 + REAL built extension (dist-extension)
 * loaded via --load-extension in a persistent context.
 *
 * REAL-E2E UPDATE (2026-12-11, this probe): Chromium (Playwright bundled)
 * now DOES deliver externally_connectable messages to unpacked extensions —
 * the primary chrome.runtime.sendMessage path succeeds and the portal lands
 * normally ("sent" branch). The 2026-12-09 "never settles" limitation no
 * longer reproduces; the fallback page path is exercised EXPLICITLY in C3.
 *
 *   C1  login with extension installed → session handed off automatically;
 *       extension holds a WORKING session (refresh → 200)
 *   C2  no extension → login lands normally; /connect-extension shows quiet
 *       "not installed" guidance, no broken handoff UI
 *   C3  fallback tab (chrome-extension://…/handoff/index.html#access=…)
 *       self-processes and auto-closes
 *   C4  transparency note visible; NOTHING auto-connects on page load
 *   C5  foreign origin: no chrome.runtime bridge outside the portal origin
 *       (worker ignores foreign senders per unit tests)
 *   C6  web logout vs extension session (checklist expects independence)
 *   C7  extension "restart" (same profile) → session survives + reconnect
 *   C8  connect twice → single session, no duplication
 *   C9  two tabs login simultaneously → converges, no conflicting doubles
 *   C11 token values never appear in any network request URL or console log
 *   C12 time from login click to a working extension session
 *
 * Cleanup: probe accounts deleted through the real API.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000";
const EXT_PATH = "C:\\Users\\Asus\\Desktop\\ReadHead\\ReadHead-FE\\dist-extension";
const PASSWORD = "Probe#2026F07!x";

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

/** Register + verify a probe account through the real BE. */
async function makeAccount(api, tag) {
  const email = `f07-${tag}-${Date.now().toString(36)}@probe.test`;
  await api.post(`${BE}/api/v1/auth/register`, { data: { email, password: PASSWORD } });
  const uid = docker(`SELECT id FROM users WHERE email = '${email}'`);
  const plain = `f07-${tag}-${Date.now().toString(36)}`;
  docker(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plain).digest("hex")}', now() + interval '30 minutes')`,
  );
  const v = await api.post(`${BE}/api/v1/auth/verify-email`, { data: { token: plain } });
  if (!v.ok()) throw new Error(`verify failed for ${email}`);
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

/** Wait until the portal content script answers the handshake (max 10s). */
async function waitForContentScript(page) {
  await page.evaluate(async () => {
    const ping = () =>
      new Promise((resolve) => {
        const on = (e) => {
          if (e.origin === location.origin && e.data?.type === "READHEAD_EXTENSION_PONG") {
            window.removeEventListener("message", on);
            resolve(true);
          }
        };
        window.addEventListener("message", on);
        window.postMessage({ type: "READHEAD_EXTENSION_PING" }, location.origin);
        setTimeout(() => {
          window.removeEventListener("message", on);
          resolve(false);
        }, 400);
      });
    for (let i = 0; i < 25; i++) if (await ping()) return;
  });
}

/** UI login through the real form (waits for the handshake first). */
async function uiLogin(page, email) {
  await page.goto(`${PORTAL}/login`);
  await waitForContentScript(page);
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Mật khẩu/).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

/** Read chrome.storage.local through the popup page (extension APIs only). */
async function readExtStorage(ctx, extId) {
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  const storage = await p.evaluate(() => chrome.storage.local.get(null));
  await p.close();
  return storage;
}

/** Poll until the extension storage holds a refresh token (max ~20s). */
async function pollExtRefresh(ctx, extId) {
  for (let i = 0; i < 20; i++) {
    const s = await readExtStorage(ctx, extId);
    if (s.readhead_ext_refresh) return s.readhead_ext_refresh;
    await sleep(1000);
  }
  return null;
}

/** Rotate-and-write-back: keep the extension session consistent after the
 * probe consumed its refresh (rotation must never strand a stale token). */
async function writeBackRefresh(ctx, extId, newRefresh) {
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await p.evaluate((t) => chrome.storage.local.set({ readhead_ext_refresh: t }), newRefresh);
  await p.close();
}

/** The extension session is REAL iff its refresh token is accepted (200).
 * Consumes the rotation and writes the successor back into storage. */
async function verifyAndRotate(api, ctx, extId) {
  const token = (await readExtStorage(ctx, extId)).readhead_ext_refresh;
  if (!token) return 0;
  const use = await api.post(`${BE}/api/v1/auth/refresh`, { data: { refresh_token: token } });
  if (use.ok()) await writeBackRefresh(ctx, extId, (await use.json()).data.refresh_token);
  return use.status();
}

const browser = await chromium.launch({ headless: false, slowMo: 80 });
const api = (await browser.newContext()).request;
const stamp = Date.now().toString(36);

const accA = await makeAccount(api, "a"); // plain browser (C2)
const accB = await makeAccount(api, "b"); // extension flows (C1/C8/C9)
const accC = await makeAccount(api, "c"); // restart flow (C7)
const accD = await makeAccount(api, "d"); // logout independence (C6)

// C11 — capture every request + console line for the whole extension run.
const requestUrls = [];
const consoleTexts = [];

/* ---------------- C2 + C4: no extension ---------------- */
{
  const plain = await browser.newContext();
  const page = await plain.newPage();
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/^Email/).fill(accA.email);
  await page.getByLabel(/^Mật khẩu/).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
  const landed = page.url();
  check(
    !landed.includes("connect-extension") && !landed.includes("chrome-extension"),
    "C2 login WITHOUT extension lands normally (no forced connect UI)",
    landed.replace(PORTAL, ""),
  );
  await page.goto(`${PORTAL}/connect-extension`);
  const notInstalled = await page
    .locator("[data-rh-connect-not-installed]")
    .waitFor({ timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  const guidance = await page.getByText("Chưa phát hiện extension ReadHead.").count();
  check(
    notInstalled && guidance > 0,
    "C2 /connect-extension without extension → quiet install guidance",
  );
  const note = await page.getByText(/Token chỉ được chuyển trong phiên đăng nhập/).count();
  check(note > 0, "C4 transparency note (first-party transfer, never logged) visible");
  await plain.close();
}

/* ---------------- extension context ---------------- */
const userDataDir = mkdtempSync(join(tmpdir(), "opencode", "f07-ext-"));
const extCtx = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  slowMo: 80,
  args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
});
let sw = extCtx.serviceWorkers().find((w) => w.url().includes("service-worker-loader"));
if (!sw) sw = await extCtx.waitForEvent("serviceworker", { timeout: 15000 });
const EXT_ID = new URL(sw.url()).host;
console.log(`[probe] extension loaded — id ${EXT_ID}`);
extCtx.on("request", (r) => requestUrls.push(r.url()));

/* -------- C1 + C12: auto handoff after UI login (primary path) -------- */
{
  const page = await extCtx.newPage();
  page.on("console", (m) => consoleTexts.push(m.text()));
  await page.goto(`${PORTAL}/login`);
  await waitForContentScript(page);
  const t0 = Date.now();
  await page.getByLabel(/^Email/).fill(accB.email);
  await page.getByLabel(/^Mật khẩu/).fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  // The "sent" branch lands on "/" normally; the fallback branch lands on
  // the handoff page. Poll the extension storage CONCURRENTLY and measure
  // the working-session latency on that alone (URL checked afterwards).
  const extRefreshPromise = pollExtRefresh(extCtx, EXT_ID);
  const pathPromise = page
    .waitForURL(/chrome-extension:\/\/[^/]+\/src\/extension\/handoff\/index\.html#/, {
      timeout: 20000,
    })
    .then(() => "fallback-page")
    .catch(() => "primary-sendMessage");
  const extRefresh = await extRefreshPromise;
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const path = await pathPromise;
  if (path === "fallback-page") {
    await page.getByText("Đã kết nối ReadHead extension").waitFor({ timeout: 10000 });
    await page.waitForEvent("close", { timeout: 8000 }).catch(() => {});
  }
  check(
    Boolean(extRefresh),
    "C1 login → session handed off to the extension automatically",
    `path=${path}`,
  );
  const status = await verifyAndRotate(api, extCtx, EXT_ID);
  check(status === 200, "C1 extension session is REAL: refresh → 200", `status=${status}`);
  check(
    Number(elapsed) <= 5,
    "C12 working extension session within seconds of login (budget ~3s)",
    `${elapsed}s`,
  );
  await page.close();
}

/* -------- C4: /connect-extension authed — explicit button only -------- */
{
  const page = await extCtx.newPage();
  await page.goto(`${PORTAL}/connect-extension`);
  const readyCard = await page
    .locator("[data-rh-connect-ready]")
    .waitFor({ timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  await sleep(2500);
  const button = await page.locator("[data-rh-connect-button]").count();
  const stillHere = page.url().startsWith(PORTAL);
  check(
    readyCard && button === 1 && stillHere,
    "C4 authed + extension detected: page waits for the explicit button — NOTHING auto-connects on load",
  );
  const note = await page.getByText(/Token chỉ được chuyển trong phiên đăng nhập/).count();
  check(note > 0, "C4 transparency note also present with extension detected");
  await page.close();
}

/* -------- C3 + C11: explicit fallback tab self-processes + closes -------- */
{
  const login = await api.post(`${BE}/api/v1/auth/login`, {
    data: { email: accB.email, password: PASSWORD },
  });
  const tok = (await login.json()).data;
  const frag = new URLSearchParams({
    access: tok.access_token,
    refresh: tok.refresh_token,
    expires_in: "3600",
  }).toString();
  const page = await extCtx.newPage();
  page.on("console", (m) => consoleTexts.push(m.text()));
  const nav = page
    .goto(`chrome-extension://${EXT_ID}/src/extension/handoff/index.html#${frag}`)
    .catch(() => null);
  await page.getByText("Đã kết nối ReadHead extension").waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForEvent("close", { timeout: 8000 }).catch(() => {});
  await nav;
  check(page.isClosed(), "C3 fallback tab self-processes then auto-closes");

  const leaked = requestUrls.filter((u) => u.includes(tok.access_token) || u.includes(tok.refresh_token));
  check(leaked.length === 0, "C11 fragment token values appear in NO network request URL");
  const consoleLeak = consoleTexts.filter(
    (t) => t.includes(tok.access_token) || t.includes(tok.refresh_token),
  );
  check(consoleLeak.length === 0, "C11 token values never reach the console");
}

/* -------- C8: connect twice → single session -------- */
{
  const page = await extCtx.newPage();
  await uiLogin(page, accB.email);
  const refreshed = await pollExtRefresh(extCtx, EXT_ID);
  check(Boolean(refreshed), "C8 second login hands off again");
  await sleep(1500);
  const storage = await readExtStorage(extCtx, EXT_ID);
  const refreshKeys = Object.keys(storage).filter((k) => k.includes("refresh"));
  check(
    refreshKeys.length === 1 && Boolean(storage.readhead_ext_refresh),
    "C8 second connect replaces — exactly ONE refresh key, no duplication",
    refreshKeys.join(","),
  );
  const status = await verifyAndRotate(api, extCtx, EXT_ID);
  check(status === 200, "C8 session still valid after the second connect", `status=${status}`);
  await page.close();
}

/* -------- C9: two tabs login simultaneously -------- */
{
  const p1 = await extCtx.newPage();
  const p2 = await extCtx.newPage();
  await uiLogin(p1, accB.email);
  await uiLogin(p2, accB.email);
  await sleep(6000); // both deliveries settle
  const storage = await readExtStorage(extCtx, EXT_ID);
  const keys = Object.keys(storage).filter((k) => k.includes("refresh"));
  const status = await verifyAndRotate(api, extCtx, EXT_ID);
  check(
    keys.length === 1 && status === 200,
    "C9 two simultaneous logins converge — one session, still valid",
    `keys=${keys.length} refresh=${status}`,
  );
  await Promise.all([p1, p2].map((pg) => pg.close().catch(() => {})));
}

/* -------- C6: web logout vs extension session (clean account) -------- */
{
  // Fresh account + EMPTY extension storage cannot lie: the moment the
  // storage gains a refresh token, that token IS this login's session —
  // the same token pair the portal holds (shared session lineage).
  const page = await extCtx.newPage();
  const p = await extCtx.newPage();
  await p.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
  await p.evaluate(() => chrome.storage.local.remove("readhead_ext_refresh"));
  await p.close();
  await uiLogin(page, accD.email);
  const extRefresh = await pollExtRefresh(extCtx, EXT_ID);
  check(Boolean(extRefresh), "C6 setup: handoff delivered this login's token pair");

  // Sanity: the extension session is valid before logout.
  const pre = await api.post(`${BE}/api/v1/auth/refresh`, {
    data: { refresh_token: extRefresh },
  });
  check(pre.status() === 200, "C6 precondition: extension session valid BEFORE web logout");
  // Consume the rotation honestly (write the successor back, as the
  // extension's own lifecycle would) so the logout test is not confounded
  // by grace-replay of a stale token.
  let current = extRefresh;
  if (pre.ok()) {
    current = (await pre.json()).data.refresh_token;
    const p2 = await extCtx.newPage();
    await p2.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
    await p2.evaluate((t) => chrome.storage.local.set({ readhead_ext_refresh: t }), current);
    await p2.close();
  }

  // The exact flow tokenStore.logout performs: rotate via silent refresh,
  // then POST /auth/logout with the Bearer access token + current refresh.
  const out = await page.evaluate(async () => {
    const refresh = localStorage.getItem("readhead_web_refresh");
    if (!refresh) return { step: "boot", status: 0 };
    const be = "http://localhost:8000/api/v1";
    const r = await fetch(`${be}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!r.ok) return { step: "refresh", status: r.status };
    const pair = (await r.json()).data;
    localStorage.setItem("readhead_web_refresh", pair.refresh_token);
    const out = await fetch(`${be}/auth/logout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pair.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: pair.refresh_token }),
    });
    localStorage.removeItem("readhead_web_refresh");
    return { step: "logout", status: out.status };
  });
  check(
    out.step === "logout" && [200, 204].includes(out.status),
    "C6 web logout executed on the real BE (refresh → rotate → logout)",
    JSON.stringify(out),
  );

  const post = await api.post(`${BE}/api/v1/auth/refresh`, {
    data: { refresh_token: current },
  });
  check(
    post.status() === 200,
    "C6 extension session SURVIVES web logout (checklist expectation)",
    `refresh-after-logout=${post.status()}`,
  );
  if (post.ok()) {
    const rotated = (await post.json()).data.refresh_token;
    const p3 = await extCtx.newPage();
    await p3.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
    await p3.evaluate((t) => chrome.storage.local.set({ readhead_ext_refresh: t }), rotated);
    await p3.close();
  }
  await page.close();
}

/* -------- C5: foreign origin has no bridge -------- */
{
  const page = await extCtx.newPage();
  await page.goto("https://example.com").catch(() => {});
  const bridge = await page.evaluate(() => typeof window.chrome?.runtime?.sendMessage);
  check(
    bridge !== "function",
    "C5 foreign origin: no chrome.runtime.sendMessage bridge (Chrome enforces externally_connectable; worker ignores foreign senders per unit tests)",
    `typeof=${String(bridge)}`,
  );
  await page.close();
}

/* -------- C7: restart (same profile) → session survives + reconnect -------- */
await extCtx.close();
{
  const ctx2 = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    slowMo: 80,
    args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
  });
  let sw2 = ctx2.serviceWorkers().find((w) => w.url().includes("service-worker-loader"));
  if (!sw2) sw2 = await ctx2.waitForEvent("serviceworker", { timeout: 15000 });
  const id2 = new URL(sw2.url()).host;
  const storage = await readExtStorage(ctx2, id2);
  check(
    Boolean(storage.readhead_ext_refresh),
    "C7 after extension restart, persisted session survives (profile storage)",
  );
  const page = await ctx2.newPage();
  page.on("console", (m) => consoleTexts.push(m.text()));
  await uiLogin(page, accC.email);
  const handed = await pollExtRefresh(ctx2, id2);
  const status = await verifyAndRotate(api, ctx2, id2);
  check(
    Boolean(handed) && status === 200,
    "C7 reconnect after restart works — fresh handoff verified",
    `refresh=${status}`,
  );
  await page.close();
  await ctx2.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

/* ---------------- cleanup ---------------- */
await deleteAccount(api, accA.email, PASSWORD);
await deleteAccount(api, accB.email, PASSWORD);
await deleteAccount(api, accC.email, PASSWORD);
await deleteAccount(api, accD.email, PASSWORD);
await browser.close();
console.log(`[probe] F07 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
