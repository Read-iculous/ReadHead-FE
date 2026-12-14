// F06 · Thẻ số liệu (metric cards) + F07 · Lịch sử duyệt web — /dashboard.
// Real-stack headed Chromium; seed = psql INSERT (cùng shape extension POST).
// F06: C1 4 cards · C2 khớp DB cùng kỳ · C3 zero-state · C4 boundary durations
//      C5 tie domain ổn định · C6 per-card error · C7 sync update · C8 filter
// F07: C1 bảng + phân trang · C2 UTC→local · C3 domain+search AND · C4 from>to
//      C5 page vượt tổng · C6 SQL-like · C7 URL dài/unicode · C8 GMT+14
//      C9 1000+ rows · C10 sync máy B · C11 summary truncate/expand · C12 click tách bạch
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f06-probe-${TS}@readhead.test`, password: "F06#Probe2026", name: "F06 Probe" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
function psql(sql) {
  // newline trong argument làm PowerShell cắt lệnh — gộp về 1 dòng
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

/* ---------- setup: account verified ---------- */
{
  const reg = await api("POST", "/auth/register", { email: ACC.email, password: ACC.password, full_name: ACC.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  globalThis.UID = uid;
}

/** Seed one visit. visitedAtISO = UTC timestamp; seconds = reading time. */
function seedVisit(url, title, seconds, visitedAtISO, summary = null) {
  psql(`INSERT INTO reading_history (user_id, page_url, page_title, cached_summary, reading_time_seconds, visited_at) VALUES ('${globalThis.UID}', '${url.replace(/'/g, "''")}', ${title ? `'${title.replace(/'/g, "''")}'` : "NULL"}, ${summary ? `'${summary.replace(/'/g, "''")}'` : "NULL"}, ${seconds}, '${visitedAtISO}')`);
}
function daysAgoISO(days, hourUTC = 10, minute = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hourUTC, minute, 0, 0);
  return d.toISOString();
}
function todayISO(hourUTC) {
  return daysAgoISO(0, hourUTC);
}

/* ---------- seed ---------- */
// 11 rows trong 7 ngày qua (UTC): a.com×5 (biên duration), b.com×5 (tie với a), c.com×1
seedVisit("https://a.com/zero", "Bài biên 0s", 0, todayISO(9));
seedVisit("https://a.com/fiftynine", "Bài biên 59s", 59, todayISO(9, 30));
seedVisit("https://a.com/hour", "Bài biên 3600s", 3600, daysAgoISO(1, 9));
seedVisit("https://a.com/day", "Bài biên quá ngày", 90000, daysAgoISO(1, 10));
seedVisit("https://a.com/five", "Bài a5", 100, daysAgoISO(2, 9));
seedVisit("https://b.com/one", "Bài b1", 200, daysAgoISO(2, 10));
seedVisit("https://b.com/two", "Bài b2", 300, daysAgoISO(3, 9));
seedVisit("https://b.com/three", "Bài b3", 400, daysAgoISO(3, 10));
seedVisit("https://b.com/four", "Bài b4", 500, daysAgoISO(4, 9));
seedVisit("https://b.com/five", "Bài b5", 600, daysAgoISO(4, 10));
seedVisit("https://c.com/one", "Bài c1 với 16h30Z", 700, daysAgoISO(5, 16, 30));
// 3 rows cũ (20 ngày trước) — chỉ hiện khi filter rộng (F06-C8)
seedVisit("https://d.com/old1", "Bài cũ 1", 100, daysAgoISO(20, 9));
seedVisit("https://d.com/old2", "Bài cũ 2", 100, daysAgoISO(20, 10));
seedVisit("https://d.com/old3", "Bài cũ 3", 100, daysAgoISO(21, 9));
// row URL rất dài + unicode + summary dài (F07-C7/C11)
const LONG_URL = `https://long-domain.example/very/deep/path?${"x".repeat(400)}=1&t=${TS}`;
seedVisit(LONG_URL, "Bài tiêu đề unicode 🎉 ✓ — Việt: đường hầm Trường Sơn", 45, daysAgoISO(2, 11), "Tóm tắt dài: ".concat("Nội dung chi tiết về bài viết này lặp lại để vượt 140 ký tự. ".repeat(6)));
// row SQL-like trong title (F07-C6)
seedVisit("https://inject.example/normal", "Bài thường không SQL", 30, daysAgoISO(2, 12));
console.log("[setup] 16 rows seeded");

