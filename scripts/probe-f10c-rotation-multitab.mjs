/**
 * Validation probe — File 10 (C): rotation race & multi-account isolation (portal).
 * F02-C5  — phiên chết đúng lúc đang ở trang khác → Back về protected route → dứt điểm (/login).
 * F03-C11 — 2 tab tương tác "đồng thời" lặp 5 vòng (rotation + grace race) → mỗi tab đều dứt điểm.
 * F07-C3  — tab 1 đang xem dữ liệu của A; tab 2 logout + login B → tab 1 khi tương tác phải về /login.
 * F07-C6  — luân phiên logout/login A↔B 5 vòng → không chậm dần, không pageerror tích tụ.
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-f10c-rotation-multitab.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-f10c-profile-${Date.now()}`;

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

async function makeAccount(prefix, password = "F10#Probe2026c") {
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
    console.log(`   (login chưa xong, thử lại — ${body.slice(0, 60)})`);
  }
}

async function waitForDash(page) {
  // banner bootFailed (thường 429 tồn dư) → path recovery: bấm Thử lại, chờ window rate-limit, tối đa 3 nhịp.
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

async function uiLogout(page) {
  // PortalNav (nút Đăng xuất) chỉ render ở /, /dashboard, /quiz, /conversations.
  await page.goto(`${PORTAL}/dashboard`);
  // Boot có thể dính 429 (bucket /auth 20/phút khi probe chạy các section nặng
  // liên tiếp) → bootFailed không có PortalNav: bấm Thử lại như waitForDash.
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (page.url().includes("/login")) return; // chưa đăng nhập — không cần logout
    const btn = page.getByRole("button", { name: "Đăng xuất" });
    if (await btn.isVisible().catch(() => false)) break;
    const retry = page.getByRole("button", { name: "Thử lại" });
    if (await retry.isVisible().catch(() => false)) {
      console.log(`   (uiLogout: bootFailed — bấm Thử lại, nhịp ${attempt})`);
      await retry.click().catch(() => {});
      await page.waitForTimeout(20000);
    } else {
      await page.waitForTimeout(1500);
    }
  }
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await page.waitForURL(/\/login/, { timeout: 15000 });
}

/** Tab dứt điểm: /login, bootFailed banner, hoặc trang đã load xong (h1/heading + hết splash). */
async function decisive(page) {
  for (let i = 0; i < 40; i++) {
    if (page.url().includes("/login")) return "login";
    const state = await page
      .evaluate(() => ({
        bootFail: !!document.querySelector("[data-rh-boot-failed]"),
        splash: /khôi phục phiên/i.test(document.body.innerText),
        loaded: !!document.querySelector("h1, h2"),
      }))
      .catch(() => ({ bootFail: false, splash: true, loaded: false }));
    if (state.bootFail) return "bootfailed";
    if (!state.splash && state.loaded) return "authed";
    await page.waitForTimeout(500);
  }
  return "stuck";
}

const pageErrors = [];
function wire(page) {
  page.on("pageerror", (e) => pageErrors.push(String(e)));
}

