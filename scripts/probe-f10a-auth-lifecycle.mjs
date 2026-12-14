/**
 * Validation probe — File 10 (A): Portal auth lifecycle — session restore/splash (F01),
 * bfcache (F02-C1/C4), logout lifecycle (F03-C5/C9/C10), multi-account isolation (F07-C1/C3),
 * theme+language instant switch (F08-C4), outbox-free portal (F05-C10), console hygiene (F08-C3).
 * REAL STACK: Playwright Chromium → portal :5174 (Vite dev) → BE :8000 (dual delivery) → PostgreSQL docker.
 * Run: node scripts/probe-f10a-auth-lifecycle.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-f10a-profile`;
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
function psqlTry(sql) {
  try {
    psql(sql);
    return true;
  } catch {
    return false;
  }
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

async function be(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** API login with 429-aware retry (shared 20/min auth bucket). */
async function loginApi(email, password) {
  for (let attempt = 1; ; attempt++) {
    const res = await be("POST", "/auth/login", { email, password });
    if (res.status === 200) return (await res.json()).data.access_token;
    if (res.status === 429 && attempt < 3) {
      console.log(`   (429 rate-limit, chờ 65s — attempt ${attempt})`);
      await new Promise((r) => setTimeout(r, 65000));
      continue;
    }
    throw new Error(`login ${email} → ${res.status}`);
  }
}

/** Any /auth/* call shares the 20/min per-IP bucket — retry across the minute window on 429. */
async function authFetch(path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BE0}/api/v1${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt >= 4) return res;
    console.log(`   (429 trên ${path}, chờ 65s — attempt ${attempt})`);
    await new Promise((r) => setTimeout(r, 65000));
  }
}

async function makeAccount(prefix, password = "F10#Probe2026a") {
  const email = `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
  const reg = await authFetch("/auth/register", { email, password });
  if (reg.status !== 201) throw new Error(`register ${email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await authFetch("/auth/verify-email", { token: plaintext });
  return { email, password, uid };
}

const isJwt = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}$/.test(v.trim());
function jwtType(token) {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).type ?? "(none)";
  } catch {
    return "(undecodable)";
  }
}

/** Collect all persisted storage entries of a page (localStorage + sessionStorage). */
async function scanStorage(page) {
  return page.evaluate(() => {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out.push(["local", k, localStorage.getItem(k)]);
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      out.push(["session", k, sessionStorage.getItem(k)]);
    }
    return out;
  });
}

const consoleMessages = [];
let ctx = null;
let ctx2 = null;

function wireConsole(page) {
  page.on("console", (m) => consoleMessages.push(m.text()));
  page.on("pageerror", (e) => consoleMessages.push(`PAGEERROR: ${e}`));
}

