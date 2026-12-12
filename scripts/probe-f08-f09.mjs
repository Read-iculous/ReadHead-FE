// F08 · Biểu đồ AI Usage + F09 · Domain Insights — /dashboard.
// Real-stack headed Chromium; seed = psql INSERT (usage_daily / quiz_records /
// reading_history / conversations+messages — cùng shape BE ghi khi dùng AI).
// F08: C1 stacked + toggle · C2 zero · C3 token null/0 · C4 Privacy Mode
//      C5 2 model cùng provider · C6 format K/M · C7 gap · C8 toggle nhanh
//      C9 2 account · C10 tổng khớp
// F09: C1 filter signal+rows · C2 disclaimer · C3 not-enough-data · C4 consent
//      C5 privacy note · C6 dismiss 24h · C7 trend icons · C8 1 decimal
//      C9 copy heuristic · C10 reset sau xóa data · C11 difficulty logic
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f08-probe-${TS}@readhead.test`, password: "F08#Probe2026", name: "F08 Probe" };
const ACC2 = { email: `f08-second-${TS}@readhead.test`, password: "F08#Second2026", name: "F08 Second" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
function psql(sql) {
  const oneLine = sql.replace(/\r?\n/g, " ");
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${oneLine.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
async function apiLogin(creds) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await api("POST", "/auth/login", { email: creds.email, password: creds.password });
    const json = await res.json().catch(() => ({}));
    if (json?.data?.access_token) return json.data.access_token;
    console.log(`[probe] API login ${res.status} → chờ 20s`);
    await sleep(20000);
  }
  throw new Error("api login failed");
}

/** PATCH settings cần `version` (optimistic concurrency) — GET trước, PATCH sau.
 * 429 rate-limit → retry (GET settings thuộc bucket api 120/phút). */
async function patchSettings(token, patch) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await (await api("GET", "/users/me/settings", null, token)).json();
    const version = cur?.data?.version;
    const res = await api("PATCH", "/users/me/settings", { ...patch, version }, token);
    if (res.ok) return res;
    console.log(`[probe] PATCH settings ${res.status} → chờ 25s (lần ${attempt + 1})`);
    await sleep(25000);
  }
  throw new Error("patch settings failed");
}

/* ---------- setup: 2 accounts verified ---------- */
async function makeVerifiedAccount(creds) {
  const reg = await api("POST", "/auth/register", { email: creds.email, password: creds.password, full_name: creds.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${creds.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  return uid;
}
const UID = await makeVerifiedAccount(ACC);
globalThis.UID = UID;
const UID2 = await makeVerifiedAccount(ACC2);

/* ---------- seed helpers ---------- */
function daysAgoISO(days, hourUTC = 9, minute = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hourUTC, minute, 0, 0);
  return d.toISOString();
}
function isoDay(iso) { return iso.slice(0, 10); }

function seedUsage(uid, dayISO, provider, model, req, tin, tout) {
  psql(`INSERT INTO usage_daily (user_id, date, provider, model, request_count, input_tokens, output_tokens) VALUES ('${uid}', '${dayISO}', '${provider}', '${model}', ${req}, ${tin}, ${tout})`);
}
function seedQuiz(uid, url, score, total, createdAtISO) {
  const payload = JSON.stringify(Array.from({ length: total }, (_, i) => `q${i + 1}`));
  psql(`INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at, created_at) VALUES ('${uid}', '${url}', 'Bài quiz ${url.split("/")[2]}', '${payload.replace(/'/g, "''")}', NULL, ${score}, '${createdAtISO}', '${createdAtISO}')`);
}
function seedVisit(uid, url, seconds, visitedAtISO) {
  psql(`INSERT INTO reading_history (user_id, page_url, page_title, reading_time_seconds, visited_at) VALUES ('${uid}', '${url}', 'Bài ${url.split("/")[2]}', ${seconds}, '${visitedAtISO}')`);
}
function seedTurns(uid, url, count, createdAtISO) {
  psql(`INSERT INTO conversations (user_id, page_url, page_title) VALUES ('${uid}', '${url}', 'Hội thoại ${url.split("/")[2]}')`);
  const cid = psql(`SELECT id FROM conversations WHERE user_id='${uid}' AND page_url='${url}' ORDER BY created_at DESC LIMIT 1`);
  for (let i = 0; i < count; i++) {
    psql(`INSERT INTO messages (conversation_id, sender_role, content, created_at) VALUES ('${cid}', 'user', 'Giúp tôi hiểu đoạn này với ${i}', '${createdAtISO}')`);
  }
}

