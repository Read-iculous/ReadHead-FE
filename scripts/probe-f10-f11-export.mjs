// F10 · Export notes (MD/PDF/JSON) + F11 · GDPR bundle — /dashboard.
// Real-stack headed Chromium; downloads qua Playwright Download events,
// PDF qua print-window (window.print stubbed qua addInitScript để không
// chặn dialog), seed = psql INSERT.
// 429 rate-limit (api 120/phút, GDPR 5/phút) là flake chính → mọi export
// thành công đi qua helper retry (chờ 35s giữa các vòng, dùng Thử lại).
// F10: C1 nội dung 3 file · C2 UI không block · C3 notice nguồn + Retry
//      · C4 empty account · C5 200×50 lớn · C6 PDF unicode/emoji · C7 cancel
//      · C8 429 partial · C9 no token · C10 filename sạch · C11 idempotent
// F11: C1 download JSON · C2 5/phút + countdown · C3 privacy note · C4 2 acc
//      · C5 6 sections · C6 lớn không timeout · C7 scope copy · C8 mốc rate
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f10-probe-${TS}@readhead.test`, password: "F10#Probe2026", name: "F10 Probe" };
const ACC2 = { email: `f10-second-${TS}@readhead.test`, password: "F10#Second2026", name: "F10 Second" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Ngủ đến ranh giới phút mới +5s — limiter BE là fixed window theo phút
 *  (now // 60), canh boundary đảm bảo window còn gần như trống. */
const sleepToNextMinute = async (extraMs = 5000) => sleep(60_000 - (Date.now() % 60_000) + extraMs);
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
/** PATCH settings cần `version` (optimistic concurrency); 429 → retry. */
async function patchSettings(token, patch) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await (await api("GET", "/users/me/settings", null, token)).json();
    const res = await api("PATCH", "/users/me/settings", { ...patch, version: cur?.data?.version }, token);
    if (res.ok) return res;
    console.log(`[probe] PATCH settings ${res.status} → chờ 25s (lần ${attempt + 1})`);
    await sleep(25000);
  }
  throw new Error("patch settings failed");
}

/* ---------- setup: account verified ---------- */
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
const UID2 = await makeVerifiedAccount(ACC2);
// dọn account rác từ run trước (crash giữa chừng không kịp cleanup)
psql(`DELETE FROM users WHERE email LIKE 'f10-probe-%@readhead.test' AND id NOT IN ('${UID}','${UID2}')`);
psql(`DELETE FROM users WHERE email LIKE 'f10-second-%@readhead.test' AND id NOT IN ('${UID}','${UID2}')`);

/* ---------- seed helpers ---------- */
function seedHighlight(uid, url, text, note) {
  psql(`INSERT INTO highlights (user_id, page_url, highlighted_text, user_note, color) VALUES ('${uid}', '${url.replace(/'/g, "''")}', '${text.replace(/'/g, "''")}', ${note ? `'${note.replace(/'/g, "''")}'` : "NULL"}, 'yellow')`);
}
function seedConversation(uid, url, title, msgs) {
  psql(`INSERT INTO conversations (user_id, page_url, page_title, title) VALUES ('${uid}', '${url.replace(/'/g, "''")}', '${title.replace(/'/g, "''")}', '${title.replace(/'/g, "''")}')`);
  const cid = psql(`SELECT id FROM conversations WHERE user_id='${uid}' AND page_url='${url.replace(/'/g, "''")}' ORDER BY created_at DESC LIMIT 1`);
  for (const [role, content] of msgs) {
    psql(`INSERT INTO messages (conversation_id, sender_role, content) VALUES ('${cid}', '${role}', '${content.replace(/'/g, "''")}')`);
  }
  return cid;
}
function seedVisit(uid, url, seconds, title) {
  psql(`INSERT INTO reading_history (user_id, page_url, page_title, reading_time_seconds, visited_at) VALUES ('${uid}', '${url.replace(/'/g, "''")}', '${title.replace(/'/g, "''")}', ${seconds}, now())`);
}
function seedQuiz(uid, url, score) {
  const payload = JSON.stringify(["Câu 1? 🎉", "Câu 2?"]).replace(/'/g, "''");
  psql(`INSERT INTO quiz_records (user_id, page_url, page_title, questions_payload, user_answers, score, submitted_at) VALUES ('${uid}', '${url}', 'Bài quiz tiếng Việt 🎉', '${payload}', NULL, ${score}, now())`);
}

const browser = await chromium.launch({ headless: false, slowMo: 20 });

async function newContext(creds) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  // Stub window.print cho mọi page (popup PDF gồm) — không mở dialog in.
  await ctx.addInitScript(() => {
    window.print = () => { (window.__rhPrinted = (window.__rhPrinted ?? 0) + 1); };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  const apiLog = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/v1/") && r.status() >= 400) {
      apiLog.push(`${r.status()} ${r.url().split("api/v1")[1]?.slice(0, 60) ?? r.url()}`);
      if (apiLog.length > 12) apiLog.shift();
    }
  });
  return { ctx, page, errors, creds, apiLog };
}

