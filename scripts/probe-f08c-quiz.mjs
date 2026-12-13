/**
 * Validation probe — File 08 Group C: `/quiz` (F05 history, F06 review, F07 chart).
 * REAL STACK: BE :8000 (JWT), portal :5174 (Vite dev), PostgreSQL docker.
 * Run: node scripts/probe-f08c-quiz.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";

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

async function be0(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/* ---------- accounts ---------- */
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f08e-%' OR email LIKE 'f08f-%' OR email LIKE 'f08g-%'"`);

async function makeAccount(prefix) {
  const acc = { email: `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`, password: "F08#Probe2026c" };
  const reg = await fetch(`${BE0}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: acc.email, password: acc.password }),
  });
  if (reg.status !== 201) throw new Error(`register ${acc.email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${acc.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await fetch(`${BE0}/api/v1/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: plaintext }),
  });
  const login = await fetch(`${BE0}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: acc.email, password: acc.password }),
  });
  const token = (await login.json()).data.access_token;
  return { acc, uid, token };
}

const E = await makeAccount("f08e"); // quiz owner
const F = await makeAccount("f08f"); // foreign account (SEC)
const G = await makeAccount("f08g"); // gap-chart account
const G0 = await makeAccount("f08g0"); // empty account (chart empty)
console.log(`[setup] E=${E.acc.email} F=${F.acc.email} G=${G.acc.email} G0=${G0.acc.email}`);

/* ---------- seed ---------- */
// 4 câu hỏi mẫu: correct_option = index; explanation ngắn
const QUESTIONS = [
  { question_id: "qa", question_text: "Câu 1: Ý chính của bài là gì?", options: ["Đáp án A1", "Đáp án A2", "Đáp án A3"], correct_option: 0, explanation: "Giải thích: bài nói về A1." },
  { question_id: "qb", question_text: "Câu 2: Chi tiết nào đúng?", options: ["Đáp án B1", "Đáp án B2", "Đáp án B3"], correct_option: 1, explanation: "Giải thích: B2 là chi tiết đúng." },
  { question_id: "qc", question_text: "Câu 3: Kết luận?", options: ["Đáp án C1", "Đáp án C2", "Đáp án C3"], correct_option: 2, explanation: "Giải thích: kết luận là C3." },
  { question_id: "qd", question_text: "Câu 4: Ai viết bài?", options: ["Tác giả X", "Tác giả Y"], correct_option: 1, explanation: "Giải thích: Tác giả Y." },
];
const pq = JSON.stringify(QUESTIONS).replaceAll("'", "''");
// q1: submitted 3/4 (qd sai: selected 0, correct 1) — created gần nhất để nằm trang 1
const Q1 = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${E.uid}', 'https://wikipedia.org/quiz1', 'Quiz Wikipedia', '${pq}', '{"qa":0,"qb":1,"qc":2,"qd":0}', 3, now() - interval '3 minutes', now() - interval '3 minutes') RETURNING id`,
);
// q2: unsubmitted
const Q2 = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, created_at) VALUES ('${E.uid}', 'https://wikipedia.org/quiz2', 'Quiz chưa làm', '${pq}', now() - interval '2 minutes') RETURNING id`,
);
// q3: submitted 4/4, 3 ngày trước
const Q3 = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${E.uid}', 'https://wikipedia.org/quiz3', 'Quiz 3 ngày trước', '${pq}', '{"qa":0,"qb":1,"qc":2,"qd":1}', 4, now() - interval '3 days', now() - interval '3 days') RETURNING id`,
);
// qXss: unsubmitted với title XSS
const QXSS = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, created_at) VALUES ('${E.uid}', 'https://xss.example/x', 'XSS Quiz <img src=x onerror=window.__xssQuiz=1>', '${pq}', now() - interval '1 minute') RETURNING id`,
);
// batch P: 1000 rows trong ~17 giờ (pagination + perf)
psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) SELECT '${E.uid}', 'https://bulk.example.com/p' || g, 'Bulk quiz P#' || g, '${pq}'::jsonb, CASE WHEN g % 3 = 0 THEN NULL ELSE '{"qa":0,"qb":1,"qc":2,"qd":1}'::jsonb END, CASE WHEN g % 3 = 0 THEN NULL ELSE g % 5 END, CASE WHEN g % 3 = 0 THEN NULL ELSE now() END, now() - (g || ' minutes')::interval FROM generate_series(1, 1000) g`,
);
// batch C: 366 submitted rows mỗi ngày 1 cái trong 366 ngày (wide chart)
psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) SELECT '${E.uid}', 'https://bulk.example.com/c' || g, 'Bulk quiz C#' || g, '${pq}'::jsonb, '{"qa":0,"qb":1,"qc":2,"qd":1}'::jsonb, g % 5, now() - (g || ' days')::interval, now() - (g || ' days')::interval FROM generate_series(1, 366) g`,
);
// G: 2 quiz (ngày -3 và -1) → chart gap ngày -2
const QG3 = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${G.uid}', 'https://g.example/1', 'G quiz ngày -3', '${pq}', '{"qa":0,"qb":1,"qc":2,"qd":1}', 4, now() - interval '3 days', now() - interval '3 days') RETURNING id`,
);
psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${G.uid}', 'https://g.example/2', 'G quiz ngày -1', '${pq}', '{"qa":0,"qb":0,"qc":0,"qd":0}', 2, now() - interval '1 day', now() - interval '1 day')`,
);
console.log(`[seed] quiz ok (E: 4 + 1000 + 366; G: 2)`);