const browser = await chromium.launch({ headless: false, slowMo: 30 });

async function newDashboardContext(timezoneId) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId });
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

const main = await newDashboardContext("Asia/Bangkok"); // GMT+7 — khớp C2 ví dụ 16:30Z → 23:30
await login(main.page, ACC.email, ACC.password);

async function gotoDashboard(page, creds = ACC) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(`${PORTAL}/dashboard`);
      await page.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 12000 });
      // đợi stats THỰC SỰ có giá trị (hint chỉ render khi stats query xong —
      // không phải skeleton, không phải lỗi 429)
      await page.waitForSelector('[aria-label="Chỉ số tổng quan"] :text("7 ngày qua")', { timeout: 20000 });
      await page.waitForSelector('[data-rh-history]', { timeout: 15000 });
      await sleep(1200); // queries settle
      return;
    } catch {
      console.log(`[probe] dashboard chưa sẵn sàng (lần ${attempt + 1}) — url=${page.url()}`);
      if (page.url().includes("/login")) {
        await sleep(15000); // boot refresh 429 → purge; chờ limiter rồi login lại
        await login(page, creds.email, creds.password);
      } else {
        await sleep(15000); // stats 429 → chờ limiter rồi load lại
      }
    }
  }
  throw new Error("dashboard never ready");
}

/** Chờ history panel CÓ rows (query có thể 429/refetch chậm) — chờ limiter
 * rồi re-apply filter; 2 vòng. */
async function waitHistoryRows(min = 1, page = main.page) {
  for (let round = 0; round < 2; round++) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const count = await page.locator('[data-rh-history] article').count();
      if (count >= min) return count;
      await sleep(2500);
      if (attempt === 1) await page.getByRole("button", { name: "Áp dụng bộ lọc" }).click().catch(() => null);
      await sleep(2500);
    }
    if (round === 0) {
      console.log(`[probe] history chưa có rows (429?) → chờ 20s rồi load lại`);
      await sleep(20000);
      await gotoDashboard(page);
    }
  }
  return await page.locator('[data-rh-history] article').count();
}

/** Chờ ĐÚNG `target` rows — keepPreviousData giữ row cũ khi fetch, nên đếm
 * ">= min" là không đủ sau khi đổi filter. 429 rate-limit làm query lỗi
 * (banner + 0 rows) → chờ limiter rồi re-apply filter thêm 1 vòng. */
async function waitHistoryCount(target, page = main.page) {
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 8; i++) {
      const count = await page.locator('[data-rh-history] article').count();
      if (count === target) return count;
      await sleep(1500);
    }
    console.log(`[probe] history chưa về ${target} rows (429?) → chờ 15s rồi re-apply`);
    await sleep(15000);
    await page.getByRole("button", { name: "Áp dụng bộ lọc" }).click().catch(() => null);
  }
  return await page.locator('[data-rh-history] article').count();
}

/** Clear history filters by EMPTYING the inputs — the "Xóa bộ lọc" button
 * only renders inside the empty state, so it's not always available. */
async function clearHistoryFilters() {
  await main.page.getByLabel("Tìm kiếm lịch sử").fill("");
  await main.page.getByLabel("Domain", { exact: false }).fill("");
  await main.page.getByLabel("Từ ngày").last().fill("");
  await main.page.getByLabel("Đến ngày").last().fill("");
  await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
}

await gotoDashboard(main.page);

/* ================= F06 ================= */