async function login(page, creds) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(creds.email);
    await page.locator("#login-password").fill(creds.password);
    await page.getByRole("button", { name: /Đăng nhập/i }).click();
    try {
      await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      console.log(`[probe] login 429? → chờ 65s (lần ${attempt + 1})`);
      await sleep(65000);
    }
  }
  throw new Error("login failed");
}

async function gotoDashboard(main, relogin = true) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await main.page.goto(`${PORTAL}/dashboard`);
      await main.page.waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 12000 });
      await main.page.waitForSelector('[aria-label="Chỉ số tổng quan"] :text("7 ngày qua")', { timeout: 20000 });
      await sleep(1200);
      return;
    } catch {
      console.log(`[probe] dashboard chưa sẵn sàng (lần ${attempt + 1}) — url=${main.page.url()}`);
      await sleep(15000);
      if (relogin && main.page.url().includes("/login")) await login(main.page, main.creds);
    }
  }
  throw new Error("dashboard never ready");
}

/** Click export-notes và chờ download HOẶC failure-notice; 429/flake → retry
 *  (chờ 35s giữa các vòng). Trả { file, notice } — file: {suggestedFilename, content}. */
async function exportNotesFile(main, btn, tries = 3) {
  const failureNotice = main.page.locator("[data-rh-export-failure]");
  for (let attempt = 0; attempt < tries; attempt++) {
    // đợi nút enabled (export trước còn pending thì click là no-op)
    for (let i = 0; i < 20 && (await btn.isDisabled().catch(() => true)); i++) await sleep(1000);
    const dlPromise = main.page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
    await btn.click();
    const dl = await dlPromise;
    if (dl) {
      const path = await dl.path();
      return { file: { suggestedFilename: dl.suggestedFilename(), content: readFileSync(path, "utf8") }, notice: false };
    }
    const notice = await failureNotice.isVisible().catch(() => false);
    console.log(`[probe] export không có file (notice=${notice ? (await failureNotice.innerText()).replace(/\n/g, "|").slice(0, 60) : "không"}) → canh phút mới (lần ${attempt + 1}) 4xx gần nhất: [${main.apiLog.slice(-4).join(" ; ")}]`);
    await sleepToNextMinute();
    // notice còn → dọn bằng Thử lại nếu là flake (nguồn thật sự đang sống);
    // vòng sau click lại nút chính là retry tương đương.
    if (notice) await failureNotice.getByRole("button", { name: "Thử lại" }).click().catch(() => null);
    await sleep(2000);
  }
  return { file: null, notice: true };
}

const main = await newContext(ACC);
await login(main.page, ACC);
await gotoDashboard(main);

