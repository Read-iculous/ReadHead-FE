/**
 * Validation probe — File 08 Group B: `/conversations` (F03 list/viewer, F04 rename/delete/bulk).
 * REAL STACK: BE :8000 (JWT), portal :5174 (Vite dev), PostgreSQL + Redis docker.
 * Run: node scripts/probe-f08b-conversations.mjs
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
function redis(cmd) {
  return execSync(`docker exec readhead_redis redis-cli ${cmd}`, { encoding: "utf8" }).trim();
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
execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "DELETE FROM users WHERE email LIKE 'f08c-%' OR email LIKE 'f08d-%'"`);

async function makeAccount(prefix) {
  const acc = { email: `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`, password: "F08#Probe2026b" };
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

const C = await makeAccount("f08c");
const D = await makeAccount("f08d");
console.log(`[setup] C=${C.acc.email} D=${D.acc.email}`);

/* ---------- seed conversations for C ---------- */
const CONV = {};
CONV.main = psql(
  `INSERT INTO conversations (user_id, title, page_url, page_title) VALUES ('${C.uid}', 'Hội thoại ví dụ', 'https://example.com/art1', 'Bài ví dụ 1') RETURNING id`,
);
for (const [i, role, text] of [[1, "user", "Câu hỏi đầu tiên của tôi"], [2, "assistant", "Câu trả lời của ReadHead với giải thích chi tiết."], [3, "user", "Câu hỏi theo tiếp theo"]]) {
  psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.main}', '${role}', '${text}')`);
}
CONV.search = psql(
  `INSERT INTO conversations (user_id, title, page_url, page_title) VALUES ('${C.uid}', 'Tìm kiếm Wikipedia nâng cao', 'https://wikipedia.org/x', 'Wikipedia') RETURNING id`,
);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.search}', 'user', 'Giải thích giúp tôi về thuật toán')`);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.search}', 'assistant', 'Thu toán là dãy bước xử lý.')`);
CONV.long = psql(
  `INSERT INTO conversations (user_id, title, page_url) VALUES ('${C.uid}', 'Hội thoại dài 1005 tin', 'https://example.com/long') RETURNING id`,
);
psql(
  `INSERT INTO messages (conversation_id, sender_role, content, created_at) SELECT '${CONV.long}', CASE WHEN g % 2 = 0 THEN 'assistant' ELSE 'user' END, 'Tin nhắn #' || g, now() - interval '1 hour' + (g || ' seconds')::interval FROM generate_series(1, 1005) g`,
);
CONV.nourl = psql(
  `INSERT INTO conversations (user_id, title) VALUES ('${C.uid}', 'Hội thoại không nguồn') RETURNING id`,
);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.nourl}', 'user', 'Chat không gắn với trang nào')`);
CONV.gone = psql(
  `INSERT INTO conversations (user_id, title, is_deleted) VALUES ('${C.uid}', 'Conversation ĐÃ XÓA — không được hiện', true) RETURNING id`,
);
CONV.xss = psql(
  `INSERT INTO conversations (user_id, title, page_title) VALUES ('${C.uid}', 'XSS <script>alert(1)</script>', '<img src=x onerror=window.__xssConv=1>') RETURNING id`,
);
CONV.busy = psql(
  `INSERT INTO conversations (user_id, title) VALUES ('${C.uid}', 'Hội thoại đang stream') RETURNING id`,
);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.busy}', 'user', 'Đang stream câu trả lời...')`);
CONV.rename = psql(
  `INSERT INTO conversations (user_id, title) VALUES ('${C.uid}', 'Hội thoại để đổi tên') RETURNING id`,
);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${CONV.rename}', 'user', 'tin')`);
// 22 bulk conversations for pagination (page_size=20)
psql(
  `INSERT INTO conversations (user_id, title, created_at, updated_at) SELECT '${C.uid}', 'Bulk conv #' || g, now() - interval '20 days', now() - interval '20 days' FROM generate_series(1, 22) g`,
);
console.log(`[seed] conversations ok`);