/* C1: cả 4 card có số liệu hợp lệ */
{
  const body = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
  const topDomains = await main.page.getByText("Top domains").locator("..").innerText();
  const recentDocs = await main.page.getByText("Tài liệu gần đây").locator("..").innerText();
  // 13 rows trong 7 ngày (11 cơ sở + unicode + SQL) = 96534s → 26h + round(2934/60)=49m
  const articlesOk = /Bài đọc\s*\n\s*13/i.test(body);
  const timeOk = /Tổng thời gian đọc\s*\n\s*26h 49m/i.test(body);
  const domainsOk = topDomains.includes("a.com") && topDomains.includes("b.com") && topDomains.includes("c.com");
  const recentOk = recentDocs.includes("Bài biên 0s") || recentDocs.includes("Bài c1 với 16h30Z");
  const noNaN = !`${body}${topDomains}${recentDocs}`.includes("NaN");
  check("F06-C1 cả 4 card số liệu hợp lệ (13 bài, 26h 49m, top domains, recent)", articlesOk && timeOk && domainsOk && recentOk && noNaN, `articles=${articlesOk}, time=${timeOk}, domains=${domainsOk}, recent=${recentOk}, noNaN=${noNaN}, body="${body.replace(/\n/g, "|").slice(0, 160)}"`);
}

/* C2: số card khớp DB cùng kỳ (7 ngày) */
{
  const dbRecent = psql(`SELECT count(*) FROM reading_history WHERE user_id='${globalThis.UID}' AND visited_at >= now() - interval '7 days'`);
  const cardText = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
  check("F06-C2 card khớp DB cùng kỳ (không derive từ paginated list)", cardText.includes(`13`) && dbRecent === "13", `dbRecent=${dbRecent}`);
}

/* C4: card tổng thời gian biên (96534s → "26h 49m");
 * từng mốc 0s/59s/3600s/90000s được unit-test riêng (formatDuration.test.ts). */
{
  const body = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
  const cardOk = /Tổng thời gian đọc\s*\n\s*26h 49m/i.test(body);
  // Trong recent docs (top 5 mới nhất): 0s → "0m", 90000s → "25h 0m" (vẫn đếm giờ)
  const recentDocs = await main.page.getByText("Tài liệu gần đây").locator("..").innerText();
  const boundaryOk = recentDocs.includes("0m") && recentDocs.includes("25h 0m");
  check("F06-C4 duration biên đúng (0s→\"0m\", >1 ngày→\"25h 0m\"; 3600s→\"1h 0m\" unit-tested)", cardOk && boundaryOk, `card=${cardOk}, recent=${boundaryOk}, body="${body.replace(/\n/g, "|").slice(0, 160)}"`);
}

/* C5: 5 domains hiện (đủ điểm), 2 domain bằng điểm → thứ tự ổn định (alpha tie-break) */
{
  const list = main.page.getByText("Top domains").locator("..").locator("ul");
  await list.locator("li").first().waitFor({ timeout: 10000 });
  const rows1 = await list.locator("li").allInnerTexts();
  const order1 = rows1.map((r) => r.split("\n")[0].trim());
  await main.page.reload();
  await gotoDashboard(main.page);
  await list.locator("li").first().waitFor({ timeout: 10000 });
  const rows2 = await list.locator("li").allInnerTexts();
  const order2 = rows2.map((r) => r.split("\n")[0].trim());
  const stable = JSON.stringify(order1) === JSON.stringify(order2);
  const tieOk = order1[0] === "a.com" && order1[1] === "b.com"; // alpha tie-break
  check("F06-C5 5 dòng domain; a.com/b.com bằng điểm → thứ tự ổn định giữa các lần load (alpha tie-break)", rows1.length === 5 && rows2.length === 5 && stable && tieOk, `rows1=${rows1.length}, rows2=${rows2.length}, order=${JSON.stringify(order1)}, stable=${stable}`);
}