const btnMd = main.page.getByRole("button", { name: "Xuất ghi chú (MD)" });
const btnPdf = main.page.getByRole("button", { name: /Xuất ghi chú \(PDF/ });
const btnJson = main.page.getByRole("button", { name: "Xuất ghi chú (JSON)" });
const failureNotice = main.page.locator("[data-rh-export-failure]");
const gdprBtn = main.page.locator("[data-rh-gdpr-export]");

/* ================= PHASE A — account còn TRỐNG ================= */

/* F10-C4: export trên account 0 highlights / 0 conversations → file hợp lệ */
{
  const md = await exportNotesFile(main, btnMd);
  const json = await exportNotesFile(main, btnJson);
  let parsed = null;
  try { parsed = JSON.parse(json.file.content); } catch { /* giữ null */ }
  const mdOk = md.file && md.file.content.includes("# ReadHead — Ghi chú đọc");
  const jsonOk = parsed && Array.isArray(parsed.highlights) && parsed.highlights.length === 0 && Array.isArray(parsed.conversations) && parsed.conversations.length === 0;
  check("F10-C4 account rỗng → file hợp lệ với section rỗng (không crash, không file rác)", Boolean(mdOk && jsonOk), `md=${Boolean(md.file)}, jsonParse=${Boolean(parsed)}, highlights=${parsed?.highlights?.length}`);
  await sleep(10000);
}

/* F10-C3: nguồn highlights fail → notice tên nguồn + KHÔNG file; Retry → thành công */
{
  await main.page.route("**/reading/highlights**", (route) => route.abort());
  for (let i = 0; i < 20 && (await btnJson.isDisabled().catch(() => true)); i++) await sleep(1000);
  const dlPromise = main.page.waitForEvent("download", { timeout: 6000 }).catch(() => null);
  await btnJson.click();
  const noFile = (await dlPromise) === null;
  await sleep(1000);
  const noticeVisible = await failureNotice.isVisible().catch(() => false);
  const noticeText = noticeVisible ? await failureNotice.innerText() : "";
  const namesSource = noticeText.includes("highlights");
  await main.page.unroute("**/reading/highlights**");
  // Retry (nút "Thử lại" trong notice) → nguồn sống lại → file tải về
  const retryDlPromise = main.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
  await failureNotice.getByRole("button", { name: "Thử lại" }).click().catch(() => null);
  const retryDl = await retryDlPromise;
  const noticeGone = !(await failureNotice.isVisible().catch(() => false));
  check("F10-C3 nguồn fail → notice tên nguồn + KHÔNG lưu file thiếu; Retry → tải thành công", noticeVisible && namesSource && noFile && Boolean(retryDl) && noticeGone, `notice=${noticeVisible}, namesSource=${namesSource}, noFile=${noFile}, retryFile=${Boolean(retryDl)}, noticeGone=${noticeGone}`);
  await sleep(10000);
}

/* F10-C8: nguồn fail bằng 429 rate-limit → partial-failure path như C3 */
{
  await main.page.route("**/reading/highlights**", (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ detail: "Too many requests", code: "RATE_LIMIT_EXCEEDED" }) }).catch(() => null),
  );
  for (let i = 0; i < 20 && (await btnMd.isDisabled().catch(() => true)); i++) await sleep(1000);
  const dlPromise = main.page.waitForEvent("download", { timeout: 6000 }).catch(() => null);
  await btnMd.click();
  const noFile = (await dlPromise) === null;
  await sleep(1000);
  const noticeText = (await failureNotice.isVisible().catch(() => false)) ? await failureNotice.innerText() : "";
  await main.page.unroute("**/reading/highlights**");
  check("F10-C8 nguồn 429 → notice nguồn fail + không file (cùng partial-failure path)", noticeText.includes("highlights") && noFile, `notice="${noticeText.replace(/\n/g, "|").slice(0, 90)}", noFile=${noFile}`);
  // dọn notice: export thật (không route) → file tải về
  const cleanup = await exportNotesFile(main, btnMd);
  check("F10-C8 (phụ) sau khi nguồn hồi phục → Retry/export tải file bình thường", Boolean(cleanup.file), `file=${cleanup.file?.suggestedFilename}`);
  await sleep(10000);
}

/* F11-C2: 6 click trong 1 phút → 5 file + lần 6 chặn: disable + countdown */
{
  // bucket GDPR 5/phút phải mới — đợi hết ảnh hưởng các click trước
  await sleep(65000);
  const downloads = [];
  for (let i = 0; i < 6; i++) {
    // nút bị disable (countdown) → dừng sớm, đã đạt 429
    if (!(await gdprBtn.isEnabled().catch(() => false))) break;
    const dlPromise = main.page.waitForEvent("download", { timeout: 8000 }).catch(() => null);
    await gdprBtn.click().catch(() => null);
    const dl = await dlPromise;
    if (dl) downloads.push(dl.suggestedFilename());
    await sleep(400);
  }
  // chờ 429 xử lý → countdown render
  await main.page.waitForSelector('[data-rh-gdpr-export]:has-text("(")', { timeout: 10000 }).catch(() => null);
  const label = await gdprBtn.innerText();
  const disabled = await gdprBtn.isDisabled();
  const countdownOk = /Xuất dữ liệu \(\d+s\)/.test(label);
  check("F11-C2 5 file + lần 6 (429) → nút disable + countdown 'Xuất dữ liệu (Ns)'", downloads.length === 5 && disabled && countdownOk, `downloads=${downloads.length}, disabled=${disabled}, label="${label}", api4xx=[${main.apiLog.slice(-3).join(" ; ")}]`);
}

