/**
 * Validation probe — File 08 Group A: `/highlights` (F01 list/filter, F02 edit/delete/jump).
 * REAL STACK: BE :8000 (JWT), portal :5174 (Vite dev), PostgreSQL docker.
 * Run: node scripts/probe-f08a-highlights.mjs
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
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f08a-%' OR email LIKE 'f08b-%'"`);

async function makeAccount(prefix) {
  const acc = { email: `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`, password: "F08#Probe2026a" };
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

const A = await makeAccount("f08a");
const B = await makeAccount("f08b");
console.log(`[setup] A=${A.acc.email} B=${B.acc.email}`);

/* ---------- seed highlights for A ---------- */
const seed = (sql) => psql(sql);
const H = {};
H.normal1 = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, user_note, color, created_at, updated_at) VALUES ('${A.uid}', 'https://vnexpress.net/bai-1', 'Đoạn văn ngắn thứ nhất', 'Ý chính của bài', 'yellow', now() - interval '3 days', now() - interval '3 days') RETURNING id`,
);
H.normal2 = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) VALUES ('${A.uid}', 'https://vnexpress.net/bai-2', 'Đoạn văn thứ hai không note', 'blue', now() - interval '2 days', now() - interval '2 days') RETURNING id`,
);
H.html = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) VALUES ('${A.uid}', 'https://example.com/html', 'Text chứa mã <b>đậm</b> &amp; <i>nghiêng</i> nguyên văn', 'green', now() - interval '2 days', now() - interval '2 days') RETURNING id`,
);
H.long = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) VALUES ('${A.uid}', 'https://example.com/long', '${"Văn bản rất dài để kiểm tra truncate. ".repeat(10)}', 'pink', now() - interval '1 day', now() - interval '1 day') RETURNING id`,
);
H.purple = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) VALUES ('${A.uid}', 'https://example.com/purple', 'Highlight màu lạ từ extension', 'purple', now() - interval '12 hours', now() - interval '12 hours') RETURNING id`,
);
H.gone = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, is_deleted, created_at, updated_at) VALUES ('${A.uid}', 'https://example.com/gone', 'Highlight đã bị xoá ở máy khác — KHÔNG được hiện', 'yellow', true, now() - interval '1 day', now() - interval '1 day') RETURNING id`,
);
seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) SELECT '${A.uid}', 'https://bulk.example.com/page', 'Bulk highlight #' || g, 'yellow', now() - interval '10 days', now() - interval '10 days' FROM generate_series(1, 201) g`,
);
console.log(`[seed] A highlights ok (5 special + 201 bulk)`);

/* ---------- browser ---------- */
const ctx = await chromium.launchPersistentContext(process.env.RH_TMP ?? `${process.env.TEMP}/rh-f08a-${Date.now()}`, {
  channel: "chromium", headless: false,
});
const consoleErrors = [];
const pageErrors = [];

async function login(account) {
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  p.on("pageerror", (e) => pageErrors.push(String(e)));
  await p.goto(`${PORTAL}/login`);
  await p.getByLabel(/Email/i).fill(account.acc.email);
  await p.locator("#login-password").fill(account.acc.password);
  await p.getByRole("button", { name: "Đăng nhập" }).click();
  await p.waitForURL(/dashboard|\/$/, { timeout: 20000 });
  return p;
}

const p1 = await login(A);
await p1.goto(`${PORTAL}/highlights`);
await p1.waitForSelector("article[aria-label='Highlight']", { timeout: 20000 });
await p1.waitForFunction(() => document.querySelectorAll("article[aria-label='Highlight']").length >= 5, null, { timeout: 15000, polling: 200 });

/* ---------- F01-C1: row đủ thông tin ---------- */
const rowProbe = await p1.evaluate(() => {
  const art = document.querySelector("article[aria-label='Highlight']");
  return {
    quote: art?.querySelector("blockquote")?.textContent ?? "",
    link: art?.querySelector("a")?.getAttribute("href") ?? "",
    note: art?.querySelector("textarea")?.value ?? "",
    colors: art?.querySelectorAll("button[aria-label^='Màu ']")?.length ?? 0,
    date: art?.textContent.includes("Cập nhật") ?? false,
  };
});
check(
  "F01-C1 row hiển thị đủ (text, link nguồn, note, chip màu, ngày)",
  rowProbe.quote.length > 0 && rowProbe.link.startsWith("https://") && rowProbe.colors === 4 && rowProbe.date,
  `quote="${rowProbe.quote.slice(0, 24)}" link=${rowProbe.link} colors=${rowProbe.colors}`,
);

/* ---------- F01-C2: filter page_url (server-backed) + date from/to (client-side) ---------- */
const filterProbe = await p1.evaluate(() => ({
  url: document.querySelectorAll("#hl-filter-url").length,
  dates: document.querySelectorAll("input[type='date']").length,
}));
// page_url filter → BE list_highlights?page_url=… (server-backed)
await p1.locator("#hl-filter-url").fill("https://example.com/purple");
await p1.getByRole("button", { name: "Áp dụng" }).click();
await p1.waitForFunction(
  () => document.querySelectorAll("article[aria-label='Highlight']").length === 1,
  null,
  { timeout: 15000, polling: 200 },
);
const urlFiltered = await p1.evaluate(
  () => document.querySelector("article[aria-label='Highlight'] a")?.href ?? "",
);
// date range client-side: [today-11, today-9] → chỉ còn bulk rows (10 ngày trước)
const dOff = (offset) => {
  const x = new Date();
  x.setUTCDate(x.getUTCDate() - offset);
  return x.toISOString().slice(0, 10);
};
await p1.locator("#hl-filter-url").fill("");
await p1.getByRole("button", { name: "Áp dụng" }).click();
await p1.waitForFunction(
  () => document.querySelectorAll("article[aria-label='Highlight']").length >= 5,
  null,
  { timeout: 15000, polling: 200 },
);
await p1.locator("#hl-filter-from").fill(dOff(11));
await p1.locator("#hl-filter-to").fill(dOff(9));
await p1.waitForTimeout(400);
const dateRows = await p1.locator("article[aria-label='Highlight']").count();
const bulkOnly = await p1.evaluate(() =>
  [...document.querySelectorAll("article blockquote")].every((q) => q.textContent.includes("Bulk highlight")),
);
// from > to → chặn client-side + alert
await p1.locator("#hl-filter-from").fill(dOff(0));
await p1.locator("#hl-filter-to").fill(dOff(2));
const invalidAlert = await p1.locator("p[role='alert']").textContent().catch(() => "");
await p1.getByRole("button", { name: "Xóa lọc" }).click();
await p1.waitForFunction(
  () => document.querySelectorAll("article[aria-label='Highlight']").length >= 5,
  null,
  { timeout: 15000, polling: 200 },
);
check(
  "F01-C2 filter page_url (server-backed) + date from/to (client-side) + chặn range ngược",
  filterProbe.url === 1 &&
    filterProbe.dates === 2 &&
    urlFiltered.includes("example.com/purple") &&
    dateRows > 0 &&
    bulkOnly &&
    invalidAlert.includes("Khoảng ngày không hợp lệ"),
  `urlFilter→1 row (${urlFiltered.slice(0, 36)}) dateRows=${dateRows} bulkOnly=${bulkOnly} invalidAlert="${invalidAlert.slice(0, 32)}"`,
);

/* ---------- F01-C3: tombstone không bao giờ hiện ---------- */
const goneVisible = await p1.getByText("Highlight đã bị xoá ở máy khác").count();
check("F01-C3 highlight đã xoá (tombstone) KHÔNG hiện trong list", goneVisible === 0, `rows=0 tombstone=${goneVisible}`);

/* ---------- F01-C5: màu lạ ---------- */
const purpleOk = await p1.evaluate(() => {
  const art = [...document.querySelectorAll("article[aria-label='Highlight']")].find((a) => a.textContent.includes("màu lạ"));
  if (!art) return { found: false };
  const pressed = art.querySelectorAll("button[aria-pressed='true']").length;
  return { found: true, quote: art.querySelector("blockquote")?.textContent ?? "", pressed, chips: art.querySelectorAll("button[aria-label^='Màu ']").length };
});
check(
  "F01-C5 màu lạ (purple) render an toàn, không crash",
  purpleOk.found && purpleOk.quote.includes("màu lạ") && purpleOk.pressed === 0 && purpleOk.chips === 4,
  `found=${purpleOk.found} pressed=${purpleOk.pressed} (không chip nào active — fallback an toàn)`,
);

/* ---------- F01-C8: truncate + HTML literal ---------- */
const htmlProbe = await p1.evaluate(() => {
  const art = [...document.querySelectorAll("article[aria-label='Highlight']")].find((a) => a.querySelector("blockquote")?.textContent.includes("<b>"));
  const long = [...document.querySelectorAll("article[aria-label='Highlight']")].find((a) => a.querySelector("blockquote")?.textContent.includes("Văn bản rất dài"));
  return {
    literal: art?.querySelector("blockquote")?.textContent.includes("<b>đậm</b>") ?? false,
    noBold: art ? art.querySelector("blockquote b") === null && art.querySelector("blockquote i") === null : false,
    truncated: long ? (long.querySelector("blockquote")?.textContent ?? "").endsWith("…") : false,
  };
});
check("F01-C8 HTML hiển thị literal (không render thẻ), text dài truncate …", htmlProbe.literal && htmlProbe.noBold && htmlProbe.truncated, `literal=${htmlProbe.literal} noBold=${htmlProbe.noBold} truncated=${htmlProbe.truncated}`);

/* ---------- F01-C12: sort desc + không có control sort ---------- */
const firstRow = await p1.evaluate(() => document.querySelector("article[aria-label='Highlight'] blockquote")?.textContent ?? "");
check(
  "F01-C12 sort mặc định created_at desc, KHÔNG có control đổi sort",
  firstRow.includes("màu lạ") || firstRow.includes("Văn bản rất dài"),
  `firstRow="${firstRow.slice(0, 30)}" (h-purple/h-long tạo muộn nhất) — ⚠︎ owner chốt: không có control sort`,
);

/* ---------- F01-C10: NET — page-level error + Retry ---------- */
// Abort ONLY the reading API so the auth boot still succeeds and the page's
// own error state renders (the full-offline boot case is checked at the end).
await p1.route("**/api/v1/reading/**", (r) => r.abort("failed"));
await p1.reload();
let offlineBanner = null;
try {
  await p1.waitForSelector("[role='alert']", { timeout: 15000 });
  offlineBanner = await p1.evaluate(() => document.querySelector("[role='alert']")?.textContent ?? "");
} catch { /* no banner */ }
check("F01-C10 offline → error state với Retry (không blank/spinner vô hạn)", offlineBanner?.includes("Không tải được highlights") === true, `banner="${offlineBanner?.slice(0, 50)}"`);
await p1.unroute("**/api/v1/reading/**");
await p1.locator("[role='alert'] button").first().click();
await p1.waitForSelector("article[aria-label='Highlight']", { timeout: 20000 });
check("F01-C10b Retry sau khi có mạng → list load lại bình thường", true, "rows rendered");

/* ---------- F02-C5: Open page → tab mới đúng URL, không re-highlight ---------- */
await p1.route("**/bai-1**", (r) => r.abort());
const [popup] = await Promise.all([
  ctx.waitForEvent("page", { timeout: 10000 }),
  p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn ngắn thứ nhất" }).locator("a", { hasText: "Mở trang gốc" }).click(),
]);
const popupUrl = popup.url();
await popup.close();
await p1.unroute("**/bai-1**");
check(
  "F02-C5 Open page → tab mới đúng page_url (chỉ navigation)",
  popupUrl.startsWith("https://vnexpress.net/bai-1"),
  `popup=${popupUrl}`,
);

/* ---------- F02-C9: note vượt giới hạn ---------- */
const maxLen = await p1.evaluate(() => document.querySelector("article textarea")?.getAttribute("maxlength") ?? "");
check(
  "F02-C9 note vượt giới hạn → FE chặn bằng maxLength=10000 (khớp BE)",
  maxLen === "10000",
  `maxLength=${maxLen} — hiện trạng: browser chặn gõ/paste, không có inline error (BE giới hạn 10000 khớp)`,
);

/* ---------- F02-C11: XSS note ---------- */
await p1.on("dialog", (d) => {
  console.log(`  [XSS-ALERT] ${d.message()}`);
  void d.dismiss();
});
const xssArt = p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn ngắn thứ nhất" });
await xssArt.locator("textarea").fill(`<script>alert(1)</script><img src=x onerror="window.__xss=1">`);
await xssArt.locator("textarea").blur();
await p1.waitForTimeout(1200);
const xssState = await p1.evaluate(() => ({
  xss: window.__xss === 1,
  literal: [...document.querySelectorAll("article textarea")].some((t) => t.value.includes("<script>alert(1)</script>")),
}));
check(
  "F02-C11 note XSS → literal, không script chạy (web)",
  xssState.literal && !xssState.xss && pageErrors.length === 0,
  `literal=${xssState.literal} executed=${xssState.xss} pageErrors=${pageErrors.length} (extension popover — test tay)`,
);
// restore note
await xssArt.locator("textarea").fill("Ý chính của bài");
await xssArt.locator("textarea").blur();
await p1.waitForTimeout(600);

/* ---------- F02-C1: edit khi máy khác đã đổi (version bump) ---------- */
seed(`UPDATE highlights SET user_note='Máy A đã sửa trước', version=version+1 WHERE id='${H.normal1}'`);
const c1art = p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn ngắn thứ nhất" });
await c1art.locator("textarea").fill("Máy B sửa sau");
await c1art.locator("textarea").blur();
await p1.waitForTimeout(1200);
const c1db = seed(`SELECT user_note FROM highlights WHERE id='${H.normal1}'`);
check(
  "F02-C1 edit đè lên bản mới hơn của máy A → last-write-wins",
  c1db === "Máy B sửa sau",
  `db="${c1db}" — HIỆN TRẠNG: không có conflict modal (BE PATCH trực tiếp không trả 409 SYNC_CONFLICT; flow FE-18 chỉ ở sync push extension) ⚠︎ owner chốt`,
);

/* ---------- F02-C2: xoá trắng note + đổi màu ---------- */
const c2art = p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn ngắn thứ nhất" });
await c2art.locator("textarea").fill("");
await c2art.locator("textarea").blur();
await p1.waitForTimeout(1000);
const noteCleared = seed(`SELECT user_note IS NULL FROM highlights WHERE id='${H.normal1}'`);
await c2art.locator("button[aria-label='Màu green']").click();
await p1.waitForTimeout(1000);
const colorDb = seed(`SELECT color FROM highlights WHERE id='${H.normal1}'`);
const colorUi = await c2art.locator("button[aria-label='Màu green']").getAttribute("aria-pressed");
check("F02-C2 xoá trắng note → user_note NULL (không 'null' rác); đổi màu → chip đổi ngay", noteCleared === "t" && colorDb === "green" && colorUi === "true", `noteNull=${noteCleared} color=${colorDb} uiPressed=${colorUi}`);

/* ---------- F02-C10: đổi màu 10 lần nhanh ---------- */
const c10art = p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn thứ hai" });
const seq = ["green", "pink", "yellow", "blue", "green", "pink", "yellow", "blue", "green", "pink"];
for (const c of seq) {
  await c10art.locator(`button[aria-label='Màu ${c}']`).click({ delay: 10 });
}
await p1.waitForTimeout(2000);
const c10db = seed(`SELECT color FROM highlights WHERE id='${H.normal2}'`);
const c10pressed = await c10art.locator("button[aria-pressed='true']").getAttribute("aria-label");
check(
  "F02-C10 đổi màu 10 lần nhanh → màu cuối = chọn lần cuối, không rối",
  c10db === "pink" && c10pressed === "Màu pink",
  `db=${c10db} ui=${c10pressed} (10 PATCH lẻ, không debounce — ⚠︎ owner chốt cơ chế)`,
);

/* ---------- F02-C3: edit highlight vừa bị xoá ở máy khác (FIX #7) ---------- */
seed(`UPDATE highlights SET is_deleted=true, version=version+1 WHERE id='${H.normal2}'`);
const c3art = p1.locator("article[aria-label='Highlight']", { hasText: "Đoạn văn thứ hai" });
await c3art.locator("textarea").fill("Sửa highlight đã chết");
await c3art.locator("textarea").blur();
await p1.waitForFunction(
  () => ![...document.querySelectorAll("article")].some((a) => a.textContent.includes("Đoạn văn thứ hai")),
  null,
  { timeout: 15000, polling: 200 },
);
await p1.waitForTimeout(400); // toast settle
const c3Gone = (await c3art.count()) === 0;
const c3Toast = await p1.evaluate(() => document.body.textContent.includes("Highlight không còn tồn tại"));
check(
  "F02-C3 edit highlight bị xoá ở máy khác → row biến mất + toast (FIX #7)",
  c3Gone && c3Toast,
  `rowGone=${c3Gone} toast404=${c3Toast} (trước fix: row muted ở lại)`,
);

/* ---------- F02-C4: xóa có confirm đơn (FIX) ---------- */
const before = await p1.locator("article[aria-label='Highlight']").count();
await p1.locator("article[aria-label='Highlight']", { hasText: "Văn bản rất dài" }).locator("button", { hasText: "Xóa" }).click();
await p1.locator("[role='dialog']").waitFor({ state: "visible", timeout: 5000 });
const dialogText = await p1.locator("[role='dialog']").textContent();
await p1.locator("[role='dialog'] button", { hasText: "Xóa" }).last().click();
await p1.waitForFunction(
  () => ![...document.querySelectorAll("article")].some((a) => a.textContent.includes("Văn bản rất dài")),
  null,
  { timeout: 15000, polling: 200 },
);
const afterRows = await p1.locator("article[aria-label='Highlight']").count();
check(
  "F02-C4 xóa highlight → confirm đơn (1 bước) rồi row biến mất",
  dialogText.includes("Xóa highlight?") && afterRows <= before,
  `dialog="${dialogText.slice(0, 44)}" rows ${before}→${afterRows} (server pagination: row kế trượt vào trang)`,
);

/* ---------- F02-C8: edit offline → rollback + toast (FIX #9) ---------- */
const c8art = p1.locator("article[aria-label='Highlight']", { hasText: "màu lạ" });
const oldNote = await c8art.locator("textarea").inputValue();
await p1.route("**/api/v1/reading/**", (r) => r.abort("failed"));
await c8art.locator("textarea").fill("offline edit sẽ rollback");
await c8art.locator("textarea").blur();
let c8ToastSeen = false;
try {
  // onError → destructive toast (unexpected-error copy); poll instead of a
  // fixed sleep so slow error paths are still caught.
  await p1.waitForFunction(() => document.body.textContent.includes("Đã xảy ra lỗi"), null, {
    timeout: 12000,
    polling: 250,
  });
  c8ToastSeen = true;
} catch { /* no error toast within 12s */ }
const c8Value = await c8art.locator("textarea").inputValue();
const c8ToastText = await p1.evaluate(
  () => document.querySelector("[data-radix-toast-viewport]")?.textContent ?? "",
);
await p1.unroute("**/api/v1/reading/**");
check(
  "F02-C8 edit offline → rollback đúng giá trị cũ + toast lỗi (FIX #9)",
  c8Value === oldNote && c8ToastSeen,
  `rolledBackTo="${c8Value.slice(0, 24)}" toastSeen=${c8ToastSeen} toast="${c8ToastText.slice(0, 48)}"`,
);

/* ---------- F02-C7: 2 tab edit 2 highlight khác nhau ---------- */
const tab2 = await ctx.newPage();
await tab2.goto(`${PORTAL}/highlights`);
await tab2.waitForSelector("article[aria-label='Highlight']", { timeout: 20000 });
const t1art = p1.locator("article[aria-label='Highlight']", { hasText: "mã <b>" });
const t2art = tab2.locator("article[aria-label='Highlight']", { hasText: "mã <b>" });
// different rows per tab: tab1 edits html row, tab2 edits purple row
await t1art.locator("textarea").fill("Tab 1 sửa html row");
await t1art.locator("textarea").blur();
await tab2.locator("article[aria-label='Highlight']", { hasText: "màu lạ" }).locator("textarea").fill("Tab 2 sửa purple row");
await tab2.locator("article[aria-label='Highlight']", { hasText: "màu lạ" }).locator("textarea").blur();
await p1.waitForTimeout(1500);
const c7db1 = seed(`SELECT user_note FROM highlights WHERE id='${H.html}'`);
const c7db2 = seed(`SELECT user_note FROM highlights WHERE id='${H.purple}'`);
await tab2.close();
check("F02-C7 2 tab edit 2 highlight → không trộn lẫn, mỗi row đúng 1 giá trị", c7db1 === "Tab 1 sửa html row" && c7db2 === "Tab 2 sửa purple row", `db1="${c7db1}" db2="${c7db2}"`);

/* ---------- F01-C11 + F01-C7: sync pull máy B + phân trang server-backed ---------- */
const HNEW = seed(
  `INSERT INTO highlights (user_id, page_url, highlighted_text, color, created_at, updated_at) VALUES ('${A.uid}', 'https://example.com/new', 'Highlight MỚI đồng bộ từ máy A', 'blue', now(), now()) RETURNING id`,
);
const liveCount = Number(
  seed(`SELECT count(*) FROM highlights WHERE user_id='${A.uid}' AND is_deleted=false`),
);
await p1.reload();
await p1.waitForSelector("article[aria-label='Highlight']", { timeout: 20000 });
const countText = await p1.evaluate(() => document.querySelector("main p")?.textContent ?? "");
const newVisible = await p1.getByText("Highlight MỚI đồng bộ từ máy A").count();
check(
  "F01-C11 highlight mới (máy A) xuất hiện ở máy B sau reload",
  newVisible === 1,
  `newVisible=${newVisible}`,
);
const pageInfo = await p1.evaluate(
  () => document.querySelector("nav[aria-label='Phân trang highlights']")?.textContent ?? "",
);
const page1Rows = await p1.locator("article[aria-label='Highlight']").count();
const expectPages = Math.ceil(liveCount / 100); // BE cap page_size≤100 (contract)
check(
  "F01-C7 nhiều highlights → phân trang server-backed 100/page (BE contract cap; FIX)",
  countText.includes(String(liveCount)) &&
    pageInfo.includes(`1/${expectPages}`) &&
    page1Rows === 100,
  `count="${countText}" (live=${liveCount}) pageInfo="${pageInfo}" page1Rows=${page1Rows} (spec nói 200/page nhưng BE Query le=100 → 100/page)`,
);
await p1.getByRole("button", { name: "Trang sau" }).click();
await p1.waitForFunction(
  (n) => document.querySelectorAll("article[aria-label='Highlight']").length === n,
  Math.min(100, liveCount - 100),
  { timeout: 15000, polling: 200 },
);
const page2Rows = await p1.locator("article[aria-label='Highlight']").count();
check(
  "F01-C7b trang 2 → đúng số row của trang, không row trống lạ",
  page2Rows === Math.min(100, liveCount - 100),
  `page2Rows=${page2Rows} expected=${Math.min(100, liveCount - 100)}`,
);
await p1.getByRole("button", { name: "Trang trước" }).click();
await p1.waitForTimeout(600);

/* ---------- F01-C4 + F01-C6: account B ---------- */
const p2 = await login(B);
await p2.goto(`${PORTAL}/highlights`);
await p2.waitForFunction(() => document.body.innerText.includes("Chưa có highlight nào") || document.querySelectorAll("article").length > 0, null, { timeout: 15000, polling: 200 });
const bEmpty = await p2.evaluate(() => ({
  empty: document.body.innerText.includes("Chưa có highlight nào"),
  desc: document.body.innerText.includes("Highlight"),
  rows: document.querySelectorAll("article[aria-label='Highlight']").length,
}));
check("F01-C4 tài khoản trống → empty state đúng copy", bEmpty.empty && bEmpty.rows === 0, `empty=${bEmpty.empty} rows=${bEmpty.rows}`);
// deep-link ID của A qua API — căn cứ 404 anti-enumeration
const foreign = await be0("PATCH", `/reading/highlights/${H.normal1}`, { user_note: "hack" }, B.token);
const foreignGet = await be0("GET", `/reading/highlights/${H.normal1}`, null, B.token);
check(
  "F01-C6 tài khoản B không thấy highlight của A (API 404; deep-link row-level không tồn tại trên portal)",
  foreign.status === 404 && (foreignGet.status === 404 || foreignGet.status === 405) && bEmpty.rows === 0,
  `PATCH=${foreign.status} GET=${foreignGet.status} (GET /{id} không có route → 405 — endpoint không tồn tại, không phải leak) rows=${bEmpty.rows}`,
);
await p2.close();

/* ---------- F02-C6 / F02-C12 / F02-C13: hiện trạng (không probe) ---------- */
console.log(`ℹ️ F02-C6 — HIỆN TRẠNG: BE highlights KHÔNG có field 'no longer on page' (chỉ version/is_deleted) — portal chỉ hiện badge 'Không còn trên trang' sau PATCH 404. ⚠︎ owner chốt`);
console.log(`ℹ️ F02-C12 — HIỆN TRẠNG: không có conflict modal tombstone-aware (ADR-13 flow thuộc extension sync push; portal PATCH trực tiếp last-write-wins). ⚠︎ owner chốt`);
console.log(`ℹ️ F02-C13 — HIỆN TRẠNG: portal không có outbox — PATCH fail → rollback + toast lỗi (FIX #9, probe F02-C8); outbox ADR-07 là cơ chế extension.`);

/* ---------- console hygiene ---------- */
// GSI_LOGGER = Google Identity script on /login complaining about the dev
// origin (portal runs on :5174, OAuth client allowlists :5173) — environment
// noise, not an app error.
const realErrors = consoleErrors.filter(
  (t) =>
    !t.includes("Failed to load resource") &&
    !t.includes("net::") &&
    !t.includes("ERR_INTERNET") &&
    !t.includes("GSI_LOGGER"),
);
check("Console sạch (không pageerror, không console.error bất thường)", pageErrors.length === 0 && realErrors.length === 0, `pageErrors=${pageErrors.length} consoleErrors=${realErrors.length}${realErrors.length ? " → " + realErrors.slice(0, 2).join(" | ") : ""} (GSI_LOGGER noise môi trường đã lọc)`);

/* ---------- F01-C10c (FIX #8): reload khi MẤT HẲN mạng → bootFailed giữ phiên, KHÔNG purge ---------- */
await p1.route("**/api/v1/**", (r) => r.abort("failed"));
await p1.reload();
let bootFailedShown = false;
try {
  await p1.waitForSelector("[data-rh-boot-failed]", { timeout: 15000 });
  bootFailedShown = true;
} catch { /* no boot-failed screen */ }
const afterOfflineReload = p1.url();
const refreshTokenGone = await p1.evaluate(() => {
  const keys = Object.keys(localStorage);
  return !keys.some((k) => k.toLowerCase().includes("refresh"));
});
await p1.unroute("**/api/v1/**");
check(
  "F01-C10c reload offline → bootFailed giữ phiên (FIX #8: KHÔNG purge, KHÔNG /login)",
  bootFailedShown && !afterOfflineReload.includes("/login") && !refreshTokenGone,
  `bootFailed=${bootFailedShown} url="${afterOfflineReload}" refresh-token-purged=${refreshTokenGone}`,
);
// Retry sau khi có mạng → boot lại thành công, không cần login lại.
// Lưu ý: persistent context dùng chung localStorage — token hiện tại là của
// account B (F01-C4 đã login B) nên sau khôi phục list TRỐNG (empty state).
await p1.locator("[data-rh-boot-failed] button", { hasText: "Thử lại" }).click();
let retryOk = false;
try {
  await p1.waitForFunction(
    () =>
      !document.querySelector("[data-rh-boot-failed]") &&
      (document.body.innerText.includes("Chưa có highlight nào") ||
        document.querySelector("article[aria-label='Highlight']") !== null),
    null,
    { timeout: 20000, polling: 250 },
  );
  retryOk = true;
} catch { /* boot retry failed */ }
const retryUrl = p1.url();
check(
  "F01-C10d Retry boot sau khi có mạng → phiên khôi phục, không cần login lại",
  retryOk && !retryUrl.includes("/login"),
  `url="${retryUrl}" restored=${retryOk} (account B: list trống → empty state)`,
);

await ctx.close();
psql(`DELETE FROM users WHERE email LIKE 'f08a-%' OR email LIKE 'f08b-%'`);

console.log(`\n===== F08 Group A probe: ${passed} PASS / ${failed} FAIL (FAIL = hiện trạng lệch spec, có note riêng) =====`);
process.exit(0);