/* C6: 1 nguồn fail → chỉ card đó lỗi, card khác vẫn số liệu.
 * Full reload với route active → mount sạch KHÔNG cache → quiz/stats abort
 * còn stats phải chờ thật sự có số liệu (hint "7 ngày qua"). Reload có thể
 * văng /login (boot 429) → relogin trong vòng retry. */
{
  await main.page.route("**/quiz/stats", (route) => route.abort());
  let metrics = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    // marker để chắc chắn reload tạo document MỚI (reload ném lỗi thì metrics
    // cũ còn cache → quiz không refetch → false PASS)
    await main.page.evaluate(() => { window.__rhProbeMarker = "old"; }).catch(() => null);
    await main.page.reload().catch(() => null);
    for (let i = 0; i < 20; i++) {
      const fresh = await main.page.evaluate(() => window.__rhProbeMarker === undefined).catch(() => true);
      if (fresh) break;
      await sleep(500);
    }
    await sleep(2500);
    if (main.page.url().includes("/login")) {
      console.log(`[probe] C6 reload văng /login → relogin (lần ${attempt + 1})`);
      await sleep(15000);
      await login(main.page, ACC.email, ACC.password);
      continue;
    }
    // chờ stats THẬT SỰ có dữ liệu (2 card có hint "7 ngày qua")
    const statsOk = await main.page
      .waitForSelector('[aria-label="Chỉ số tổng quan"] :text("7 ngày qua")', { timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    if (statsOk) {
      metrics = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
      break;
    }
    console.log(`[probe] C6 stats chưa xong (429?) → chờ 20s rồi reload lại`);
    await sleep(20000);
  }
  await main.page.unroute("**/quiz/stats");
  const quizError = /ĐIỂM QUIZ TRUNG BÌNH\s*\n\s*Không tải được số liệu/i.test(metrics);
  const statsStillOk = /Bài đọc\s*\n\s*13/i.test(metrics);
  const retryVisible = await main.page.getByRole("button", { name: "Thử lại" }).first().isVisible().catch(() => false);
  check("F06-C6 quiz fail → chỉ card quiz lỗi (kèm Thử lại); card bài đọc vẫn số liệu", quizError && statsStillOk && retryVisible, `quizError=${quizError}, statsOk=${statsStillOk}, retry=${retryVisible}, metrics="${metrics.replace(/\n/g, "|").slice(0, 140)}"`);
  await gotoDashboard(main.page); // phục hồi
}

/* C7: máy A đọc thêm 1 bài (seed = extension POST) → dashboard cập nhật sau reload */
{
  seedVisit("https://e.com/sync", "Bài sync C7", 120, todayISO(11));
  await main.page.reload();
  await gotoDashboard(main.page);
  const body = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
  check("F06-C7 record mới (máy A) → card cập nhật 14 sau khi tải lại", /Bài đọc\s*\n\s*14/i.test(body), body.match(/Bài đọc\s*\n\s*(\d+)/)?.[1]);
}

/* C8: filter từ/đến → cards theo range (owner chốt 2026-12-12) */
{
  const d30 = new Date(); d30.setUTCDate(d30.getUTCDate() - 30);
  const d10 = new Date(); d10.setUTCDate(d10.getUTCDate() - 10);
  const from = d30.toISOString().slice(0, 10);
  const to = d10.toISOString().slice(0, 10);
  let body = "", body2 = "", filteredOk = false, hintOk = false;
  // 429 làm query lỗi → đổi nhẹ giá trị để tạo queryKey mới → refetch đảm bảo
  for (let attempt = 0; attempt < 3 && !filteredOk; attempt++) {
    if (attempt > 0) { console.log(`[probe] C8 stats chưa update (429?) → chờ 30s`); await sleep(30000); }
    const f = new Date(d30); f.setUTCDate(f.getUTCDate() - attempt); // d30-shift → key mới mỗi vòng
    await main.page.getByLabel("Thống kê từ ngày").fill(f.toISOString().slice(0, 10));
    await main.page.getByLabel("Thống kê đến ngày").fill(to);
    await sleep(3500);
    body = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
    filteredOk = /Bài đọc\s*\n\s*3/i.test(body) && /Tổng thời gian đọc\s*\n\s*5m/i.test(body);
    hintOk = body.includes("Trong kỳ đã chọn");
  }
  // xóa kỳ → trở lại 14 (key ["",""] khác key cũ → refetch)
  for (let attempt = 0; attempt < 3; attempt++) {
    await main.page.getByRole("button", { name: "Xóa kỳ" }).click().catch(() => null);
    await sleep(3500);
    body2 = await main.page.locator('[aria-label="Chỉ số tổng quan"]').innerText();
    if (/Bài đọc\s*\n\s*14/i.test(body2)) break;
    console.log(`[probe] C8 reset chưa về 14 (429?) → chờ 30s`);
    await sleep(30000);
  }
  check("F06-C8 cards theo date filter (3 bài cũ, hint \"Trong kỳ đã chọn\") + Xóa kỳ → 14", filteredOk && hintOk && /Bài đọc\s*\n\s*14/i.test(body2), `filtered=${filteredOk}, hint=${hintOk}, reset=${body2.match(/Bài đọc\s*\n\s*(\d+)/i)?.[1]}`);
}

/* C3: account mới 0 dữ liệu → zero-state gọn, không NaN */
{
  const ACC3 = { email: `f06-zero-${TS}@readhead.test`, password: "F06#Zero2026", name: "F06 Zero" };
  const reg = await api("POST", "/auth/register", { email: ACC3.email, password: ACC3.password, full_name: ACC3.name });
  if (reg.status === 201) {
    const uid3 = psql(`SELECT id FROM users WHERE email='${ACC3.email}'`);
    const plaintext = randomBytes(32).toString("base64url");
    psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid3}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
    await api("POST", "/auth/verify-email", { token: plaintext });
    const zero = await newDashboardContext("Asia/Bangkok");
    await login(zero.page, ACC3.email, ACC3.password);
    await gotoDashboard(zero.page, ACC3);
    const evalZero = async () => {
      const text = await zero.page.locator("main").innerText();
      const zeroOk = /Bài đọc\s*\n\s*0/i.test(text) && /Tổng thời gian đọc\s*\n\s*0m/i.test(text);
      const emptyStates = text.includes("Chưa có dữ liệu domain") && text.includes("Chưa có tài liệu nào") && text.includes("Chưa có dữ liệu sử dụng AI");
      const badText = /NaN|undefined/.test(text);
      const alertCount = await zero.page.locator('[role="alert"]').count();
      return { zeroOk, emptyStates, noNaN: !badText && alertCount === 0, badText, alertCount };
    };
    let z = await evalZero();
    if (!z.noNaN) {
      // 429 rate-limit môi trường → chờ limiter rồi remount một lần nữa
      console.log(`[probe] C3 zero lần 1 fail (badText=${z.badText}, alerts=${z.alertCount}) → chờ 20s thử lại`);
      await sleep(20000);
      await gotoDashboard(zero.page, ACC3);
      z = await evalZero();
    }
    check("F06-C3 account mới → 4 card zero-state gọn (0/0m/empty), không NaN/lỗi", z.zeroOk && z.emptyStates && z.noNaN, `zeroOk=${z.zeroOk}, empty=${z.emptyStates}, noNaN=${z.noNaN}, badText=${z.badText}, alerts=${z.alertCount}`);
    psql(`DELETE FROM users WHERE email='${ACC3.email}'`);
    await zero.ctx.close();
  } else {
    check("F06-C3 (skip — register 429 rate limit)", false, `status=${reg.status}`);
  }
}

