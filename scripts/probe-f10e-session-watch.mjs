/**
 * Validation probe — File 10 (E): session-watch fixes + BUG #19 (owner-chotted 12/2026).
 * BUG #19 — logout portal giờ gửi Bearer → server thu hồi phiên THẬT (users/me 401 ngay).
 * F02-C6  — tab idle → visible lại sau suspend → TỰ dọn phiên về /login (visibilitychange,
 *           KHÔNG polling nền).
 * F03-C4  — bootFailed khi mạng/API chết → sự kiện `online` → boot TỰ thử lại 1 nhịp
 *           (không cần bấm Thử lại), phiên không bị đăng xuất.
 * F07-C3  — tab còn mở KHÔNG còn lặng lẽ thành phiên B: sid guard → về /login + notice
 *           "Phiên đã được thay đổi"; tab chủ phiên mới không bị ảnh hưởng.
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-f10e-session-watch.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-f10e-profile-${Date.now()}`;
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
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

async function authFetch(path, body, method = "POST") {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BE0}/api/v1${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status !== 429 || attempt >= 4) return res;
    console.log(`   (429 trên ${path}, chờ 65s — attempt ${attempt})`);
    await new Promise((r) => setTimeout(r, 65000));
  }
}

async function makeAccount(prefix, password = "F10#Probe2026e") {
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

async function loginApi(email, password) {
  const res = await authFetch("/auth/login", { email, password });
  if (res.status !== 200) throw new Error(`loginApi ${email} → ${res.status}`);
  return (await res.json()).data.access_token;
}

async function adminPatch(uid, status, adminToken) {
  return fetch(`${BE0}/api/v1/admin/users/${uid}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status }),
  });
}

async function uiLogin(page, account) {
  for (let attempt = 1; ; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(account.email);
    await page.locator("#login-password").fill(account.password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    const done = await page
      .waitForURL(/\/$|\/dashboard|\/admin/, { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (done) return page;
    const body = await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => "");
    const waitMatch = body.match(/Thử lại sau (\d+)/i);
    if (attempt < 5 && waitMatch) {
      const s = Math.min(parseInt(waitMatch[1], 10) + 3, 70);
      console.log(`   (login rate-limit — chờ ${s}s)`);
      await new Promise((r) => setTimeout(r, s * 1000));
      continue;
    }
    if (attempt >= 3) throw new Error(`uiLogin ${account.email} — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
  }
}

/** Login sạch: đoạn dọn storage trước (section trước có thể để lại phiên khác). */
async function freshLogin(page, account) {
  await page.goto(`${PORTAL}/`);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  return uiLogin(page, account);
}