/* ---------- seed F08 usage (acc1) ----------
 * tổng in 13.560.000 + out 1.230.000 = 14.790.000 tokens */
{
  const today = isoDay(daysAgoISO(0)), d1 = isoDay(daysAgoISO(1)), d3 = isoDay(daysAgoISO(3));
  seedUsage(UID, today, "openai", "gpt-4o", 10, 1_000_000, 500_000);
  seedUsage(UID, today, "openai", "gpt-4o-mini", 5, 300_000, 100_000); // C5: model 2 cùng provider
  seedUsage(UID, today, "google", "gemini-2.5-flash", 3, 200_000, 100_000);
  seedUsage(UID, today, "anthropic", "claude-sonnet-4", 2, 50_000, 25_000);
  seedUsage(UID, d1, "openai", "gpt-4o-mini", 4, 0, 0); // C3: không có usage metadata → 0 token
  seedUsage(UID, d1, "custom", "llama-3-local", 2, 10_000, 5_000); // Other
  seedUsage(UID, d3, "google", "gemini-2.5-flash", 1, 12_000_000, 500_000); // C6: 12.5M
  console.log("[setup] usage_daily: 7 rows acc1");
}

/* ---------- seed F09 insights (acc1) — tất cả trong 7 ngày UTC ---------- */
{
  // hard.example: recent avg 0.2 (<0.6) vs previous 0.8 → declining → HIGH (<0.45)
  seedQuiz(UID, "https://hard.example/a1", 4, 5, daysAgoISO(6, 9));
  for (const d of [5, 4, 3, 2, 1]) seedQuiz(UID, `https://hard.example/a${d}`, 1, 5, daysAgoISO(d, 10));
  // busy.example: recent 0.8 > previous 0.2 → improving ↑; assist 4/1=4 ≥ 2 → LOW
  seedQuiz(UID, "https://busy.example/b1", 1, 5, daysAgoISO(6, 11));
  for (const d of [5, 4, 3, 2, 1]) seedQuiz(UID, `https://busy.example/b${d}`, 4, 5, daysAgoISO(d, 11));
  seedVisit(UID, "https://busy.example/x", 120, daysAgoISO(1, 12));
  seedTurns(UID, "https://busy.example/x", 4, daysAgoISO(1, 12, 30));
  // mid.example: 3 quiz → avg 11/15 = 0.7333 → "73.3%"; assist 3/1=3 → LOW
  seedQuiz(UID, "https://mid.example/m1", 4, 5, daysAgoISO(3, 13));
  seedQuiz(UID, "https://mid.example/m2", 4, 5, daysAgoISO(2, 13));
  seedQuiz(UID, "https://mid.example/m3", 3, 5, daysAgoISO(1, 13));
  seedVisit(UID, "https://mid.example/y", 60, daysAgoISO(0, 12));
  seedTurns(UID, "https://mid.example/y", 3, daysAgoISO(0, 12, 30));
  // insufficient.example: 1 quiz → has_sufficient_data false → ẩn
  seedQuiz(UID, "https://insufficient.example/i1", 1, 5, daysAgoISO(2, 14));
  // hidden.example: đủ quiz nhưng signal none → ẩn
  seedQuiz(UID, "https://hidden.example/h1", 9, 10, daysAgoISO(2, 15));
  seedQuiz(UID, "https://hidden.example/h2", 9, 10, daysAgoISO(1, 15));
  console.log("[setup] quiz/visit/turns seeded cho insights");
}

const browser = await chromium.launch({ headless: false, slowMo: 20 });

async function newContext(tz = "Asia/Bangkok") {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: tz });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  return { ctx, page, errors };
}

async function login(page, email, password) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(email);
    await page.locator("#login-password").fill(password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    try {
      await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      console.log(`[probe] login 429? → chờ 65s (lần ${attempt + 2})`);
      await sleep(65000);
    }
  }
  throw new Error("login failed");
}

async function gotoDashboard(page, creds) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(`${PORTAL}/dashboard`);
      await page.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 12000 });
      await page.waitForSelector('[aria-label="Chỉ số tổng quan"] :text("7 ngày qua")', { timeout: 20000 });
      await sleep(1500);
      return;
    } catch {
      console.log(`[probe] dashboard chưa sẵn sàng (lần ${attempt + 1}) — url=${page.url()}`);
      if (page.url().includes("/login")) {
        await sleep(15000);
        await login(page, creds.email, creds.password);
      } else {
        await sleep(15000);
      }
    }
  }
  throw new Error("dashboard never ready");
}

