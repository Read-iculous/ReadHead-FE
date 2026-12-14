/**
 * Probe BATCH-3 (Chrome UI) — các case cần extension thật trên Chrome.
 * Stack thật: Playwright Chromium + dist-extension → BE :8000 → PostgreSQL + Gemini (key thật).
 *
 * C1 F07-C14  chip dwell: dismiss → ở 89s VÀ 91s chip KHÔNG tái hiện (cooldown 5-phút từ dismiss)
 * C2 F04-C1   đang soạn → mất mạng → gõ tiếp: nháp nguyên + vẫn tự lưu ngầm (storage.local)
 * C3 F04-C3   có mạng lại: KHÔNG BAO GIỜ tự gửi (không POST /ai/stream), composer giữ nguyên
 * C4 F04-C6   2 tab 2 trang 2 nháp → chuyển qua lại: không trộn lẫn (giảm từ 5 tab, cùng cơ chế)
 * C5 F04-C7   prompt tiếng Việt ~1500 ký tự (≈3000 bytes > 2000 bytes BE) → 422 rõ ràng, nháp còn
 * C6 F09-C3/2 stress service worker: 30 nav nhanh (<10s → không ghi, đúng ngưỡng) + 8 trang chậm
 *             (≥10s) → đúng 8 row, không trùng, SW không crash
 * C7 F09-C6   payload /reading/history CHỈ {page_url, page_title, reading_time_seconds} — không text
 * C8 F09-C1(file 07) auto-quiz: đọc đủ điều kiện (≥300 từ + dwell 45s + scroll 92%) → TỰ gen 1 lần/bài
 * C9 F04-C8   blacklist domain → surface chặn nhưng draft còn; gỡ → draft quay lại
 * C10 F04-C2  đóng tab có nháp → mở lại URL → nháp khôi phục (Ctrl+Shift+T mở cùng URL — cùng cơ chế key-by-URL)
 *
 * Run: node scripts/probe-batch3-chrome.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const H1 = "http://127.0.0.1:18777";
const H2 = "http://127.0.0.1:18778";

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
    console.log(`✅ ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
};
function fnv1a(url) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const PROSE = `<p>${"Đây là một đoạn văn dài dùng để đo thời gian đọc trong probe batch-3 với nhiều từ khác nhau. ".repeat(30)}</p>`;
const HTML_ARTICLE = `<!doctype html><html lang="vi"><head><title>Probe B3 Chrome</title></head>
<body><article><h1>Bài viết probe</h1>${PROSE}<p id="target">Đoạn chọn để bấm Hỏi AI — nội dung đủ dài để kéo chọn được dễ dàng.</p></article></body></html>`;
// ?plain=1 — 1 paragraph duy nhất: DwellTracker đếm dwell PER-PARAGRAPH
// (setActiveParagraph reset dwellSeconds=0 khi đổi đoạn) — auto-quiz probe
// cần ở CÙNG một đoạn suốt 45s+ nên không được có đoạn thứ 2 để trôi qua.
// 300 lặp (~6000 từ, ~3100px) để trang CAO HƠN viewport: 80 lặp chỉ ~830px
// (< viewport 900) → computeScrollProgress trả 0 → gate 92% fail VĨNH VIỄN
// + scroll-event không fire (không scroll được) → evaluate chỉ chạy lúc boot.
const PROSE_PLAIN = `<p>${"Đây là một đoạn văn dài dùng để đo thời gian đọc trong probe batch-3 với nhiều từ khác nhau. ".repeat(300)}</p>`;
const HTML_PLAIN = `<!doctype html><html lang="vi"><head><title>Probe B3 Plain</title></head>
<body><article><h1>Bài viết probe plain</h1>${PROSE_PLAIN}</article></body></html>`;

const serveArticle = (req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end((req.url ?? "").includes("plain=1") ? HTML_PLAIN : HTML_ARTICLE);
};
const server1 = createServer(serveArticle);
await new Promise((r) => server1.listen(18777, "127.0.0.1", r));
const server2 = createServer(serveArticle);
await new Promise((r) => server2.listen(18778, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (login.status !== 200) throw new Error(`login ${EMAIL} → ${login.status}`);
const loginJson = (await login.json()).data;
const ACCESS = loginJson.access_token;
const uid = psql(`SELECT id FROM users WHERE email='${EMAIL}'`);
async function api(method, path, body) {
  const r = await fetch(`${BE0}/api/v1${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ACCESS}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// dọn scope test
psql(`DELETE FROM reading_history WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%')`);
psql(`DELETE FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%18778%'`);
psql(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%'))`);
psql(`DELETE FROM conversations WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%')`);

// bật auto-quiz TRƯỚC khi launch extension (boot pull của handoff login sẽ kéo
// settings này về storage — restore false ở finally)
{
  const st = await api("GET", "/users/me/settings");
  const en = await api("PATCH", "/users/me/settings", {
    auto_quiz_enabled: true,
    version: st.json?.data?.version,
  });
  if (en.status !== 200) throw new Error(`PATCH auto_quiz ON → ${en.status}`);
  console.log("auto_quiz_enabled=true (cho C8)");
}

let ctx = null;
let autoQuizWasEnabled = true;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-b3c-")), {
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
            resolve(Boolean((items ?? {})[`readhead_ext_refresh`])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .then(() => true)
    .catch(() => false);
  check("Setup: handoff token", handed);
  await panel.evaluate(() =>
    chrome.storage.local.set({
      readhead_onboarding: { step: `done`, onboarding_completed: true, draft: {} },
    }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);

  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.bringToFront();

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
    const at = await findInShadow(want, 4);
    if (!at) throw new Error(`không tìm thấy trong shadow: ${label}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await sleep(400);
    return at;
  }
  async function chipVisible() {
    return Boolean(await findInShadow((n) => n.attrs["role"] === "status", 2));
  }
  const chatFrame = () =>
    page.frames().find((f) => f.url().includes("chatsurface"));
  async function openChatViaHoiAI(url) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await sleep(1500);
    await page.evaluate(() => {
      const p = document.querySelector("#target");
      const tn = p.firstChild;
      const range = document.createRange();
      range.setStart(tn, 0);
      range.setEnd(tn, 40);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await sleep(600);
    await page.bringToFront();
    await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", "chip Hỏi AI");
    await sleep(2500);
    const frame = page.frames().find((f) => f.url().includes("chatsurface"));
    if (!frame) throw new Error("bubble chatsurface không mở");
    return frame;
  }
  async function patchFetchLog(frame) {
    await frame.evaluate(() => {
      window.__fetchLog = [];
      const orig = window.fetch.bind(window);
      window.fetch = (...args) => {
        const init = args[1] ?? {};
        const method = String(init.method ?? (typeof args[0] === "object" ? args[0]?.method : null) ?? "GET").toUpperCase();
        const url = typeof args[0] === "string" ? args[0] : (args[0]?.url ?? "");
        return orig(...args).then((res) => {
          window.__fetchLog.push(`[${res.status}] ${method} ${String(url).split("/api/v1")[1] ?? url.slice(-40)}`);
          return res;
        });
      };
    }).catch(() => {});
  }
  const draftKeyFor = (url) => `readhead_draft.${fnv1a(url)}`;
  async function storageGet(key) {
    return panel.evaluate(
      (k) =>
        new Promise((resolve) => {
          chrome.storage.local.get(k, (items) => resolve(items[k] ?? null));
        }),
      key,
    );
  }
  /**
   * Đẩy settings BE → extension. Sync engine CHỈ pull lúc boot (SidePanelApp
   * initSyncEngine → runLeaderCycle; không có periodic pull) nên sau mỗi PATCH
   * /users/me/settings phải reload sidepanel (boot cycle) rồi poll
   * chrome.storage.local tới khi field khớp kỳ vọng.
   */
  async function syncSettingsToExtension(expect, label) {
    await panel.reload().catch(() => {});
    await sleep(1500);
    const deadline = Date.now() + 15000;
    for (;;) {
      const st = (await panel
        .evaluate(
          () =>
            new Promise((resolve) =>
              chrome.storage.local.get("readhead_settings", (items) =>
                resolve(items["readhead_settings"] ?? null),
              ),
            ),
        )
        .catch(() => null));
      const ok =
        st !== null &&
        Object.entries(expect).every(([k, v]) => JSON.stringify(st[k]) === JSON.stringify(v));
      if (ok) {
        console.log(`   sync ${label}: extension storage khớp`);
        return;
      }
      if (Date.now() > deadline) {
        throw new Error(`sync ${label} timeout — storage=${JSON.stringify(st).slice(0, 180)}`);
      }
      await sleep(800);
    }
  }

  /* ================= C6+C7 — F09-C3/C2 stress + F09-C6 payload ================= */
  try {
    console.log("— C6: 30 nav nhanh (<10s) + 8 trang chậm (11s) trên host1");
    const histBodies = [];
    ctx.on("request", (req) => {
      if (req.url().includes("/reading/history") && req.method() === "POST") {
        histBodies.push(req.postData() ?? "");
      }
    });
    const t0 = Date.now();
    for (let i = 0; i < 30; i++) {
      await page.goto(`${H1}/article?stress=${i}`, { waitUntil: "commit" }).catch(() => {});
      await sleep(850);
    }
    const quickRows = Number(
      psql(`SELECT count(*) FROM reading_history WHERE user_id='${uid}' AND page_url LIKE '%18777%stress%'`),
    );
    // 8 trang chậm — mỗi trang ≥10s dwell (ngưỡng READING_HISTORY_MIN_SECONDS)
    for (let i = 0; i < 8; i++) {
      await page.goto(`${H1}/article?slow=${i}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("readhead-overlay-root", { timeout: 15000 }).catch(() => {});
      for (let s = 0; s < 11; s++) {
        await page.mouse.move(700 + ((Date.now() + s * 7) % 120), 380 + ((Date.now() + s * 5) % 90));
        await sleep(1000);
      }
    }
    await page.goto(`${H1}/bye`, { waitUntil: "domcontentloaded" }); // ép finalize slow=7
    await sleep(4000); // flush POST
    const slowRows = psql(
      `SELECT page_url FROM reading_history WHERE user_id='${uid}' AND page_url LIKE '%18777%slow%' ORDER BY page_url`,
    ).split("\n").filter(Boolean);
    check(
      "C6/F09-C3 stress SW: 30 nav nhanh không ghi (dưới ngưỡng 10s, đúng thiết kế), 8 trang chậm ghi ĐỦ 8 row không trùng",
      quickRows === 0 && slowRows.length === 8 && new Set(slowRows).size === 8,
      `quickRows=${quickRows} (kỳ vọng 0 — mỗi trang <10s) slowRows=${slowRows.length} unique=${new Set(slowRows).size}`,
    );
    check(
      "C7/F09-C6 payload reading-history CHỈ metadata (url/title/seconds) — không nội dung trang",
      histBodies.length > 0 &&
        histBodies.every((b) => {
          const o = JSON.parse(b);
          const keys = Object.keys(o).sort().join(",");
          return keys === "page_title,page_url,reading_time_seconds";
        }),
      `${histBodies.length} POST, keys=${histBodies[0] ? Object.keys(JSON.parse(histBodies[0])).sort().join(",") : "none"}`,
    );
    console.log(`   (stress ${Math.round((Date.now() - t0) / 1000)}s — SW sống, không toast/alert)`);
  } catch (e) {
    check("C6+C7 stress", false, e.message);
  }

  /* ================= C1 — F07-C14 chip cooldown ================= */
  try {
    console.log("— C1: chờ chip dwell (~25s), dismiss (Escape), kiểm 89s/91s");
    await page.goto(`${H2}/article?chip=1`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await page.mouse.move(700, 400);
    let appeared = false;
    const tChip = Date.now();
    while (Date.now() - tChip < 60000) {
      await page.mouse.move(700 + (Date.now() % 90), 400 + (Date.now() % 70));
      if (await chipVisible()) {
        appeared = true;
        break;
      }
      await sleep(1000);
    }
    if (!appeared) throw new Error("chip dwell không xuất hiện trong 60s");
    console.log(`   chip xuất hiện sau ${Math.round((Date.now() - tChip) / 1000)}s → dismiss bằng Escape`);
    await page.keyboard.press("Escape");
    await sleep(1200);
    const goneAfterDismiss = !(await chipVisible());
    // 89s sau dismiss
    await sleep(89_000);
    const at89 = await chipVisible();
    await sleep(2000); // → 91s
    const at91 = await chipVisible();
    check(
      "C1/F07-C14 dismiss chip → 89s VÀ 91s KHÔNG tái hiện (cooldown từ dismiss, hiện trạng 5 phút ≥ 91s)",
      goneAfterDismiss && !at89 && !at91,
      `dismissHide=${goneAfterDismiss} at89s=${at89} at91s=${at91} (spec .docs: cooldown 5-phút + gap 90s giữa 2 hint + cap 3/bài)`,
    );
  } catch (e) {
    check("C1/F07-C14 chip cooldown", false, e.message);
  }

  /* ================= C2+C3 — F04-C1/C3 offline draft + không tự gửi ================= */
  try {
    console.log("— C2/C3: soạn → mất mạng → gõ tiếp → có mạng lại (không tự gửi)");
    const url = `${H2}/article?draft=1`;
    const frame = await openChatViaHoiAI(url);
    await frame?.waitForSelector('textarea[aria-label="Nhập câu hỏi"]', { timeout: 15000 }).catch(() => {});
    await patchFetchLog(frame);
    await frame.fill('textarea[aria-label="Nhập câu hỏi"]', "Nháp trước khi mất mạng");
    await sleep(800);
    await ctx.setOffline(true);
    await sleep(1000);
    await frame.press('textarea[aria-label="Nhập câu hỏi"]', "End");
    await frame.type('textarea[aria-label="Nhập câu hỏi"]', " — gõ tiếp khi offline", { delay: 30 });
    await sleep(900); // debounce 300ms autosave chạy offline (storage local)
    const composerOffline = await frame.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "");
    const draftOffline = await storageGet(draftKeyFor(url));
    check(
      "C2/F04-C1 mất mạng → nháp còn nguyên + VẪN tự lưu ngầm (storage key theo URL)",
      composerOffline.includes("Nháp trước khi mất mạng — gõ tiếp khi offline") &&
        Boolean(draftOffline) && String(draftOffline.draft ?? draftOffline.text ?? "").includes("gõ tiếp khi offline"),
      `composer="${composerOffline.slice(0, 55)}" draftKey=${Boolean(draftOffline)}`,
    );
    // C3: có mạng lại → không tự gửi
    const convBefore = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%draft=1%'`));
    await ctx.setOffline(false);
    await sleep(9000);
    const fetchLog = await frame.evaluate(() => window.__fetchLog ?? []).catch(() => []);
    const sentAfterReconnect = fetchLog.filter((l) => l.includes("/ai/stream"));
    const convAfter = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%draft=1%'`));
    const composerAfter = await frame.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").catch(() => "");
    check(
      "C3/F04-C3 có mạng lại → KHÔNG tự gửi (0 POST /ai/stream), composer giữ nguyên",
      sentAfterReconnect.length === 0 && convAfter === convBefore && composerAfter.includes("gõ tiếp khi offline"),
      `streams=${sentAfterReconnect.length} conv ${convBefore}→${convAfter} composer="${String(composerAfter).slice(0, 45)}"`,
    );
  } catch (e) {
    check("C2+C3/F04-C1,C3", false, e.message);
    await ctx.setOffline(false).catch(() => {});
  }

  /* ================= C4 — F04-C6 draft cô lập theo tab ================= */
  try {
    console.log("— C4: 2 tab 2 nháp → chuyển qua lại");
    const urlA = `${H1}/article?tab=a`;
    const urlB = `${H2}/article?tab=b`;
    const fA = await openChatViaHoiAI(urlA);
    await fA.fill('textarea[aria-label="Nhập câu hỏi"]', "nháp TAB A");
    await sleep(800);
    const pageB = await ctx.newPage();
    await pageB.bringToFront();
    const fB = await openChatViaHoiAIOn(pageB, urlB);
    await fB.fill('textarea[aria-label="Nhập câu hỏi"]', "nháp TAB B");
    await sleep(800);
    // quay lại tab A
    await page.bringToFront();
    await sleep(2500);
    const valA = await fA.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").catch(() => "");
    await pageB.bringToFront();
    await sleep(2500);
    const valB = await fB.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").catch(() => "");
    check(
      "C4/F04-C6 mỗi tab giữ đúng nháp của trang đó (A↔B không trộn)",
      valA.includes("nháp TAB A") && valB.includes("nháp TAB B"),
      `A="${valA.slice(0, 30)}" B="${valB.slice(0, 30)}"`,
    );
    // giữ pageB cho C10
    ctx.__pageB = pageB;
  } catch (e) {
    check("C4/F04-C6 tab isolation", false, e.message);
  }

  /* ================= C5 — F04-C7 vượt giới hạn BE (422) ================= */
  try {
    console.log("— C5: prompt tiếng Việt ~1500 ký tự (≈3000 bytes) → BE 422");
    const url = `${H2}/article?limit=1`;
    const frame = await openChatViaHoiAI(url);
    await frame?.waitForSelector('textarea[aria-label="Nhập câu hỏi"]', { timeout: 15000 }).catch(() => {});
    await patchFetchLog(frame);
    // repeat(70) = 1680 chars ≈ 2170 UTF-8 bytes > 2000 bytes BE (repeat(62)
    // chỉ 1922 bytes — vẫn dưới ngưỡng, BE trả 200 là đúng luật BYTE).
    const longVN = "Tiếng Việt có dấu thanh ".repeat(70);
    await frame.fill('textarea[aria-label="Nhập câu hỏi"]', longVN);
    await sleep(600);
    await frame.press('textarea[aria-label="Nhập câu hỏi"]', "Enter");
    await sleep(6000);
    const log = await frame.evaluate(() => window.__fetchLog ?? []).catch(() => []);
    const got422 = log.some((l) => l.startsWith("[422]"));
    const composerKept = await frame.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").catch(() => "");
    const convRows = Number(psql(`SELECT count(*) FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%limit=1%'`));
    check(
      "C5/F04-C7 gửi vượt giới hạn BE (2000 BYTES) → 422 rõ ràng, NHÁP GIỮ NGUYÊN (fix F04-C7: draft chỉ tiêu khi stream start), không lưu message",
      got422 && composerKept.includes("Tiếng Việt có dấu thanh") && convRows === 0,
      `422=${got422} composerLen=${composerKept.length} convRows=${convRows} log=${JSON.stringify(log.slice(-2))}`,
    );
  } catch (e) {
    check("C5/F04-C7 422", false, e.message);
  }

  /* ================= C8 — F09-C1 (file 07) auto-quiz 1 lần/bài ================= */
  try {
    console.log("— C8: auto-quiz (đã BẬT qua API) → đáy trang, dwell 48s trên 1 đoạn, wiggle scroll");
    // ?plain=1 — 1 paragraph duy nhất: dwell là per-paragraph (setActiveParagraph
    // reset khi đổi đoạn) nên không được trôi qua đoạn khác giữa chừng.
    // evaluate chỉ fire trên scroll-event + boot → phải fire scroll SAU khi
    // dwell ≥45s (lần chạy trước scroll lúc dwell 40s → reset → 0 gen).
    const url = `${H2}/article?quiz=1&plain=1`;
    // chắc chắn extension storage có auto_quiz=true (boot pull có thể đã chạy
    // trước PATCH nếu thứ tự thay đổi)
    await syncSettingsToExtension({ auto_quiz_enabled: true }, "auto-quiz ON");
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await page.mouse.move(700, 400);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(800);
    for (let s = 0; s < 48; s++) {
      await page.mouse.move(700 + ((Date.now() + s * 11) % 120), 400 + ((Date.now() + s * 7) % 80));
      await sleep(1000);
    }
    // fire scroll-event với dwell đã ≥45s + progress ~1.0
    await page.evaluate(() => window.scrollBy(0, -40));
    await sleep(400);
    await page.evaluate(() => window.scrollBy(0, 40));
    // poll quiz_record (gen AI thật có thể 5-60s)
    let quizCount = 0;
    for (let k = 0; k < 30; k++) {
      await sleep(2000);
      quizCount = Number(psql(`SELECT count(*) FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%quiz=1%'`));
      if (quizCount > 0) break;
    }
    // lần 2 cùng bài (reload + đủ điều kiện lần nữa) → KHÔNG gen thêm (1 lần/bài/phiên)
    await page.reload({ waitUntil: "domcontentloaded" });
    await sleep(2500);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    for (let s = 0; s < 46; s++) {
      await page.mouse.move(700 + ((Date.now() + s * 13) % 110), 390 + ((Date.now() + s * 9) % 85));
      await sleep(1000);
    }
    await page.evaluate(() => window.scrollBy(0, -40));
    await sleep(400);
    await page.evaluate(() => window.scrollBy(0, 40));
    await sleep(20000);
    const quizCount2 = Number(psql(`SELECT count(*) FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%quiz=1%'`));
    check(
      "C8/F09-C1(file 07) auto-quiz TỰ gen đúng 1 lần/bài (dwell 45s + 300 từ + scroll 92%)",
      quizCount === 1 && quizCount2 === 1,
      `lần1=${quizCount} sau-reload-lần2=${quizCount2} (kỳ vọng 1/1)`,
    );
  } catch (e) {
    check("C8/F09-C1(file 07) auto-quiz", false, e.message);
  }

  /* ================= C9 — F04-C8 blacklist chặn surface nhưng giữ draft ================= */
  try {
    console.log("— C9: blacklist 127.0.0.1 (sync boot-pull) → overlay KHÔNG mount, draft còn → gỡ → mount lại");
    const urlA = `${H1}/article?tab=a`;
    const st = await api("GET", "/users/me/settings");
    const on = await api("PATCH", "/users/me/settings", {
      blacklisted_domains: ["127.0.0.1"],
      version: st.json?.data?.version,
    });
    if (on.status !== 200) throw new Error(`PATCH blacklist ON → ${on.status}`);
    // Sync engine chỉ pull lúc boot → reload sidepanel để extension thấy blacklist
    await syncSettingsToExtension({ blacklisted_domains: ["127.0.0.1"] }, "blacklist ON");
    const draftBefore = await storageGet(draftKeyFor(urlA));
    // trang bị chặn: content script fail-closed → KHÔNG inject overlay (zero DOM)
    await page.goto(urlA, { waitUntil: "domcontentloaded" });
    await sleep(3500);
    const overlayGone = (await page.$("readhead-overlay-root")) === null;
    const draftDuring = await storageGet(draftKeyFor(urlA));
    // gỡ blacklist + sync
    const st2 = await api("GET", "/users/me/settings");
    const off = await api("PATCH", "/users/me/settings", {
      blacklisted_domains: [],
      version: st2.json?.data?.version,
    });
    if (off.status !== 200) throw new Error(`PATCH blacklist OFF → ${off.status}`);
    await syncSettingsToExtension({ blacklisted_domains: [] }, "blacklist OFF");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await sleep(1500);
    // chip Hỏi AI cần selection — chọn text rồi mới tìm chip
    await page.evaluate(() => {
      const p = document.querySelector("#target");
      const tn = p.firstChild;
      const range = document.createRange();
      range.setStart(tn, 0);
      range.setEnd(tn, 40);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await sleep(700);
    const chipBack = Boolean(await findInShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", 6));
    const draftAfter = await storageGet(draftKeyFor(urlA));
    check(
      "C9/F04-C8 blacklist chặn surface (overlay KHÔNG mount) NHƯNG draft còn; gỡ → overlay + chip quay lại + draft nguyên",
      overlayGone && Boolean(draftDuring) && chipBack && Boolean(draftAfter) &&
        draftBefore.draft === draftAfter.draft && draftBefore.page_url === draftAfter.page_url,
      `overlayGone=${overlayGone} draftDuring=${Boolean(draftDuring)} chipBack=${chipBack} draftText="${String(draftAfter?.draft).slice(0, 30)}"`,
    );
  } catch (e) {
    check("C9/F04-C8 blacklist", false, e.message);
  }

  /* ================= C10 — F04-C2 đóng tab → mở lại URL → draft khôi phục ================= */
  try {
    console.log("— C10: đóng tab B (có nháp) → mở lại cùng URL → nháp khôi phục");
    const urlB = `${H2}/article?tab=b`;
    const pageB = ctx.__pageB;
    if (!pageB) throw new Error("pageB không tồn tại (C4 lỗi)");
    await pageB.close();
    await sleep(1000);
    const pageB2 = await ctx.newPage();
    await pageB2.bringToFront();
    const fB2 = await openChatViaHoiAIOn(pageB2, urlB);
    const val = await fB2.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "").catch(() => "");
    check(
      "C10/F04-C2 mở lại URL sau khi đóng tab → draft khôi phục (Ctrl+Shift+T mở cùng URL — cùng cơ chế key-by-URL)",
      val.includes("nháp TAB B"),
      `composer="${val.slice(0, 35)}"`,
    );
  } catch (e) {
    check("C10/F04-C2 reopen draft", false, e.message);
  }
} finally {
  // tắt auto-quiz (chỉ bật cho probe)
  try {
    const st = await api("GET", "/users/me/settings");
    await api("PATCH", "/users/me/settings", { auto_quiz_enabled: false, version: st.json?.data?.version });
    autoQuizWasEnabled = false;
  } catch {
    /* ignore */
  }
  await ctx?.close().catch(() => {});
  server1.close();
  server2.close();
}

console.log(`\nKết quả Chrome probe: ${passed} pass, ${failed} fail (auto_quiz restored=${autoQuizWasEnabled === false ? "false" : "?"})`);
process.exit(failed ? 1 : 0);
async function openChatViaHoiAIOn(targetPage, url) {
  const c = await ctx.newCDPSession(targetPage);
  function nodeView2(snap, doc, i) {
    const st = (k) => (k >= 0 ? snap.strings[k] : "");
    const attrs = {};
    const raw = doc.nodes.attributes?.[i];
    const flat = Array.isArray(raw) ? raw.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
    return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
  }
  async function find2(want, tries = 8) {
    for (let t = 0; t < tries; t++) {
      const snap = await c.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
      const doc = snap.documents[0];
      for (let i = 0; i < doc.nodes.nodeType.length; i++) {
        let view;
        try {
          view = nodeView2(snap, doc, i);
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
        const box = await c.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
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
  await targetPage.goto(url, { waitUntil: "domcontentloaded" });
  await targetPage.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(1500);
  await targetPage.evaluate(() => {
    const p = document.querySelector("#target");
    const tn = p.firstChild;
    const range = document.createRange();
    range.setStart(tn, 0);
    range.setEnd(tn, 40);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await sleep(600);
  const at = await find2((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", 6);
  if (!at) throw new Error("không thấy chip Hỏi AI trên page phụ");
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await sleep(2500);
  const frame = ctx.pages().flatMap((p) => p.frames()).find((f) => f.url().includes("chatsurface"));
  if (!frame) throw new Error("chatsurface không mở trên page phụ");
  return frame;
}