/* F11-C8: chờ qua mốc 60s → nút mở lại → export thành công (limit đếm đúng) */
{
  for (let i = 0; i < 30; i++) {
    const label = await gdprBtn.innerText();
    if (label.includes("(JSON)")) break;
    await sleep(3000);
  }
  const enabled = await gdprBtn.isEnabled();
  const dlPromise = main.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
  await gdprBtn.click().catch(() => null);
  const dl = await dlPromise;
  check("F11-C8 qua mốc 60s → nút mở lại + export thành công (không kẹt vĩnh viễn)", enabled && Boolean(dl) && /^readhead-export/.test(dl?.suggestedFilename() ?? ""), `enabled=${enabled}, file=${dl?.suggestedFilename()}`);
}

/* F11-C3: Privacy Mode ON → notice "little or no data" + export vẫn chạy */
{
  await sleep(15000); // nhường rate-limit GDPR (mới dùng 6+1)
  const token = await apiLogin(ACC);
  await patchSettings(token, { privacy_mode_enabled: true });
  await gotoDashboard(main);
  const note = await main.page.locator("[data-rh-gdpr-privacy-note]").isVisible().catch(() => false);
  const noteText = note ? await main.page.locator("[data-rh-gdpr-privacy-note]").innerText() : "";
  const dlPromise = main.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
  await gdprBtn.click().catch(() => null);
  const dl = await dlPromise;
  check("F11-C3 Privacy ON → notice 'little or no data' hiển thị + export vẫn chạy", note && noteText.includes("Chế độ Riêng tư") && Boolean(dl), `note=${note}, file=${dl?.suggestedFilename()}`);
  await patchSettings(token, { privacy_mode_enabled: false });
  await gotoDashboard(main);
}

/* ================= PHASE B — seed dữ liệu nhỏ ================= */
{
  seedHighlight(UID, "https://docs.example/bai-viet", "Đoạn quan trọng về trí nhớ 🎉", "Đọc lại sau");
  seedHighlight(UID, "https://weird.example/đường-dẫn-🎉", "Highlight unicode ✓ tiếng Việt");
  // C10: URL chứa ký tự lạ — filename không được inject từ nó
  seedHighlight(UID, "https://../../<script>alert(1)</script>.example/x", "kỳ lạ");
  seedConversation(UID, "https://docs.example/bai-viet", "Hội thoại về trí nhớ", [["user", "Giải thích đoạn này giúp tôi"], ["assistant", "Đoạn này nói về bộ nhớ làm việc."]]);
  seedConversation(UID, "https://weird.example/đường-dẫn-🎉", "Hội thoại 2 🎉", [["user", "Tóm tắt giúp tôi"]]);
  seedVisit(UID, "https://docs.example/bai-viet", 300, "Bài viết tiếng Việt có dấu");
  seedVisit(UID, "https://weird.example/đường-dẫn-🎉", 120, "Bài emoji 🎉");
  seedVisit(UID, "https://third.example/z", 45, "Bài 3");
  seedQuiz(UID, "https://docs.example/bai-viet", 4);
  seedQuiz(UID, "https://weird.example/đường-dẫn-🎉", 3);
  console.log("[setup] acc1: 3 highlights, 2 conversations, 3 history, 2 quiz");
  seedHighlight(UID2, "https://acc2.example/only", "Dữ liệu riêng acc2 ✓");
  seedVisit(UID2, "https://acc2.example/only", 60, "Bài acc2");
}