const main = await newContext();
await login(main.page, ACC.email, ACC.password);
await gotoDashboard(main.page, ACC);

const chart = main.page.locator('[aria-label="Biểu đồ AI usage"]');
const barRects = chart.locator(".recharts-bar-rectangle");

/* ================= F08 ================= */

/* C1: stacked bars day view + legend + toggle month */
{
  await barRects.first().waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(1500);
  const dayRects = await barRects.count();
  const legend = await main.page.locator("[data-rh-usage-legend]").innerText();
  // day view: 3 bucket × segment: today 3 (openai/gemini/claude), d1 1 (other), d3 1 = 5
  const dayOk = dayRects === 5;
  // legend tĩnh 3 provider (spec: stacked Gemini/OpenAI/Claude; Other là mở rộng)
  const legendOk = ["Gemini", "OpenAI", "Claude"].every((p) => legend.includes(p));
  // toggle month
  await main.page.getByRole("button", { name: "Tháng" }).click();
  await sleep(2500);
  const monthRects = await barRects.count();
  const chartText = await chart.innerText();
  const monthOk = monthRects === 4 && chartText.includes("2026-12"); // 1 bucket, 4 provider segments
  // toggle back
  await main.page.getByRole("button", { name: "Ngày" }).click();
  await sleep(2500);
  const backRects = await barRects.count();
  check("F08-C1 chart group ngày × provider stacked + toggle day/month đúng", dayOk && legendOk && monthOk && backRects === 5, `dayRects=${dayRects}, legendOk=${legendOk}, monthRects=${monthRects}, back=${backRects}`);
}

/* C7: tháng 31 ngày / ngày thiếu data → không bịa ngày ảo */
{
  // seed chỉ 3 ngày trong tháng → month view 1 bucket; day view 3 bucket (không 7)
  await main.page.getByRole("button", { name: "Tháng" }).click();
  await sleep(2000);
  const monthBuckets = await chart.locator(".recharts-xAxis .recharts-cartesian-axis-tick").count();
  await main.page.getByRole("button", { name: "Ngày" }).click();
  await sleep(2000);
  const dayBuckets = await chart.locator(".recharts-xAxis .recharts-cartesian-axis-tick").count();
  check("F08-C7 gap mượt: month 1 bucket (không bịa 31 ngày), day 3 bucket (không bịa 7 ngày)", monthBuckets === 1 && dayBuckets === 3, `monthTicks=${monthBuckets}, dayTicks=${dayBuckets}`);
}

/* C8: toggle liên tục nhanh → không lỗi, dữ liệu đúng */
{
  for (const name of ["Tháng", "Ngày", "Tháng", "Ngày"]) {
    await main.page.getByRole("button", { name }).click();
    await sleep(150);
  }
  await sleep(2500);
  const rects = await barRects.count();
  const noCrash = main.errors.length === 0;
  check("F08-C8 toggle nhanh day→month→day không flicker/lỗi", rects === 5 && noCrash, `rects=${rects}, pageErrors=${main.errors.length}`);
}

/* C5 + C10: 2 model cùng provider 1 ngày stack 1 segment; tổng khớp seed */
{
  // API envelope (window 30 ngày như FE day view): tổng in+out = 14.790.000
  const token = await apiLogin(ACC);
  const from30 = isoDay(daysAgoISO(29));
  const toToday = isoDay(daysAgoISO(0));
  const usage = await (await api("GET", `/users/me/usage?period=day&from=${from30}&to=${toToday}`, null, token)).json();
  const items = usage?.data?.items ?? [];
  const total = items.reduce((s, it) => s + (it.input_tokens ?? 0) + (it.output_tokens ?? 0), 0);
  const openaiToday = items.filter((it) => it.provider.toLowerCase().includes("openai") && it.date === isoDay(daysAgoISO(0)));
  const apiOk = total === 14_790_000;
  // C6: trục Y format K/M (12.5M bucket trên cùng)
  const chartText = await chart.innerText();
  const mLabel = /\d+(\.\d+)?M/.test(chartText);
  check("F08-C5/C10 stack theo provider (2 model openai 1 ngày) + tổng 14.790.000 khớp + nhãn M", apiOk && mLabel && openaiToday.length === 2, `total=${total}, openaiTodayRows=${openaiToday.length}, mLabel=${mLabel}`);
}

