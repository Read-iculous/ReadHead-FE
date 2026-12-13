/**
 * Manual-test probe C — File 09 (admin portal, UI-level):
 * F01-C1 (user gõ /admin → redirect, không flash), F01-C4 (self-row disabled),
 * F02-C7 (1000+ users phân trang/search), F02-C8 (status pill vi↔en),
 * F03-C11 (optimistic rollback), F05-C9 (telemetry offline banner + dim),
 * F05-C10 (đổi timeframe nhanh), F06-C1 (tally trang hiện tại), F06-C2
 * (KHÔNG có % satisfaction), F06-C6 (empty state), F06-C7 (1000+ feedback).
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-manual-c-admin.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_ADMIN = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fmc-admin`;
const PROFILE_USER = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fmc-user`;
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

function psql(sql) {
  // cmd.exe không xử lý newline trong -c → gộp mọi dòng thành 1 dòng SQL.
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

async function makeAccount(prefix, password = "FMC#Probe2026a") {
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
  psql(`DELETE FROM users WHERE email LIKE 'fmc-%'`);

  const U = await makeAccount("fmc-user");
  const adminToken = await loginApi(ADMIN.email, ADMIN.password);
  console.log(`setup: admin + user ${U.email}`);

  /* ---------- Seed 1000 users (501 của fmc-user-*, 3 user pill riêng) ---------- */
  const adminHash = psql(`SELECT hashed_password FROM users WHERE email='${ADMIN.email}'`);
  psql(
    `INSERT INTO users (email, hashed_password, full_name, role, status, is_active, is_verified, sync_clock)
     SELECT 'fmc-bulk-' || g || '@readhead.test', '${adminHash}', 'Bulk User ' || g, 'user', 'active', true, true, now()
     FROM generate_series(1, 1000) g`,
  );
  const pillBase = `fmc-pill-${Date.now()}`;
  for (const [suffix, status] of [["-a", "active"], ["-s", "suspended"], ["-b", "banned"]]) {
    psql(
      `INSERT INTO users (email, hashed_password, full_name, role, status, is_active, is_verified, sync_clock)
       VALUES ('${pillBase}${suffix}@readhead.test', '${adminHash}', 'Pill ${suffix}', 'user', '${status}', ${status === "active"}, true, now())`,
    );
  }
  const bulkCount = Number(psql(`SELECT count(*) FROM users WHERE email LIKE 'fmc-bulk-%'`));
  console.log(`setup: seed ${bulkCount} users + 3 pill users`);

  const ctxAdmin = await chromium.launchPersistentContext(PROFILE_ADMIN, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const pa = ctxAdmin.pages()[0] ?? (await ctxAdmin.newPage());
  pa.on("pageerror", (e) => pageErrors.push(`admin: ${String(e).slice(0, 140)}`));
  await uiLogin(pa, ADMIN);

  /* ---------- F01-C4: self-row của admin cuối → controls disabled ---------- */
  {
    await pa.goto(`${PORTAL}/admin/users`);
    await pa.waitForSelector('[aria-label="Quản lý người dùng"]', { timeout: 15000 });
    await pa.getByLabel("Tìm kiếm người dùng").fill(ADMIN.email);
    await sleep(1000); // debounce 300ms + fetch
    const row = pa.locator("tr", { hasText: ADMIN.email }).first();
    const sel = row.locator(`[aria-label="Đổi trạng thái ${ADMIN.email}"]`);
    const resetBtn = row.getByRole("button", { name: "Gửi link reset" });
    const selDisabled = await sel.isDisabled();
    const resetDisabled = await resetBtn.isDisabled();
    const activeAdmins = Number(psql(`SELECT count(*) FROM users WHERE role='admin' AND status='active'`));
    check(
      "F01-C4: row của chính admin → select + reset đều disabled (không tự hạ chính mình qua UI)",
      selDisabled && resetDisabled && activeAdmins === 1,
      `selectDisabled=${selDisabled}, resetDisabled=${resetDisabled}, admin active duy nhất=${activeAdmins}`,
    );
  }

  /* ---------- F02-C7: 1000+ users — phân trang + search ---------- */
  {
    await pa.getByLabel("Tìm kiếm người dùng").fill("");
    await sleep(900);
    const times = [];
    let pageLabel = "";
    for (let i = 0; i < 5; i++) {
      const firstRow = await pa.locator("tbody tr").first().innerText();
      const t0 = Date.now();
      await pa.locator('[aria-label="Phân trang"]').getByRole("button", { name: "Trang sau" }).click();
      // placeholderData giữ row cũ cho tới khi data trang mới về → đợi row ĐẦU TIÊN đổi.
      await pa.waitForFunction(
        (prev) => {
          const tr = document.querySelector("tbody tr");
          return tr && tr.innerText !== prev;
        },
        firstRow,
        { timeout: 10000 },
      );
      times.push(Date.now() - t0);
      pageLabel = await pa.locator('[aria-label="Phân trang"]').innerText();
    }
    const rowsNow = await pa.locator("tbody tr").count();
    const maxMs = Math.max(...times);

    const tSearch = Date.now();
    await pa.getByLabel("Tìm kiếm người dùng").fill("fmc-bulk-");
    await pa.waitForFunction(() => {
      const el = document.querySelector("form span");
      return el && /1000/.test(el.innerText);
    }, { timeout: 10000 }).catch(() => {});
    const searchMs = Date.now() - tSearch;
    const totalLabel = await pa.locator("form span").innerText();
    const searchRows = await pa.locator("tbody tr").count();
    check(
      "F02-C7: 1000+ users — phân trang mượt + search server-side đúng tổng",
      rowsNow === 50 && maxMs < 2500 && /1[.,]0?0?0 ?người dùng|1000/.test(totalLabel.replace(/\u00a0/g, " ")) && searchRows === 50,
      `5 trang chuyển: max ${maxMs}ms, 50 row/trang=${rowsNow === 50}, search→"${totalLabel.trim()}" trong ${searchMs}ms`,
    );
  }

  /* ---------- F02-C8: status pill 3 trạng thái + đổi vi↔en ---------- */
  {
    await pa.getByLabel("Tìm kiếm người dùng").fill(pillBase);
    await pa.waitForFunction(() => document.querySelectorAll("tbody tr").length === 3, null, { timeout: 10000 }).catch(() => {});
    const pillSel = '[aria-label="Lọc trạng thái"]';
    const pillTexts = [];
    for (const email of [`${pillBase}-a`, `${pillBase}-s`, `${pillBase}-b`]) {
      const row = pa.locator("tr", { hasText: email });
      pillTexts.push((await row.locator("td:nth-child(5)").innerText()).trim());
    }
    // Màu phân biệt: variant class khác nhau giữa 3 pill.
    const classes = [];
    for (const email of [`${pillBase}-a`, `${pillBase}-s`, `${pillBase}-b`]) {
      const row = pa.locator("tr", { hasText: email });
      classes.push(await row.locator("td:nth-child(5) span").getAttribute("class"));
    }
    const distinctColors = new Set(classes).size === 3;
    // Đổi ngôn ngữ vi → en.
    await pa.goto(`${PORTAL}/preferences`);
    await pa.getByRole("button", { name: "English" }).click();
    await sleep(800);
    await pa.goto(`${PORTAL}/admin/users`);
    await pa.getByLabel("Tìm kiếm người dùng").fill(pillBase);
    await pa.waitForFunction(() => document.querySelectorAll("tbody tr").length === 3, null, { timeout: 10000 }).catch(() => {});
    const pillTextsEn = [];
    for (const email of [`${pillBase}-a`, `${pillBase}-s`, `${pillBase}-b`]) {
      const row = pa.locator("tr", { hasText: email });
      pillTextsEn.push((await row.locator("td:nth-child(5)").innerText()).trim());
    }
    const changed = JSON.stringify(pillTexts) !== JSON.stringify(pillTextsEn);
    const rawKey = pillTextsEn.some((t) => /\bweb\.|status\.|\.active\b/.test(t));
    check(
      "F02-C8 UI: pill phân biệt màu 3 trạng thái + không lộ i18n key",
      distinctColors && !rawKey,
      `màu khác nhau=${distinctColors}, vi=${JSON.stringify(pillTexts)}, không key lộ=${!rawKey}`,
    );
    check(
      "F02-C8 spec: chữ pill ĐỔI theo ngôn ngữ vi→en?",
      changed,
      `en=${JSON.stringify(pillTextsEn)} —pill HARDCODE tiếng Anh trong code (STATUS_BADGE) nên KHÔNG đổi khi đổi ngôn ngữ → gap i18n (spec muốn đổi); không crash, không key lộ`,
    );
    // Đưa ngôn ngữ về vi cho các test sau.
    await pa.goto(`${PORTAL}/preferences`);
    await pa.getByRole("button", { name: "Tiếng Việt" }).click();
    await sleep(600);
  }

  /* ---------- F03-C11: optimistic update → rollback khi BE từ chối ---------- */
  {
    const victim = `${pillBase}-a@readhead.test`;
    await pa.goto(`${PORTAL}/admin/users`);
    await pa.getByLabel("Tìm kiếm người dùng").fill(victim);
    await pa.waitForFunction(() => document.querySelectorAll("tbody tr").length === 1, null, { timeout: 10000 }).catch(() => {});
    const row = pa.locator("tr", { hasText: victim });
    await pa.route("**/admin/users/*/status", async (r) => {
      await sleep(800); // trễ đủ để quan sát optimistic flip trước khi lỗi về
      r.abort();
    });
    await row.locator(`[aria-label="Đổi trạng thái ${victim}"]`).selectOption("suspended");
    await sleep(400); // optimistic flip kịp render
    const during = (await row.locator("td:nth-child(5)").innerText()).trim();
    await pa.waitForTimeout(1500); // lỗi về → rollback
    const afterRollback = (await row.locator("td:nth-child(5)").innerText()).trim();
    const beStatus = psql(`SELECT status FROM users WHERE email='${victim}'`);
    await pa.unroute("**/admin/users/*/status");
    const toast = await pa.locator('[role="status"], [data-sonner-toast]').allInnerTexts().catch(() => []);
    check(
      "F03-C11: optimistic pill flip NGAY khi bấm → BE từ chối → row rollback về trạng thái cũ",
      /suspended/i.test(during) && /active/i.test(afterRollback) && beStatus === "active",
      `trong lúc chờ="${during}", sau rollback="${afterRollback}", DB=${beStatus}, toast=${JSON.stringify(toast).slice(0, 80)}`,
    );
  }

  /* ---------- F05-C9: telemetry lỗi mạng thường → banner + data cũ dimmed? ---------- */
  {
    await pa.goto(`${PORTAL}/admin/telemetry`);
    await pa.waitForSelector('[aria-label="Telemetry hệ thống"]', { timeout: 15000 });
    await pa.waitForSelector("text=Tổng requests AI", { timeout: 15000 });
    const total24 = (await pa.locator("section >> text=Tổng requests AI >> ..").first().innerText()).trim();
    await pa.route("**/admin/telemetry**", (r) => r.abort());
    await pa.locator('[aria-label="Khung thời gian"]').getByRole("button", { name: "7d" }).click();
    await pa.waitForSelector("text=Không tải được telemetry", { timeout: 15000 });
    const bannerVisible = await pa.getByText("Không tải được telemetry").isVisible();
    const cardsStill = await pa.locator("text=Tổng requests AI").isVisible();
    const section = pa.locator('[aria-label="Telemetry hệ thống"]');
    const dimmed = await section.evaluate((el) => {
      const dataArea = el.querySelector(".opacity-60, [class*='opacity-60']");
      return Boolean(dataArea);
    });
    await pa.unroute("**/admin/telemetry**");
    check(
      "F05-C9: ngắt mạng → banner lỗi generic + giữ data cũ, không trắng trang",
      bannerVisible && cardsStill,
      `banner=${bannerVisible}, cards cũ còn=${cardsStill}`,
    );
    check(
      "F05-C9 spec: data cũ ở trạng thái DIMMED?",
      dimmed,
      `dimmed=${dimmed} — code chỉ áp opacity-60 cho 503 SERVICE_DEGRADED, lỗi mạng thường KHÔNG dim → gap nhỏ so spec (data vẫn giữ, không crash)`,
    );
    // Phục hồi: bỏ chặn → retry tay → 7d tải đúng.
    await pa.locator('[aria-label="Khung thời gian"]').getByRole("button", { name: "7d" }).click().catch(() => {});
    await sleep(800);
  }

  /* ---------- F05-C10: đổi timeframe liên tục → kết quả cuối đúng ---------- */
  {
    for (const frame of ["30d", "24h", "30d", "7d", "24h"]) {
      await pa.locator('[aria-label="Khung thời gian"]').getByRole("button", { name: frame }).click();
      await sleep(60); // bấm liên tục thật nhanh, không chờ fetch
    }
    await pa.waitForFunction(
      () => {
        const el = [...document.querySelectorAll("p")].find((x) => /Tổng requests/i.test(x.innerText));
        return el && el.nextElementSibling && !/Skeleton/i.test(el.nextElementSibling.innerText);
      },
      { timeout: 15000 },
    ).catch(() => {});
    await sleep(1200);
    const uiTotal = (await pa.locator("section >> text=Tổng requests AI >> ..").first().innerText()).replace(/[^\d]/g, "");
    const beRes = await be("GET", "/admin/telemetry?timeframe=24h", null, adminToken);
    const beTotal = String((await beRes.json()).data.total_requests).replace(/[^\d]/g, "");
    const errors = pageErrors.length;
    check(
      "F05-C10: bấm 5 timeframe liên tục → chart không lộn xộn, số cuối = BE 24h thật",
      uiTotal === beTotal && errors === 0,
      `UI=${uiTotal} vs BE=${beTotal}, pageErrors=${errors}`,
    );
  }

  /* ---------- F06-C6: instance chưa có feedback → empty state ---------- */
  {
    psql(`DELETE FROM ai_feedback`);
    await pa.goto(`${PORTAL}/admin/feedback`);
    await pa.waitForSelector('[aria-label="Xem xét phản hồi"]', { timeout: 15000 });
    await sleep(700);
    const empty = await pa.getByText("Chưa có phản hồi nào").isVisible();
    check("F06-C6: instance chưa có feedback → empty state rõ ràng", empty, `emptyState="${empty ? "Chưa có phản hồi nào" : "KHÔNG hiện"}"`);
  }

  /* ---------- Seed 1000 feedback + F06-C1/C2/C7 ---------- */
  const cid = psql(
    `INSERT INTO conversations (user_id, title, page_url) VALUES ('${U.uid}', 'Feedback seed conv', 'https://example.com/fb') RETURNING id`,
  );
  psql(
    `INSERT INTO messages (conversation_id, sender_role, content) SELECT '${cid}', 'assistant', 'Câu trả lời mẫu ' || i FROM generate_series(1, 20) i`,
  );
  psql(
    `INSERT INTO ai_feedback (user_id, message_id, rating, report_reason, comment)
     SELECT '${U.uid}', m.id,
       CASE WHEN g % 3 = 0 THEN 'unhelpful' ELSE 'helpful' END,
       CASE WHEN g % 4 = 0 THEN 'inaccurate' WHEN g % 5 = 0 THEN 'other' WHEN g % 6 = 0 THEN 'hallucination' ELSE NULL END,
       CASE WHEN g % 10 = 0 THEN 'Liên hệ john.doe@example.com để biết thêm chi tiết về gói dịch vụ premium.' ELSE NULL END
     FROM generate_series(1, 1000) g
     CROSS JOIN LATERAL (SELECT id FROM messages WHERE conversation_id='${cid}' OFFSET (g % 20) LIMIT 1) m`,
  );
  const fbTotal = Number(psql(`SELECT count(*) FROM ai_feedback`));
  console.log(`setup: seed ${fbTotal} feedback rows`);

  {
    await pa.goto(`${PORTAL}/admin/feedback`);
    await pa.waitForSelector("article", { timeout: 15000 });
    // F06-C2: KHÔNG có "% satisfaction".
    const bodyText = await pa.locator('[aria-label="Xem xét phản hồi"]').innerText();
    check(
      "F06-C2: KHÔNG tồn tại metric '% satisfaction' (tránh sai lệch pagination)",
      !/satisfaction|sự hài lòng/i.test(bodyText),
      `search 'satisfaction' trong toàn trang = 0 match`,
    );

    // F06-C7: chuyển trang liên tục ×5, đo thời gian, tally vẫn page-local.
    const times = [];
    let tallyConsistent = true;
    for (let i = 0; i < 5; i++) {
      const firstArticle = await pa.locator("article").first().innerText();
      const t0 = Date.now();
      await pa.locator('[aria-label="Phân trang"]').getByRole("button", { name: "Trang sau" }).click();
      await pa.waitForFunction(
        (prev) => {
          const art = document.querySelector("article");
          return art && art.innerText !== prev;
        },
        firstArticle,
        { timeout: 10000 },
      );
      times.push(Date.now() - t0);
      await sleep(300);
      // Tally page-local: đếm DOM rows helpful so với con số hiển thị.
      const counts = await pa.evaluate(() => {
        const articles = [...document.querySelectorAll("article")];
        const helpful = articles.filter((a) => /Helpful/.test(a.innerText) && !/Unhelpful/.test(a.innerText)).length;
        const m = document.querySelector('[aria-label="Xem xét phản hồi"]').innerText.match(/(\d+) helpful \(trang này\)/);
        return { helpful, shown: m ? Number(m[1]) : -1 };
      });
      if (counts.helpful !== counts.shown) tallyConsistent = false;
    }
    const maxMs = Math.max(...times);
    check(
      "F06-C7: 1000+ feedback — phân trang mượt + tally chỉ tính trang hiện tại",
      maxMs < 2500 && tallyConsistent,
      `5 trang: max ${maxMs}ms, tally khớp DOM mọi trang=${tallyConsistent}`,
    );

    // F06-C1: tally của trang hiện tại == số row trên trang đó (trang 1).
    await pa.goto(`${PORTAL}/admin/feedback`);
    await pa.waitForSelector("article", { timeout: 15000 });
    const page1 = await pa.evaluate(() => {
      const articles = [...document.querySelectorAll("article")];
      const helpful = articles.filter((a) => /Helpful/.test(a.innerText) && !/Unhelpful/.test(a.innerText)).length;
      const unhelpful = articles.filter((a) => /Unhelpful/.test(a.innerText)).length;
      const text = document.querySelector('[aria-label="Xem xét phản hồi"]').innerText;
      const h = text.match(/(\d+) helpful \(trang này\)/);
      const u = text.match(/(\d+) unhelpful \(trang này\)/);
      return { rows: articles.length, helpful, unhelpful, shownH: h ? Number(h[1]) : -1, shownU: u ? Number(u[1]) : -1 };
    });
    check(
      "F06-C1: helpful/unhelpful tally = tổng các row TRANG HIỆN TẠI (không phải toàn bộ)",
      page1.rows === 50 && page1.helpful === page1.shownH && page1.unhelpful === page1.shownU,
      `trang 1: ${page1.rows} rows; helpful DOM=${page1.helpful} vs hiển thị=${page1.shownH}; unhelpful DOM=${page1.unhelpful} vs hiển thị=${page1.shownU}`,
    );
  }

  check("F06 kèm theo: toàn phiên admin không pageerror", pageErrors.length === 0, `pageErrors=${pageErrors.length}`);

  /* ---------- F01-C1: user thường gõ /admin ---------- */
  {
    const ctxUser = await chromium.launchPersistentContext(PROFILE_USER, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const pu = ctxUser.pages()[0] ?? (await ctxUser.newPage());
    pu.on("pageerror", (e) => pageErrors.push(`user: ${String(e).slice(0, 140)}`));
    await uiLogin(pu, U);
    let adminFlash = false;
    const sampler = setInterval(() => {
      pu.locator('[aria-label="Quản lý người dùng"]').isVisible().then((v) => { if (v) adminFlash = true; }).catch(() => {});
    }, 80);
    await pu.goto(`${PORTAL}/admin`);
    await sleep(2500);
    clearInterval(sampler);
    const url = pu.url();
    const bodyText = await pu.evaluate(() => document.body.innerText.slice(0, 400));
    const hasToast = /không có quyền|access denied|bị từ chối|chỉ dành cho admin/i.test(bodyText);
    check(
      "F01-C1: user thường gõ tay /admin → redirect về portal + KHÔNG flash bảng admin",
      !/\/admin/.test(url) && !adminFlash,
      `url cuối=${url}, admin table ever visible=${adminFlash}`,
    );
    check(
      "F01-C1 spec: có toast denied?",
      hasToast,
      `toast detect=${hasToast} — RequireAdmin chỉ Navigate (không fire toast) → gap nhỏ so spec nếu false`,
    );
    await ctxUser.close();
  }

  console.log("cleanup: probe users fmc-* đã dọn (cascade 1000 users + feedback + messages)");
  psql(`DELETE FROM users WHERE email LIKE 'fmc-%'`);
  psql(`DELETE FROM ai_feedback`);
  await ctxAdmin.close();
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fmc-%'`);
    psql(`DELETE FROM ai_feedback`);
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