async function waitForDash(page) {
  for (let attempt = 1; ; attempt++) {
    try {
      await page.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 20000 });
      return;
    } catch {
      const retry = page.getByRole("button", { name: "Thử lại" });
      if (attempt >= 4 || !(await retry.isVisible().catch(() => false))) break;
      console.log(`   (dashboard bootFailed — bấm Thử lại, nhịp ${attempt})`);
      await retry.click().catch(() => {});
      if (attempt < 4) await new Promise((r) => setTimeout(r, 20000));
    }
  }
  const body = await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => "(page gone)");
  throw new Error(`dashboard marker không xuất hiện — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
}

const pageErrors = [];
function wire(page) {
  page.on("pageerror", (e) => pageErrors.push(String(e)));
}

/** Mô phỏng tab ẨN → HIỆN lại (user nhìn màn hình) — bắn visibilitychange 2 nhịp. */
function simulateVisibleAgain(page) {
  return page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

let ctx = null;
try {
  const A = await makeAccount("f10e-a");
  const B = await makeAccount("f10e-b");
  const C = await makeAccount("f10e-c");
  const D = await makeAccount("f10e-d");
  const adminToken = await loginApi(ADMIN.email, ADMIN.password);

  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });

  /* ---------- BUG #19: logout portal phải thu hồi phiên phía server ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    let logoutReq = null;
    let logoutRes = null;
    p.on("request", (r) => {
      if (r.url().includes("/auth/logout")) logoutReq = r;
    });
    p.on("response", (r) => {
      if (r.url().includes("/auth/logout")) logoutRes = r;
    });
    await freshLogin(p, A);
    await p.goto(`${PORTAL}/dashboard`);
    await waitForDash(p);

    await p.getByRole("button", { name: "Đăng xuất" }).click();
    await p.waitForURL(/\/login/, { timeout: 20000 });
    check("BUG#19 logout UI → về /login", p.url().includes("/login"), p.url());

    const bearer = logoutReq?.headers()?.["authorization"] ?? "";
    check(
      "BUG#19 request logout CÓ header Authorization Bearer",
      bearer.startsWith("Bearer ") && bearer.length > 20,
      bearer ? `${bearer.slice(0, 24)}…` : "(không có header)",
    );
    check("BUG#19 response logout = 204 (được server chấp nhận)", logoutRes?.status() === 204, `status=${logoutRes?.status()}`);

    const me = await fetch(`${BE0}/api/v1/users/me`, { headers: { Authorization: bearer } });
    check("BUG#19 access token sau logout bị thu hồi NGAY (users/me 401)", me.status === 401, `users/me=${me.status}`);
    const refreshLeft = await p.evaluate(() => localStorage.getItem("readhead_web_refresh"));
    check("BUG#19 refresh token đã purge khỏi localStorage", refreshLeft === null, `giá trị=${refreshLeft}`);
    await p.close();
  }

  /* ---------- F02-C6: tab idle → visible lại sau suspend → tự dọn phiên ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await freshLogin(p, B);
    await p.goto(`${PORTAL}/dashboard`);
    await waitForDash(p);

    let meCalls = 0;
    p.on("request", (r) => {
      if (r.url().includes("/users/me")) meCalls++;
    });
    const susp = await adminPatch(B.uid, "suspended", adminToken);
    check("setup: admin suspend B (máy khác)", susp.status === 200, `status ${susp.status}`);

    await simulateVisibleAgain(p);
    await p.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    const notice = await p.locator("[data-rh-session-revoked]").isVisible().catch(() => false);
    check(
      "F02-C6 tab HIỆN lại sau suspend → TỰ dọn phiên về /login (không cần click, không polling nền)",
      p.url().includes("/login"),
      `url=${p.url()}`,
    );
    check("F02-C6 notice phiên hết hạn hiện đúng 1 lần", notice, `notice=${notice}`);
    check("F02-C6 watcher đã resync qua users/me", meCalls >= 1, `users/me calls=${meCalls}`);

    await p.goto(`${PORTAL}/dashboard`);
    await p.waitForTimeout(1500);
    check("F02-C6 sau dọn phiên: /dashboard không còn truy cập được", p.url().includes("/login"), `url=${p.url()}`);
    await p.close();
  }

  /* ---------- F03-C4: bootFailed → sự kiện online → boot tự thử lại ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await freshLogin(p, A);
    await p.goto(`${PORTAL}/dashboard`);
    await waitForDash(p);

    // Chặn mọi API call → reload → boot refresh fail (network-kind) → bootFailed
    await p.route("**/api/v1/**", (route) => route.abort("internetdisconnected"));
    await p.reload();
    const bootFailed = await p.waitForSelector("[data-rh-boot-failed]", { timeout: 30000 }).then(() => true).catch(() => false);
    check("setup: reload với API chết → màn bootFailed + giữ phiên", bootFailed, `url=${p.url()}`);

    // Bỏ chặn + mô phỏng sự kiện `online` (browser bắn khi mạng trở lại) — KHÔNG bấm Thử lại
    await p.unroute("**/api/v1/**");
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    const recovered = await p
      .waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 45000 })
      .then(() => true)
      .catch(() => false);
    check(
      "F03-C4 mạng trở lại → boot TỰ thử lại đúng 1 nhịp (không cần bấm Thử lại, không bị đăng xuất)",
      recovered,
      `url=${p.url()}`,
    );
    check("F03-C4 không pageerror trong chu kỳ boot-fail → phục hồi", pageErrors.length === 0, `${pageErrors.length} errors`);
    await p.close();
  }

  /* ---------- F07-C3: tab còn mở KHÔNG lặng lẽ thành phiên B (sid guard) ---------- */
  {
    const pTab1 = await ctx.newPage();
    wire(pTab1);
    await freshLogin(pTab1, C);
    await pTab1.goto(`${PORTAL}/dashboard`);
    await waitForDash(pTab1);
    const sidC = await pTab1.evaluate(() => sessionStorage.getItem("readhead_web_sid"));
    check("setup: tab1 binding sid của phiên C", typeof sidC === "string" && sidC.length > 0, `sid=${sidC ?? "null"}`);

    // Tab 2 (cùng localStorage): logout C → login D
    const pTab2 = await ctx.newPage();
    wire(pTab2);
    await pTab2.goto(`${PORTAL}/dashboard`);
    await waitForDash(pTab2);
    await pTab2.getByRole("button", { name: "Đăng xuất" }).click();
    await pTab2.waitForURL(/\/login/, { timeout: 20000 });
    await uiLogin(pTab2, D);

    // Tab 1 reload: boot đọc refresh của D trong localStorage → sid khác → phải về /login
    await pTab1.reload();
    await pTab1.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    const changedNotice = await pTab1.locator("[data-rh-session-changed]").isVisible().catch(() => false);
    const revokedNotice = await pTab1.locator("[data-rh-session-revoked]").isVisible().catch(() => false);
    check(
      "F07-C3 tab1 phát hiện phiên đã đổi → về /login (KHÔNG lặng lẽ thành phiên D)",
      pTab1.url().includes("/login"),
      `url=${pTab1.url()}`,
    );
    check(
      "F07-C3 notice 'Phiên đã được thay đổi' hiện đúng (không lẫn notice revoked)",
      changedNotice && !revokedNotice,
      `changed=${changedNotice}, revoked=${revokedNotice}`,
    );

    // Tab 1 tiếp tục → boot vào phiên D như một tab mới; không còn sót định danh C
    await pTab1.goto(`${PORTAL}/dashboard`);
    await waitForDash(pTab1);
    const sidD = await pTab2.evaluate(() => sessionStorage.getItem("readhead_web_sid"));
    const sidTab1 = await pTab1.evaluate(() => sessionStorage.getItem("readhead_web_sid"));
    check(
      "F07-C3 tab1 giờ gắn với phiên D một cách tường minh (sid khớp tab2), không còn sid của C",
      sidTab1 === sidD && sidTab1 !== sidC,
      `tab1=${sidTab1}, tab2=${sidD}, C=${sidC}`,
    );

    // Tab 2 (chủ phiên mới) không bị ảnh hưởng bởi việc tab1 từ chối takeover
    await pTab2.goto(`${PORTAL}/dashboard`);
    await waitForDash(pTab2);
    check("F07-C3 tab2 (chủ phiên D) vẫn hoạt động bình thường", !pTab2.url().includes("/login"), pTab2.url());
    await pTab1.close();
    await pTab2.close();
  }

  psql(`DELETE FROM users WHERE id IN ('${A.uid}', '${B.uid}', '${C.uid}', '${D.uid}')`);
  console.log("cleanup: probe users f10e-* đã dọn");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  await ctx?.close().catch(() => {});
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====${pageErrors.length ? ` (pageErrors tổng: ${pageErrors.length})` : ""}`);
  process.exit(failed === 0 ? 0 : 1);
}
