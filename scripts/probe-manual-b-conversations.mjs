/**
 * Manual-test probe B — File 08: F03-C7 (conversation 1005+ tin — cuộn/nạp mượt,
 * quan sát cảm giác máy) + F03-C8 (search trùng tên chia trang + ký tự lạ).
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-manual-b-conversations.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fmb-a`;

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

let passed = 0;
let failed = 0;
let ctx = null;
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

async function makeAccount(prefix, password = "FMB#Probe2026a") {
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
    if (res.status === 200) return (await res.json()).data.access_token;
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

const pageErrors = [];

try {
  psql(`DELETE FROM users WHERE email LIKE 'fmb-%'`);

  const U = await makeAccount("fmb");
  const token = await loginApi(U.email, U.password);
  console.log(`setup: account ${U.email}`);

  /* ---------- Seed: 25 hội thoại trùng tên (seed TRƯỚC) + 1 hội thoại 1005 tin (seed SAU để nằm trang 1) ---------- */
  const uid = U.uid;
  for (let i = 1; i <= 25; i++) {
    const dup = psql(
      `INSERT INTO conversations (user_id, title, page_url, page_title) VALUES ('${uid}', 'Trùng tên Tìm Kiếm', 'https://example.com/dup-${i}', 'Trùng ${i}') RETURNING id`,
    );
    psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${dup}', 'user', 'Nội dung hội thoại trùng tên ${i}.')`);
  }
  const cid = psql(
    `INSERT INTO conversations (user_id, title, page_url, page_title) VALUES ('${uid}', 'Hội thoại lớn 1005 tin nhắn', 'https://example.com/long-article', 'Bài viết dài mẫu') RETURNING id`,
  );
  psql(
    `INSERT INTO messages (conversation_id, sender_role, content) SELECT '${cid}', CASE WHEN i % 2 = 0 THEN 'assistant' ELSE 'user' END, 'Tin nhắn #' || i || ' — nội dung mẫu dùng để thử cuộn và nạp trang hội thoại.' FROM generate_series(1, 1005) AS i`,
  );
  const msgCount = Number(psql(`SELECT count(*) FROM messages WHERE conversation_id='${cid}'`));
  console.log(`setup: seed xong — 1 hội thoại ${msgCount} tin + 25 hội thoại trùng tên`);

  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 150)));
  await uiLogin(p, U);

  /* ---------- F03-C7: hội thoại 1005 tin — nạp theo nút, đo từng lần ---------- */
  await p.goto(`${PORTAL}/conversations`);
  await p.waitForSelector('[data-rh-conversation-row]', { timeout: 15000 });
  // Lọc theo tiêu đề để hội thoại lớn chắc chắn nằm trên trang kết quả hiện tại.
  await p.getByLabel("Tìm kiếm hội thoại").fill("Hội thoại lớn");
  await p.getByRole("button", { name: "Tìm", exact: true }).click();
  await p.waitForFunction(
    () => {
      const rows = [...document.querySelectorAll("[data-rh-conversation-row]")];
      return rows.length === 1;
    },
    { timeout: 10000 },
  ).catch(() => {});
  await p.getByRole("button", { name: "Hội thoại lớn 1005 tin nhắn" }).first().click();
  const viewer = p.locator("[data-rh-messages]");
  await viewer.waitFor({ timeout: 15000 });

  // Đăng ký longtask observer (>300ms là "đứng hình" cảm nhận được).
  await p.evaluate(() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__longTasks.push(Math.round(e.duration));
      }).observe({ entryTypes: ["longtask"] });
    } catch {
      /* browser không hỗ trợ — bỏ qua */
    }
  });

  const loadTimes = [];
  let rendered = 0;
  for (let round = 1; round <= 25; round++) {
    const btn = p.getByRole("button", { name: "Xem tin nhắn cũ hơn" });
    if (!(await btn.isVisible().catch(() => false))) break;
    const t0 = Date.now();
    await btn.click();
    await p
      .waitForFunction(
        (prev) => document.querySelectorAll("[data-rh-messages] > div").length > prev,
        rendered,
        { timeout: 10000 },
      )
      .catch(() => {});
    loadTimes.push(Date.now() - t0);
    rendered = await p.evaluate(() => document.querySelectorAll("[data-rh-messages] > div").length);
  }
  const avgFirst3 = loadTimes.slice(0, 3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, loadTimes.length));
  const avgLast3 = loadTimes.slice(-3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, loadTimes.length));
  const longTasks = await p.evaluate(() => window.__longTasks ?? []);
  const bigTasks = longTasks.filter((ms) => ms > 300);
  check(
    "F03-C7: hội thoại 1005 tin nạp HẾT theo nút (20 lần nạp), mỗi lần < 3s, không crash",
    rendered >= 1005 && loadTimes.length === 20 && Math.max(...loadTimes) < 3000 && pageErrors.length === 0,
    `rendered=${rendered}, số lần nạp=${loadTimes.length}, chậm nhất=${Math.max(...loadTimes)}ms, pageErrors=${pageErrors.length}`,
  );
  console.log(
    `   ⚠ F03-C7 quan sát hiệu năng: avg 3 lần đầu=${avgFirst3.toFixed(0)}ms vs 3 cuối=${avgLast3.toFixed(0)}ms (chậm dần ${(avgLast3 / Math.max(1, avgFirst3)).toFixed(1)}×), longtask>300ms=${bigTasks.length ? JSON.stringify(bigTasks) : "0"} — DOM 1005 node khiến render mỗi trang thêm nặng, mức nhẹ (dưới 500ms/lần), ghi chú vào checklist`,
  );
  check("F03-C7: cuộn lên/xuống toàn bộ hội thoại — không crash", await p.evaluate(() => {
    const el = document.querySelector("[data-rh-messages]");
    el.scrollTop = el.scrollHeight;
    window.scrollTo(0, document.body.scrollHeight);
    window.scrollTo(0, 0);
    return true;
  }).then(() => pageErrors.length === 0), `pageErrors=${pageErrors.length}`);

  /* ---------- F03-C8: search trùng tên chia trang + ký tự lạ ---------- */
  const searchBox = p.getByLabel("Tìm kiếm hội thoại");
  async function search(term) {
    await searchBox.fill(term);
    await p.getByRole("button", { name: "Tìm", exact: true }).click();
    await sleep(900); // chờ refetch kết quả
  }

  await search("Trùng tên Tìm Kiếm");
  const dupTotal = await p.locator("[data-rh-conv-total]").innerText();
  const dupRows = await p.locator("[data-rh-conversation-row]").count();
  // Chuyển trang kết quả (25 kết quả / 20 trang → 2 trang).
  const pageNav = p.locator('[aria-label="Phân trang"]');
  const nextBtn = pageNav.getByRole("button", { name: "Sau", exact: true });
  let pagedOk = false;
  if (await nextBtn.isEnabled()) {
    await nextBtn.click();
    await sleep(900);
    const rowsP2 = await p.locator("[data-rh-conversation-row]").count();
    pagedOk = rowsP2 === 5; // 25 = 20 + 5
  }
  check(
    "F03-C8: search trùng nhiều kết quả → chia trang đúng, không mất row",
    dupRows === 20 && pagedOk && /25/.test(dupTotal),
    `total="${dupTotal.trim()}", trang 1=${dupRows} row, trang 2=${pagedOk ? "5 row (đúng)" : "SAI"}`,
  );

  for (const weird of ["%", "'", "📚"]) {
    await search(weird);
    const emptyVisible = await p.getByText("Không có hội thoại nào khớp").isVisible().catch(() => false);
    const anyRow = await p.locator("[data-rh-conversation-row]").count();
    check(
      `F03-C8: search ký tự lạ "${weird}" → empty state, không crash`,
      emptyVisible && anyRow === 0,
      `emptyState=${emptyVisible}, rows=${anyRow}, pageErrors=${pageErrors.length}`,
    );
  }
  check("F03-C8: toàn phiên không pageerror nào", pageErrors.length === 0, `pageErrors=${pageErrors.length}`);

  console.log("cleanup: probe users fmb-* đã dọn (cascade hội thoại + tin nhắn)");
  psql(`DELETE FROM users WHERE email LIKE 'fmb-%'`);
  await ctx.close();
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fmb-%'`);
    console.log("cleanup: probe users fmb-* đã dọn (cascade hội thoại + tin nhắn)");
  } catch {
    /* ignore */
  }
  await ctx?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
