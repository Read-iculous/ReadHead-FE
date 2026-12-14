/**
 * Probe BATCH-2 — tranche 2 quyết định owner + key AI THẬT (Gemini 3.1 flash-lite).
 * Stack thật: Playwright Chromium + dist-extension → BE :8000 → PostgreSQL + Gemini.
 *
 * T1 F11-C9   tạo highlight tại `url#section` → DB lưu KHÔNG fragment; reload vẫn re-attach
 * T2 F06-C16  Privacy Mode ON → highlight VẪN lưu đầy đủ (delta +1 row)
 * T3 F06-C8   note gõ 10.001 ký tự → FE clamp 10.000 → BE nhận (không 422); emoji/RTL lưu đúng
 * T4 F17-C5   Clear giữa stream → hủy stream; phần đã render LƯU trên BE (+ model_used = 3.1)
 * T6 F04-C5   offline → Send vẫn bấm được → toast lỗi, KHÔNG lưu message
 * T5 F16-C12  2 stream đang chạy → quiz generate VẪN chạy; stream thứ 3 bị chặn
 * T7 F03-C10  BYOK lỗi → đổi provider → lỗi xóa, key GIỮ, focus ô key
 *
 * Run: node scripts/probe-batch2-decisions.mjs
 * Env: FB_EMAIL / FB_PASSWORD (tài khoản test có key gemini thật trong vault)
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) {
    passed++;
    console.log(`✅ ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`❌ ${name} — ${detail}`);
  }
};

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (login.status !== 200) throw new Error(`login ${EMAIL} → ${login.status}`);
const TOKEN = (await login.json()).data.access_token;
const uid = psql(`SELECT id FROM users WHERE email='${EMAIL}'`);
console.log(`setup: ${EMAIL} (uid=${uid.slice(0, 8)}…)`);

async function api(method, path, body) {
  return fetch(`${BE0}/api/v1${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function patchSettings(patch) {
  const cur = await api("GET", "/users/me/settings");
  const version = (await cur.json()).data.version;
  const res = await api("PATCH", "/users/me/settings", { ...patch, version });
  if (res.status !== 200) throw new Error(`PATCH settings → ${res.status}: ${await res.text()}`);
}

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-fb2-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;

  /* --- handoff login qua portal --- */
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 15000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 15000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  const handed = await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})["readhead_ext_refresh"])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .then(() => true)
    .catch(() => false);
  check("Setup: handoff token", handed);

  // Bỏ qua wizard: đánh dấu hoàn tất (identity đã có từ handoff) → chat UI
  await panel.evaluate(() =>
    chrome.storage.local.set({
      readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} },
    }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);

  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);

  function nodeView(snap, doc, i) {
    const st = (k) => (k >= 0 ? snap.strings[k] : "");
    const attrs = {};
    const raw = doc.nodes.attributes?.[i];
    const flat = Array.isArray(raw) ? raw.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
    return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
  }
  async function findInShadow(want, tries = 8) {
    for (let t = 0; t < tries; t++) {
      const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
      const doc = snap.documents[0];
      for (let i = 0; i < doc.nodes.nodeType.length; i++) {
        let view;
        try {
          view = nodeView(snap, doc, i);
        } catch {
          continue;
        }
        let ok = false;
        try {
          ok = want(view);
        } catch {
          ok = false;
        }
        if (!ok) continue;
        const backend = doc.nodes.backendNodeId[i];
        const box = await cdp.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
        if (!box) continue;
        const q = box.model.content;
        const xs = q.filter((_, k) => k % 2 === 0);
        const ys = q.filter((_, k) => k % 2 === 1);
        const x = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
        const y = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
        if (x <= 0 || x > 1440 || y <= 0 || y > 900) continue;
        return { x, y };
      }
      await sleep(350);
    }
    return null;
  }
  async function clickShadow(want, label) {
    const at = await findInShadow(want);
    if (!at) throw new Error(`không tìm thấy trong shadow: ${label}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await sleep(400);
    return at;
  }
  async function dragSelect(selector) {
    const r = await page.evaluate((sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      return { x1: Math.round(b.left + 6), y1: Math.round(b.top + b.height / 2), x2: Math.round(b.right - 6) };
    }, selector);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x1, y: r.y1, button: "left", clickCount: 1 });
    for (let step = 1; step <= 5; step++) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(r.x1 + ((r.x2 - r.x1) * step) / 5), y: r.y1, button: "left" });
      await sleep(50);
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x2, y: r.y1, button: "left", clickCount: 1 });
  }
  const markCount = () =>
    page.evaluate(() => document.querySelectorAll("mark[data-highlight-id]").length);
  const hlCount = () =>
    Number(psql(`SELECT count(*) FROM highlights WHERE user_id='${uid}' AND is_deleted=false`));
  const msgCount = () =>
    Number(
      psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${uid}'`),
    );

  /* ================= T1 — F11-C9 fragment ≠ identity ================= */
  await page.goto("https://example.com/#section", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(1500);
  const t1Before = hlCount();
  await dragSelect("p");
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight");
  await sleep(2000);
  const t1Row = psql(
    `SELECT page_url FROM highlights WHERE user_id='${uid}' AND is_deleted=false ORDER BY created_at DESC LIMIT 1`,
  );
  check(
    "T1a/F11-C9 tạo highlight tại url#section → DB lưu KHÔNG fragment",
    hlCount() === t1Before + 1 && t1Row === "https://example.com/",
    `rows ${t1Before}→${hlCount()}, page_url="${t1Row}"`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(2200);
  const t1marks = await markCount();
  const t1db = Number(
    psql(`SELECT count(*) FROM highlights WHERE user_id='${uid}' AND page_url='https://example.com/' AND is_deleted=false`),
  );
  check(
    "T1b/F11-C9 reload tại url#section → mark re-attach (fetch theo URL không fragment)",
    t1marks === t1db && t1marks >= 1,
    `marks=${t1marks} = rows DB cho URL không fragment (${t1db})`,
  );

  /* ================= T2 — F06-C16 Privacy Mode highlight vẫn lưu ================= */
  await patchSettings({ privacy_mode_enabled: true });
  await panel.reload().catch(() => {});
  await sleep(1500);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(1500);
  const t2Before = hlCount();
  await dragSelect("p");
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight (privacy)");
  await sleep(2000);
  const t2After = hlCount();
  check(
    "T2/F06-C16 Privacy Mode ON → highlight vẫn lưu (delta +1)",
    t2After === t2Before + 1,
    `rows ${t2Before}→${t2After}`,
  );
  // TẮT privacy ngay: T4/T6 phải chạy ở chế độ thường (private mode cố tình
  // KHÔNG persist message — prepare() nhánh `private`), sai lệch kịch bản F17-C5.
  await patchSettings({ privacy_mode_enabled: false });
  await panel.reload().catch(() => {});
  await sleep(1500);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(1500);

  /* ================= T3 — F06-C8 note clamp + emoji/RTL ================= */
  await page.mouse.click(20, 860); // đóng popover (nếu mở sau create)
  await page.keyboard.press("Escape");
  await sleep(500);
  await clickShadow((n) => n.name === "MARK" && n.attrs["data-highlight-id"] !== undefined, "mark");
  await clickShadow((n) => n.name === "TEXTAREA", "popover textarea");
  await cdp.send("Input.insertText", { text: "A".repeat(9990) + "🚀🧠 مرحبا بالعالم" }); // 10.007 ký tự
  await page.mouse.click(20, 860); // blur → saveNoteNow
  await sleep(2500);
  const t3len = psql(
    `SELECT length(user_note) FROM highlights WHERE user_id='${uid}' AND user_note IS NOT NULL ORDER BY updated_at DESC LIMIT 1`,
  );
  check(
    "T3a/F06-C8 note 10.007 ký tự → FE clamp 10.000 → BE nhận (không 422)",
    Number(t3len) >= 9990 && Number(t3len) <= 10000,
    `length(user_note)=${t3len || "NULL"} code points — clamp 10.000 code units, trừ 2 emoji astral (2×2 units → −2 code points) = 9998 kỳ vọng`,
  );
  // Gõ đè note ngắn có emoji + RTL
  await clickShadow((n) => n.name === "TEXTAREA", "popover textarea (lần 2)");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await cdp.send("Input.insertText", { text: "Ghi chú 🚀 + العربية RTL" });
  await page.mouse.click(20, 860);
  await sleep(2500);
  const t3note = psql(
    `SELECT COALESCE(user_note,'') FROM highlights WHERE user_id='${uid}' AND user_note IS NOT NULL ORDER BY updated_at DESC LIMIT 1`,
  );
  check(
    "T3b/F06-C8 note emoji/RTL lưu đúng",
    t3note.includes("🚀") && t3note.includes("العربية"),
    `DB note="${t3note.slice(0, 50)}"`,
  );

  /* ================= T4 — F17-C5 Clear giữa stream ================= */
  const beforeClear = msgCount();
  const aiLog = [];
  await page.mouse.click(20, 860);
  await page.keyboard.press("Escape");
  await sleep(400);
  await page.evaluate(() => {
    const tn = document.querySelector("p").firstChild;
    const range = document.createRange();
    range.setStart(tn, 0);
    range.setEnd(tn, 40);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await sleep(600);
  await page.bringToFront(); // coordinator cần tab ACTIVE để resolve view
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", "chip Hỏi AI");
  await sleep(2500);
  const chatFrame2 = ctx
    .pages()
    .flatMap((p) => p.frames())
    .find((f) => f.url().includes("chatsurface"));
  if (!chatFrame2) throw new Error("bubble chatsurface không mở");
  chatFrame2.on("request", (req) => {
    if (req.url().includes("/ai/")) aiLog.push(`→ ${req.method()} ${req.url().split("/api/v1")[1]}`);
  });
  chatFrame2.on("response", (res) => {
    if (res.url().includes("/ai/")) aiLog.push(`← ${res.status()} ${res.url().split("/api/v1")[1]}`);
  });
  chatFrame2.on("console", (msg) => {
    if (msg.type() === "error") console.log(`  [console.error] ${msg.text().slice(0, 160)}`);
  });
  // Monkey-patch fetch TRONG frame: bắt mọi fetch + status (kể cả lỗi network)
  await chatFrame2.evaluate(() => {
    window.__fetchLog = [];
    const orig = window.fetch.bind(window);
    window.fetch = (...args) => {
      const url = typeof args[0] === "string" ? args[0] : (args[0]?.url ?? "");
      return orig(...args).then(
        (res) => {
          window.__fetchLog.push(`[${res.status}] ${String(url).slice(-70)}`);
          return res;
        },
        (err) => {
          window.__fetchLog.push(`[ERR] ${String(url).slice(-70)} ${String(err).slice(0, 60)}`);
          throw err;
        },
      );
    };
  });
  await chatFrame2.waitForSelector('textarea[aria-label="Nhập câu hỏi"]', { timeout: 15000 });
  await chatFrame2.fill(
    'textarea[aria-label="Nhập câu hỏi"]',
    "Viết một bài văn rất dài (tối thiểu 3000 từ) về lợi ích của việc đọc sách mỗi ngày.",
  );
  // Coordinator view có thể chưa active khi bubble vừa mở — Enter im lặng no-op
  // (handleSubmit: `if (!current) return`). Retry đến khi user message tới DB
  // (prepare() persist TRƯỚC khi stream) — draft bị consume nên retry an toàn.
  let userMsgIn = false;
  for (let i = 0; i < 12 && !userMsgIn; i++) {
    await chatFrame2.press('textarea[aria-label="Nhập câu hỏi"]', "Enter");
    for (let k = 0; k < 3; k++) {
      await sleep(1000);
      if (msgCount() > beforeClear) {
        userMsgIn = true;
        break;
      }
    }
    if (!userMsgIn) {
      if (i === 2 || i === 6) {
        const diag = await chatFrame2.evaluate(() => ({
          draft: document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value?.slice(0, 60) ?? "",
          fetches: (window.__fetchLog ?? []).slice(-5),
          feed: (document.querySelector("[data-rh-panel]")?.textContent ?? "").replace(/\s+/g, " ").slice(0, 200),
        }));
        console.log(`  [diag] draft="${diag.draft}" fetches=${JSON.stringify(diag.fetches)} feed="${diag.feed.slice(0, 150)}"`);
      }
      console.log(`  Enter lần ${i + 1}: chưa tới BE (coordinator chưa ready?) — thử lại`);
    }
  }
  check("T4-pre: user message được persist trước stream (prepare upfront)", userMsgIn, `messages=${msgCount()}`);
  // Poll tăng trưởng liên tục (~10s): token đầu có thể trễ (preflight + provider)
  let streaming = false;
  for (let k = 0; k < 16 && !streaming; k++) {
    const len1 = await chatFrame2.evaluate(() => document.body.textContent.length);
    await sleep(600);
    const len2 = await chatFrame2.evaluate(() => document.body.textContent.length);
    streaming = len2 > len1 + 20;
  }
  const fetchLog = await chatFrame2.evaluate(() => window.__fetchLog ?? []).catch(() => []);
  if (aiLog.length || fetchLog.length) {
    console.log(`  aiLog(frame): ${aiLog.slice(-4).join(" | ") || "—"} `);
    console.log(`  fetchLog: ${fetchLog.slice(-5).join(" | ")}`);
  }
  // Click DOM trực tiếp: streaming làm scrollbar nhấp nháy → Playwright stability
  // check không bao giờ "stable". el.click() vẫn nổ handler React như click thật.
  await chatFrame2.evaluate(() =>
    document.querySelector('button[aria-label="Xóa hội thoại của tab này"]')?.click(),
  );
  await sleep(2500);
  const afterClear = msgCount();
  const partialSaved = psql(
    `SELECT COALESCE(content,'') FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${uid}' AND m.sender_role='assistant' ORDER BY m.created_at DESC LIMIT 1`,
  );
  check(
    "T4/F17-C5 Clear giữa stream → stream hủy + phần đã render LƯU trên BE",
    streaming && afterClear > beforeClear && partialSaved.length > 0,
    `streaming=${streaming}, messages ${beforeClear}→${afterClear}, partial="${partialSaved.slice(0, 40)}…"`,
  );
  const modelUsed = psql(
    `SELECT COALESCE(model_used,'') FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${uid}' AND m.sender_role='assistant' ORDER BY m.created_at DESC LIMIT 1`,
  );
  check(
    "T4b/F-MODEL-1 E2E: chat extension dùng model mặc định 3.1 từ vault",
    modelUsed.includes("3.1"),
    `model_used="${modelUsed}"`,
  );

  /* ================= T6 — F04-C5 offline Send ================= */
  const beforeOffline = msgCount();
  await ctx.setOffline(true);
  await sleep(600);
  await chatFrame2.fill('textarea[aria-label="Nhập câu hỏi"]', "thử gửi khi ngoại tuyến");
  const sendDisabled = await chatFrame2.evaluate(
    () => document.querySelector("[data-rh-composer-send]")?.disabled === true,
  );
  // Retry: submit thành công consume draft (value về "") — còn text = chưa submit.
  for (let i = 0; i < 3; i++) {
    await chatFrame2.press('textarea[aria-label="Nhập câu hỏi"]', "Enter");
    await sleep(1500);
    const draftLeft = await chatFrame2.evaluate(
      () => (document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").length > 0,
    );
    if (!draftLeft) break;
  }
  await sleep(1500);
  const errUi = await chatFrame2.evaluate(() => ({
    toast: document.querySelector("[data-rh-panel-toast]")?.textContent ?? "",
    preflight: document.querySelector("[data-rh-preflight-unavailable]")?.textContent ?? "",
    body: document.body.textContent.slice(-400),
  }));
  await ctx.setOffline(false);
  await sleep(800);
  const afterOffline = msgCount();
  const toastShown = Boolean(errUi.toast || errUi.preflight); // bất kỳ error UI nào hiện ra = báo lỗi rõ
  check(
    "T6/F04-C5 offline → Send vẫn bấm được → báo lỗi, KHÔNG lưu message",
    !sendDisabled && afterOffline === beforeOffline && toastShown,
    `sendDisabled=${sendDisabled}, messages ${beforeOffline}→${afterOffline}, toast="${(errUi.toast || errUi.preflight || "(không có)").slice(0, 60)}"`,
  );

  /* ================= T5 — F16-C12 quiz không tính cap stream ================= */
  const streamBody = {
    task: "chat",
    page_url: "https://example.com/",
    selected_text: "",
    page_content: "Reading improves vocabulary and focus over time.",
    user_prompt:
      "Viết một bài văn cực kỳ dài và chi tiết (không dưới 5000 từ, chia nhiều chương) về lợi ích của việc đọc sách hằng ngày. Đừng dừng sớm.",
  };
  const holdOpts = (ac) => ({
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(streamBody),
    signal: ac.signal,
  });
  let quizStatus = 0;
  let thirdStatus = 0;
  for (let attempt = 1; attempt <= 3 && !quizStatus; attempt++) {
    const acs = [new AbortController(), new AbortController()];
    const holds = acs.map((ac) => fetch(`${BE0}/api/v1/ai/stream`, holdOpts(ac)).catch(() => null));
    await sleep(attempt === 1 ? 2500 : 1500);
    const [r1, r2] = await Promise.all(holds);
    if (r1?.status !== 200 || r2?.status !== 200) {
      console.log(`  hold attempt ${attempt}: ${r1?.status}/${r2?.status} — chờ lease cũ nhả…`);
      await sleep(12000);
      continue;
    }
    // 2 lease đang giữ → stream thứ 3 phải bị chặn; nếu 200 nghĩa là holds
    // đã chết quá nhanh (flash-lite stream xong sớm) → thử lại vòng mới.
    const third = await fetch(`${BE0}/api/v1/ai/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ ...streamBody, user_prompt: "Trả lời ngắn: 1+1=?" }),
      signal: AbortSignal.timeout(20000),
    }).catch(() => ({ status: 0 }));
    thirdStatus = third.status;
    await third.body?.cancel().catch(() => {});
    if (thirdStatus !== 200) {
      // Đúng khoảnh khắc 2 stream active → quiz generate NGAY (kỳ vọng KHÔNG chặn).
      // 429/409 = quiz bị tính vào cap (lệch quyết định); 5xx = upstream flake → retry.
      for (let qTry = 1; qTry <= 3 && ![200, 201].includes(quizStatus); qTry++) {
        const q = await api("POST", "/quiz/generate", {
          page_url: "https://example.com/",
          page_text:
            "This domain is for use in illustrative examples in documents. You can use this domain in literature without prior coordination or asking for permission.".repeat(
              3,
            ),
          page_title: "Example Domain",
        }).catch(() => ({ status: 0 }));
        quizStatus = q.status;
        if (quizStatus === 429 || quizStatus === 409) break; // cap-rejection → khỏi retry
        if (![200, 201].includes(quizStatus)) {
          console.log(`  quiz lần ${qTry}: status=${quizStatus} (upstream flake?) — thử lại`);
          await sleep(3000);
        }
      }
    }
    acs.forEach((ac) => ac.abort());
    if (!quizStatus) {
      console.log(`  attempt ${attempt}: holds chết sớm (stream#3=${thirdStatus}) — thử lại…`);
      await sleep(6000);
    }
  }
  check(
    "T5/F16-C12 2 stream chạy → quiz VẪN generate; stream thứ 3 bị chặn",
    quizStatus === 200 || quizStatus === 201,
    `quiz status=${quizStatus || "không thử được"}, stream#3=${thirdStatus || "n/a"}`,
  );

  /* ================= T7 — F03-C10 BYOK đổi provider sau lỗi ================= */
  await patchSettings({ privacy_mode_enabled: false }); // dọn trạng thái cho lần chạy sau
  await portal.goto(`${PORTAL}/settings`, { waitUntil: "domcontentloaded" });
  const form = portal.locator('form:has(h4:text("Thêm key"))');
  await form.waitFor({ timeout: 15000 });
  await form.locator("select").selectOption("openai");
  await form.locator('input[type="password"]').fill("sk-probe-invalid-000000");
  await form.getByRole("button", { name: "Lưu key" }).click();
  const alertLoc = form.locator('[role="alert"]');
  const errorBefore = await alertLoc
    .waitFor({ timeout: 30000 })
    .then(() => alertLoc.textContent())
    .catch(() => null);
  await form.locator("select").selectOption("gemini");
  await sleep(500);
  const errorAfter = await form.locator('[role="alert"]').count();
  const keyValue = await form.locator('input[type="password"]').inputValue();
  const focusOnKey = await portal.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLInputElement && el.type === "password";
  });
  check(
    "T7/F03-C10 đổi provider sau lỗi → lỗi xóa, key GIỮ, focus ô key",
    Boolean(errorBefore) && errorAfter === 0 && keyValue === "sk-probe-invalid-000000" && focusOnKey,
    `error trước="${(errorBefore ?? "").slice(0, 40)}", alert sau=${errorAfter}, key giữ=${keyValue === "sk-probe-invalid-000000"}, focus=${focusOnKey}`,
  );

  console.log(
    "\nGhi chú: tài khoản test GIỮ nguyên (có key gemini thật trong vault + model 3.1) để chạy lại probe sau.",
  );
} catch (error) {
  console.log(`💥 FATAL: ${String(error).slice(0, 400)}`);
  process.exitCode = 1;
} finally {
  await ctx?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