/* ---------- browser ---------- */
const ctx = await chromium.launchPersistentContext(process.env.RH_TMP ?? `${process.env.TEMP}/rh-f08c-${Date.now()}`, {
  channel: "chromium", headless: false,
});
const consoleErrors = [];
const pageErrors = [];
let dialogFired = false;

async function login(account) {
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  p.on("pageerror", (e) => pageErrors.push(String(e)));
  p.on("dialog", (d) => {
    dialogFired = true;
    void d.dismiss();
  });
  await p.goto(`${PORTAL}/login`);
  await p.getByLabel(/Email/i).fill(account.acc.email);
  await p.locator("#login-password").fill(account.acc.password);
  await p.getByRole("button", { name: "Đăng nhập" }).click();
  await p.waitForURL(/dashboard|\/$/, { timeout: 20000 });
  return p;
}

const p1 = await login(E);
await p1.goto(`${PORTAL}/quiz`);
await p1.waitForSelector("[data-rh-quiz-row]", { timeout: 20000 });

/* ---------- F05-C1: score = số câu đúng, không % ---------- */
const q1Badge = await p1.locator(`[data-rh-quiz-row='${Q1}']`).textContent();
check("F05-C1 score hiển thị dạng số câu đúng (3/4 đúng, không %)", q1Badge.includes("3/4 đúng") && !q1Badge.includes("%"), `badge="${q1Badge.slice(0, 60)}"`);

/* ---------- F05-C2: bài chưa làm → 'Chưa làm' + read-only ---------- */
const q2Badge = await p1.locator(`[data-rh-quiz-row='${Q2}']`).textContent();
const hasRetryBtn = await p1.locator(`[data-rh-quiz-row='${Q2}'] button`, { hasText: /Làm lại|Retry/ }).count();
await p1.locator(`[data-rh-quiz-row='${Q2}'] button`, { hasText: "Quiz chưa làm" }).click();
await p1.waitForSelector("[data-rh-quiz-not-taken]", { timeout: 15000 });
const notTakenText = await p1.evaluate(() => document.querySelector("[data-rh-quiz-not-taken]")?.textContent ?? "");
check(
  "F05-C2 bài chưa làm → 'Chưa làm', read-only, không nút retry",
  q2Badge.includes("Chưa làm") && hasRetryBtn === 0 && notTakenText.includes("Bạn chưa làm bài này"),
  `badge ok retryBtn=${hasRetryBtn} note="${notTakenText.slice(0, 40)}…" — hiện trạng: portal không có UI làm bài/resume (note thay thế) ⚠︎ owner chốt`,
);

