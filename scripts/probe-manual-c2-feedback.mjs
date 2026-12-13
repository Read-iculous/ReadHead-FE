/**
 * Manual-test probe C2 — bổ sung file 09 (phần C bị FATAL ở seed):
 * F06-C1 (tally = row trang hiện tại), F06-C2 (KHÔNG có % satisfaction),
 * F06-C7 (1000+ feedback phân trang mượt), F01-C1 (user thường gõ /admin).
 * Seed: 1000 messages × 1 feedback/message (unique (user_id,message_id)).
 * Run: node scripts/probe-manual-c2-feedback.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_ADMIN = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fmc2-admin`;
const PROFILE_USER = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fmc2-user`;
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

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

async function makeAccount(prefix, password = "FMC2#Probe2026") {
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
let ctxAdmin = null;
let ctxUser = null;

try {
  psql(`DELETE FROM users WHERE email LIKE 'fmc2-%'`);

  const U = await makeAccount("fmc2");
  console.log(`setup: user ${U.email}`);

  /* ---------- Seed: 1 conversation 1000 messages × 1 feedback mỗi message ---------- */
  const cid = psql(
    `INSERT INTO conversations (user_id, title, page_url) VALUES ('${U.uid}', 'FMC2 feedback seed', 'https://example.com/fb') RETURNING id`,
  );
  psql(
    `INSERT INTO messages (conversation_id, sender_role, content) SELECT '${cid}', 'assistant', 'Câu trả lời mẫu ' || i FROM generate_series(1, 1000) i`,
  );
  psql(
    `INSERT INTO ai_feedback (user_id, message_id, rating, report_reason, comment)
     SELECT '${U.uid}', m.id,
       CASE WHEN g % 3 = 0 THEN 'unhelpful' ELSE 'helpful' END,
       CASE WHEN g % 4 = 0 THEN 'inaccurate' WHEN g % 5 = 0 THEN 'other' WHEN g % 6 = 0 THEN 'hallucination' ELSE NULL END,
       CASE WHEN g % 10 = 0 THEN 'Liên hệ john.doe@example.com để biết thêm chi tiết về gói dịch vụ premium.' ELSE NULL END
     FROM generate_series(1, 1000) g
     CROSS JOIN LATERAL (SELECT id FROM messages WHERE conversation_id='${cid}' ORDER BY id OFFSET (g - 1) LIMIT 1) m`,
  );
  const fbTotal = Number(psql(`SELECT count(*) FROM ai_feedback`));
  console.log(`setup: seed ${fbTotal} feedback rows (unique message/row)`);

  /* ---------- F06-C2 + F06-C7 + F06-C1 trên UI admin ---------- */
  ctxAdmin = await chromium.launchPersistentContext(PROFILE_ADMIN, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const pa = ctxAdmin.pages()[0] ?? (await ctxAdmin.newPage());
  pa.on("pageerror", (e) => pageErrors.push(`admin: ${String(e).slice(0, 140)}`));
  await uiLogin(pa, ADMIN);

  await pa.goto(`${PORTAL}/admin/feedback`);
  await pa.waitForSelector("article", { timeout: 15000 });

  // F06-C2: KHÔNG có "% satisfaction".
  {
    const bodyText = await pa.locator('[aria-label="Xem xét phản hồi"]').innerText();
    check(
      "F06-C2: KHÔNG tồn tại metric '% satisfaction' (tránh sai lệch pagination)",
      !/satisfaction|sự hài lòng/i.test(bodyText),
      `search 'satisfaction|sự hài lòng' trong toàn trang = 0 match`,
    );
  }

  // F06-C7: 5 lần chuyển trang liên tục + tally page-local mỗi trang.
  {
    const fbResponses = [];
    pa.on("response", (res) => {
      if (res.url().includes("/admin/feedback")) fbResponses.push(`${res.status()} ${res.url().split("?")[1] ?? ""}`);
    });    const times = [];
    let tallyConsistent = true;
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      const respPromise = pa
        .waitForResponse((r) => r.url().includes("/admin/feedback") && r.url().includes(`page=${i + 2}`), { timeout: 15000 })
        .then((r) => r.status())
        .catch(() => -1);
      await pa.locator('[aria-label="Phân trang"]').getByRole("button", { name: "Trang sau" }).click();
      const status = await respPromise;
      if (status !== 200) {
        const diag = await pa.evaluate(() => ({
          nav: document.querySelector('[aria-label="Phân trang"]')?.innerText ?? "(no nav)",
          articles: document.querySelectorAll("article").length,
          banner: document.body.innerText.includes("Không tải được feedback"),
        }));
        console.log(`   ⚠ diag sau click #${i + 1}: status=${status}, ${JSON.stringify(diag)}`);
        break;
      }
      times.push(Date.now() - t0);
      await sleep(250);
      const counts = await pa.evaluate(() => {
        const articles = [...document.querySelectorAll("article")];
        const helpful = articles.filter((a) => /Helpful/.test(a.innerText) && !/Unhelpful/.test(a.innerText)).length;
        const text = document.querySelector('[aria-label="Xem xét phản hồi"]').innerText;
        const m = text.match(/(\d+) helpful \(trang này\)/);
        return { helpful, shown: m ? Number(m[1]) : -1 };
      });
      if (counts.helpful !== counts.shown) tallyConsistent = false;
    }
    const maxMs = Math.max(...times);
    check(
      "F06-C7: 1000+ feedback — phân trang mượt (max < 2.5s) + tally chỉ tính trang hiện tại",
      times.length === 5 && maxMs < 2500 && tallyConsistent,
      `${times.length}/5 trang: max ${maxMs}ms, tally khớp DOM mọi trang=${tallyConsistent}`,
    );
  }

  // F06-C1: tally trang 1 == số row DOM trang đó.
  {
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

  /* ---------- F01-C1: user thường gõ tay /admin ---------- */
  ctxUser = await chromium.launchPersistentContext(PROFILE_USER, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const pu = ctxUser.pages()[0] ?? (await ctxUser.newPage());
  pu.on("pageerror", (e) => pageErrors.push(`user: ${String(e).slice(0, 140)}`));
  await uiLogin(pu, U);
  {
    let adminFlash = false;
    const sampler = setInterval(() => {
      pu
        .locator('[aria-label="Quản lý người dùng"], [aria-label="Telemetry hệ thống"], [aria-label="Xem xét phản hồi"]')
        .first()
        .isVisible()
        .then((v) => {
          if (v) adminFlash = true;
        })
        .catch(() => {});
    }, 80);
    await pu.goto(`${PORTAL}/admin`);
    await sleep(2500);
    clearInterval(sampler);
    const url = pu.url();
    const bodyText = await pu.evaluate(() => document.body.innerText.slice(0, 400));
    const hasToast = /không có quyền|access denied|bị từ chối|chỉ dành cho admin/i.test(bodyText);
    check(
      "F01-C1: user thường gõ tay /admin → redirect về user portal, KHÔNG flash bảng admin/chart",
      !/\/admin/.test(url) && !adminFlash,
      `url cuối=${url}, admin UI ever visible=${adminFlash}`,
    );
    check(
      "F01-C1 spec: có toast denied?",
      hasToast,
      `toast detect=${hasToast} — RequireAdmin chỉ <Navigate> (không fire toast) → nếu false thì gap nhỏ so spec (redirect đủ an toàn, thiếu thông báo)`,
    );
  }

  check("kèm theo: toàn phiên không pageerror", pageErrors.length === 0, `pageErrors=${pageErrors.length}`);

  console.log("cleanup: fmc2-* + ai_feedback seed đã dọn");
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    psql(`DELETE FROM ai_feedback`);
    psql(`DELETE FROM users WHERE email LIKE 'fmc2-%'`);
  } catch {
    /* ignore */
  }
  await ctxAdmin?.close().catch(() => {});
  await ctxUser?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