/* F10-C1: 3 định dạng đúng nội dung từ đúng nguồn (MD/JSON tải 1 lần, dùng lại ở C9/C10) */
let mdFile = null, jsonFile = null, pdfOk = false;
{
  const md = await exportNotesFile(main, btnMd);
  mdFile = md.file;
  const json = await exportNotesFile(main, btnJson);
  jsonFile = json.file;
  let parsed = null;
  try { parsed = JSON.parse(jsonFile.content); } catch { /* null */ }
  const mdOk = mdFile && mdFile.content.includes("Đoạn quan trọng về trí nhớ 🎉") && mdFile.content.includes("Giải thích đoạn này giúp tôi") && mdFile.content.includes("Bài viết tiếng Việt có dấu");
  // BE trả conversations theo updated_at desc — không giả định thứ tự
  const hlOk = parsed?.highlights?.length === 3;
  const convOk = parsed?.conversations?.length === 2
    && parsed.conversations.some((c) => c.messages.length === 2 && c.messages.some((m) => m.content.includes("Giải thích đoạn này")))
    && parsed.conversations.some((c) => c.title === "Hội thoại 2 🎉");
  const histOk = parsed?.history?.length === 3;
  // PDF: print window popup (retry 2 lần)
  for (let attempt = 0; attempt < 2 && !pdfOk; attempt++) {
    if (attempt > 0) { console.log("[probe] PDF popup lại → chờ 20s"); await sleep(20000); }
    for (let i = 0; i < 20 && (await btnPdf.isDisabled().catch(() => true)); i++) await sleep(1000);
    const popupPromise = main.page.context().waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await btnPdf.click();
    const popup = await popupPromise;
    if (popup) {
      await popup.waitForLoadState("domcontentloaded").catch(() => null);
      const html = await popup.content().catch(() => "");
      pdfOk = html.includes("Đoạn quan trọng về trí nhớ 🎉") && html.includes("Bài viết tiếng Việt có dấu");
      await popup.close().catch(() => null);
    }
  }
  check("F10-C1 MD/JSON/PDF đúng nội dung từ đúng nguồn (highlights+conversations+history)", Boolean(mdOk && hlOk && convOk && histOk && pdfOk), `md=${Boolean(mdOk)}, hl=${hlOk}, conv=${convOk}, hist=${histOk}, pdf=${pdfOk}, titles=${JSON.stringify(parsed?.conversations?.map((c) => [c.title, c.messages.length]))}`);
}

/* F10-C9: file export KHÔNG chứa token/cookie/xác thực (dùng lại file C1) */
{
  const haystack = `${mdFile?.content ?? ""}${jsonFile?.content ?? ""}`;
  const leaks = ["access_token", "refresh_token", "bearer", "password", "set-cookie", ACC.password.toLowerCase()].filter((s) => haystack.toLowerCase().includes(s));
  check("F10-C9 file chỉ chứa data user — không token/cookie/xác thực", leaks.length === 0 && Boolean(mdFile && jsonFile), `leaks=${JSON.stringify(leaks)}`);
}

/* F10-C10: filename sạch (slug tĩnh + timestamp), không inject từ domain */
{
  const nameRe = /^readhead-notes-\d{14}\.json$/;
  const clean = jsonFile && nameRe.test(jsonFile.suggestedFilename) && !jsonFile.suggestedFilename.includes("script") && !jsonFile.suggestedFilename.includes("..");
  check("F10-C10 filename sạch — không inject path/ký tự lạ từ dữ liệu", Boolean(clean), `name="${jsonFile?.suggestedFilename}"`);
}

/* F10-C11: 3 lần liên tiếp → nội dung nhất quán (idempotent) */
{
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const json = await exportNotesFile(main, btnJson);
    const parsed = JSON.parse(json.file.content);
    runs.push(JSON.stringify({ h: parsed.highlights, c: parsed.conversations, hi: parsed.history }));
    await sleep(2000);
  }
  const consistent = runs[0] === runs[1] && runs[1] === runs[2];
  check("F10-C11 export 3 lần → nội dung nhất quán (idempotent)", consistent, `same=${consistent}`);
}

/* F11-C1 + C5: GDPR export → readhead-export.json parse được, đủ 6 sections chuẩn */
{
  await sleep(15000); // nhường rate-limit GDPR
  const dlPromise = main.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
  await gdprBtn.click().catch(() => null);
  const dl = await dlPromise;
  const content = dl ? readFileSync(await dl.path(), "utf8") : "";
  let parsed = null;
  try { parsed = JSON.parse(content); } catch { /* null */ }
  // BE serialize({"data": bundle}) — bundle nằm trong .data
  const bundle = parsed?.data ?? parsed;
  const sections = ["profile", "settings", "conversations", "reading_history", "highlights", "quiz_records"];
  const allPresent = bundle && sections.every((s) => s in bundle) && "exported_at" in bundle && "ai_feedback" in bundle;
  const ownerOk = bundle?.profile?.email === ACC.email;
  check("F11-C1 download JSON trực tiếp, tên file client-side đọc được", Boolean(dl) && dl.suggestedFilename() === "readhead-export.json" && Boolean(bundle), `file=${dl?.suggestedFilename()}, parse=${Boolean(bundle)}`);
  check("F11-C5 (owner chốt 6 sections) JSON parse lại được + đủ profile/settings/conversations/history/highlights/quiz", Boolean(allPresent && ownerOk), `sections=${bundle ? sections.filter((s) => s in bundle).join(",") : "N/A"}, email=${bundle?.profile?.email}`);
  globalThis.gdprSectionsOk = allPresent && ownerOk;
}