/* C4: Privacy Mode ON → usage tổng hợp vẫn hiển thị (chart có data) */
{
  const token = await apiLogin(ACC);
  const patchRes = await patchSettings(token, { privacy_mode_enabled: true });
  if (!patchRes.ok) console.log(`[probe] C4 PATCH privacy ${patchRes.status}!`);
  await main.page.reload().catch(() => null);
  await gotoDashboard(main.page, ACC);
  await barRects.first().waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(1000);
  const rects = await barRects.count();
  const legend = await main.page.locator("[data-rh-usage-legend]").innerText();
  check("F08-C4 Privacy Mode ON → chart vẫn render đầy đủ (usage là counter thuần)", rects === 5 && legend.includes("Gemini"), `rects=${rects}`);
}

/* C2: account mới chưa dùng AI → empty state (dùng acc2 TRƯỚC khi seed) */
/* C9 + C3: acc2 — usage empty, insights "Not enough data yet" (1 quiz thiếu dữ liệu) */
{
  seedQuiz(UID2, "https://lone.example/l1", 1, 5, daysAgoISO(1, 9));
  seedVisit(UID2, "https://lone.example/l1", 30, daysAgoISO(1, 9));
  const second = await newContext();
  await login(second.page, ACC2.email, ACC2.password);
  await gotoDashboard(second.page, ACC2);
  const emptyUsage = await second.page.locator("[data-rh-usage-empty]").isVisible().catch(() => false);
  const insightText = await second.page.locator("[data-rh-insights]").innerText().catch(() => "");
  const notEnough = insightText.includes("Not enough data yet");
  check("F08-C2 account chưa dùng AI → empty state 'Chưa có dữ liệu sử dụng AI'", emptyUsage);
  check("F09-C3 domain has_sufficient_data=false bị loại → 'Not enough data yet'", notEnough, `insight="${insightText.slice(0, 120).replace(/\n/g, "|")}"`);
  // C9: seed usage riêng acc2 → chart acc2 chỉ thấy của mình
  seedUsage(UID2, isoDay(daysAgoISO(0)), "google", "gemini-2.5-flash", 2, 5_000, 1_000);
  await second.page.reload().catch(() => null);
  await gotoDashboard(second.page, ACC2);
  const rects2 = await second.page.locator('[aria-label="Biểu đồ AI usage"] .recharts-bar-rectangle').count();
  const token2 = await apiLogin(ACC2);
  const usage2 = await (await api("GET", "/users/me/usage?period=day", null, token2)).json();
  const items2 = usage2?.data?.items ?? [];
  const onlyOwn = items2.length === 1 && items2[0].input_tokens === 5_000;
  check("F08-C9 account 2 chỉ thấy usage của chính mình (1 bar, envelope tách bạch)", rects2 === 1 && onlyOwn, `rects2=${rects2}, items2=${JSON.stringify(items2?.map((i) => [i.provider, i.input_tokens]))}`);
  await second.ctx.close();
}

/* ================= F09 ================= */

/* C1 + C7 + C8 + C11: bảng insights — 3 row đúng difficulty/trend/avg/assist */
{
  const section = main.page.locator("[data-rh-insights]");
  await section.locator("tbody tr").first().waitFor({ timeout: 15000 }).catch(() => null);
  await sleep(1000);
  const rows = await section.locator("tbody tr").allInnerTexts();
  const domains = rows.map((r) => r.split("\t")[0].trim());
  const diffs = await section.locator("[data-rh-insight-difficulty]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rh-insight-difficulty")));
  // sort theo domain: busy, hard, mid
  const orderOk = JSON.stringify(domains) === JSON.stringify(["busy.example", "hard.example", "mid.example"]);
  const diffOk = JSON.stringify(diffs) === JSON.stringify(["low", "high", "low"]);
  const labelOk = rows[1].includes("Rất khó") && rows[0].includes("Hơi khó") && rows[2].includes("Hơi khó");
  const trendOk = rows[0].includes("↑") && rows[1].includes("↓") && rows[2].includes("→");
  const avgOk = rows[0].includes("80.0%") && rows[1].includes("20.0%") && rows[2].includes("73.3%");
  const assistOk = rows[0].includes("400%") && rows[2].includes("300%");
  const avgAssist = assistOk;
  const secText = await section.innerText();
  const insufficientHidden = !secText.includes("insufficient.example");
  const hiddenHidden = !secText.includes("hidden.example");
  check("F09-C1 chỉ domain có signal render; đủ cột difficulty/avg/trend/assist (C7 icons ↑↓→, C8 73.3%, C11 hard=Rất khó)", orderOk && diffOk && labelOk && trendOk && avgOk && avgAssist && insufficientHidden && hiddenHidden, `domains=${JSON.stringify(domains)}, diffs=${JSON.stringify(diffs)}, rows=${JSON.stringify(rows.map((r) => r.replace(/\n/g, "|").slice(0, 60)))}`);
}