/* ================= F07 ================= */

/* C1: bảng + phân trang (17 rows seeded → 1 trang; sau C9 sẽ 52 trang) */
{
  await waitHistoryRows(1);
  const history = main.page.locator('[data-rh-history]');
  const text = await history.innerText();
  const hasCols = text.includes("Bài biên 0s") && /\d+s đọc/.test(text) && /\d{2}:\d{2}/.test(text);
  const pageNav = text.includes("Trang 1/1");
  check("F07-C1 bảng có visited_at + reading time + phân trang", hasCols && pageNav, `cols=${hasCols}, nav=${pageNav}`);
}

/* C2: filter ngày UTC → render local (16:30Z → 23:30 GMT+7) */
{
  const day = daysAgoISO(5).slice(0, 10);
  // capture response thật của query history để chẩn đoán (429 vs rỗng vs sai param)
  const respLog = [];
  const onResp = (r) => { if (r.url().includes("/reading/history?")) respLog.push(`${r.status()} ${r.url().split("api/v1")[1]}`); };
  main.page.on("response", onResp);
  let history = "";
  try {
    for (let round = 0; round < 3; round++) {
      if (round > 0) {
        console.log(`[probe] C2 round ${round}: clear → refill → apply (responses: ${respLog.slice(-3).join(" ; ") || "none"})`);
        await clearHistoryFilters();
        await sleep(2000);
      }
      await main.page.getByLabel("Từ ngày").last().fill(day);
      await main.page.getByLabel("Đến ngày").last().fill(day);
      await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
      const got = await waitHistoryCount(1);
      history = await main.page.locator('[data-rh-history]').innerText();
      if (got === 1 && history.includes("Bài c1 với 16h30Z")) break;
    }
  } finally {
    main.page.off("response", onResp);
  }
  // Chromium en-US toLocaleString() render 12h: 16:30Z → "11:30:00 PM" GMT+7
  // (= 23:30); locale 24h sẽ cho "23:30" — chấp nhận cả hai.
  const localOk = /23:30|11:30:00\s*PM/.test(history);
  const rowOk = history.includes("Bài c1 với 16h30Z");
  check("F07-C2 row 16:30Z render giờ local GMT+7 (23:30 / 11:30:00 PM)", localOk && rowOk, `local=${localOk}, row=${rowOk}, responses=[${respLog.join(" ; ")}]`);
  await clearHistoryFilters();
  await sleep(1200);
}

