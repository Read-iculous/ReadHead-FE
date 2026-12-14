/**
 * Probe BATCH-3 — fix bug cùng mẫu F11-C9 (fragment ≠ page identity) trên Chrome thật.
 * Stack thật: Playwright Chromium + dist-extension (build chứa fix) → BE :8000 → PostgreSQL.
 *
 * Local article server :18777 (trang có <article><p> — điều kiện đo dwell của readingHistoryProbe).
 *
 * T1 B4  reading-history: hash-nav (#s1/#s2) KHÔNG tách trang → DB chỉ 1 row, page_url không fragment
 * T2 B2  draft: stage qua "Hỏi AI" tại url#anchor → key storage = hash(url KHÔNG fragment)
 * T3 B1  conversation: stream tại url#anchor → conversations.page_url KHÔNG fragment; reload tại url
 *        (không fragment) → surface resume CÙNG conversation
 * T4 B3  (thụ động) mọi request /ai/proactive* quan sát được phải mang page_url không fragment
 *
 * Run: node scripts/probe-batch3-frag.mjs
 * Env: FB_EMAIL / FB_PASSWORD (tài khoản test có key gemini thật trong vault)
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
const HOST = "http://127.0.0.1:18777";
const BASE = `${HOST}/article`;
const HOST2 = "http://127.0.0.1:18778"; // T2/T3 — tách khỏi T1 để bucket reading-history không cộng dồn
const BASE2 = `${HOST2}/article`;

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

/** FNV-1a 32-bit — mirror draftRecoveryService.hashPageUrl. */
function fnv1a(url) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const PROSE = `<p>${"Đây là một đoạn văn dài dùng để đo thời gian đọc trong probe batch-3. ".repeat(12)}</p>`;
const HTML_ARTICLE = `<!doctype html><html lang="vi"><head><title>Probe B3 Article</title></head>
<body><article><h1>Bài viết probe</h1>${PROSE}<p id="target">Đoạn chọn để bấm Hỏi AI — nội dung đủ dài để kéo chọn được.</p></article></body></html>`;
const HTML_LEAVE = `<!doctype html><html><head><title>Leave</title></head><body>bye</body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(req.url.startsWith("/leave") ? HTML_LEAVE : HTML_ARTICLE);
});
await new Promise((r) => server.listen(18777, "127.0.0.1", r));
const server2 = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(HTML_ARTICLE);
});
await new Promise((r) => server2.listen(18778, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (login.status !== 200) throw new Error(`login ${EMAIL} → ${login.status}`);
const uid = psql(`SELECT id FROM users WHERE email='${EMAIL}'`);
console.log(`setup: ${EMAIL} (uid=${uid.slice(0, 8)}…)`);

// Dọn scope test (idempotent re-run): reading history + conversations của 2 host test
psql(`DELETE FROM reading_history WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%')`);
psql(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%'))`);
psql(`DELETE FROM conversations WHERE user_id='${uid}' AND (page_url LIKE '%18777%' OR page_url LIKE '%18778%')`);

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-b3-")), {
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

  await panel.evaluate(() =>
    chrome.storage.local.set({
      readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} },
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
    const at = await findInShadow(want);
    if (!at) throw new Error(`không tìm thấy trong shadow: ${label}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await sleep(400);
    return at;
  }

  // Quan sát thụ động T4: mọi request /ai/proactive* qua network stack của page
  const proactiveLog = [];
  page.on("request", (req) => {
    if (req.url().includes("/ai/proactive")) {
      proactiveLog.push(`${req.method()} ${req.url().split("/api/v1")[1]} body=${(req.postData() ?? "").slice(0, 120)}`);
    }
  });

  const chatFrame = () =>
    ctx.pages().flatMap((p) => p.frames()).find((f) => f.url().includes("chatsurface"));

  async function openChatViaHoiAI(anchor) {
    await page.goto(`${BASE2}${anchor}`, { waitUntil: "domcontentloaded" });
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
    const frame = chatFrame();
    if (!frame) throw new Error("bubble chatsurface không mở");
    return frame;
  }

  /* ================= T1 — B4 reading history: hash-nav không tách trang ================= */
  {
    console.log("— T1: dwell ~30s trên /article, hash-nav #s1 (t=12s) và #s2 (t=26s), rồi rời trang");
    await page.goto(`${BASE}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    await sleep(2000);
    const segments = [
      { until: 12_000, hash: "#section-1" },
      { until: 26_000, hash: "#section-2" },
    ];
    const t0 = Date.now();
    let seg = 0;
    while (Date.now() - t0 < 30_000) {
      // activity pump: giữ inactivity guard (45s) thoải mái
      await page.mouse.move(700 + (Date.now() % 100), 400 + (Date.now() % 80));
      if (seg < segments.length && Date.now() - t0 >= segments[seg].until) {
        await page.evaluate((h) => {
          location.hash = h;
        }, segments[seg].hash);
        seg++;
      }
      await sleep(600);
    }
    await page.goto(`${HOST}/leave`, { waitUntil: "domcontentloaded" });
    // Poll DB chờ POST reading-history (flush tick ≤1s + finalize + POST)
    let rows = [];
    for (let k = 0; k < 20; k++) {
      await sleep(1000);
      rows = psql(
        `SELECT page_url, reading_time_seconds FROM reading_history WHERE user_id='${uid}' AND page_url LIKE '%18777%' ORDER BY visited_at`,
      )
        .split("\n")
        .filter(Boolean);
      if (rows.length) break;
    }
    const urls = rows.map((r) => r.split("|")[0]);
    const secs = rows.map((r) => Number(r.split("|")[1]));
    check(
      "T1/B4 reading-history: hash-nav không tạo row trùng, page_url không fragment",
      rows.length === 1 && urls[0] === BASE && secs[0] >= 10,
      `rows=${rows.length} urls=${JSON.stringify(urls)} seconds=${JSON.stringify(secs)} (kỳ vọng: 1 row ${BASE} ≥10s)`,
    );
  }

  /* ================= T2 — B2 draft: key theo identity (không fragment) ================= */
  {
    // Dọn draft cũ của host (idempotent)
    await panel.evaluate(() =>
      chrome.storage.local.get(null, (all) => {
        const stale = Object.keys(all).filter(
          (k) => k.startsWith("readhead_draft.") && String(all[k]?.page_url ?? "").includes("1877"),
        );
        if (stale.length) chrome.storage.local.remove(stale);
      }),
    );
    await sleep(600);
    await openChatViaHoiAI("#draft-anchor"); // host2/article#draft-anchor
    const frame = chatFrame();
    await frame?.waitForSelector('textarea[aria-label="Nhập câu hỏi"]', { timeout: 15000 }).catch(() => {});
    await sleep(1500); // debounce 300ms + store persist
    const drafts = await panel.evaluate(
      () =>
        new Promise((resolve) => {
          chrome.storage.local.get(null, (all) => {
            resolve(
              Object.entries(all)
                .filter(([k]) => k.startsWith("readhead_draft."))
                .map(([k, v]) => ({ key: k, ...v })),
            );
          });
        }),
    );
    const mine = drafts.filter((d) => String(d.page_url ?? "").includes("1877"));
    const baseKey = `readhead_draft.${fnv1a(BASE2)}`;
    const okKey = mine.some((d) => d.key === baseKey && d.page_url === BASE2);
    const composerText = await chatFrame()
      ?.evaluate(() => document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value ?? "")
      .catch(() => "");
    // FE-33: "Hỏi AI" stage VĂN BẢN ĐANG CHỌN làm draft — composer chứa đoạn chọn,
    // record.page_url = base URL (không fragment) và key = FNV(base).
    check(
      "T2/B2 draft tại url#anchor → storage key = hash(url không fragment), composer khôi phục",
      okKey && (composerText ?? "").includes("Đoạn chọn để bấm Hỏi AI"),
      `keys=${JSON.stringify(mine.map((d) => `${d.key}→${d.page_url}`))} composer="${String(composerText).slice(0, 40)}"`,
    );
  }

  /* ================= T3 — B1 conversation page_url + resume ================= */
  let convId = "";
  {
    const frame = chatFrame();
    if (!frame) throw new Error("chatsurface đã đóng trước T3");
    const fetchLog = [];
    frame.on("response", (res) => {
      if (res.url().includes("/api/v1/")) fetchLog.push(`${res.status()} ${res.url().split("/api/v1")[1]}`);
    });
    await frame.evaluate(() => {
      window.__fetchLog = [];
      const orig = window.fetch.bind(window);
      window.fetch = (...args) => {
        const url = typeof args[0] === "string" ? args[0] : (args[0]?.url ?? "");
        return orig(...args).then((res) => {
          window.__fetchLog.push(`[${res.status}] ${String(url).slice(-80)}`);
          return res;
        });
      };
    });
    await frame.fill(
      'textarea[aria-label="Nhập câu hỏi"]',
      "Trả lời ngắn gọn một câu: trang này đang test fragment identity.",
    );
    // Coordinator có thể chưa active — retry Enter như batch-2 (draft consume an toàn)
    let sent = false;
    for (let i = 0; i < 10 && !sent; i++) {
      await frame.press('textarea[aria-label="Nhập câu hỏi"]', "Enter");
      for (let k = 0; k < 3; k++) {
        await sleep(1000);
        const n = Number(
          psql(`SELECT count(*) FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%1877%'`),
        );
        if (n > 0) {
          sent = true;
          break;
        }
      }
      if (!sent && i === 4) {
        const diag = await frame.evaluate(() => ({
          draft: document.querySelector('textarea[aria-label="Nhập câu hỏi"]')?.value?.slice(0, 50) ?? "",
          fetches: (window.__fetchLog ?? []).slice(-4),
        }));
        console.log(`  [diag] draft="${diag.draft}" fetches=${JSON.stringify(diag.fetches)}`);
      }
    }
    check("T3-pre: stream tạo conversation từ chat tại url#anchor", sent);
    await sleep(12000); // cho stream chạy xong (partial persist)
    convId = psql(
      `SELECT id FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%1877%' ORDER BY created_at DESC LIMIT 1`,
    );
    const convUrl = psql(`SELECT page_url FROM conversations WHERE id='${convId}'`);
    check(
      "T3a/B1 conversations.page_url KHÔNG fragment (stream payload đã normalize)",
      Boolean(convId) && convUrl === BASE2,
      `conv=${convId.slice(0, 8)}… page_url="${convUrl}" (kỳ vọng "${BASE2}")`,
    );

    // T3b: reload tại URL KHÔNG fragment → surface resume CÙNG conversation.
    // Listener page-level (bắt mọi frame) gắn TRƯỚC reload → không lỡ request.
    const convLog = [];
    page.on("response", (res) => {
      if (res.url().includes("/api/v1/conversations/")) {
        convLog.push(`${res.status()} ${res.url().split("/api/v1")[1]}`);
      }
    });
    await page.goto(`${BASE2}`, { waitUntil: "domcontentloaded" });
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
    await sleep(500);
    await page.bringToFront();
    await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", "chip Hỏi AI (T3b)");
    await sleep(4000);
    const bindOrMessages = convLog.find(
      (f) => f.includes(`/conversations/${convId}/bind`) || f.includes(`/conversations/${convId}/messages`),
    );
    check(
      "T3b/B1 reload tại url (không fragment) → resume CÙNG conversation",
      Boolean(bindOrMessages),
      `convLog=${JSON.stringify(convLog.slice(-5))}`,
    );
  }

  /* ================= T4 — B3 proactive (thụ động) ================= */
  if (proactiveLog.length) {
    const withFrag = proactiveLog.filter((l) => /page_url[^,]*#/.test(l));
    check(
      "T4/B3 proactive request (nếu fire) mang page_url không fragment",
      withFrag.length === 0,
      proactiveLog.slice(-3).join(" | ").slice(0, 200),
    );
  } else {
    console.log("ℹ️ T4/B3: không có request /ai/proactive trong cửa sổ test (hint chưa fire) — covered bởi unit test pageIdentity + code path");
  }
} finally {
  await ctx?.close().catch(() => {});
  server.close();
  server2.close();
}

console.log(`\nKết quả: ${passed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
