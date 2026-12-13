/**
 * Validation probe — File 10 (D): admin suspension, idle suspend, unmapped error, banner i18n, throttle.
 * F02-C3  — admin bị suspend giữa phiên (máy khác) → thao tác trong /admin → notice + về /login + trạng thái admin dọn sạch.
 * F02-C6  — tab portal mở YÊN, account bị suspend → KHÔNG polling nền (owner chốt
 *           12/2026); tab HIỆN lại (visibilitychange) → TỰ dọn phiên, không cần click.
 * F08-C2  — API trả lỗi chưa map (500 QA_WEIRD_CODE) → ErrorBanner chung, không crash, không retry vô hạn, phục hồi được.
 * F08-C7  — banner session-revoked đang hiện → bấm EN/VI trên /login → banner đổi ngôn ngữ TỨC THÌ.
 * F01-C9  — throttle mạng (Slow-3G-like) → splash + skeleton → nội dung, không crash.
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-f10d-states-i18n.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-f10d-profile-${Date.now()}`;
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

async function makeAccount(prefix, password = "F10#Probe2026d") {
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

const pageErrors = [];
function wire(page) {
  page.on("pageerror", (e) => pageErrors.push(String(e)));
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

let ctx = null;
try {
  const A = await makeAccount("f10d-a");
  const B = await makeAccount("f10d-b");
  const C = await makeAccount("f10d-c");
  psql(`UPDATE users SET role='admin' WHERE id='${C.uid}'`);
  const adminToken = await loginApi(ADMIN.email, ADMIN.password);

  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });

  /* ---------- F08-C7: banner session-revoked đổi ngôn ngữ tức thì trên /login ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await uiLogin(p, A);
    await p.goto(`${PORTAL}/login`);
    await p.evaluate(() => sessionStorage.setItem("readhead_web_session_revoked", "1"));
    await p.goto(`${PORTAL}/login`);
    await p.waitForSelector("[data-rh-session-revoked]", { timeout: 15000 });
    const viText = await p.evaluate(() => document.querySelector("[data-rh-session-revoked]")?.textContent ?? "");
    check("F08-C7 banner phiên hết hiệu lực hiện tiếng Việt mặc định", /Phiên đăng nhập đã hết hiệu lực/i.test(viText), `"${viText.slice(0, 60)}"`);

    await p.getByRole("button", { name: "EN", exact: true }).click();
    await p.waitForTimeout(400);
    const enText = await p.evaluate(() => document.querySelector("[data-rh-session-revoked]")?.textContent ?? "");
    check("F08-C7 bấm EN → banner ĐỔI TIẾNG ANH TỨC THÌ (không reload)", /Your session has ended/i.test(enText), `"${enText.slice(0, 60)}", url=${p.url()}`);

    await p.getByRole("button", { name: "VI", exact: true }).click();
    await p.waitForTimeout(400);
    const backVi = await p.evaluate(() => document.querySelector("[data-rh-session-revoked]")?.textContent ?? "");
    check("F08-C7 bấm VI → banner quay lại tiếng Việt tức thì", /Phiên đăng nhập đã hết hiệu lực/i.test(backVi), `"${backVi.slice(0, 60)}"`);
    await p.close();
  }

  /* ---------- F08-C2: lỗi chưa map → ErrorBanner chung, không crash, không retry vô hạn ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await uiLogin(p, A);
    await p.goto(`${PORTAL}/conversations`);
    await p.waitForTimeout(1200); // tải bình thường trước

    let hits = 0;
    await p.route("**/api/v1/conversations**", (route) => {
      hits++;
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: "QA_WEIRD_CODE_XYZ", detail: "weird failure" }),
      });
    });
    await p.reload();
    const banner = await p.waitForSelector('[role="alert"]', { timeout: 20000 }).then(() => true).catch(() => false);
    const bannerText = banner ? await p.evaluate(() => document.querySelector('[role="alert"]')?.textContent?.slice(0, 120)) : "(không có)";
    check("F08-C2 lỗi chưa map → banner lỗi chung hiển thị (không ô trắng/crash)", banner && bannerText.length > 0, `text="${bannerText}"`);
    check("F08-C2 không pageerror khi nhận lỗi lạ", pageErrors.length === 0, `${pageErrors.length} errors ${pageErrors[0] ?? ""}`);
    check("F08-C2 không retry vô hạn (số lần gọi bị chặn ≤ 8)", hits <= 8, `hits=${hits}`);

    await p.unroute("**/api/v1/conversations**");
    await p.reload();
    await p.waitForTimeout(1500);
    const alertLeft = await p.locator('[role="alert"]').count();
    check("F08-C2 bỏ chặn → trang phục hồi bình thường (không còn banner)", alertLeft === 0, `alerts=${alertLeft}, url=${p.url()}`);
    await p.close();
  }

  /* ---------- F01-C9: throttle mạng → splash + skeleton → nội dung ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await p.goto(`${PORTAL}/settings`);
    await p.waitForTimeout(800);
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 1200,
      downloadThroughput: 400 * 1024,
      uploadThroughput: 200 * 1024,
    });
    const t0 = Date.now();
    await p.goto(`${PORTAL}/dashboard`);
    const splashSeen = await p
      .getByText(/khôi phục phiên|Đang tải/i)
      .first()
      .waitFor({ timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    const loaded = await p
      .waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 60000 })
      .then(() => true)
      .catch(() => false);
    const ms = Date.now() - t0;
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    check("F01-C9 throttle: splash/xoay hiện trong lúc khôi phục (không ô trắng)", splashSeen, `splash=${splashSeen}`);
    check("F01-C9 throttle: nội dung vẫn về đích (≤60s), không crash", loaded && pageErrors.length === 0, `${ms}ms, pageErrors=${pageErrors.length}`);
    await p.close();
  }

  /* ---------- F02-C3: admin bị suspend giữa phiên trong /admin ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await uiLogin(p, C);
    await p.goto(`${PORTAL}/admin/telemetry`);
    await p.waitForSelector('[aria-label="Điều hướng quản trị"]', { timeout: 20000 });
    check("setup: admin C vào được /admin/telemetry", true, p.url());

    const susp = await adminPatch(C.uid, "suspended", adminToken);
    check("setup: admin gốc suspend C (máy khác)", susp.status === 200, `status ${susp.status}`);

    await p.getByRole("link", { name: /Người dùng|Users/i }).first().click();
    await p.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    const notice = await p.locator("[data-rh-session-revoked]").isVisible().catch(() => false);
    const adminTextGone = !(await p.evaluate(() => document.body.innerText)).includes("Quản trị hệ thống");
    check(
      "F02-C3 admin bị suspend giữa phiên → thao tác trong /admin → notice + về /login + trạng thái admin dọn sạch",
      p.url().includes("/login") && notice && adminTextGone,
      `url=${p.url()}, notice=${notice}, adminUI còn sót=${!adminTextGone}`,
    );
    // phiên đã sạch: gõ thẳng /admin → bị chặn về /login
    await p.goto(`${PORTAL}/admin/telemetry`);
    await p.waitForTimeout(1500);
    check("F02-C3 sau purge: /admin không còn truy cập được (về /login)", p.url().includes("/login"), `url=${p.url()}`);
    await p.close();
  }

  /* ---------- F02-C6: tab mở YÊN + account bị suspend → quan sát 90s ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await uiLogin(p, B);
    await p.goto(`${PORTAL}/dashboard`);
    await waitForDash(p);

    await adminPatch(B.uid, "suspended", adminToken);
    console.log("   (F02-C6: đã suspend B — để tab YÊN quan sát 90s...)");
    let autoCleaned = false;
    for (let i = 0; i < 18; i++) {
      await p.waitForTimeout(5000);
      if (p.url().includes("/login")) {
        autoCleaned = true;
        break;
      }
    }
    check(
      "F02-C6 tab YÊN (không ai nhìn) → KHÔNG polling nền — thiết kế owner-chốt 12/2026 (zero tải nền)",
      !autoCleaned,
      autoCleaned ? "bất ngờ: portal có polling nền?" : "phiên giữ nguyên khi tab ẩn — dọn tại thời điểm user nhìn màn hình",
    );
    // Tab HIỆN lại (user nhìn màn hình) → visibilitychange watcher tự dọn, không cần click.
    await p.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await p.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
    const notice = await p.locator("[data-rh-session-revoked]").isVisible().catch(() => false);
    check(
      "F02-C6 tab HIỆN lại sau suspend → TỰ dọn phiên về /login + notice 1 lần (không cần click, không chồng chất)",
      p.url().includes("/login") && notice,
      `url=${p.url()}, notice=${notice}`,
    );
    await p.close();
  }

  psql(`DELETE FROM users WHERE id IN ('${A.uid}', '${B.uid}', '${C.uid}')`);
  console.log("cleanup: probe users f10d-* đã dọn");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  await ctx?.close().catch(() => {});
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====${pageErrors.length ? ` (pageErrors tổng: ${pageErrors.length})` : ""}`);
  process.exit(failed === 0 ? 0 : 1);
}