let ctx = null;
try {
  const A = await makeAccount("f10c-a");
  const B = await makeAccount("f10c-b");
  // seed 1 highlight của A (marker cho F07-C3).
  const aToken = await loginApi(A.email, A.password);
  const marker = `F10C-MARKER-${Date.now()}`;
  const h = await fetch(`${BE0}/api/v1/reading/highlights`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${aToken}` },
    body: JSON.stringify({ page_url: "https://example.com/f10c", highlighted_text: marker, color: "yellow" }),
  });
  if (h.status !== 201) throw new Error(`seed highlight → ${h.status}`);

  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });

  /* ---------- F02-C5: phiên chết lúc đang ở trang khác → Back ---------- */
  {
    const p = await ctx.newPage();
    wire(p);
    await uiLogin(p, A);
    await p.goto(`${PORTAL}/highlights`);
    await p.waitForTimeout(1200);
    await p.goto(`${PORTAL}/settings`);
    await p.waitForTimeout(600);
    // mô phỏng phiên vừa hết hạn: thay refresh bằng token "chết"
    await p.evaluate(() => localStorage.setItem("readhead_web_refresh", "f10c.dead.session.sim"));
    const t0 = Date.now();
    await p.goBack();
    const end = await decisive(p);
    const ms = Date.now() - t0;
    check("F02-C5 Back về protected route khi phiên chết → dứt điểm về /login", end === "login", `${ms}ms, end=${end}, url=${p.url()}`);
    await p.close();
  }

  /* ---------- F03-C11: 2 tab race rotation ×5 vòng ---------- */
  {
    const p1 = await ctx.newPage();
    const p2 = await ctx.newPage();
    wire(p1);
    wire(p2);
    await uiLogin(p1, A);
    await uiLogin(p2, A); // cùng account, 2 tab
    let allDecisive = true;
    const rounds = [];
    for (let round = 1; round <= 5; round++) {
      if (round > 1) await new Promise((r) => setTimeout(r, 10000)); // pacing: 2 tab × boot refresh phải nằm dưới bucket 20/phút của /auth/*
      const t0 = Date.now();
      await Promise.allSettled([p1.goto(`${PORTAL}/dashboard`), p2.goto(`${PORTAL}/highlights`)]);
      let r1 = await decisive(p1);
      let r2 = await decisive(p2);
      // banner bootFailed (429 do chính probe tạo tải) → path recovery thật: bấm Thử lại, chờ window rate-limit.
      for (let retry = 1; retry <= 3 && (r1 === "bootfailed" || r2 === "bootfailed"); retry++) {
        for (const [p, get, set] of [[p1, () => r1, (v) => (r1 = v)], [p2, () => r2, (v) => (r2 = v)]]) {
          if (get() !== "bootfailed") continue;
          await p.getByRole("button", { name: "Thử lại" }).click().catch(() => {});
          set(await decisive(p));
        }
        if (r1 === "bootfailed" || r2 === "bootfailed") await new Promise((r) => setTimeout(r, 20000));
      }
      const ms = Date.now() - t0;
      rounds.push(`${r1}/${r2}(${ms}ms)`);
      if ((r1 !== "authed" && r1 !== "login") || (r2 !== "authed" && r2 !== "login")) allDecisive = false;
      if (r1 === "login" || r2 === "login") {
        // một tab bị đá thì tab kia cũng phải dứt điểm (không treo) — chấp nhận, vòng sau login lại
        await uiLogin(p1, A).catch(() => {});
        await uiLogin(p2, A).catch(() => {});
      }
    }
    check("F03-C11 2 tab race rotation ×5 vòng → mỗi vòng cả 2 tab đều dứt điểm", allDecisive, rounds.join(" · "));
    check("F03-C11 cuối cùng không tab nào kẹt splash vô hạn", (await decisive(p1)) !== "stuck" && (await decisive(p2)) !== "stuck", rounds.at(-1));
    await p1.close();
    await p2.close();
  }

  /* ---------- F07-C3: tab 1 xem dữ liệu A; tab 2 logout + login B ---------- */
  {
    // B cũng có marker riêng để phân biệt phiên tab1 rơi vào sau khi phiên A bị thu hồi.
    const bToken = await loginApi(B.email, B.password);
    const markerB = `F10C-MARKER-B-${Date.now()}`;
    const hb = await fetch(`${BE0}/api/v1/reading/highlights`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bToken}` },
      body: JSON.stringify({ page_url: "https://example.com/f10c-b", highlighted_text: markerB, color: "blue" }),
    });
    if (hb.status !== 201) throw new Error(`seed highlight B → ${hb.status}`);

    const p1 = await ctx.newPage();
    wire(p1);
    await uiLogin(p1, A);
    await p1.goto(`${PORTAL}/highlights`);
    await p1.waitForTimeout(1500);
    const sawA = (await p1.evaluate(() => document.body.innerText)).includes(marker);
    check("setup: tab1 hiển thị highlight của A", sawA, `markerA found=${sawA}`);
    await p1.goto(`${PORTAL}/conversations`); // trang có PortalNav để tương tác thật
    await p1.waitForTimeout(1200);

    const p2 = await ctx.newPage();
    wire(p2);
    await p2.goto(`${PORTAL}/dashboard`);
    await p2.waitForTimeout(1000);
    await uiLogout(p2); // tab2 logout A (thu hồi phiên phía BE — đã verify 401 ngay sau logout)
    await uiLogin(p2, B); // tab2 login B

    // về tab 1, tương tác thật (bấm nav trong PortalNav) → quan sát tab1 rơi vào phiên nào
    await p1.bringToFront();
    await p1.waitForTimeout(800);
    await p1.getByRole("link", { name: "Dashboard" }).first().click();
    await p1.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {}); // đợi redirect kịp diễn ra trước khi decisive sample
    const end = await decisive(p1);
    await p1.goto(`${PORTAL}/highlights`);
    await p1.waitForTimeout(1500);
    const body = await p1.evaluate(() => document.body.innerText).catch(() => "");
    const leakA = body.includes(marker);
    const nowB = body.includes(markerB);
    check(
      "F07-C3 tab1 sau khi phiên đổi (B ở tab2) + tương tác → KHÔNG còn hiển thị dữ liệu A",
      !leakA,
      `end=${end}, url=${p1.url()}, dữ liệu A còn hiện=${leakA}, tab1 giờ là phiên B=${nowB}`,
    );
    if (!nowB && end !== "login") {
      console.log(`   ⚠ hiện trạng lạ: tab1 không ở /login cũng không phải dữ liệu B — cần xem body`);
    }
    await p1.close();
    await p2.close();
  }

  /* ---------- F07-C6: luân phiên A↔B 5 vòng ---------- */
  {
    // Bucket /auth 20/phút vừa bị các section trên khai thác mạnh — chờ 1 cửa
    // sổ rate-limit để các vòng đo timing không bị 429 làm nhiễu.
    await new Promise((r) => setTimeout(r, 66000));
    const p = await ctx.newPage();
    wire(p);
    const accounts = [A, B, A, B, A];
    const durations = [];
    for (let round = 0; round < 5; round++) {
      if (round > 0) await new Promise((r) => setTimeout(r, 15000)); // pacing dưới bucket 20/phút của /auth/*
      const t0 = Date.now();
      await uiLogin(p, accounts[round]);
      await p.goto(`${PORTAL}/dashboard`);
      await waitForDash(p);
      await p.goto(`${PORTAL}/highlights`);
      await p.waitForTimeout(700);
      await p.goto(`${PORTAL}/settings`);
      await p.waitForTimeout(500);
      await uiLogout(p);
      durations.push(Date.now() - t0);
    }
    const first = durations[0];
    const last = durations.at(-1);
    const noPageErr = pageErrors.filter((e) => !e.includes("ResizeObserver")).length;
    check(
      "F07-C6 5 vòng login/logout A↔B → không pageerror tích tụ, không chậm dần bất thường",
      noPageErr === 0 && last < Math.max(first * 3, 20000),
      `durations=${durations.join(",")}ms, pageErrors=${noPageErr}`,
    );
    await p.close();
  }

  psql(`DELETE FROM users WHERE id IN ('${A.uid}', '${B.uid}')`);
  console.log("cleanup: probe users f10c-* đã dọn");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  await ctx?.close().catch(() => {});
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====${pageErrors.length ? ` (pageErrors tổng: ${pageErrors.length})` : ""}`);
  process.exit(failed === 0 ? 0 : 1);
}