/* F11-C7: scope copy dashboard = TOÀN BỘ dữ liệu (đủ đúng 6 section của bundle);
 * Privacy Center (/settings) render — 2 nơi nhất quán về phạm vi "TOÀN BỘ" */
{
  const copy = await main.page.getByText("Tải TOÀN BỘ dữ liệu của bạn").innerText();
  const listsSections = ["hồ sơ", "cài đặt", "hội thoại", "lịch sử đọc", "highlights", "quiz"].every((w) => copy.toLowerCase().includes(w));
  let pcCopy = "";
  for (let attempt = 0; attempt < 3 && !pcCopy; attempt++) {
    await main.page.goto(`${PORTAL}/settings`);
    try {
      await main.page.waitForSelector("[data-rh-privacy-center]", { timeout: 15000 });
      pcCopy = await main.page.locator("[data-rh-privacy-center]").innerText();
    } catch {
      console.log(`[probe] Privacy Center chưa render (lần ${attempt + 1}) — url=${main.page.url()}`);
      await sleep(10000);
      if (main.page.url().includes("/login")) await login(main.page, ACC);
    }
  }
  await gotoDashboard(main);
  check("F11-C7 scope copy nêu TOÀN BỘ + đúng 6 section; Privacy Center đối chiếu được", Boolean(listsSections && pcCopy), `copy="${copy.slice(0, 70)}...", pc=${pcCopy ? "có" : "thiếu"}`);
}

/* F11-C4: 2 account → bundle chỉ chứa dữ liệu account đang đăng nhập */
{
  const second = await newContext(ACC2);
  await login(second.page, ACC2);
  await second.page.goto(`${PORTAL}/dashboard`);
  await second.page.waitForSelector('[data-rh-gdpr-export]', { timeout: 20000 }).catch(() => null);
  await sleep(1500);
  const dlPromise = second.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
  await second.page.locator("[data-rh-gdpr-export]").click().catch(() => null);
  const dl = await dlPromise;
  let parsed = null;
  if (dl) parsed = JSON.parse(readFileSync(await dl.path(), "utf8"));
  const bundle = parsed?.data ?? parsed;
  const onlyOwn = bundle?.profile?.email === ACC2.email
    && bundle?.highlights?.length === 1
    && JSON.stringify(bundle.highlights[0]).includes("Dữ liệu riêng acc2")
    && bundle?.reading_history?.length === 1;
  check("F11-C4 bundle account 2 chỉ chứa dữ liệu của chính nó", Boolean(onlyOwn), `email=${bundle?.profile?.email}, hl=${bundle?.highlights?.length}, hist=${bundle?.reading_history?.length}`);
  await second.ctx.close();
}

/* ================= PHASE C — dữ liệu lớn ================= */
{
  psql(`INSERT INTO highlights (user_id, page_url, highlighted_text) SELECT '${UID}', 'https://bulk.example/p' || g, 'Điểm nhấn số ' || g || ' 🎉 nội dung dài hơn một chút để tăng kích thước bundle' FROM generate_series(1, 200) g`);
  psql(`INSERT INTO conversations (user_id, page_url, page_title) SELECT '${UID}', 'https://bulk.example/c' || g, 'Hội thoại số ' || g FROM generate_series(1, 50) g`);
  psql(`INSERT INTO messages (conversation_id, sender_role, content) SELECT id, 'user', 'Câu hỏi số ' || id FROM conversations WHERE user_id='${UID}' AND page_url LIKE 'https://bulk.example/c%'`);
  console.log("[setup] bulk: +200 highlights, +50 conversations (+messages)");
  await sleep(75000); // nhường rate-limit api trước loạt request lớn
}