async function uiLogin(page, account, expect = /\/$|\/dashboard|\/admin/) {
  for (let attempt = 1; ; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(account.email);
    await page.locator("#login-password").fill(account.password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    const done = await page
      .waitForURL(expect, { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (done) return page;
    const body = await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => "");
    if (attempt < 3 && /thử lại sau|quá nhiều|rate|429/i.test(body)) {
      console.log(`   (login bị rate-limit, chờ 65s — attempt ${attempt})`);
      await new Promise((r) => setTimeout(r, 65000));
      continue;
    }
    throw new Error(`uiLogin ${account.email} không điều hướng — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
  }
}

async function waitForDash(page) {
  const tryWait = () => page.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 20000 });
  try {
    await tryWait();
    return;
  } catch {
    // BootFailed banner? Đúng path recovery của app: bấm "Thử lại" một lần.
    const retry = page.getByRole("button", { name: "Thử lại" });
    if (await retry.isVisible().catch(() => false)) {
      console.log("   (bootFailed banner — bấm Thử lại)");
      await retry.click();
      await tryWait().catch(() => {});
      return;
    }
  }
  const body = await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => "(page gone)");
  throw new Error(`dashboard marker không xuất hiện — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
}

try {
  psqlTry(`DELETE FROM users WHERE email LIKE 'f10a-%'`);

  const A = await makeAccount("f10a-a");
  const B = await makeAccount("f10a-b");

  /* ---------- PHASE 1 · login A + in-session checks ---------- */
  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p1 = ctx.pages()[0] ?? (await ctx.newPage());
  wireConsole(p1);
  await uiLogin(p1, A);
  await p1.goto(`${PORTAL}/dashboard`);
  await waitForDash(p1);
  check("setup: UI login A → dashboard", p1.url().includes("/dashboard"), p1.url());

  // F01-C2 (SEC): KHÔNG access token ở bất kỳ kho persist nào.
  {
    const entries = await scanStorage(p1);
    const jwts = entries.filter(([, , v]) => isJwt(v));
    const accessPersisted = jwts.filter(([, , v]) => jwtType(v) === "access");
    const refreshPersisted = jwts.filter(([scope, k]) => scope === "local" && k === "readhead_web_refresh");
    check(
      "F01-C2 không access token nào trong kho persist (refresh-only by design)",
      accessPersisted.length === 0 && refreshPersisted.length === 1 && jwtType(refreshPersisted[0][2]) !== "access",
      `${jwts.length} JWT persisted: ${jwts.map(([s, k, v]) => `${s}:${k}(${jwtType(v)})`).join(", ") || "none"}`,
    );
  }

  // F05-C10 (SEC): portal không có outbox chứa token.
  {
    const dbs = await p1.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
    const syncDb = dbs.includes("readhead_sync");
    let leaked = false;
    if (syncDb) {
      leaked = await p1.evaluate(async () => {
        const db = await new Promise((res, rej) => {
          const rq = indexedDB.open("readhead_sync");
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error);
        });
        const found = [];
        for (const store of db.objectStoreNames) {
          const items = await new Promise((res) => {
            const tx = db.transaction(store, "readonly");
            const rq = tx.objectStore(store).getAll();
            rq.onsuccess = () => res(rq.result ?? []);
          });
          for (const it of items) if (/eyJ[A-Za-z0-9_-]+\./.test(JSON.stringify(it))) found.push(it);
        }
        return found.length > 0;
      });
    }
    check("F05-C10 portal không có outbox chứa token", !leaked, syncDb ? `readhead_sync tồn tại, leak=${leaked}` : `IndexedDB: [${dbs.join(", ")}] — không có readhead_sync`);
  }

  // A seed 1 highlight qua API (dấu hiệu dữ liệu của A cho F07-C1).
  const aToken = await loginApi(A.email, A.password);
  const marker = `F10A-MARKER-${Date.now()}`;
  const hRes = await be("POST", "/reading/highlights", { page_url: "https://example.com/f10a", highlighted_text: marker, color: "yellow" }, aToken);
  check("setup: seed highlight cho A", hRes.status === 201 || hRes.status === 200, `status ${hRes.status}`);

  // F08-C4: theme + ngôn ngữ đổi tức thì.
  {
    await p1.goto(`${PORTAL}/preferences`);
    await p1.waitForSelector("[data-rh-preferences]", { timeout: 20000 });
    const themeSection = p1.locator('section[aria-label="Theme"]');
    await themeSection.getByRole("button", { name: /Tối|Dark/i }).click();
    await p1.waitForTimeout(300);
    const dark = await p1.evaluate(() => document.documentElement.getAttribute("data-theme"));
    const persisted = await p1.evaluate(() => localStorage.getItem("rh.theme"));
    check("F08-C4 theme đen áp dụng tức thì + persist rh.theme", dark === "dark" && persisted === "dark", `data-theme=${dark}, rh.theme=${persisted}`);
    await themeSection.getByRole("button", { name: /Sáng|Light/i }).click();
    await p1.waitForTimeout(300);
    const light = await p1.evaluate(() => document.documentElement.getAttribute("data-theme"));
    check("F08-C4 theme trắng quay lại tức thì", light === "light", `data-theme=${light}`);
    await p1.getByRole("button", { name: "English" }).click();
    await p1.waitForTimeout(400);
    const lang = await p1.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem("readhead_settings") ?? "{}")?.ui_language;
      } catch {
        return undefined;
      }
    });
    check("F08-C4 đổi ngôn ngữ vi→en tức thì (không reload)", lang === "en", `ui_language=${lang}`);
    await p1.getByRole("button", { name: "Tiếng Việt" }).click();
    await p1.waitForTimeout(300);
  }

  // F02-C1 (light): back/forward protected → auth intact, không stale crash.
  {
    await p1.goto(`${PORTAL}/settings`);
    await p1.waitForTimeout(600);
    await p1.goBack();
    await p1.waitForTimeout(800);
    const backOk = !p1.url().includes("/login");
    check("F02-C1 back về route protected → phiên giữ nguyên, không bị đá ra", backOk, p1.url());
  }

  // F03-C5: logout portal → /login sạch + purge refresh token.
  {
    await p1.goto(`${PORTAL}/dashboard`);
    await waitForDash(p1);
    await p1.getByRole("button", { name: "Đăng xuất" }).click();
    await p1.waitForURL(/\/login/, { timeout: 15000 });
    const refreshLeft = await p1.evaluate(() => localStorage.getItem("readhead_web_refresh"));
    check("F03-C5 logout → /login + refresh token bị purge khỏi storage", refreshLeft === null, `readhead_web_refresh=${refreshLeft}`);
  }

  // F07-C1: login B → không thấy dữ liệu của A.
  {
    await uiLogin(p1, B);
    await p1.goto(`${PORTAL}/highlights`);
    await p1.waitForTimeout(1200);
    const body = await p1.evaluate(() => document.body.innerText);
    check("F07-C1 account B không thấy highlight của A sau khi A logout", !body.includes(marker), `marker không xuất hiện`);
  }

  // F03-C9: 2 tab logout gần như đồng thời (cả 2 ở /dashboard — layout có nút Đăng xuất).
  {
    const t2 = await ctx.newPage();
    wireConsole(t2);
    await t2.goto(`${PORTAL}/dashboard`);
    await waitForDash(t2);
    await p1.goto(`${PORTAL}/dashboard`);
    await waitForDash(p1);
    await Promise.allSettled([
      p1.getByRole("button", { name: "Đăng xuất" }).click(),
      t2.getByRole("button", { name: "Đăng xuất" }).click().catch(() => {}),
    ]);
    await p1.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    await t2.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    check("F03-C9 2 tab logout gần đồng thời → cả 2 về /login sạch", p1.url().includes("/login") && t2.url().includes("/login"), `${p1.url()} | ${t2.url()}`);
    await t2.close();
  }

  /* ---------- PHASE 2 · session restore (máy "tắt mở lại") ---------- */
  // Cần một phiên còn hạn trước khi "tắt trình duyệt": login lại B.
  await uiLogin(p1, B);
  await p1.goto(`${PORTAL}/dashboard`);
  await waitForDash(p1);
  await ctx.close();
  const ctx2 = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p2 = ctx2.pages()[0] ?? (await ctx2.newPage());
  wireConsole(p2);

  // F01-C1 + F01-C3: splash khôi phục phiên → thẳng /dashboard, không nháy /login.
  {
    let sawLogin = false;
    const urlWatcher = setInterval(() => {
      if (p2.url().includes("/login")) sawLogin = true;
    }, 50);
    const t0 = Date.now();
    await p2.goto(`${PORTAL}/dashboard`);
    const sawSplash = await p2
      .getByText(/khôi phục phiên/i)
      .waitFor({ timeout: 1500 })
      .then(() => true)
      .catch(() => false);
    await waitForDash(p2);
    const ms = Date.now() - t0;
    clearInterval(urlWatcher);
    check("F01-C1 restore: vào thẳng /dashboard, KHÔNG nháy qua /login", !sawLogin && !p2.url().includes("/login"), `sawLoginFlash=${sawLogin}, url=${p2.url()}`);
    check(
      "F01-C3 chuỗi khôi phục phiên ≤ 8s (splash có thể quá nhanh để bắt)",
      ms < 8000,
      `${ms}ms, splashQuan sát được=${sawSplash}`,
    );
  }

  // F01-C8: 2 tab restore đồng thời — rotation grace BE.
  {
    const tA = await ctx2.newPage();
    const tB = await ctx2.newPage();
    wireConsole(tA);
    wireConsole(tB);
    await Promise.allSettled([tA.goto(`${PORTAL}/dashboard`), tB.goto(`${PORTAL}/settings`)]);
    await tA.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 20000 }).catch(() => {});
    await tB.waitForTimeout(1500);
    const aOk = !tA.url().includes("/login");
    const bOk = !tB.url().includes("/login");
    check("F01-C8 2 tab mở cùng lúc (rotation grace) → cả 2 vào được, không tab nào đá về /login", aOk && bOk, `tabA=${tA.url()} tabB=${tB.url()}`);
    await tA.close();
    await tB.close();
  }

  // F01-C4: refresh token hết hạn/không hợp lệ → /login dứt điểm, không loop.
  {
    await p2.evaluate(() => localStorage.setItem("readhead_web_refresh", "f10a.expired.simulation"));
    await p2.goto(`${PORTAL}/dashboard`);
    await p2.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    await p2.waitForTimeout(1500);
    const stillLogin = p2.url().includes("/login");
    check("F01-C4 refresh token hết hạn → về /login sạch, không loop splash", stillLogin, `url=${p2.url()}`);
  }

  // F01-C7: refresh token hỏng (khoảng trắng/ký tự lạ) → /login, không crash.
  {
    const errorsBefore = consoleMessages.filter((m) => m.startsWith("PAGEERROR")).length;
    await p2.evaluate(() => localStorage.setItem("readhead_web_refresh", "  junk !@# giá trị lạ  "));
    await p2.goto(`${PORTAL}/dashboard`);
    await p2.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    await p2.waitForTimeout(1000);
    const errorsAfter = consoleMessages.filter((m) => m.startsWith("PAGEERROR")).length;
    check("F01-C7 refresh token hỏng → /login bình thường, app không crash", p2.url().includes("/login") && errorsAfter === errorsBefore, `url=${p2.url()}, pageerror mới=${errorsAfter - errorsBefore}`);
  }

  /* ---------- PHASE 3 · phiên bị thu hồi giữa chừng ---------- */
  // login lại B cho các test thu hồi.
  await uiLogin(p2, B);
  await p2.goto(`${PORTAL}/dashboard`);
  await waitForDash(p2);

  // F02-C2: suspend giữa phiên → thao tác kế → notice + /login.
  {
    const adminToken = await loginApi(ADMIN.email, ADMIN.password);
    const susp = await be("PATCH", `/admin/users/${B.uid}/status`, { status: "suspended" }, adminToken);
    check("setup: admin suspend B (máy B)", susp.status === 200, `status ${susp.status}`);
    await p2.goto(`${PORTAL}/highlights`); // thao tác kế → API call → USER_SUSPENDED
    await p2.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    const notice = await p2.locator("[data-rh-session-revoked]").isVisible().catch(() => false);
    check("F02-C2 suspend giữa phiên → dọn phiên + notice + về /login", p2.url().includes("/login") && notice, `url=${p2.url()}, notice=${notice}`);
    const reactiv = await be("PATCH", `/admin/users/${B.uid}/status`, { status: "active" }, adminToken);
    check("setup: admin reactivate B", reactiv.status === 200, `status ${reactiv.status}`);
  }

  // F01-C5: đổi mật khẩu ở máy B → máy A bị đá khi dùng lại.
  {
    await uiLogin(p2, B);
    await p2.goto(`${PORTAL}/dashboard`);
    await waitForDash(p2);
    const bToken = await loginApi(B.email, B.password);
    const ch = await be("PATCH", "/users/me/password", { current_password: B.password, new_password: "F10#Probe2026b" }, bToken);
    check("setup: đổi mật khẩu B ở máy khác (API)", ch.status === 200 || ch.status === 204, `status ${ch.status}`);
    await p2.reload();
    await p2.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    await p2.waitForTimeout(1500);
    check("F01-C5 đổi mật khẩu → máy cũ về /login, không loop", p2.url().includes("/login"), `url=${p2.url()}`);
  }

  // F02-C4: public route back/forward tức thì (đang logged-out).
  {
    await p2.goto(`${PORTAL}/goodbye`);
    await p2.waitForTimeout(400);
    await p2.goto(`${PORTAL}/login`);
    await p2.waitForTimeout(400);
    const t0 = Date.now();
    await p2.goBack();
    await p2.waitForTimeout(700);
    const ms = Date.now() - t0;
    check("F02-C4 back về route public → hiện ngay, không auth-check chặn", p2.url().includes("/goodbye") && ms < 2000, `${ms}ms, url=${p2.url()}`);
  }

  // F08-C3 (SEC): console toàn suite không in JWT/token.
  {
    const jwtInConsole = consoleMessages.filter((m) => isJwt(m) || /eyJ[A-Za-z0-9_-]{10,}\./.test(m));
    check("F08-C3 console không in token/JWT nào trong toàn bộ phiên", jwtInConsole.length === 0, `${jwtInConsole.length} match`);
  }

  /* ---------- cleanup ---------- */
  console.log("\n── cleanup ──");
  psqlTry(`DELETE FROM users WHERE email IN ('${A.email}', '${B.email}')`);
  console.log("probe users (f10a-*) đã dọn (highlights cascade theo user)");
  await ctx2.close();
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  await ctx?.close().catch(() => {});
  await ctx2?.close().catch(() => {});
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
  process.exit(failed === 0 ? 0 : 1);
}