/* C3: domain + search AND */
{
  await main.page.getByLabel("Tìm kiếm lịch sử").fill("Bài biên");
  await main.page.getByLabel("Domain", { exact: false }).fill("a.com");
  await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
  const rowCount = await waitHistoryCount(4);
  const history = await main.page.locator('[data-rh-history]').innerText();
  const articles = history.split("s đọc").length - 1; // số row
  const allA = !history.includes("b.com") && !history.includes("Bài b1");
  const allMatch = !history.includes("Bài b1") && (history.match(/Bài biên/g) ?? []).length === 4; // 4 bài "Bài biên*" trên a.com
  check("F07-C3 domain + search compose AND (4 bài \"Bài biên\" × a.com)", allA && allMatch && rowCount === 4, `rows=${articles}, matchCount=${(history.match(/Bài biên/g) ?? []).length}`);
  await clearHistoryFilters();
  await sleep(1200);
}

/* C4: from > to → chặn client-side (không gọi API), danh sách giữ nguyên */
{
  const day = daysAgoISO(5).slice(0, 10);
  const day2 = daysAgoISO(2).slice(0, 10);
  await waitHistoryRows(1);
  const before = await main.page.locator('[data-rh-history] article').count();
  await main.page.getByLabel("Từ ngày").last().fill(day2);
  await main.page.getByLabel("Đến ngày").last().fill(day);
  // đếm CHỈ các request sau khi apply (fill input giữa chừng có thể fire
  // fetch intermediate from-only — không phải phần bị chặn)
  let apiCalls = 0;
  await main.page.route("**/reading/history*", (route) => { apiCalls++; return route.continue(); });
  await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
  await sleep(2500);
  await main.page.unroute("**/reading/history*");
  const alert = await main.page.locator('[data-rh-history] [role="alert"]').first().innerText().catch(() => "");
  const after = await main.page.locator('[data-rh-history] article').count();
  check("F07-C4 from > to → chặn client-side (0 request), cảnh báo + danh sách giữ nguyên", alert.includes("Khoảng ngày không hợp lệ") && after === before && apiCalls === 0, `alert="${alert.slice(0, 50)}", before=${before}, after=${after}, apiCalls=${apiCalls}`);
  await clearHistoryFilters();
  await sleep(1200);
}

/* C5: page vượt tổng + filter rỗng → empty state + Clear filters */
{
  // API trực tiếp: page 99 → items [] (login có thể 429 per-IP → retry)
  let items = null;
  for (let attempt = 0; attempt < 3 && !Array.isArray(items); attempt++) {
    const loginRes = await api("POST", "/auth/login", { email: ACC.email, password: ACC.password });
    const loginJson = await loginRes.json().catch(() => ({}));
    const token = loginJson?.data?.access_token;
    if (!token) { console.log(`[probe] C5 login ${loginRes.status} → chờ 20s`); await sleep(20000); continue; }
    const far = await (await api("GET", "/reading/history?page=99", null, token)).json();
    items = far?.data?.items ?? far?.items;
  }
  const apiEmpty = Array.isArray(items) && items.length === 0;
  // UI: filter không khớp → EmptyState + Xóa bộ lọc
  await main.page.getByLabel("Tìm kiếm lịch sử").fill("zzz-khong-co-gi-xyz");
  await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
  await sleep(1800);
  const emptyVisible = await main.page.getByText("Chưa có mục nào khớp bộ lọc.").isVisible().catch(() => false);
  const clearBtn = await main.page.getByRole("button", { name: "Xóa bộ lọc" }).isVisible().catch(() => false);
  await main.page.getByRole("button", { name: "Xóa bộ lọc" }).click();
  await sleep(1200);
  check("F07-C5 page vượt tổng → API items []; filter rỗng → EmptyState + nút Xóa bộ lọc", apiEmpty && emptyVisible && clearBtn, `apiEmpty=${apiEmpty}, empty=${emptyVisible}, clear=${clearBtn}`);
}

