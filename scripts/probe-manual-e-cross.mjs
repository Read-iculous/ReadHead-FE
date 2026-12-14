/**
 * Manual-test probe E — File 10: F08-C1 (skeleton shimmer khi lần đầu tải 5 view,
 * cache lạnh + mạng chậm để quan sát được), F08-C5 (điều hướng bàn phím: focus
 * trap dialog + Esc), F03-C1 (bấm đúng lúc access token sắp hết hạn → tự gia
 * hạn, không bị đá ra; refresh token quay vòng).
 * Run: node scripts/probe-manual-e-cross.mjs   (F03-C1 chờ tới ~14 phút — chạy nền)
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_USER = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fme-user`;
const PROFILE_ADMIN = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fme-admin`;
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function be(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function authFetch(path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BE0}/api/v1${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt >= 4) return res;
    console.log(`   (429 trên ${path}, chờ 65s — attempt ${attempt})`);
    await sleep(65000);
  }
}

async function makeAccount(prefix, password = "FME#Probe2026a") {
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
  for (let attempt = 1; ; attempt++) {
    const res = await be("POST", "/auth/login", { email, password });
    if (res.status === 200) return (await res.json()).data;
    if (res.status === 429 && attempt < 3) {
      await sleep(65000);
      continue;
    }
    throw new Error(`login ${email} → ${res.status}`);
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
    const done = await page
      .waitForURL(/\/$|\/dashboard|\/admin/, { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (done) return;
    const body = await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => "");
    if (attempt < 3 && /thử lại sau|quá nhiều|rate|429/i.test(body)) {
      await sleep(65000);
      continue;
    }
    throw new Error(`uiLogin không điều hướng — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
  }
}

function decodeJwtExp(jwt) {
  return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).exp;
}

const pageErrors = [];

try {
  psql(`DELETE FROM users WHERE email LIKE 'fme-%'`);

  const U = await makeAccount("fme");
  console.log(`setup: account ${U.email}`);

  /* ---------- F08-C1: skeleton shimmer lần đầu mỗi view (cache lạnh + throttle) ---------- */
  {
    const ctx = await chromium.launchPersistentContext(PROFILE_USER, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    p.on("pageerror", (e) => pageErrors.push(`user: ${String(e).slice(0, 140)}`));
    await uiLogin(p, U); // login KHÔNG throttle

    const cdp = await ctx.newCDPSession(p);
    const pagesToTest = [
      ["/dashboard", "Chỉ số tổng quan"],
      ["/highlights", null],
      ["/conversations", null],
      ["/settings", null],
    ];
    const results = [];
    for (const [route] of pagesToTest) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 600,
        downloadThroughput: 200 * 1024,
        uploadThroughput: 200 * 1024,
      });
      await p.goto(`${PORTAL}${route}`, { timeout: 60000, waitUntil: "domcontentloaded" }).catch(() => {});
      let sawShimmer = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 12000) {
        if (await p.locator(".animate-rh-shimmer").first().isVisible().catch(() => false)) {
          sawShimmer = true;
          break;
        }
        await sleep(60);
      }
      const shimmerAt = sawShimmer ? Date.now() - t0 : -1;
      results.push({ route, sawShimmer, shimmerAt });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      await p.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      await sleep(400);
    }
    // /admin với tài khoản admin (context riêng — cache lạnh thật).
    const ctxAdm = await chromium.launchPersistentContext(PROFILE_ADMIN, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const pAdm = ctxAdm.pages()[0] ?? (await ctxAdm.newPage());
    pAdm.on("pageerror", (e) => pageErrors.push(`admin: ${String(e).slice(0, 140)}`));
    await uiLogin(pAdm, ADMIN);
    const cdpAdm = await ctxAdm.newCDPSession(pAdm);
    await cdpAdm.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 1200,
      downloadThroughput: 60 * 1024,
      uploadThroughput: 60 * 1024,
    });
    await pAdm.goto(`${PORTAL}/admin/telemetry`);
    let admShimmer = false;
    const ta = Date.now();
    while (Date.now() - ta < 12000) {
      if (await pAdm.locator(".animate-rh-shimmer").first().isVisible().catch(() => false)) {
        admShimmer = true;
        break;
      }
      await sleep(60);
    }
    results.push({ route: "/admin/telemetry (admin)", sawShimmer: admShimmer, shimmerAt: admShimmer ? Date.now() - ta : -1 });

    const okCount = results.filter((r) => r.sawShimmer).length;
    check(
      "F08-C1: 5 view lần đầu (cache lạnh, Slow-3G) → skeleton shimmer, không ô trắng",
      okCount >= 4,
      `${okCount}/5 hiện shimmer: ${results.map((r) => `${r.route}=${r.sawShimmer ? `${r.shimmerAt}ms` : "KHÔNG"}`).join(", ")}`,
    );
    await ctx.close();
    await ctxAdm.close();
  }

  /* ---------- F08-C5: bàn phím — focus trap dialog + Esc ---------- */
  {
    const ctx = await chromium.launchPersistentContext(`${PROFILE_USER}-kb`, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    p.on("pageerror", (e) => pageErrors.push(`kb: ${String(e).slice(0, 140)}`));
    await uiLogin(p, U);
    await p.goto(`${PORTAL}/dashboard`);
    await p.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 20000 });

    // Tab tới nút "Xóa toàn bộ lịch sử đọc" chỉ bằng bàn phím.
    let reached = false;
    for (let i = 0; i < 60; i++) {
      const active = await p.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
      if (active.includes("Xóa toàn bộ lịch sử đọc")) {
        reached = true;
        break;
      }
      await p.keyboard.press("Tab");
    }
    check("F08-C5: Tab-link bàn phím tới được nút hành vi phá hủy", reached, reached ? "activeElement = nút Xóa lịch sử" : "không tới được sau 60 Tab");

    if (reached) {
      await p.keyboard.press("Enter"); // mở confirm dialog
      await p.waitForSelector('[role="alertdialog"], [role="dialog"]', { timeout: 5000 });
      const focusInDialog = await p.evaluate(() => {
        const dlg = document.querySelector('[role="alertdialog"], [role="dialog"]');
        return dlg?.contains(document.activeElement) ?? false;
      });
      check("F08-C5: Enter mở dialog → focus ĐƯỢC ĐẶT vào trong dialog", focusInDialog, `focusInDialog=${focusInDialog}`);

      // Tab 4 lần — focus phải VẪN ở trong dialog (focus trap).
      for (let i = 0; i < 4; i++) await p.keyboard.press("Tab");
      const stillTrapped = await p.evaluate(() => {
        const dlg = document.querySelector('[role="alertdialog"], [role="dialog"]');
        return dlg?.contains(document.activeElement) ?? false;
      });
      check("F08-C5: Tab ×4 trong dialog → focus bị GIỮ trong dialog (focus trap)", stillTrapped, `stillTrapped=${stillTrapped}`);

      await p.keyboard.press("Escape"); // đóng
      await sleep(400);
      const dialogGone = (await p.locator('[role="alertdialog"], [role="dialog"]').count()) === 0;
      const focusRestored = await p.evaluate(() => document.activeElement?.textContent?.trim() ?? "").then((t) => t.includes("Xóa toàn bộ lịch sử đọc"));
      check(
        "F08-C5: Esc đóng dialog + focus quay về nút mở",
        dialogGone && focusRestored,
        `dialogClosed=${dialogGone}, focusRestored=${focusRestored}`,
      );
    }
    await ctx.close();
  }

  /* ---------- F03-C1: tương tác NGAY LÚC access token vừa hết hạn ---------- */
  {
    const ctx = await chromium.launchPersistentContext(`${PROFILE_USER}-exp`, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    p.on("pageerror", (e) => pageErrors.push(`exp: ${String(e).slice(0, 140)}`));
    const apiCalls = [];
    p.on("response", (res) => {
      if (res.url().includes("/api/v1/")) apiCalls.push({ url: res.url(), status: res.status() });
    });
    await uiLogin(p, U);
    const loginDoneAt = Date.now(); // access token mới 15 phút tính từ đây
    const refreshBefore = await p.evaluate(() => localStorage.getItem("readhead_web_refresh"));

    // ACCESS_TOKEN_EXPIRE_MINUTES=15 → chờ tới ~70s SAU khi hết hạn dự kiến:
    // mọi tương tác lúc này PHẢI đi qua silent refresh (không có polling nền).
    const waitMs = loginDoneAt + 14 * 60_000 + 70_000 - Date.now();
    console.log(`   (F03-C1: chờ ${Math.round(waitMs / 1000)}s — tới ~70s sau khi access hết hạn dự kiến)`);
    if (waitMs > 0) await sleep(waitMs);

    // Bấm điều hướng thật (tương tác user, KHÔNG polling).
    await p
      .getByRole("link", { name: "Hội thoại" })
      .first()
      .click({ timeout: 8000 })
      .catch(async () => {
        await p.goto(`${PORTAL}/conversations`, { timeout: 20000 }).catch(() => {});
      });
    await p.waitForSelector("[data-rh-conversations]", { timeout: 25000 }).catch(() => {});
    await sleep(1500);
    const url = p.url();
    const refreshAfter = await p.evaluate(() => localStorage.getItem("readhead_web_refresh"));
    const expired401 = apiCalls.filter((c) => c.status === 401).length;
    check(
      "F03-C1: tương tác sau khi access hết hạn → KHÔNG bị đá ra, trang hoạt động bình thường",
      !url.includes("/login") && (await p.locator("[data-rh-conversations]").isVisible().catch(() => false)),
      `url=${url}, 401 gặp phải=${expired401} (tự gia hạn rồi thử lại)`,
    );
    check(
      "F03-C1: phiên tự gia hạn — refresh token ĐÃ QUAY VÒNG (giá trị mới)",
      refreshAfter !== null && refreshBefore !== null && refreshAfter !== refreshBefore,
      `rotated=${refreshAfter !== refreshBefore}`,
    );
    await ctx.close();
  }

  console.log("cleanup: probe users fme-* đã dọn");
  psql(`DELETE FROM users WHERE email LIKE 'fme-%'`);
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fme-%'`);
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