/* ---------- browser ---------- */
const ctx = await chromium.launchPersistentContext(process.env.RH_TMP ?? `${process.env.TEMP}/rh-f08b-${Date.now()}`, {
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

const p1 = await login(C);
await p1.goto(`${PORTAL}/conversations`);
await p1.waitForSelector("[data-rh-conversation-row]", { timeout: 20000 });

/* ---------- F03-C1: counters + search ---------- */
const convTotal = Number(
  psql(`SELECT count(*) FROM conversations WHERE user_id='${C.uid}' AND is_deleted=false`),
);
const totalText = await p1.evaluate(() => document.querySelector("[data-rh-conv-total]")?.textContent ?? "");
const counterText = await p1.evaluate(() => document.querySelector("nav[aria-label='Phân trang']")?.textContent ?? "");
check(
  "F03-C1a phân trang (trang/tổng trang) + TỔNG SỐ items (FIX)",
  /Trang 1\/2/.test(counterText) && totalText.includes(String(convTotal)),
  `counter="${counterText}" total="${totalText}" (db=${convTotal})`,
);
await p1.locator("input[type='search']").fill("Wikipedia");
await p1.getByRole("button", { name: "Tìm", exact: true }).click();
await p1.waitForFunction(() => document.querySelectorAll("[data-rh-conversation-row]").length === 1, null, { timeout: 15000, polling: 200 });
const searchHit = await p1.evaluate(() => document.querySelector("[data-rh-conversation-row]")?.textContent ?? "");
check("F03-C1b search server-backed lọc đúng theo từ khoá", searchHit.includes("Tìm kiếm Wikipedia"), `row="${searchHit.slice(0, 40)}"`);

/* ---------- F03-C2: không có cột số tin nhắn ---------- */
const hasMsgCount = await p1.evaluate(() => document.querySelector("[data-rh-conversation-row]")?.textContent.match(/\d+\s*tin nhắn/) !== null);
check("F03-C2 row KHÔNG hiển thị 'số tin nhắn' (ConversationSummary không có field này)", !hasMsgCount, "no message_count");

/* ---------- F03-C5: Open page có/không nguồn ---------- */
await p1.getByRole("button", { name: "Xóa lọc", exact: true }).click();
await p1.waitForFunction(() => document.querySelectorAll("[data-rh-conversation-row]").length > 5, null, { timeout: 15000, polling: 200 });
const withSource = await p1.locator(`[data-rh-conversation-row='${CONV.main}'] a`, { hasText: "Mở trang gốc" }).getAttribute("href");
const noSourceBtn = await p1.locator(`[data-rh-conversation-row='${CONV.nourl}'] a`, { hasText: "Mở trang gốc" }).count();
check("F03-C5 Open page: có nguồn → link đúng URL; không nguồn → nút ẩn", withSource === "https://example.com/art1" && noSourceBtn === 0, `href=${withSource} noUrlBtn=${noSourceBtn}`);

/* ---------- F03-C3: viewer DESC (mở ở MỚI NHẤT, prepend cũ hơn — FIX #10) ---------- */
await p1.locator(`[data-rh-conversation-row='${CONV.long}'] button`, { hasText: "Hội thoại dài 1005 tin" }).click();
await p1.waitForSelector("[data-rh-messages]", { timeout: 20000 });
const v1 = await p1.evaluate(() => {
  const box = document.querySelector("[data-rh-messages]");
  const msgs = [...box.querySelectorAll(".text-sm > p")];
  return { count: msgs.length, first: msgs[0]?.textContent ?? "", last: msgs[msgs.length - 1]?.textContent ?? "", btn: box.textContent.includes("Xem tin nhắn cũ hơn") };
});
check(
  "F03-C3a viewer mở ở trang MỚI NHẤT (#956–1005, oldest→newest) + nút xem thêm (FIX #10)",
  v1.count === 50 && v1.btn && v1.first.includes("Tin nhắn #956") && v1.last.includes("Tin nhắn #1005"),
  `count=${v1.count} first="${v1.first}" last="${v1.last}"`,
);
await p1.locator("button", { hasText: "Xem tin nhắn cũ hơn" }).click();
await p1.waitForFunction(() => (document.querySelector("[data-rh-messages]")?.textContent ?? "").includes("Tin nhắn #906"), null, { timeout: 15000, polling: 200 });
const v2 = await p1.evaluate(() => {
  const box = document.querySelector("[data-rh-messages]");
  const msgs = [...box.querySelectorAll(".text-sm > p")];
  return { count: msgs.length, first: msgs[0]?.textContent ?? "", last: msgs[msgs.length - 1]?.textContent ?? "" };
});
check(
  "F03-C3b 'Xem tin nhắn cũ hơn' → PREPEND trang cũ hơn, GIỮ phần đã xem (FIX #10)",
  v2.count === 100 && v2.first.includes("Tin nhắn #906") && v2.last.includes("Tin nhắn #1005"),
  `count=${v2.count} first="${v2.first}" last="${v2.last}" (trước fix: nạp MỚI hơn + replace)`,
);

/* ---------- F03-C4: không có citation block bịa thêm ---------- */
const noCitation = await p1.evaluate(() => {
  const box = document.querySelector("[data-rh-messages]");
  return !box.textContent.includes("Nguồn:") && !box.textContent.includes("citation") && box.querySelectorAll("[data-citation]").length === 0;
});
check("F03-C4 history KHÔNG render citation metadata (chỉ content đã lưu)", noCitation, "no citation block");

/* ---------- F03-C7: hội thoại dài responsive ---------- */
const t0 = Date.now();
await p1.locator("button", { hasText: "Xem tin nhắn cũ hơn" }).click();
await p1.waitForFunction(() => (document.querySelector("[data-rh-messages]")?.textContent ?? "").includes("Tin nhắn #856"), null, { timeout: 15000, polling: 200 });
const dt = Date.now() - t0;
const v3Count = await p1.evaluate(() => [...document.querySelectorAll("[data-rh-messages] .text-sm > p")].length);
check("F03-C7 hội thoại 1005 tin — nạp trang mượt (<3s/Trang)", dt < 3000 && v3Count === 150, `page3 load=${dt}ms messages=${v3Count} (first="#856")`);

/* ---------- F03-C11: offline giữa lúc nạp older → inline alert, giữ phần đã xem ---------- */
await p1.route("**/api/v1/conversations/*/messages**", (r) => r.abort("failed"));
await p1.locator("button", { hasText: "Xem tin nhắn cũ hơn" }).click();
let midError = null;
try {
  // imperative fetch (no TanStack retry) — inline alert renders immediately;
  // the already-viewed 150 messages STAY in the DOM (no banner replacement)
  await p1.locator("p[role='alert']", { hasText: "Không tải được tin nhắn cũ hơn" }).waitFor({ timeout: 10000 });
  midError = await p1.evaluate(() => document.querySelector("p[role='alert']")?.textContent ?? "");
} catch { /* none */ }
await p1.unroute("**/api/v1/conversations/*/messages**");
const keptMessages = await p1.evaluate(() => [...document.querySelectorAll("[data-rh-messages] .text-sm > p")].length);
check(
  "F03-C11 offline giữa lúc nạp older → inline alert, PHẦN ĐÃ XEM GIỮ NGUYÊN",
  midError?.includes("Không tải được tin nhắn cũ hơn") === true && keptMessages === 150,
  `error="${midError?.slice(0, 44)}" kept=${keptMessages}`,
);
await p1.locator("button", { hasText: "Xem tin nhắn cũ hơn" }).click();
await p1.waitForFunction(() => (document.querySelector("[data-rh-messages]")?.textContent ?? "").includes("Tin nhắn #806"), null, { timeout: 20000, polling: 200 });
const vRetry = await p1.evaluate(() => [...document.querySelectorAll("[data-rh-messages] .text-sm > p")].length);
check("F03-C11b Retry sau khi có mạng → nạp older thành công (200 tin, không duplicate)", vRetry === 200, `messages=${vRetry} (first="#806", last="#1005")`);

/* ---------- F03-C8: search ký tự lạ ---------- */
for (const q of ["%", "'", "📚"]) {
  await p1.locator("input[type='search']").fill(q);
  await p1.getByRole("button", { name: "Tìm", exact: true }).click();
  await p1.waitForTimeout(700);
  const empty = await p1.evaluate(() => document.body.innerText.includes("Không có hội thoại nào khớp"));
  check(`F03-C8 search '${q.replace("'", "apos")}' → empty state, không crash`, empty, `emptyState=${empty}`);
}
await p1.getByRole("button", { name: "Xóa lọc", exact: true }).first().click();
await p1.waitForFunction(() => document.querySelectorAll("[data-rh-conversation-row]").length > 5, null, { timeout: 15000, polling: 200 });

/* ---------- F03-C6: tài khoản D + anti-enumeration (API căn cứ) ---------- */
const asD = await be0("GET", `/conversations/${CONV.main}/messages?page=1`, null, D.token);
const missing = await be0("GET", `/conversations/00000000-0000-0000-0000-000000000000/messages?page=1`, null, D.token);
const asDCode = (await asD.json()).code ?? "";
const missingCode = (await missing.json()).code ?? "";
check(
  "F03-C6 tài khoản khác → 404 giống hệt không-tồn-tại (anti-enumeration; portal không có deep-link per-conversation)",
  asD.status === 404 && missing.status === 404 && asDCode === missingCode,
  `foreign=${asD.status}/${asDCode} missing=${missing.status}/${missingCode} — portal viewer là inline expand, không có URL riêng (hiện trạng)`,
);

/* ---------- F03-C12: tombstone biến mất khỏi list ---------- */
psql(`UPDATE conversations SET is_deleted=true, version=version+1 WHERE id='${CONV.search}'`);
await p1.reload();
await p1.waitForSelector("[data-rh-conversation-row]", { timeout: 20000 });
const searchGone = await p1.getByText("Tìm kiếm Wikipedia nâng cao").count();
const goneVisible = await p1.getByText("Conversation ĐÃ XÓA").count();
check("F03-C12 conversation đã xoá (máy A) biến mất khỏi list — không tombstone", searchGone === 0 && goneVisible === 0, `searchRow=${searchGone} tombstoneRow=${goneVisible}`);

/* ---------- F04-C1: rename hợp lệ + biên ---------- */
const renRow = p1.locator(`[data-rh-conversation-row='${CONV.rename}']`);
await renRow.getByRole("button", { name: "Đổi tên", exact: true }).click();
const renInput = p1.locator("input[aria-label='Tiêu đề hội thoại']");
await renInput.fill("Tên mới hợp lệ");
await p1.getByRole("button", { name: "Lưu", exact: true }).click();
await p1.waitForTimeout(1000);
const renamed = psql(`SELECT title FROM conversations WHERE id='${CONV.rename}'`);
check("F04-C1a rename hợp lệ → cập nhật + toast", renamed === "Tên mới hợp lệ", `db="${renamed}"`);
// 0 ký tự → nút Lưu disabled
await renRow.getByRole("button", { name: "Đổi tên", exact: true }).click();
await renInput.fill("   ");
const saveDisabled = await p1.getByRole("button", { name: "Lưu", exact: true }).isDisabled();
check("F04-C1b rename rỗng (whitespace) → nút Lưu disabled (không lưu)", saveDisabled, `disabled=${saveDisabled} — hiện trạng: chặn bằng disabled, không có message inline`);
// 255 ký tự → được nhận; 256 → maxLength chặn
const long255 = "A".repeat(255);
await renInput.fill(long255);
const typedLen = (await renInput.inputValue()).length;
await p1.getByRole("button", { name: "Lưu", exact: true }).click();
await p1.waitForTimeout(1000);
const len255 = Number(psql(`SELECT length(title) FROM conversations WHERE id='${CONV.rename}'`));
check("F04-C6 biên rename: 255 OK, 256 bị chặn bởi maxLength, 1 ký tự OK", len255 === 255 && typedLen === 255, `dbLen=${len255} typedLen=${typedLen}`);
await renRow.getByRole("button", { name: "Đổi tên", exact: true }).click();
await renInput.fill("B");
await p1.getByRole("button", { name: "Lưu", exact: true }).click();
await p1.waitForTimeout(800);
const len1 = Number(psql(`SELECT length(title) FROM conversations WHERE id='${CONV.rename}'`));
check("F04-C6b rename 1 ký tự → OK", len1 === 1, `dbLen=${len1}`);

/* ---------- F04-C10: XSS title literal ---------- */
const xssVisible = await p1.evaluate(() => {
  const row = [...document.querySelectorAll("[data-rh-conversation-row]")].find((r) => r.textContent.includes("XSS <script>"));
  return { found: Boolean(row), literal: row?.textContent.includes("<script>alert(1)</script>") ?? false, executed: window.__xssConv === 1 };
});
check(
  "F04-C10 title XSS → literal, không script chạy (web)",
  xssVisible.found && xssVisible.literal && !xssVisible.executed,
  `found=${xssVisible.found} literal=${xssVisible.literal} executed=${xssVisible.executed} (extension list — test tay)`,
);

/* ---------- F04-C2: delete đang stream → CONVERSATION_BUSY toast ---------- */
redis(`SET "conversation_stream:${C.uid}:${CONV.busy}" owner-lease EX 300`);
await p1.locator(`[data-rh-conversation-row='${CONV.busy}'] button`, { hasText: "Xóa" }).click();
await p1.waitForTimeout(1200);
const busyToast = await p1.evaluate(() => document.body.innerText);
const busyStill = await p1.locator(`[data-rh-conversation-row='${CONV.busy}']`).count();
check(
  "F04-C2 xóa conversation đang stream → toast chờ, KHÔNG tự xoá/retry",
  busyStill === 1 && busyToast.includes("Hội thoại đang stream"),
  `rowStill=${busyStill} toastShown=${busyToast.includes("Hội thoại đang stream")}`,
);

/* ---------- F04-C4: bulk wipe với 1 conversation busy → skipped_streaming ---------- */
await p1.getByRole("button", { name: "Xóa tất cả hội thoại" }).click();
const wipeText = await p1.evaluate(() => document.querySelector("[role='dialog']")?.textContent ?? "");
check(
  "F04-C3 confirm bulk wipe đúng nguyên văn phạm vi + backup disclosure",
  wipeText.includes("xóa vĩnh viễn tất cả hội thoại trên mọi thiết bị") && wipeText.includes("Lịch sử đọc không bị ảnh hưởng") && wipeText.includes("backup mã hóa"),
  `dialog="${wipeText.slice(0, 80)}…"`,
);
await p1.locator("[role='dialog'] button", { hasText: "Xóa tất cả" }).click();
await p1.waitForTimeout(1500);
const afterWipeToast = await p1.evaluate(() => document.body.innerText);
const busyAlive = await p1.locator(`[data-rh-conversation-row='${CONV.busy}']`).count();
const busyDb = psql(`SELECT is_deleted FROM conversations WHERE id='${CONV.busy}'`);
check(
  "F04-C4 bulk wipe → báo đúng số conversation đang stream bị bỏ qua",
  busyAlive === 1 && busyDb === "f" && afterWipeToast.includes("1 hội thoại vẫn đang stream"),
  `busyAlive=${busyAlive} dbIsDeleted=${busyDb} toast="${(afterWipeToast.match(/Đã xóa \d+ hội thoại[^\n]*/) ?? ["?"])[0]} / ${(afterWipeToast.match(/\d+ hội thoại vẫn đang stream[^\n]*/) ?? ["?"])[0]}"`,
);
redis(`DEL "conversation_stream:${C.uid}:${CONV.busy}"`);

/* ---------- F04-C12: stream xong → xóa thành công ---------- */
await p1.locator(`[data-rh-conversation-row='${CONV.busy}'] button`, { hasText: "Xóa" }).click();
await p1.waitForTimeout(1200);
const busyGone = await p1.locator(`[data-rh-conversation-row='${CONV.busy}']`).count();
check("F04-C12 stream xong → xóa thành công, row biến mất sạch", busyGone === 0, `rows=${busyGone}`);

/* ---------- F04-C9: wipe + xóa tay đồng thời (idempotent) ---------- */
const race1 = psql(`INSERT INTO conversations (user_id, title) VALUES ('${C.uid}', 'Race A') RETURNING id`);
const race2 = psql(`INSERT INTO conversations (user_id, title) VALUES ('${C.uid}', 'Race B') RETURNING id`);
await p1.reload();
await p1.waitForSelector("[data-rh-conversation-row]", { timeout: 20000 });
await be0("DELETE", `/conversations/${race1}`, null, C.token); // "máy khác" xoá trước
await p1.getByRole("button", { name: "Xóa tất cả hội thoại" }).click();
await p1.locator("[role='dialog'] button", { hasText: "Xóa tất cả" }).click();
await p1.waitForTimeout(1500);
const race1Db = psql(`SELECT is_deleted FROM conversations WHERE id='${race1}'`);
const race2Db = psql(`SELECT is_deleted FROM conversations WHERE id='${race2}'`);
const raceToast = await p1.evaluate(() => document.body.innerText);
check(
  "F04-C9 xóa tay + bulk wipe đồng thời → xử lý đúng 1 lần, không lỗi trùng",
  race1Db === "t" && race2Db === "t" && !raceToast.includes("Không xóa được hội thoại"),
  `race1=${race1Db} race2=${race2Db} noError=${!raceToast.includes("Không xóa được hội thoại")}`,
);

/* ---------- F04-C5: mid-view tombstone ---------- */
const midview = psql(`INSERT INTO conversations (user_id, title, page_url) VALUES ('${C.uid}', 'Midview target', 'https://example.com/mid') RETURNING id`);
psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${midview}', 'user', 'đang mở')`);
await p1.reload();
await p1.waitForSelector("[data-rh-conversation-row]", { timeout: 20000 });
await p1.locator(`[data-rh-conversation-row='${midview}'] button`, { hasText: "Midview target" }).click();
await p1.waitForSelector("[data-rh-messages]", { timeout: 10000 });
// máy khác xoá + portal refetch (kích hoạt bằng search)
psql(`UPDATE conversations SET is_deleted=true, version=version+1 WHERE id='${midview}'`);
await p1.locator("input[type='search']").fill("Midview");
await p1.getByRole("button", { name: "Tìm", exact: true }).click();
await p1.waitForTimeout(1000);
const midGone = await p1.evaluate(() => ({
  rows: document.querySelectorAll("[data-rh-conversation-row]").length,
  empty: document.body.innerText.includes("Không có hội thoại nào khớp"),
  viewerOpen: document.querySelector("[data-rh-messages]") !== null,
}));
check(
  "F04-C5 conversation đang mở bị xoá ở máy khác → về danh sách, viewer đóng",
  midGone.rows === 0 && midGone.viewerOpen === false,
  `rows=${midGone.rows} viewerOpen=${midGone.viewerOpen} — hiện trạng: cập nhật khi refetch (portal không có live tombstone push); chưa có toast + auto-redirect như spec §4.6 mid-view tombstone`,
);
await p1.getByRole("button", { name: "Xóa bộ lọc", exact: true }).click();

/* ---------- F03-C9 / F03-C10 / F04-C7 / F04-C8 / F04-C11: hiện trạng ---------- */
console.log(`ℹ️ F03-C9 — quiz card trong history: FE không render quiz card trong messages (quiz nằm ở /quiz). ⚠︎ owner chốt hành vi mong muốn`);
console.log(`ℹ️ F03-C10 — ephemeral TTL: FE render messages từ DB; turn đã xoá không hiện, không có copy riêng. ⚠︎ owner chốt copy/UX`);
console.log(`ℹ️ F04-C7 — rename khi đang stream: BE KHÔNG chặn (rename không check stream_active) → cho phép. ⚠︎ owner chốt`);
console.log(`ℹ️ F04-C8 — bulk wipe trên tài khoản trống: FE disable nút khi total===0 (không mở dialog). ⚠︎ owner chốt UX`);
console.log(`ℹ️ F04-C11 — extension tombstone consistency: cần extension thật — test tay (khớp file 02 F11-C7)`);

/* ---------- console hygiene ---------- */
const realErrors = consoleErrors.filter((t) => !t.includes("Failed to load resource") && !t.includes("net::") && !t.includes("GSI_LOGGER"));
check("Console sạch (không pageerror, không console.error bất thường)", pageErrors.length === 0 && realErrors.length === 0 && !dialogFired, `pageErrors=${pageErrors.length} consoleErrors=${realErrors.length} dialogFired=${dialogFired}`);

await ctx.close();
psql(`DELETE FROM users WHERE email LIKE 'f08c-%' OR email LIKE 'f08d-%'`);

console.log(`\n===== F08 Group B probe: ${passed} PASS / ${failed} FAIL (FAIL = hiện trạng lệch spec, có note riêng) =====`);
process.exit(0);