/* C6: SQL-like search → không crash, trả rỗng như chuỗi thường */
{
  await main.page.getByLabel("Tìm kiếm lịch sử").fill("%' OR 1=1--");
  await main.page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
  await sleep(1800);
  const history = await main.page.locator('[data-rh-history]').innerText();
  const noRows = (history.match(/s đọc/g) ?? []).length === 0;
  const noCrash = main.errors.length === 0;
  check("F07-C6 SQL-like chỉ là chuỗi tìm kiếm (0 khớp, không crash, không lộ data)", noRows && noCrash, `noRows=${noRows}, pageErrors=${main.errors.length}`);
  await clearHistoryFilters();
  await sleep(1200);
}

/* C7: URL rất dài + unicode → ellipsis + tooltip, không vỡ layout */
{
  const row = main.page.locator("article", { hasText: "Bài tiêu đề unicode" }).first();
  const link = row.locator("a").first();
  const titleAttr = await link.getAttribute("title");
  const hasTruncate = (await link.getAttribute("class"))?.includes("truncate");
  const overflow = await main.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  check("F07-C7 URL dài → truncate + tooltip đầy đủ, không vỡ layout", titleAttr === LONG_URL && hasTruncate && overflow, `tooltip=${titleAttr?.length} chars, truncate=${hasTruncate}, noOverflow=${overflow}`);
}

/* C9: 1000+ rows → phân trang mượt (seed bulk 60 ngày trước — ngoài mọi filter) */
{
  const started = Date.now();
  psql(`INSERT INTO reading_history (user_id, page_url, page_title, reading_time_seconds, visited_at)
        SELECT '${globalThis.UID}', 'https://bulk.test/page-' || g, 'Bài bulk ' || g, 10, now() - interval '60 days'
        FROM generate_series(1, 1005) g`);
  console.log(`[seed] 1005 bulk rows trong ${Date.now() - started}ms`);
  await main.page.reload();
  await gotoDashboard(main.page);
  const history = main.page.locator('[data-rh-history]');
  // query có thể 429 ngay sau reload (nav 1/1, 0 rows) → poll tới khi nav đúng
  let totalPages = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(2000);
    const nav = await history.innerText().catch(() => "");
    totalPages = nav.match(/Trang 1\/(\d+)/)?.[1] ?? "";
    if (totalPages === "52") break;
    console.log(`[probe] C9 nav=${totalPages || "?"} (429?) → chờ 20s rồi load lại`);
    await sleep(20000);
    await gotoDashboard(main.page);
  }
  // 1021 rows → 52 trang (20/trang)
  const t0 = Date.now();
  await main.page.getByRole("button", { name: "Trang sau" }).click();
  await sleep(1500);
  const page2 = await history.innerText();
  const page2Ms = Date.now() - t0;
  await main.page.getByRole("button", { name: "Trang sau" }).click();
  await sleep(1500);
  const page3 = await history.innerText();
  const stillResponsive = (await main.page.getByText("Trang 3/").isVisible().catch(() => false)) || page3.includes("Trang 3/");
  check("F07-C9 1000+ rows → tổng trang đúng, chuyển trang mượt, trang không đơ", totalPages === "52" && page2.includes("Trang 2/") && page2Ms < 4000 && stillResponsive && main.errors.length === 0, `totalPages=${totalPages}, page2Ms=${page2Ms}, responsive=${stillResponsive}, errors=${main.errors.length}`);
}