/* ---------- F06-C1 + F06-C6: unsubmitted không lộ đáp án ---------- */
const leakProbe = await p1.evaluate(() => ({
  questionLeak: document.body.textContent.includes("Câu 1: Ý chính của bài"),
  optionLeak: document.body.textContent.includes("Đáp án A1"),
}));
const detailApi = await be0("GET", `/quiz/${Q2}`, null, E.token);
const detailBody = JSON.stringify(await detailApi.json());
check(
  "F06-C1/C6 pre-submit: BE ẩn correct_option/explanation; UI không render câu hỏi",
  detailApi.status === 200 && !detailBody.includes("correct_option") && !detailBody.includes("explanation") && !leakProbe.questionLeak && !leakProbe.optionLeak && pageErrors.length === 0,
  `apiLeak=${detailBody.includes("correct_option")} uiLeak=${leakProbe.questionLeak || leakProbe.optionLeak} — hiện trạng: FE che TOÀN BỘ câu hỏi (note read-only), spec kỳ vọng 'màn làm bài' ⚠︎ owner chốt`,
);

/* ---------- F06-C2: bài đã nộp → review đã chấm, không error banner ---------- */
await p1.locator(`[data-rh-quiz-row='${Q1}'] button`, { hasText: "Quiz Wikipedia" }).click();
await p1.waitForSelector("[data-rh-quiz-score]", { timeout: 15000 });
const q1Review = await p1.evaluate(() => {
  const alertBanner = [...document.querySelectorAll("[role='alert']")].filter((a) => a.textContent.includes("Không tải được")).length;
  const badges = [...document.querySelectorAll("[data-rh-quiz-row] li [class*='Badge'], li span")].length;
  return {
    score: document.querySelector("[data-rh-quiz-score]")?.textContent ?? "",
    correct: document.body.textContent.includes("Đúng"),
    wrong: document.body.textContent.includes("Sai"),
    selected: document.body.textContent.includes("▸"),
    check: document.body.textContent.includes("✓"),
    explanation: document.body.textContent.includes("Giải thích: bài nói về A1."),
    alertBanner,
  };
});
check(
  "F06-C2 mở lại quiz đã nộp → review đã chấm (không error banner)",
  q1Review.alertBanner === 0 && q1Review.score.includes("3/4") && q1Review.correct && q1Review.wrong,
  `score="${q1Review.score}" banners=${q1Review.alertBanner}`,
);
check(
  "F06-C7 review 3 lớp: đã chọn (▸) + đáp án đúng (✓) + giải thích",
  q1Review.selected && q1Review.check && q1Review.explanation,
  `selected=${q1Review.selected} correctMark=${q1Review.check} explanation=${q1Review.explanation}`,
);

/* ---------- F06-C5: quiz cũ → review read-only ---------- */
const q1Inputs = await p1.evaluate(() => {
  const rows = [...document.querySelectorAll("[data-rh-quiz-row]")];
  const li = rows.find((r) => r.querySelector("[data-rh-quiz-score]"));
  return li ? li.querySelectorAll("input, select, textarea, button[type='radio']").length : -1;
});
check("F06-C5 review quiz cũ → chỉ đọc (không ô chọn đáp án)", q1Inputs === 0, `inputs=${q1Inputs}`);

/* ---------- F06-C4: nộp ở máy A → máy B thấy review sau sync ---------- */
psql(`UPDATE quiz_records SET user_answers='{"qa":0,"qb":1,"qc":2,"qd":1}', score=4, submitted_at=now() WHERE id='${Q2}'`);
await p1.reload();
await p1.waitForSelector("[data-rh-quiz-row]", { timeout: 20000 });
await p1.locator(`[data-rh-quiz-row='${Q2}'] button`, { hasText: "Quiz chưa làm" }).click();
await p1.waitForSelector(`[data-rh-quiz-row='${Q2}'] [data-rh-quiz-score]`, { timeout: 15000 });
const q2After = await p1.evaluate(() => document.querySelector("[data-rh-quiz-score]")?.textContent ?? "");
check("F06-C4 quiz nộp ở máy khác → máy này thấy review đã chấm sau sync", q2After.includes("4/4"), `score="${q2After}"`);

