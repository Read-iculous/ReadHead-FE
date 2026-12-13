/**
 * Manual-test probe E2 — bổ sung 2 phần còn lại của file 10 (E bị FATAL ở
 * dialog vì dashboard dùng inline 2-step confirm, không phải Radix Dialog):
 * - F08-C5 (đủ): bàn phím qua dialog THẬT trên /conversations ("Xóa tất cả
 *   hội thoại" → Radix Dialog role=dialog): Tab-reach, focus vào dialog,
 *   focus trap, Esc đóng + focus quay về nút mở.
 * - F03-C1 (đủ): tương tác SAU khi access token (15 phút) hết hạn → silent
 *   refresh, không bị đá về login, refresh token quay vòng.
 * Run: node scripts/probe-manual-e2-cross.mjs   (chờ ~15 phút ở F03-C1)
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_KB = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fme2-kb`;
const PROFILE_EXP = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fme2-exp`;

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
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

async function makeAccount(prefix, password = "FME2#Probe2026") {
  const email = `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
  const reg = await authFetch("/auth/register", { email, password });
  if (reg.status !== 201) throw new Error(`register ${email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await authFetch("/auth/verify-email", { token: plaintext });
  return { email, password };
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
    const body = await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => "");
    if (attempt < 3 && /thử lại sau|quá nhiều|rate|429/i.test(body)) {
      await sleep(65000);
      continue;
    }
    throw new Error(`uiLogin không điều hướng — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
  }
}

const pageErrors = [];
let ctx = null;

try {
  psql(`DELETE FROM users WHERE email LIKE 'fme2-%'`);
  const U = await makeAccount("fme2");
  console.log(`setup: account ${U.email}`);

  // Seed 1 hội thoại — nút "Xóa tất cả hội thoại" DISABLED khi total=0,
  // không seed thì Enter không mở được dialog (đã chặn probe lần trước).
  {
    const uid = psql(`SELECT id FROM users WHERE email='${U.email}'`);
    const cid = psql(
      `INSERT INTO conversations (user_id, title, page_url) VALUES ('${uid}', 'E2 wipe seed', 'https://example.com/e2') RETURNING id`,
    );
    psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${cid}', 'user', 'seed')`);
  }

  /* ---------- F08-C5: bàn phím qua dialog wipe /conversations ---------- */
  ctx = await chromium.launchPersistentContext(PROFILE_KB, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on("pageerror", (e) => pageErrors.push(`kb: ${String(e).slice(0, 140)}`));
  await uiLogin(p, U);
  await p.goto(`${PORTAL}/conversations`);
  await p.waitForSelector("[data-rh-conversations]", { timeout: 20000 });

  // Tab tới nút "Xóa tất cả hội thoại" chỉ bằng bàn phím.
  // ⚠ matcher phải giới hạn BUTTON — BODY.textContent chứa cả trang nên
  // luôn khớp chuỗi (bug probe: Enter bấm vào BODY, không mở dialog).
  let reached = false;
  for (let i = 0; i < 60; i++) {
    const active = await p.evaluate(() => {
      const el = document.activeElement;
      return { tag: el?.tagName ?? "", disabled: el?.disabled ?? null, text: (el?.textContent ?? "").trim().slice(0, 60) };
    });
    if (active.tag === "BUTTON" && active.text.includes("Xóa tất cả hội thoại")) {
      reached = true;
      break;
    }
    await p.keyboard.press("Tab");
  }
  check("F08-C5: Tab-link bàn phím tới được nút phá hủy 'Xóa tất cả hội thoại'", reached, reached ? "activeElement = nút wipe" : "không tới sau 60 Tab");
  console.log("   (dashboard: nút clear-history là inline 2-step confirm — không dialog; pattern này vẫn keyboard-operable: Enter → nút đổi thành 'Xác nhận xóa toàn bộ lịch sử' → Enter lần nữa)");

  if (reached) {
    await p.keyboard.press("Enter");
    await p.waitForSelector('[role="dialog"]', { timeout: 6000 });
    const focusInDialog = await p.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      return dlg?.contains(document.activeElement) ?? false;
    });
    check("F08-C5: Enter mở dialog → focus ĐƯỢC ĐẶT vào trong dialog", focusInDialog, `focusInDialog=${focusInDialog}`);

    for (let i = 0; i < 4; i++) await p.keyboard.press("Tab");
    const stillTrapped = await p.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      return dlg?.contains(document.activeElement) ?? false;
    });
    check("F08-C5: Tab ×4 trong dialog → focus bị GIỮ trong dialog (focus trap)", stillTrapped, `stillTrapped=${stillTrapped}`);

    await p.keyboard.press("Escape");
    await sleep(400);
    const dialogGone = (await p.locator('[role="dialog"]').count()) === 0;
    const focusRestored = await p
      .evaluate(() => document.activeElement?.textContent?.trim() ?? "")
      .then((t) => t.includes("Xóa tất cả hội thoại"));
    check("F08-C5: Esc đóng dialog + focus quay về nút mở", dialogGone && focusRestored, `dialogClosed=${dialogGone}, focusRestored=${focusRestored}`);
  }
  await ctx.close();
  ctx = null;

  /* ---------- F08-C5 (dashboard): Tab-reach nút clear-history (inline confirm) ---------- */
  {
    ctx = await chromium.launchPersistentContext(`${PROFILE_KB}-dash`, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const pd = ctx.pages()[0] ?? (await ctx.newPage());
    pd.on("pageerror", (e) => pageErrors.push(`dash: ${String(e).slice(0, 140)}`));
    await uiLogin(pd, U);
    await pd.goto(`${PORTAL}/dashboard`);
    await pd.waitForSelector("main, body", { timeout: 20000 });
    await sleep(800);
    let reachedDash = false;
    for (let i = 0; i < 60; i++) {
      const active = await pd.evaluate(() => {
        const el = document.activeElement;
        return { tag: el?.tagName ?? "", disabled: el?.disabled ?? null, text: (el?.textContent ?? "").trim().slice(0, 60) };
      });
      if (active.tag === "BUTTON" && active.text.includes("Xóa toàn bộ lịch sử đọc")) {
        reachedDash = true;
        break;
      }
      await pd.keyboard.press("Tab");
    }
    check(
      "F08-C5 (dashboard): Tab-link tới nút 'Xóa toàn bộ lịch sử đọc' (inline 2-step confirm, không dialog)",
      reachedDash,
      reachedDash ? "focus đúng trên BUTTON (matcher chặn false-positive của BODY)" : "không tới sau 60 Tab",
    );
    await ctx.close();
    ctx = null;
  }

  /* ---------- F03-C1: tương tác SAU khi access token hết hạn ---------- */
  ctx = await chromium.launchPersistentContext(PROFILE_EXP, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const pe = ctx.pages()[0] ?? (await ctx.newPage());
  pe.on("pageerror", (e) => pageErrors.push(`exp: ${String(e).slice(0, 140)}`));
  const apiCalls = [];
  pe.on("response", (res) => {
    if (res.url().includes("/api/v1/")) apiCalls.push({ url: res.url(), status: res.status() });
  });
  await uiLogin(pe, U);
  const loginDoneAt = Date.now(); // access token 15 phút tính từ đây
  const refreshBefore = await pe.evaluate(() => localStorage.getItem("readhead_web_refresh"));

  const waitMs = loginDoneAt + 14 * 60_000 + 70_000 - Date.now(); // ~70s SAU khi hết hạn dự kiến
  console.log(`   (F03-C1: chờ ${Math.round(waitMs / 1000)}s — vào cửa sổ SAU khi access hết hạn, mọi tương tác phải silent refresh)`);
  if (waitMs > 0) await sleep(waitMs);

  await pe
    .getByRole("link", { name: "Hội thoại" })
    .first()
    .click({ timeout: 8000 })
    .catch(async () => {
      await pe.goto(`${PORTAL}/conversations`, { timeout: 20000 }).catch(() => {});
    });
  await pe.waitForSelector("[data-rh-conversations]", { timeout: 25000 }).catch(() => {});
  await sleep(1500);
  const url = pe.url();
  const refreshAfter = await pe.evaluate(() => localStorage.getItem("readhead_web_refresh"));
  const expired401 = apiCalls.filter((c) => c.status === 401).length;
  check(
    "F03-C1: tương tác SAU khi access token hết hạn → KHÔNG bị đá về login, trang hoạt động",
    !url.includes("/login") && (await pe.locator("[data-rh-conversations]").isVisible().catch(() => false)),
    `url=${url}, 401 gặp phải=${expired401} (silent refresh rồi retry), pageErrors=${pageErrors.length}`,
  );
  check(
    "F03-C1: phiên tự gia hạn — refresh token ĐÃ QUAY VÒNG (giá trị mới)",
    refreshAfter !== null && refreshBefore !== null && refreshAfter !== refreshBefore,
    `rotated=${refreshAfter !== refreshBefore}`,
  );
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fme2-%'`);
    console.log("cleanup: fme2-* đã dọn");
  } catch {
    /* ignore */
  }
  await ctx?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