/* C8: GMT+14 — số row đúng, không mất/không dup */
{
  const kir = await newDashboardContext("Pacific/Kiritimati"); // UTC+14
  await login(kir.page, ACC.email, ACC.password);
  await gotoDashboard(kir.page);
  await waitHistoryRows(1, kir.page);
  const history = await kir.page.locator('[data-rh-history]').innerText();
  const rows = (history.match(/s đọc/g) ?? []).length;
  const nav = history.match(/Trang 1\/(\d+)/)?.[1];
  check("F07-C8 GMT+14: 20 row/trang + tổng trang đúng — không mất, không dup", rows === 20 && nav === "52", `rows=${rows}, totalPages=${nav}`);
  await kir.ctx.close();
}

/* C10: SYNC — record mới (máy A) hiện trên dashboard máy B */
{
  seedVisit("https://f.com/sync-late", "Bài sync C10 máy A", 60, todayISO(12));
  const devB = await newDashboardContext("Asia/Bangkok");
  await login(devB.page, ACC.email, ACC.password);
  await gotoDashboard(devB.page);
  await waitHistoryRows(1, devB.page);
  const history = await devB.page.locator('[data-rh-history]').innerText();
  check("F07-C10 record mới từ máy A hiển thị trên máy B", history.includes("Bài sync C10 máy A"));
  await devB.ctx.close();
}

// C9 đã đưa main sang trang 3 — load lại để C11/C12 thấy row ở trang 1
await gotoDashboard(main.page);

/* C11: summary dài → truncate + Xem thêm/Thu gọn (data-rh-summary-expand/collapse) */
{
  const row = main.page.locator("article", { hasText: "Bài tiêu đề unicode" }).first();
  const summary = row.locator("[data-rh-summary]");
  const expand = row.locator("[data-rh-summary-expand]");
  const collapse = row.locator("[data-rh-summary-collapse]");
  const clamped = (await summary.getAttribute("class"))?.includes("line-clamp-2");
  // click mở — retry 2 lần (re-render giữa chừng có thể reset state)
  let expanded = false;
  for (let attempt = 0; attempt < 3 && !expanded; attempt++) {
    if (!(await expand.isVisible().catch(() => false))) {
      await sleep(1500);
      continue;
    }
    await expand.click();
    expanded = await collapse.waitFor({ state: "visible", timeout: 4000 }).then(() => true).catch(() => false);
    if (!expanded) console.log(`[probe] C11 expand chưa hiệu lực (lần ${attempt + 1}) — rowHTML="${(await row.innerText().catch(() => "")).slice(0, 120).replace(/\n/g, "|")}"`);
  }
  const openLen = (await summary.innerText()).length;
  // click thu lại — nút Thu gọn phải biến mất, class line-clamp-2 trở lại
  let collapsedAgain = false;
  if (expanded) {
    await collapse.click();
    await sleep(500);
    collapsedAgain =
      (await collapse.isVisible().catch(() => false)) === false &&
      (await summary.getAttribute("class"))?.includes("line-clamp-2") === true;
  }
  check("F07-C11 summary dài → line-clamp + Xem thêm mở rộng + Thu gọn thu lại", clamped && expanded && collapsedAgain, `clamped=${clamped}, expanded=${expanded}, openLen=${openLen}, collapsed=${collapsedAgain}`);
}

/* C12: click row vs domain tách bạch */
{
  const row = main.page.locator("article", { hasText: "Bài biên 0s" }).first();
  // hostname là text thuần (không link) — click không điều hướng
  await row.locator("p.mt-1").first().click({ trial: false }).catch(() => null);
  await sleep(600);
  const stayed = main.page.url().includes("/dashboard");
  // title link mở tab mới (target=_blank), tab chính giữ nguyên
  const popupPromise = main.ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await row.locator("a").first().click();
  const popup = await popupPromise;
  await sleep(800);
  const stillDashboard = main.page.url().includes("/dashboard");
  check("F07-C12 click hostname không điều hướng; click title mở tab mới, tab chính giữ dashboard", stayed && stillDashboard && popup !== null, `stayed=${stayed}, still=${stillDashboard}, popup=${popup ? await popup.url() : "none"}`);
}

await main.ctx.close();
await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE id='${globalThis.UID}'`);
  console.log("[cleanup] probe account + cascade rows removed");
}

console.log(`\n=== F06+F07 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