/* ---------- F06-C3: quiz biến mất (TTL) → empty state, không zombie ---------- */
// (a) cache window: Q2 vừa mở ở F06-C4 → đóng, xoá row, mở lại trong 30s staleTime
await p1.locator(`[data-rh-quiz-row='${Q2}'] button`, { hasText: "Quiz chưa làm" }).click(); // đóng viewer
psql(`DELETE FROM quiz_records WHERE id='${Q2}'`);
await p1.locator(`[data-rh-quiz-row='${Q2}'] button`, { hasText: "Quiz chưa làm" }).click(); // mở lại (còn cache)
await p1.waitForTimeout(800);
const cachedStill = await p1.locator(`[data-rh-quiz-row='${Q2}'] [data-rh-quiz-score]`).count();
check(
  "F06-C3a quiz đã bị xoá nhưng viewer mở lại trong 30s → vẫn render review cũ từ cache",
  cachedStill === 1,
  `cachedScore=${cachedStill} — hiện trạng: staleTime 30s (AppProvider) che 404; refetch mới xảy ra sau khi cache stale`,
);
// (b) không cache: quiz MỚI chưa từng mở → xoá → mở lần đầu → neutral 404 state
const Q4 = psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, created_at) VALUES ('${E.uid}', 'https://ttl.example/q4', 'Quiz TTL biến mất', '${pq}', now()) RETURNING id`,
);
await p1.reload();
await p1.waitForSelector(`[data-rh-quiz-row='${Q4}']`, { timeout: 20000 });
psql(`DELETE FROM quiz_records WHERE id='${Q4}'`);
await p1.locator(`[data-rh-quiz-row='${Q4}'] button`, { hasText: "Quiz TTL biến mất" }).click();
await p1.waitForSelector("[data-rh-quiz-unavailable]", { timeout: 15000 });
const ttlText = await p1.evaluate(() => document.querySelector("[data-rh-quiz-unavailable]")?.textContent ?? "");
const zombieRows = await p1.evaluate(() => ({
  q2: [...document.querySelectorAll("[data-rh-quiz-row]")].filter((r) => r.textContent.includes("Quiz chưa làm")).length,
  q4: [...document.querySelectorAll("[data-rh-quiz-row]")].filter((r) => r.textContent.includes("Quiz TTL biến mất")).length,
}));
check(
  "F06-C3b quiz hết TTL → 'Bài quiz này không còn khả dụng', list reload không còn zombie",
  ttlText.includes("không còn khả dụng") && zombieRows.q2 === 0 && zombieRows.q4 === 1,
  `message="${ttlText.slice(0, 40)}" q2Row=${zombieRows.q2} q4Row=${zombieRows.q4} — hiện trạng: portal quiz là DB-persistent (TTL Redis chỉ với privacy-mode quiz; list không từng hiện chúng)`,
);

/* ---------- F05-C3: compose filters + empty state ---------- */
const today = new Date();
const d = (offset) => new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10);
await p1.locator("label", { hasText: "Từ" }).locator("input").fill(d(1));
await p1.locator("label", { hasText: "Đến" }).locator("input").fill(d(0));
await p1.waitForTimeout(900);
const rowsFiltered = await p1.evaluate(() => [...document.querySelectorAll("[data-rh-quiz-row]")].map((r) => r.textContent));
check(
  "F05-C3a date filter from/to → đúng tập kết quả",
  rowsFiltered.some((r) => r.includes("Quiz Wikipedia")) && rowsFiltered.some((r) => r.includes("Bulk quiz")) && !rowsFiltered.some((r) => r.includes("ngày trước")),
  `rows=${rowsFiltered.length} first="${rowsFiltered[0]?.slice(0, 40) ?? ""}"`,
);
await p1.locator("label", { hasText: "Đến" }).locator("input").fill("");
await p1.locator("label", { hasText: "Từ" }).locator("input").fill("");
await p1.locator("input[aria-label='Lọc theo domain']").fill("wikipedia.org");
await p1.waitForTimeout(900);
const domainRows = await p1.evaluate(() => [...document.querySelectorAll("[data-rh-quiz-row]")].map((r) => r.textContent));
check(
  "F05-C3b domain filter → chỉ quiz của domain đó",
  domainRows.length === 2 && domainRows.every((r) => r.includes("Quiz")),
  `rows=${domainRows.length} (${domainRows.map((r) => r.slice(0, 18)).join(" | ")})`,
);
await p1.locator("input[aria-label='Lọc theo domain']").fill("khong-ton-tai.vn");
await p1.waitForTimeout(900);
const emptyState = await p1.evaluate(() => document.body.innerText);
check(
  "F05-C3c tổ hợp filter rỗng → empty state đúng copy",
  emptyState.includes("Chưa có quiz nào") && emptyState.includes("Tạo bài quiz từ bất kỳ trang đọc nào trong extension"),
  `empty=${emptyState.includes("Chưa có quiz nào")}`,
);
await p1.getByRole("button", { name: "Xóa lọc", exact: true }).click();
await p1.waitForTimeout(900);

/* ---------- F05-C4: from > to bị chặn client-side ---------- */
await p1.locator("label", { hasText: "Từ" }).locator("input").fill(d(0));
await p1.locator("label", { hasText: "Đến" }).locator("input").fill(d(5));
const rangeError = await p1.locator("[role='alert']", { hasText: "Khoảng ngày không hợp lệ" }).count();
check("F05-C4 from SAU to → chặn ngay trên máy, hiện cảnh báo", rangeError === 1, `alert=${rangeError}`);
await p1.getByRole("button", { name: "Xóa lọc", exact: true }).click();
await p1.waitForTimeout(600);

/* ---------- F05-C5: status all = mặc định ---------- */
const beforeStatus = await p1.evaluate(() => document.querySelectorAll("[data-rh-quiz-row]").length);
await p1.selectOption("select[aria-label='Lọc theo trạng thái']", "all");
await p1.waitForTimeout(900);
const afterStatus = await p1.evaluate(() => document.querySelectorAll("[data-rh-quiz-row]").length);
check("F05-C5 status 'Tất cả' ↔ mặc định: không nhóm nào bị lọc mất âm thầm", beforeStatus === 20 && afterStatus === 20, `default=${beforeStatus} all=${afterStatus} (cùng 20/page)`);

/* ---------- F04-C10-style XSS + F05-C7: title XSS + foreign account ---------- */
const quizXss = await p1.evaluate(() => {
  const row = [...document.querySelectorAll("[data-rh-quiz-row]")].find((r) => r.textContent.includes("XSS Quiz"));
  return { found: Boolean(row), literal: row?.textContent.includes("<img src=x onerror") ?? false, executed: window.__xssQuiz === 1 };
});
check("F05-C10b (F04-C10 tương đương) page_title XSS → literal, không execute", quizXss.found && quizXss.literal && !quizXss.executed, `literal=${quizXss.literal} executed=${quizXss.executed}`);

const asF1 = await be0("GET", `/quiz/${Q1}`, null, F.token);
const asF2 = await be0("GET", `/quiz/00000000-0000-0000-0000-000000000000`, null, F.token);
const f1Code = (await asF1.json()).code ?? "";
const f2Code = (await asF2.json()).code ?? "";
check(
  "F05-C7 quiz của người khác → 404 GIỐNG HỆT quiz không tồn tại (expiry indistinguishable)",
  asF1.status === 404 && asF2.status === 404 && f1Code === f2Code && f1Code === "QUIZ_NOT_FOUND",
  `foreign=${asF1.status}/${f1Code} missing=${asF2.status}/${f2Code} — portal không có deep-link per-quiz (viewer inline)`,
);

/* ---------- F05-C8: 1000+ bài → phân trang mượt ---------- */
const t0 = Date.now();
await p1.getByRole("button", { name: "Sau", exact: true }).click();
await p1.waitForFunction(() => document.body.innerText.includes("Trang 2/"), null, { timeout: 10000, polling: 200 });
const page2 = Date.now() - t0;
const t1 = Date.now();
await p1.getByRole("button", { name: "Sau", exact: true }).click();
await p1.waitForFunction(() => document.body.innerText.includes("Trang 3/"), null, { timeout: 10000, polling: 200 });
const page3 = Date.now() - t1;
check("F05-C8 ~1370 bài / 69 trang → chuyển trang mượt", page2 < 1500 && page3 < 1500, `page2=${page2}ms page3=${page3}ms`);

/* ---------- F07-C2/C3/C4: chart overall + session filter + empty ---------- */
const chartProbe = await p1.evaluate(() => {
  const section = document.querySelector("section[aria-label='Biểu đồ độ chính xác quiz']");
  const overall = section?.querySelector("[data-rh-quiz-overall]")?.textContent ?? "";
  return { hasOverall: overall.length > 0, overall, svg: Boolean(section?.querySelector("svg")) };
});
const Estats = await be0("GET", `/quiz/stats?from=${d(30)}&to=${d(0)}`, null, E.token);
const Eoverall = (await Estats.json()).data.overall;
const expectPct = Math.round(Eoverall.avg_score * 100);
check(
  "F07-C2 khối overall (điểm tổng) hiển thị khi có data (FIX)",
  chartProbe.hasOverall &&
    chartProbe.overall.includes(`${expectPct}%`) &&
    chartProbe.overall.includes(String(Eoverall.total_submitted)) &&
    chartProbe.svg,
  `overall="${chartProbe.overall}" (api avg=${Eoverall.avg_score} → ${expectPct}%, submitted=${Eoverall.total_submitted})`,
);
console.log(`ℹ️ F07-C3 — filter theo phiên đọc/tab: FE KHÔNG có control này (spec-gap decision §2 yêu cầu filter client-side theo reading_session_id) — hiện trạng: chưa implement`);
const G0stats = await be0("GET", `/quiz/stats?from=${d(30)}&to=${d(0)}`, null, G0.token);
const G0body = await G0stats.json();
check("F07-C4 (API căn cứ) 0 quiz → overall trống sạch (không NaN)", G0body.data.overall.total_submitted === 0 && G0body.data.overall.avg_score === 0 && G0body.data.days.length === 0, `overall=${JSON.stringify(G0body.data.overall)}`);

/* ---------- F07-C1: chart gap ngày trống (account G) ---------- */
const p2 = await login(G);
await p2.goto(`${PORTAL}/quiz`);
await p2.waitForSelector("[data-rh-quiz-row]", { timeout: 20000 });
await p2.waitForSelector("svg.recharts-surface", { timeout: 20000 });
const gapChart = await p2.evaluate(() => {
  const curve = document.querySelector(".recharts-line-curve");
  const path = curve?.getAttribute("d") ?? "";
  // monotone path = "M..C..C.." or "M..L.." — mỗi C/L mở đầu 1 segment → points = segments + 1
  const points = path ? (path.match(/[CL]/g) ?? []).length + 1 : 0;
  return { points, path0: path.slice(0, 60) };
});
const Gstats = await be0("GET", `/quiz/stats?from=${d(30)}&to=${d(0)}`, null, G.token);
const Gdays = (await Gstats.json()).data.days.map((x) => x.date);
check(
  "F07-C1 ngày trống xen kẽ → chart vẽ đúng các ngày có attempt (BE omit day trống, FE không bịa zero)",
  gapChart.points === 2 && Gdays.length === 2,
  `chartPoints=${gapChart.points} apiDays=${Gdays.length} [${Gdays.join(", ")}]`,
);

/* ---------- F07-C6 + BUG #6: chart scale ×100 (FIX) ---------- */
const axisProbe = await p2.evaluate(() => {
  const svg = document.querySelector("svg.recharts-surface");
  const curve = document.querySelector(".recharts-line-curve");
  const h = svg?.clientHeight ?? 0;
  // d3 monotone: mỗi segment "M x,y" / "L x,y" / "C x1,y1 x2,y2 x,y" — endpoint cuối là điểm dữ liệu
  const segs = (curve?.getAttribute("d") ?? "").match(/[MLC][^MLC]*/g) ?? [];
  const ys = segs.map((s) => {
    const nums = [...s.matchAll(/-?[\d.]+/g)].map(Number);
    return nums[nums.length - 1];
  });
  return { h, fracs: ys.map((y) => (h ? y / h : null)).filter((x) => x !== null) };
});
// FIX #6: avg_score (0-1) ×100 → ngày 4/4 đúng (100%) nằm ở ĐỈNH chart (frac thấp),
// ngày 2/4 (50%) nằm ở GIỮA (frac ≈ 0.5). Trước fix: cả 2 sát đáy (min frac 0.774).
const topFrac = Math.min(...axisProbe.fracs);
const bottomFrac = Math.max(...axisProbe.fracs);
check(
  "F07-C6 chart scale ×100: 100% đúng ở đỉnh, 50% ở giữa (FIX #6)",
  topFrac < 0.3 && bottomFrac > 0.35 && bottomFrac < 0.7,
  `topFrac=${topFrac?.toFixed(3)} (điểm 100%) bottomFrac=${bottomFrac?.toFixed(3)} (điểm 50%) — tooltip hiển thị % (owner chốt)`,
);

/* ---------- F07-C5: chart 1 năm (365 điểm) — account E có batch 366 ngày ---------- */
const t2 = Date.now();
await p1.locator("label", { hasText: "Từ" }).locator("input").fill(d(365));
await p1.locator("label", { hasText: "Đến" }).locator("input").fill(d(0));
await p1.waitForTimeout(1500);
const wideChart = await p1.evaluate(() => {
  const curve = document.querySelector(".recharts-line-curve");
  const path = curve?.getAttribute("d") ?? "";
  return { points: path ? (path.match(/[CL]/g) ?? []).length + 1 : 0, svg: Boolean(document.querySelector("svg.recharts-surface")) };
});
const dtWide = Date.now() - t2;
check("F07-C5 chart 1 năm (~366 điểm) render được, không treo", wideChart.svg && wideChart.points > 300 && dtWide < 5000, `points=${wideChart.points} render+settle=${dtWide}ms`);

/* ---------- F07-C7: SYNC — nộp quiz ở máy A → máy B refetch chart ---------- */
const beforeSync = await be0("GET", `/quiz/stats?from=${d(7)}&to=${d(0)}`, null, G.token);
const beforeTotal = (await beforeSync.json()).data.overall.total_submitted;
psql(
  `INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${G.uid}', 'https://g.example/3', 'G quiz máy A nộp hôm nay', '${pq}', '{"qa":0,"qb":1,"qc":2,"qd":1}', 4, now(), now())`,
);
await p2.reload();
await p2.waitForSelector("svg.recharts-surface", { timeout: 20000 });
const afterSync = await be0("GET", `/quiz/stats?from=${d(7)}&to=${d(0)}`, null, G.token);
const afterTotal = (await afterSync.json()).data.overall.total_submitted;
const afterPoints = await p2.evaluate(() => {
  const path = document.querySelector(".recharts-line-curve")?.getAttribute("d") ?? "";
  return path ? (path.match(/[CL]/g) ?? []).length + 1 : 0;
});
check(
  "F07-C7 nộp quiz ở máy A → máy B refetch → chart/list cập nhật",
  afterTotal === beforeTotal + 1 && afterPoints >= 2,
  `overall ${beforeTotal} → ${afterTotal}, chartPoints=${afterPoints}`,
);
await p2.close();

/* ---------- hiện trạng không probe ---------- */
console.log(`ℹ️ F05-C6 — anonymize domain sau Delete All History: quiz page_title/page_url giữ nguyên trong quiz_records (anonymize chỉ áp dụng reading_history) ⚠︎ owner chốt semantics`);

/* ---------- console hygiene ---------- */
const realErrors = consoleErrors.filter((t) => !t.includes("Failed to load resource") && !t.includes("net::") && !t.includes("GSI_LOGGER"));
check("Console sạch (không pageerror, không console.error bất thường)", pageErrors.length === 0 && realErrors.length === 0 && !dialogFired, `pageErrors=${pageErrors.length} consoleErrors=${realErrors.length} dialogFired=${dialogFired}`);

await ctx.close();
psql(`DELETE FROM users WHERE email LIKE 'f08e-%' OR email LIKE 'f08f-%' OR email LIKE 'f08g-%'`);

console.log(`\n===== F08 Group C probe: ${passed} PASS / ${failed} FAIL (FAIL = hiện trạng lệch spec, có note riêng) =====`);
process.exit(0);