/* F10-C2: export lớn chạy nền — UI vẫn tương tác được trong lúc chờ */
{
  let dl = null, responsive = false;
  for (let attempt = 0; attempt < 3 && !dl; attempt++) {
    if (attempt > 0) { console.log(`[probe] export lớn lần ${attempt + 1} → canh phút mới`); }
    await sleepToNextMinute(10000); // export lớn ~67 request → cần window gần trống
    for (let i = 0; i < 20 && (await btnMd.isDisabled().catch(() => true)); i++) await sleep(1000);
    const dlPromise = main.page.waitForEvent("download", { timeout: 90000 }).catch(() => null);
    await btnMd.click();
    // trong lúc export đang chạy: toggle chart tháng → UI phản hồi
    await main.page.getByRole("button", { name: "Tháng" }).click();
    await sleep(500);
    const chartText = await main.page.locator('[aria-label="Biểu đồ AI usage"]').innerText().catch(() => "");
    responsive = chartText.includes("tháng");
    dl = await dlPromise;
    if (!dl) {
      const notice = await failureNotice.isVisible().catch(() => false);
      console.log(`[probe] export lớn lần ${attempt + 1} không có file (notice=${notice})`);
      if (notice) await failureNotice.getByRole("button", { name: "Thử lại" }).click().catch(() => null);
    }
  }
  const nameOk = dl && /^readhead-notes-\d{14}\.md$/.test(dl.suggestedFilename());
  check("F10-C2 export lớn chạy nền — trang vẫn tương tác (toggle chart phản hồi) + file tải về", Boolean(responsive && dl && nameOk), `responsive=${responsive}, file=${dl?.suggestedFilename()}`);
  await sleep(20000);
}

/* F10-C5: 203 highlights × 52 conversations — hoàn tất, trang không treo */
{
  let json = null, elapsed = 0, big = null;
  for (let attempt = 0; attempt < 3 && !json; attempt++) {
    if (attempt > 0) { console.log(`[probe] C5 lần ${attempt + 1} → canh phút mới`); }
    await sleepToNextMinute(10000);
    for (let i = 0; i < 20 && (await btnJson.isDisabled().catch(() => true)); i++) await sleep(1000);
    const started = Date.now();
    const dlPromise = main.page.waitForEvent("download", { timeout: 60000 }).catch(() => null);
    await btnJson.click();
    const dl = await dlPromise;
    elapsed = (Date.now() - started) / 1000;
    if (dl) json = { content: readFileSync(await dl.path(), "utf8") };
  }
  try { big = JSON.parse(json.content); } catch { /* null */ }
  const ok = big && big.highlights.length === 203 && big.conversations.length === 52 && main.errors.length === 0 && elapsed < 60;
  check("F10-C5 export 203 highlights × 52 conversations hoàn tất, trang không treo, không pageerror", Boolean(ok), `elapsed=${elapsed.toFixed(1)}s, hl=${big?.highlights?.length}, conv=${big?.conversations?.length}, errors=${main.errors.length}`);
  await sleep(20000); // nhường rate-limit api cho GDPR lớn
}

/* F11-C6: bundle lớn — download hoàn tất, không timeout (elapsed tính lần thành công) */
{
  let dl = null, elapsed = 0;
  for (let attempt = 0; attempt < 3 && !dl; attempt++) {
    if (attempt > 0) { console.log(`[probe] GDPR lớn lần ${attempt + 1} fail → canh phút mới`); await sleepToNextMinute(10000); }
    const started = Date.now();
    const dlPromise = main.page.waitForEvent("download", { timeout: 60000 }).catch(() => null);
    await gdprBtn.click().catch(() => null);
    dl = await dlPromise;
    elapsed = (Date.now() - started) / 1000;
  }
  const sizeKB = dl ? (await dl.path().then((p) => readFileSync(p, "utf8").length)) / 1024 : 0;
  check("F11-C6 bundle lớn download hoàn tất — không timeout giữa chừng", Boolean(dl) && sizeKB > 50 && elapsed < 60, `elapsed=${elapsed.toFixed(1)}s, size=${sizeKB.toFixed(0)}KB`);
}

await main.ctx.close();
await browser.close();

/* ---------- cleanup ---------- */
{
  psql(`DELETE FROM users WHERE id='${UID}'`);
  psql(`DELETE FROM users WHERE id='${UID2}'`);
  console.log("[cleanup] 2 probe accounts + cascade removed");
}

console.log(`\n=== F10+F11 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