/* C2 + C9: disclaimer bắt buộc + copy heuristic */
{
  const disclaimer = await main.page.locator("[data-rh-insights-disclaimer]").innerText().catch(() => "");
  const ok = disclaimer.includes("có thể không chính xác") && disclaimer.includes("Suggestions are based on reading behavior and may be inaccurate");
  check("F09-C2/C9 disclaimer heuristic hiển thị (không nói chắc)", ok, `"${disclaimer.slice(0, 80)}"`);
}

/* C5: Privacy Mode note (đang ON từ F08-C4) */
{
  const note = await main.page.locator("[data-rh-insights-privacy-note]").isVisible().catch(() => false);
  const cardRenders = await main.page.locator("[data-rh-insights] tbody tr").count();
  check("F09-C5 Privacy Mode ON → card VẪN render + note hiển thị", note && cardRenders === 3, `note=${note}, rows=${cardRenders}`);
}

/* C4: tắt consent → card vẫn render + note link Privacy Center */
{
  const token = await apiLogin(ACC);
  await patchSettings(token, { personalization_consent: false });
  await main.page.reload().catch(() => null);
  await gotoDashboard(main.page, ACC);
  const note = await main.page.locator("[data-rh-insights-consent-note]").isVisible().catch(() => false);
  const rows = await main.page.locator("[data-rh-insights] tbody tr").count();
  const linkOk = await main.page.locator("[data-rh-insights-consent-note] a").first().isVisible().catch(() => false);
  check("F09-C4 consent OFF → card vẫn render + note (kèm link) hiển thị", note && rows === 3 && linkOk, `note=${note}, rows=${rows}, link=${linkOk}`);
  await patchSettings(token, { personalization_consent: true, privacy_mode_enabled: false });
}

/* C6: Dismiss → card biến mất 24h (local), reload vẫn ẩn, xóa key → quay lại */
{
  await main.page.locator("[data-rh-insights-dismiss]").click();
  await sleep(800);
  const goneAfterClick = !(await main.page.locator("[data-rh-insights]").isVisible().catch(() => false));
  await main.page.reload().catch(() => null);
  await gotoDashboard(main.page, ACC);
  const goneAfterReload = !(await main.page.locator("[data-rh-insights]").isVisible().catch(() => false));
  const lsValue = await main.page.evaluate(() => localStorage.getItem("readhead_web_insights_dismissed_until"));
  const lsFuture = Number(lsValue) > Date.now();
  await main.page.evaluate(() => localStorage.removeItem("readhead_web_insights_dismissed_until"));
  await main.page.reload().catch(() => null);
  await gotoDashboard(main.page, ACC);
  const backAfterClear = await main.page.locator("[data-rh-insights]").isVisible().catch(() => false);
  check("F09-C6 Dismiss → ẩn ngay + reload vẫn ẩn (localStorage tương lai) + xóa key → hiện lại", goneAfterClick && goneAfterReload && lsFuture && backAfterClear, `click=${goneAfterClick}, reload=${goneAfterReload}, ls=${lsFuture}, back=${backAfterClear}`);
}

/* C10: xóa reading data (quiz + history + conversations) → insights reset */
{
  psql(`DELETE FROM quiz_records WHERE user_id='${UID}'`);
  psql(`DELETE FROM reading_history WHERE user_id='${UID}'`);
  psql(`DELETE FROM conversations WHERE user_id='${UID}'`);
  await main.page.reload().catch(() => null);
  await gotoDashboard(main.page, ACC);
  const text = await main.page.locator("[data-rh-insights]").innerText().catch(() => "");
  const reset = text.includes("Chưa có insight nào") || text.includes("Not enough data yet");
  check("F09-C10 xóa reading data → insights reset (không ghost signal)", reset, `insights="${text.slice(0, 100).replace(/\n/g, "|")}"`);
}

await main.ctx.close();
await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE id='${UID}'`);
  psql(`DELETE FROM users WHERE id='${UID2}'`);
  console.log("[cleanup] 2 probe accounts + cascade removed");
}

console.log(`\n=== F08+F09 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
