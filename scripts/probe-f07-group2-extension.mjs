/**
 * File 07 · Group 2 — extension surfaces trên REAL stack (real Chromium headed,
 * real BE :8000 JWT + :8001 X-User-ID dev mode, real PostgreSQL, real Gemini).
 *
 * Phủ: F04-C2/C6 (NO_ACTIVE_API_KEY + deep-link vault), F05-C1..C4 (presentation
 * mode), F07-C1..C3 (dwell/proactive), F09-C3..C9 (re-render ADR-20), F12-C1/C2/
 * C6/C8 (blacklist), F08-C1/C4/C5 (gaze consent — phần portal tồn tại).
 *
 * Zero-mock network: mọi thứ đi qua BE thật; CDP chỉ dùng để bấm vào closed
 * shadow root (không có cách khác theo spec). Chạy:
 *   $env:RH_GEMINI_TEST_KEY="<key>"; node scripts/probe-f07-group2-extension.mjs
 */
import { chromium } from "playwright";
import http from "node:http";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEY = process.env.RH_GEMINI_TEST_KEY ?? "";
const MODEL = process.env.RH_GEMINI_TEST_MODEL || "gemini-3.1-flash-lite-preview";
const BE2 = "http://localhost:8001"; // X-User-ID dev mode (extension path)
const PORTAL = "http://localhost:5174";
const PORT = 8901;
const REPO = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const DIST = path.join(REPO, "dist-extension");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}

/* ---------- BE2 helpers (X-User-ID) ---------- */
const UID_HEADERS = () => ({ "Content-Type": "application/json", "X-User-ID": UID });
async function be2(method, path, body) {
  const res = await fetch(`${BE2}/api/v1${path}`, {
    method,
    headers: UID_HEADERS(),
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
async function beSettings() {
  const res = await be2("GET", "/users/me/settings");
  if (res.status !== 200) throw new Error(`GET settings → ${res.status}`);
  return (await res.json()).data;
}
/** Đợi tới khi chrome.storage.local.readhead_settings phản ánh đúng `fields`. */
async function waitStorageMatch(fields, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await panel.evaluate((want) => new Promise((resolve) => {
      void chrome.storage.local.get("readhead_settings", (i) => {
        const st = i.readhead_settings ?? {};
        resolve(Object.entries(want).every(([k, v]) => JSON.stringify(st[k]) === JSON.stringify(v)));
      });
    }), fields).catch(() => false);
    if (ok || Date.now() > deadline) return ok;
    await sleep(400);
  }
}

async function patchSettings(fields, opts = {}) {
  const propagate = opts.propagate === true;
  const s = await beSettings();
  const res = await be2("PATCH", "/users/me/settings", { version: s.version, ...fields });
  if (res.status !== 200) throw new Error(`PATCH settings ${JSON.stringify(fields)} → ${res.status} ${JSON.stringify(await res.json()).slice(0, 120)}`);
  const data = (await res.json()).data;
  if (propagate) {
    // Round2 recipe: focus the article tab BEFORE reloading the panel — the
    // panel binds its reading tab at boot via chrome.tabs.query(active).
    // Sau đó bringToFront(article) lần nữa để onActivated re-bind qua SW.
    await article.bringToFront();
    await panel.reload();
    await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
    await article.bringToFront();
    await sleep(1500);
    const ok = await waitStorageMatch(fields);
    if (!ok) console.warn("[warn] storage propagation timeout cho", Object.keys(fields).join(","));
  }
  return data;
}

/* ---------- article server (:8901) ---------- */
const P1 = "Đọc sâu là quá trình đọc chú trọng hiểu và ghi nhớ nội dung thay vì chỉ lướt qua chữ. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang, và bàn tay tạo ra một bản đồ không gian của bài viết trong trí nhớ. Kỹ thuật bionic reading làm đậm các ký tự đầu của từ để hướng dẫn mắt di chuyển nhanh hơn, trong khi phông chữ OpenDyslexic giúp người đọc khó chữ tách biệt từng dòng nhìn rõ ràng hơn.";
const P2 = "Khoảng cách giữa đọc lướt và đọc sâu chính là khoảng cách giữa ghi nhớ ngắn hạn và tri thức lâu dài. Khi người đọc dừng lại, đọc lại một đoạn, hoặc tự đặt câu hỏi về nội dung, não bộ đang mã hóa thông tin vào trí nhớ dài hạn. Trợ lý đọc thông minh chỉ nên xuất hiện khi người đọc chậm lại, đọc lại một đoạn, hoặc chủ động yêu cầu giúp đỡ — không bao giờ làm gián đoạn dòng chảy tập trung của việc đọc.";
const RTL_TEXT = "القراءة العميقة هي عملية قراءة تركز على الفهم والحفظ بدلاً من التصفح السريع للكلمات. تشير الدراسات إلى أن القراءة على الورق تساعد على الفهم أفضل من القراءة على الشاشة لأن العين تحتاج إلى التنقل الفعلي بين الصفحات.";

const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Đọc sâu và trí nhớ</title></head>
<body><article><h1>Đọc sâu và trí nhớ</h1><p id="p1">${P1}</p><p id="p2">${P2}</p></article></body></html>`;
const MEDIA_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Media page</title></head>
<body><article><h1>Ảnh, code, iframe</h1>
<p id="mp">Đoạn văn này đủ dài để được bionic bọc từng từ khi re-render bật. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang. Bionic reading làm đậm các ký tự đầu của từ để hướng dẫn mắt di chuyển nhanh hơn khi đọc.</p>
<pre><code id="codeblock">const keep_native = true; // code phải giữ nguyên</code></pre>
<img id="pic" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="dot">
<iframe id="frame" srcdoc="<p>native iframe</p>" title="frame"></iframe>
</article></body></html>`;
const RTL_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>RTL</title></head>
<body><article dir="rtl" lang="ar"><h1>القراءة العميقة</h1><p id="rp">${RTL_TEXT}</p></article></body></html>`;
const SPA_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>SPA</title></head>
<body><article><h1>SPA page</h1><p id="sp">${P1}</p></article>
<button id="swap" onclick="swap()">swap</button>
<script>var spaSwapCount=0;function swap(){spaSwapCount++;document.querySelector('#sp').textContent='Nội dung React vừa render lại lần '+spaSwapCount+'. Khi người đọc dừng lại, đọc lại một đoạn, hoặc tự đặt câu hỏi về nội dung, não bộ đang mã hóa thông tin vào trí nhớ dài hạn. Trợ lý đọc thông minh chỉ nên xuất hiện khi người đọc chậm lại, đọc lại một đoạn.';}</script>
</body></html>`;

const server = http.createServer((_req, res) => {
  const p = new URL(_req.url ?? "/", "http://x").pathname;
  const page = p === "/media" ? MEDIA_PAGE : p === "/rtl" ? RTL_PAGE : p === "/spa" ? SPA_PAGE : ARTICLE;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(page);
});
await new Promise((r) => server.listen(PORT, r));

/* ---------- CDP closed-shadow helpers (round2 pattern) ---------- */
let cdp = null;
async function docRoot(session) {
  return (await session.send("DOM.getDocument", { pierce: true, depth: -1 })).root;
}
function findNodes(root, pred) {
  const out = [];
  const walk = (n) => {
    if (pred(n)) out.push(n);
    for (const c of n.children ?? []) walk(c);
    for (const c of n.shadowRoots ?? []) walk(c);
    if (n.contentDocument) walk(n.contentDocument);
  };
  walk(root);
  return out;
}
function attrOf(n, name) {
  const a = n.attributes ?? [];
  const i = a.indexOf(name);
  return i >= 0 ? a[i + 1] : null;
}
async function pierceClick(page, session, attrName, attrValue) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const root = await docRoot(session);
      const hit = findNodes(root, (n) => n.nodeName === "BUTTON" && attrOf(n, attrName) === attrValue)[0];
      if (!hit) throw new Error(`${attrName}=${attrValue} not found`);
      await session.send("DOM.scrollIntoViewIfNeeded", { nodeId: hit.nodeId }).catch(() => undefined);
      const { model } = await session.send("DOM.getBoxModel", { nodeId: hit.nodeId });
      const q = model.content;
      await page.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
      return;
    } catch {
      await page.waitForTimeout(500);
    }
  }
  throw new Error(`pierceClick failed: ${attrName}=${attrValue}`);
}
/**
 * Visible focusable elements inside the overlay host (closed shadow pierced
 * via CDP). Subtrees whose element carries inline `display:none` are SKIPPED:
 * the FE-13 quiz prompt chip is mounted hidden at boot (its evaluate() is
 * gated by extensionActive(), so it can never SHOW on a blocked domain) —
 * invisible inert scaffolding must not count as a live surface.
 */
async function overlayVisibleFocusable(session) {
  const root = await docRoot(session);
  const hosts = findNodes(root, (n) => n.nodeName === "READHEAD-OVERLAY-ROOT");
  if (hosts.length === 0) return [];
  const out = [];
  const walk = (n, hidden) => {
    const attrs = n.attributes ?? [];
    const isHidden = hidden || attrs.some((a) => a.replace(/\s/g, "").includes("display:none"));
    if (!isHidden && ["BUTTON", "IFRAME", "TEXTAREA", "INPUT"].includes(n.nodeName)) out.push(n.nodeName);
    for (const c of n.children ?? []) walk(c, isHidden);
    for (const sr of n.shadowRoots ?? []) walk(sr, isHidden);
    if (n.contentDocument) walk(n.contentDocument, isHidden);
  };
  for (const host of hosts) {
    for (const c of host.children ?? []) walk(c, false);
    for (const sr of host.shadowRoots ?? []) walk(sr, false);
  }
  return out;
}

async function overlayHtml(session) {
  const root = await docRoot(session);
  const hosts = findNodes(root, (n) => n.nodeName === "READHEAD-OVERLAY-ROOT");
  if (hosts.length === 0) return "";
  const parts = [];
  const walk = (n, inStyle) => {
    if (n.nodeName === "#text" && n.nodeValue && !inStyle) parts.push(n.nodeValue);
    else if (n.nodeName && !n.nodeName.startsWith("#")) {
      const isStyle = n.nodeName === "STYLE";
      const attrs = (n.attributes ?? []).filter((a) => !isStyle || a.length < 60).join(" ");
      parts.push(`<${n.nodeName} ${attrs}>`);
      for (const c of n.children ?? []) walk(c, inStyle || isStyle);
      for (const c of n.shadowRoots ?? []) walk(c, inStyle || isStyle);
      if (n.contentDocument) walk(n.contentDocument, inStyle || isStyle);
      return;
    }
    for (const c of n.children ?? []) walk(c, inStyle);
    for (const c of n.shadowRoots ?? []) walk(c, inStyle);
    if (n.contentDocument) walk(n.contentDocument, inStyle);
  };
  for (const host of hosts) {
    for (const c of host.children ?? []) walk(c, false);
    for (const c of host.shadowRoots ?? []) walk(c, false);
  }
  return parts.join("\n");
}
async function expectOverlay(session, pattern, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const html = await overlayHtml(session);
    if (pattern.test(html)) return html;
    if (Date.now() > deadline) throw new Error(`overlay did not match ${pattern}; last: ${html.slice(0, 300)}`);
    await sleep(500);
  }
}
async function selectParagraph(page, selector) {
  const box = (await page.locator(selector).boundingBox());
  await page.mouse.move(box.x + 5, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 30, box.y + box.height - 5, { steps: 12 });
  await page.mouse.up();
  await sleep(1000);
}

/** Ghi/xóa readhead_accessibility QUA PANEL (main world của trang web không có chrome.*). */
async function setA11y(profile) {
  await panel.evaluate((p) => new Promise((resolve) => {
    if (p === null) void chrome.storage.local.remove("readhead_accessibility", () => resolve());
    else void chrome.storage.local.set({ readhead_accessibility: p }, () => resolve());
  }), profile);
}

/* ---------- boot: profile (chưa có key!) + extension ---------- */
const reg = await fetch(`${BE2}/api/v1/profiles`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ full_name: "F07 Group2 Probe", profile_id: crypto.randomUUID() }),
});
if (reg.status !== 201) throw new Error(`profile create → ${reg.status}`);
const UID = (await reg.json()).data.id;
console.log(`[setup] profile user ${UID} (chưa có key — cho F04-C2)`);

const ctxA = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g2-a-")), {
  channel: "chromium",
  headless: false,
  slowMo: 10,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
let [sw] = ctxA.serviceWorkers();
if (!sw) sw = await ctxA.waitForEvent("serviceworker", { timeout: 15000 });
const EXT_ID = new URL(sw.url()).host;

async function injectIdentity(ctx) {
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${EXT_ID}/src/extension/popup/index.html`);
  await page.evaluate(([uid]) => {
    return new Promise((resolve) => {
      void chrome.storage.local.set(
        { readhead_auth: { userId: uid, apiOrigin: "http://localhost:8001" } },
        () => resolve(),
      );
    });
  }, [UID]);
  await page.close();
}
await injectIdentity(ctxA);

const panel = await ctxA.newPage();
const panelErrors = [];
panel.on("pageerror", (e) => panelErrors.push(String(e)));
await panel.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
console.log("[setup] panel A boot OK (identity fast-path, không wizard)");

const article = await ctxA.newPage();
const articleErrors = [];
article.on("pageerror", (e) => articleErrors.push(String(e)));
// Context-level capture: content-script fetches luôn hiện ở context; giữ cả
// page-level làm dự phòng (mảng dùng chung, timestamp dedupe không cần).
const proactivePosts = [];
ctxA.on("request", (req) => {
  if (req.url().includes("/ai/proactive-suggest")) proactivePosts.push(Date.now());
});
// /ai/stream responses (admission tracking cho F12-C6)
const streamResponses = [];
ctxA.on("response", (res) => {
  if (res.url().includes("/ai/stream")) streamResponses.push({ t: Date.now(), status: res.status() });
});
await article.goto(`http://localhost:${PORT}/`);
await article.bringToFront();
await panel.reload();
await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
await article.bringToFront();
await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
cdp = await ctxA.newCDPSession(article);
console.log("[setup] article tab bound + overlay attached");

async function panelSend(prompt) {
  const before = await panel.locator("[data-rh-message]").count();
  await panel.fill("[data-rh-composer-input]", prompt);
  await panel.click("[data-rh-composer-send]");
  return before;
}
async function waitAssistantDone(before, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const msgs = panel.locator("[data-rh-message]");
    const count = await msgs.count();
    if (count > before) {
      const last = msgs.nth(count - 1);
      const text = (await last.textContent().catch(() => "")) ?? "";
      if (text.trim().length > 20) return { count, text };
    }
    if (Date.now() > deadline) return { count: await panel.locator("[data-rh-message]").count(), text: "" };
    await sleep(700);
  }
}
async function waitNoKeyBanner(timeoutMs = 20000) {
  try {
    await panel.getByText("Chưa có API key đang bật").first().waitFor({ timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}

/* ================= F04-C2: stream không key → banner + deep-link vault ================= */
{
  await patchSettings({ default_provider: "gemini", default_model: MODEL });
  const before = await panelSend("Trả lời một từ: pong");
  const banner = await waitNoKeyBanner();
  const portalTabPromise = ctxA.waitForEvent("page", { timeout: 10000 }).catch(() => null);
  let deepLinked = false;
  let dbgUrl = "(no tab opened)";
  if (banner) {
    try {
      const btn = panel.getByRole("button", { name: "Mở Cài đặt (vault)" }).first();
      await btn.click({ timeout: 4000 }).catch(async () => {
        await btn.click({ force: true, timeout: 4000 });
      });
      const tab = await portalTabPromise;
      if (tab) {
        await tab.waitForLoadState("domcontentloaded", { timeout: 10000 }).catch(() => null);
        dbgUrl = await tab.url();
        // RequireAuth guard: anon → /login?redirect=%2Fsettings... (giữ nguyên
        // đích) — deep-link vẫn "đúng trang vault"; session portal có sẵn thì
        // tới thẳng /settings.
        deepLinked = dbgUrl.startsWith(`${PORTAL}/`)
          && (dbgUrl.includes("/settings") || decodeURIComponent(dbgUrl).includes("/settings"));
        await tab.close().catch(() => null);
      }
    } catch (e) {
      dbgUrl = `click error: ${String(e).slice(0, 120)}`;
    }
  }
  check("F04-C2 stream không key active → banner 'chưa có key' + deep-link mở đúng /settings vault", banner && deepLinked, `banner=${banner}, deepLink=${deepLinked}, tab=${dbgUrl}`);
}

/* ================= seed key Gemini THẬT + default provider ================= */
{
  const seed = await be2("POST", "/api-keys", { provider: "gemini", api_key: KEY, model: MODEL });
  const ok = [200, 201, 409].includes(seed.status);
  await patchSettings({ default_provider: "gemini", default_model: MODEL });
  check("setup: seed key Gemini thật qua :8001 (validate Google thật) + default provider/model", ok, `status=${seed.status}`);
  if (!ok) throw new Error("seed key thất bại — dừng probe");
}

/* ================= F07-C1: dwell sensitivity high → hint ~15s ================= */
{
  await patchSettings({
    dwell_tracking_enabled: true,
    proactive_assistance_enabled: true,
    proactive_sensitivity: "high",
    privacy_mode_enabled: false,
  }, { propagate: true });
  await article.bringToFront();
  await article.reload();
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  cdp = await ctxA.newCDPSession(article);
  proactivePosts.length = 0;
  await selectParagraph(article, "#p1"); // hoạt động chuột reset inactivity
  const start = Date.now();
  const deadline = start + 40000;
  while (proactivePosts.length === 0 && Date.now() < deadline) await sleep(500);
  const elapsed = proactivePosts.length ? Math.round((proactivePosts[0] - start) / 1000) : -1;
  check("F07-C1 sensitivity high → proactive hint bắn ~15s (không phải 45s mặc định)", proactivePosts.length > 0 && elapsed <= 30, `posts=${proactivePosts.length}, elapsed=${elapsed}s`);
}

/* ================= F07-C2 + C3: dwell OFF → hết hint; proactive lưu độc lập ================= */
{
  await patchSettings({ dwell_tracking_enabled: false }, { propagate: true });
  await article.bringToFront();
  proactivePosts.length = 0;
  await selectParagraph(article, "#p1");
  await sleep(22000); // vượt ngưỡng high 15s nếu gate chưa tắt
  const s = await beSettings();
  check("F07-C2 tắt dwell → sync sang extension → không còn hint bắn (22s quan sát)", proactivePosts.length === 0, `posts=${proactivePosts.length}`);
  check("F07-C3 (owner chốt) dwell OFF + proactive ON lưu ĐỘC LẬP; không chip vì chip phụ thuộc dwell", s.dwell_tracking_enabled === false && s.proactive_assistance_enabled === true && proactivePosts.length === 0, `dwell=${s.dwell_tracking_enabled}, proactive=${s.proactive_assistance_enabled}`);
}

/* ================= F09-C3/C4: re-render áp đúng font + tắt phục hồi tức thì ================= */
{
  await setA11y({ dyslexia_font: true, font_size_delta: 2, line_spacing: 2, bionic_reading: true, high_contrast: false });
  await article.waitForFunction(() => document.documentElement.getAttribute("data-rh-a11y") === "1", { timeout: 10000 }).catch(() => null);
  const a11y = await article.evaluate(() => document.documentElement.getAttribute("data-rh-a11y"));
  const styleInjected = await article.evaluate(() => !!document.getElementById("readhead-accessibility-style"));
  const spans = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  const textBefore = await article.evaluate(() => document.querySelector("#p1").textContent);
  check("F09-C3 bật re-render → html[data-rh-a11y] + style inject + bionic spans, text không đổi", a11y === "1" && styleInjected && spans > 0 && textBefore.length > 100, `a11y=${a11y}, style=${styleInjected}, spans=${spans}`);
  // tắt → phục hồi
  const t0 = Date.now();
  await setA11y(null);
  await article.waitForFunction(() => document.documentElement.getAttribute("data-rh-a11y") !== "1", { timeout: 5000 }).catch(() => null);
  const restoreMs = Date.now() - t0;
  const spansAfter = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  const textAfter = await article.evaluate(() => document.querySelector("#p1").textContent);
  check("F09-C4 tắt re-render → phục hồi tức thì (≤1.2s), DOM sạch, text nguyên vẹn", restoreMs <= 1200 && spansAfter === 0 && textAfter === textBefore, `restore=${restoreMs}ms, spans=${spansAfter}, textSame=${textAfter === textBefore}`);
  // bật lại → không đè 2 lớp
  await setA11y({ dyslexia_font: true, font_size_delta: 2, line_spacing: 2, bionic_reading: true, high_contrast: false });
  await article.waitForFunction(() => document.querySelectorAll("span[data-rh-bionic-rest]").length > 0, { timeout: 10000 }).catch(() => null);
  const nested = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest] span[data-rh-bionic-rest]").length);
  const spansAgain = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  check("F09-C3 (tiếp) bật/tắt lại → không đè 2 lớp bionic (không span lồng span)", nested === 0 && spansAgain > 0, `nested=${nested}, spans=${spansAgain}`);
  // đổi DPR → overlay "tự vẽ lại nét": bionic là DOM spans nên luôn nét; assert
  // spans còn nguyên + text không đổi + không page error sau khi override DPR=2.
  const cdpDpr = await ctxA.newCDPSession(article);
  const pageErrBefore = panelErrors.length;
  await cdpDpr.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 2, mobile: false });
  await sleep(1500);
  const spansDpr = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  const textDpr = await article.evaluate(() => document.querySelector("#p1").textContent);
  const dprApplied = await article.evaluate(() => window.devicePixelRatio);
  await cdpDpr.send("Emulation.clearDeviceMetricsOverride");
  await sleep(500);
  const noNewErr = panelErrors.length === pageErrBefore;
  check("F09-C3 (tiếp) đổi DPR → overlay tự vẽ lại nét (spans nguyên vẹn, text không đổi, 0 lỗi mới)", dprApplied === 2 && spansDpr > 0 && textDpr === textBefore && noNewErr, `dpr=${dprApplied}, spans=${spansDpr}, textSame=${textDpr === textBefore}, noNewErr=${noNewErr}`);
  await setA11y(null);
  await sleep(800);
}

/* ================= F09-C7: ảnh/code/iframe giữ nguyên native ================= */
{
  await article.goto(`http://localhost:${PORT}/media`);
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await setA11y({ dyslexia_font: true, font_size_delta: 2, line_spacing: 2, bionic_reading: true, high_contrast: false });
  await article.waitForFunction(() => document.querySelectorAll("span[data-rh-bionic-rest]").length > 0, { timeout: 10000 }).catch(() => null);
  const codeSpans = await article.evaluate(() => document.querySelectorAll("pre code span[data-rh-bionic-rest], pre span[data-rh-bionic-rest]").length);
  const codeText = await article.evaluate(() => document.getElementById("codeblock").textContent);
  const imgOk = await article.evaluate(() => document.getElementById("pic").complete);
  const iframeOk = await article.evaluate(() => !!document.getElementById("frame"));
  check("F09-C7 overlay trên trang ảnh/code/iframe → code KHÔNG bionic, img+iframe giữ nguyên", codeSpans === 0 && codeText.includes("keep_native") && imgOk && iframeOk, `codeSpans=${codeSpans}, img=${imgOk}, iframe=${iframeOk}`);
  await setA11y(null);
  await sleep(600);
}

/* ================= F09-C8: trang RTL tiếng Ả Rập — không trôi layout ================= */
{
  await article.goto(`http://localhost:${PORT}/rtl`);
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await setA11y({ dyslexia_font: false, font_size_delta: 2, line_spacing: 2, bionic_reading: true, high_contrast: false });
  await article.waitForFunction(() => document.querySelectorAll("span[data-rh-bionic-rest]").length > 0, { timeout: 10000 }).catch(() => null);
  const dir = await article.evaluate(() => document.querySelector("article").getAttribute("dir"));
  const overflow = await article.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const spans = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  check("F09-C8 overlay trang RTL → dir=rtl giữ nguyên, spans áp dụng, không tràn ngang", dir === "rtl" && spans > 0 && overflow <= 2, `dir=${dir}, spans=${spans}, overflowPx=${overflow}`);
  await setA11y(null);
  await sleep(600);
}

/* ================= F09-C9: SPA re-render — không crash, tắt sạch ================= */
{
  await article.goto(`http://localhost:${PORT}/spa`);
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await setA11y({ dyslexia_font: true, font_size_delta: 2, line_spacing: 1, bionic_reading: true, high_contrast: false });
  await article.waitForFunction(() => document.querySelectorAll("span[data-rh-bionic-rest]").length > 0, { timeout: 10000 }).catch(() => null);
  await article.click("#swap");
  await sleep(2000); // host swap + (nếu có) re-apply
  await article.click("#swap");
  await sleep(1500);
  const errCount = articleErrors.length;
  // tắt toggle → trang phải sạch hoàn toàn
  await setA11y(null);
  await article.waitForFunction(() => document.documentElement.getAttribute("data-rh-a11y") !== "1", { timeout: 5000 }).catch(() => null);
  const spansLeft = await article.evaluate(() => document.querySelectorAll("span[data-rh-bionic-rest]").length);
  const textOk = (await article.textContent("#sp")).includes("lần 2");
  check("F09-C9 overlay trên SPA + host re-render → không crash; tắt toggle → sạch hoàn toàn", errCount === 0 && spansLeft === 0 && textOk, `pageErrors=${errCount}, spansLeft=${spansLeft}, textOk=${textOk}`);
  await article.goto(`http://localhost:${PORT}/`);
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  cdp = await ctxA.newCDPSession(article);
}

/* ================= F09-C5/C6: biên accessibility profile (BE2) ================= */
{
  async function tryPatch(fields) {
    const s = await beSettings();
    const res = await be2("PATCH", "/users/me/settings", { version: s.version, ...fields });
    return res.status;
  }
  const lo = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: -8, line_spacing: 1, bionic_reading: true, high_contrast: false } });
  const hi = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: 24, line_spacing: 3, bionic_reading: true, high_contrast: false } });
  const over = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: 25, line_spacing: 3, bionic_reading: true, high_contrast: false } });
  const under = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: -9, line_spacing: 1, bionic_reading: true, high_contrast: false } });
  const sp0 = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: 0, line_spacing: 0, bionic_reading: true, high_contrast: false } });
  const sp4 = await tryPatch({ accessibility_profile: { dyslexia_font: true, font_size_delta: 0, line_spacing: 4, bionic_reading: true, high_contrast: false } });
  const okBounds = lo === 200 && hi === 200;
  const rejected = [over, under, sp0, sp4].every((c) => c === 422 || c === 400);
  check("F09-C5/C6 biên font_size_delta -8/+24 + line_spacing 1/3 nhận; -9/+25/0/4 chặn (422)", okBounds && rejected, `lo=${lo}, hi=${hi}, +25=${over}, -9=${under}, sp0=${sp0}, sp4=${sp4}`);
  await patchSettings({ accessibility_profile: { dyslexia_font: false, font_size_delta: 0, line_spacing: 1, bionic_reading: false, high_contrast: false } });
}

/* ================= F05-C1: presentation_mode bubble vs side_panel ================= */
{
  await patchSettings({ presentation_mode: "bubble" }, { propagate: true });
  await article.bringToFront();
  await sleep(1500);
  await selectParagraph(article, "#p1");
  await pierceClick(article, cdp, "aria-label", "Hỏi AI");
  let iframeSeen = false;
  try {
    await expectOverlay(cdp, /IFRAME/, 8000);
    iframeSeen = true;
  } catch { /* not seen */ }
  check("F05-C1 presentation_mode=bubble → 'Hỏi AI' mở bubble in-page (iframe trong overlay)", iframeSeen, `iframe=${iframeSeen}`);
  // đóng bubble để không ảnh hưởng các case sau
  await pierceClick(article, cdp, "aria-label", "Thu gọn").catch(async () => {
    // fallback: find collapse button by data-rh-chat-collapse
    const root = await docRoot(cdp);
    const btn = findNodes(root, (n) => n.nodeName === "BUTTON" && attrOf(n, "data-rh-chat-collapse") !== null)[0];
    if (btn) {
      const { model } = await cdp.send("DOM.getBoxModel", { nodeId: btn.nodeId });
      const q = model.content;
      await article.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
    }
  });
  await sleep(800);

  await patchSettings({ presentation_mode: "side_panel" }, { propagate: true });
  await article.bringToFront();
  await sleep(1500);
  await selectParagraph(article, "#p2");
  await pierceClick(article, cdp, "aria-label", "Hỏi AI").catch(() => undefined);
  await sleep(3000);
  const html = await overlayHtml(cdp);
  check("F05-C1 (tiếp) presentation_mode=side_panel → KHÔNG mở iframe in-page (panel mở rộng riêng)", !/IFRAME/.test(html), `iframeInOverlay=${/IFRAME/.test(html)}`);
  await patchSettings({ presentation_mode: "bubble" }, { propagate: true });
}

/* ================= F05-C2: enum sai → 422, không lưu ================= */
{
  const s = await beSettings();
  const res = await be2("PATCH", "/users/me/settings", { version: s.version, presentation_mode: "floating_window" });
  const after = await beSettings();
  check("F05-C2 presentation_mode enum sai → 422 chặn, giá trị không đổi", res.status === 422 && after.presentation_mode === "bubble", `status=${res.status}, value=${after.presentation_mode}`);
}

/* ================= F05-C4: đổi mode GIỮA lúc stream → stream giữ nguyên ================= */
{
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await article.bringToFront(); // re-fire onActivated → panel re-bind article context
  await sleep(1500);
  await waitStorageMatch({ presentation_mode: "bubble", default_provider: "gemini" });
  const rowsBefore = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.sender_role='assistant' AND length(m.content) > 0`) || 0);
  const before = await panelSend("Trả lời đúng một từ: kiên trì");
  await sleep(900); // stream đang chạy (token đầu đã về)
  await patchSettings({ presentation_mode: "side_panel" }); // đổi mode giữa stream — KHÔNG reload panel (sẽ hủy stream)
  const { text } = await waitAssistantDone(before, 90000);
  const streamed = text.trim().length > 0;
  check("F05-C4 stream đang chạy + đổi mode → turn vẫn hoàn tất (không ngắt, không mất nội dung)", streamed, `chars=${text.trim().length}`);
  await patchSettings({ presentation_mode: "bubble" }, { propagate: true }); // trả về cho các case sau
  const rowsAfter = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.sender_role='assistant' AND length(m.content) > 0`) || 0);
  check("F05-C4 (tiếp) turn persist xuống DB thật", rowsAfter > rowsBefore, `rowsDelta=${rowsAfter - rowsBefore}`);
}

/* ================= F12-C1: blacklist domain → extension inert + banner panel ================= */
{
  await patchSettings({ blacklisted_domains: ["localhost"] }, { propagate: true });
  await article.bringToFront();
  // Live teardown: host element CÒN nhưng surface visible phải rỗng (teardown
  // dismisses content; FE-13 quiz chip là scaffolding ẩn display:none từ boot
  // — evaluate() bị gate nên không bao giờ hiện trên domain bị chặn).
  const deadline = Date.now() + 10000;
  let overlayEmptyNow = false;
  let leftovers = [];
  while (Date.now() < deadline) {
    leftovers = await overlayVisibleFocusable(cdp);
    if (leftovers.length === 0) { overlayEmptyNow = true; break; }
    await sleep(500);
  }
  // panelSend từ NỀN (article giữ focus) — nếu bringToFront(panel) thì tab
  // context chuyển sang chính panel (chrome-extension:// URL) → page_url
  // invalid → 422 thay vì gate chặn local (panel-as-tab artifact).
  const streamBefore = streamResponses.length;
  const before = await panelSend("Trả lời một từ: chặn");
  await panel.locator("[data-rh-domain-blocked]").first().waitFor({ timeout: 15000 }).catch(() => null);
  const banner = await panel.locator("[data-rh-domain-blocked]").first().isVisible().catch(() => false);
  await sleep(1500);
  const noOutbound = streamResponses.length === streamBefore;
  check("F12-C1 blacklist domain đang mở → surface teardown (overlay rỗng) + panel banner chặn, không outbound", overlayEmptyNow && banner && noOutbound, `overlayEmpty=${overlayEmptyNow}, banner=${banner}, noOutbound=${noOutbound}, leftovers=${JSON.stringify(leftovers)}`);
  await patchSettings({ blacklisted_domains: [] }, { propagate: true });
  await article.bringToFront();
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  cdp = await ctxA.newCDPSession(article);
}

/* ================= F12-C2: wildcard *.localtest.me match subdomain ================= */
{
  let dnsOk = false;
  try {
    dnsOk = (await fetch(`http://sub.localtest.me:${PORT}/`).then((r) => r.status)).toString().startsWith("2");
  } catch { dnsOk = false; }
  if (!dnsOk) {
    check("F12-C2 wildcard match subdomain (cần DNS localtest.me)", false, "DNS localtest.me không phân giải được — SKIP, matcher unit-tested");
  } else {
    const pageSub = await ctxA.newPage();
    await patchSettings({ blacklisted_domains: ["*.localtest.me"] }, { propagate: true });
    await pageSub.goto(`http://sub.localtest.me:${PORT}/`);
    await sleep(1500);
    const blockedByWildcard = (await pageSub.locator("readhead-overlay-root").count()) === 0;
    await patchSettings({ blacklisted_domains: ["sub.localtest.me"] }, { propagate: true });
    await pageSub.reload();
    await sleep(1500);
    const blockedByExact = (await pageSub.locator("readhead-overlay-root").count()) === 0;
    await patchSettings({ blacklisted_domains: ["other.localtest.me"] }, { propagate: true });
    await pageSub.reload();
    await sleep(1500);
    const allowedOther = (await pageSub.locator("readhead-overlay-root").count()) === 1;
    check("F12-C2 *.localtest.me chặn sub.localtest.me; exact cũng chặn; exact KHÁC thì không", blockedByWildcard && blockedByExact && allowedOther, `wildcard=${blockedByWildcard}, exact=${blockedByExact}, otherAllowed=${allowedOther}`);
    await pageSub.close();
    await patchSettings({ blacklisted_domains: [] }, { propagate: true });
  }
}

/* ================= F12-C6 (owner chốt): thêm blacklist GIỮA lúc stream → chạy xong ================= */
{
  await panel.bringToFront();
  await panel.reload();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await article.bringToFront(); // re-bind article context (round2 recipe)
  await sleep(1500);
  await waitStorageMatch({ blacklisted_domains: [] });
  const rowsBefore = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.sender_role='assistant' AND length(m.content) > 0`) || 0);
  const before = await panelSend("Kể tên một từ chỉ sự kiên nhẫn. Trả lời ngắn.");
  // Đợi stream được ADMIT thật (response 200 của /ai/stream) rồi mới patch —
  // nếu patch trước admission, BE chặn luôn lượt này (không phải "giữa stream").
  const admittedBefore = streamResponses.length;
  const admitDeadline = Date.now() + 20000;
  let admitted = false;
  while (Date.now() < admitDeadline) {
    if (streamResponses.slice(admittedBefore).some((r) => r.status === 200)) { admitted = true; break; }
    await sleep(300);
  }
  await patchSettings({ blacklisted_domains: ["localhost"] }); // giữa stream — KHÔNG reload panel
  const { text } = await waitAssistantDone(before, 90000);
  const completed = admitted && text.trim().length > 0 && !/Mã:/.test(text);
  const rowsAfter = Number(psql(`SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id='${UID}' AND m.sender_role='assistant' AND length(m.content) > 0`) || 0);
  check("F12-C6 (owner chốt) blacklist thêm giữa stream → stream HIỆN TẠI chạy xong (admission-time), nội dung persist", completed && rowsAfter > rowsBefore, `admitted=${admitted}, chars=${text.trim().length}, rowsDelta=${rowsAfter - rowsBefore}`);
  await patchSettings({ blacklisted_domains: [] }, { propagate: true });
  await article.bringToFront();
  await article.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  cdp = await ctxA.newCDPSession(article);
}

/* ================= Máy B: F05-C3 sync last-write-wins + F12-C8 blacklist sync ================= */
let ctxB = null;
let articleB = null;
{
  ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-g2-b-")), {
    channel: "chromium",
    headless: false,
    slowMo: 10,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  await injectIdentity(ctxB);
  const panelB = await ctxB.newPage();
  await panelB.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
  await panelB.waitForSelector("[data-rh-panel]", { timeout: 20000 });

  // F05-C3: A chọn bubble, B chọn side_panel → last-write-wins, cả 2 cùng giá trị
  await patchSettings({ presentation_mode: "bubble" }); // máy A
  await be2("PATCH", "/users/me/settings", { version: (await beSettings()).version, presentation_mode: "side_panel" }); // máy B lưu sau
  await panel.reload(); // sync A
  await panel.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await panelB.reload(); // sync B
  await panelB.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  await sleep(1000);
  const aMode = await panel.evaluate(() => new Promise((r) => void chrome.storage.local.get("readhead_settings", (i) => r(i.readhead_settings?.presentation_mode))));
  const bMode = await panelB.evaluate(() => new Promise((r) => void chrome.storage.local.get("readhead_settings", (i) => r(i.readhead_settings?.presentation_mode))));
  const stable = await panel.reload().then(() => panel.evaluate(() => new Promise((r) => void chrome.storage.local.get("readhead_settings", (i) => r(i.readhead_settings?.presentation_mode))))).catch(() => "?");
  check("F05-C3 2 máy đổi khác nhau → last-write-wins (side_panel), cả 2 cùng giá trị, không lật", aMode === "side_panel" && bMode === "side_panel" && stable === "side_panel", `A=${aMode}, B=${bMode}, reload=${stable}`);

  // F12-C8: blacklist sync sang máy B → gate áp dụng ngay
  await patchSettings({ blacklisted_domains: ["localhost"] });
  await panelB.reload();
  await panelB.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  articleB = await ctxB.newPage();
  await articleB.goto(`http://localhost:${PORT}/`);
  await articleB.waitForFunction(() => !document.querySelector("readhead-overlay-root"), { timeout: 10000 }).catch(() => null);
  const bInert = (await articleB.locator("readhead-overlay-root").count()) === 0;
  check("F12-C8 thêm blacklist máy A → máy B sync → gate áp dụng ngay trên B", bInert, `overlayGone=${bInert}`);
  await patchSettings({ blacklisted_domains: [] });
}

/* ================= F04-C6: máy A xóa key → máy B stream → no-key như máy A ================= */
{
  const list = await be2("GET", "/api-keys");
  const rows = (await list.json()).data ?? [];
  const gem = rows.find((r) => r.provider === "gemini");
  if (gem) {
    const del = await be2("DELETE", `/api-keys/${gem.provider}`);
    console.log(`[f04c6] delete key → ${del.status}`);
  } else {
    console.log("[f04c6] WARN: không tìm thấy key gemini để xóa —", JSON.stringify(rows).slice(0, 120));
  }
  const panelB = ctxB.pages().find((p) => p.url().includes("sidepanel")) ?? (await ctxB.newPage());
  await panelB.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
  await panelB.waitForSelector("[data-rh-panel]", { timeout: 20000 });
  if (articleB) {
    await articleB.bringToFront(); // re-bind article context cho panel B
    await sleep(1500);
  }
  await panelB.fill("[data-rh-composer-input]", "Trả lời một từ: goodbye");
  await panelB.click("[data-rh-composer-send]");
  let bannerB = false;
  try {
    await panelB.getByText("Chưa có API key đang bật").first().waitFor({ timeout: 20000 });
    bannerB = true;
  } catch {
    // diagnostic: turn đã đi tới đâu?
    const msgs = panelB.locator("[data-rh-message]");
    const n = await msgs.count();
    for (let i = Math.max(0, n - 3); i < n; i++) {
      console.log(`[f04c6-dbg] msg[${i}]:`, ((await msgs.nth(i).textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").slice(0, 160));
    }
  }
  const crashB = panelErrors.length > 5;
  check("F04-C6 máy A xóa key → máy B stream kế → no-key banner như máy A, không crash", bannerB && !crashB, `banner=${bannerB}, pageErrors=${panelErrors.length}`);
}

/* ================= F08-C1/C5/C4: gaze consent (portal — phần đã implement) ================= */
{
  // Account probe riêng (không đụng 3 account permanent), xóa ở cleanup.
  const PORTAL_ACC = { email: `f07-g2-portal-${Date.now()}@readhead.test`, password: "F07#G2Portal2026", name: "F07 G2 Portal" };
  const jwtLogin = async () => {
    for (let i = 0; i < 4; i++) {
      const res = await fetch("http://localhost:8000/api/v1/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: PORTAL_ACC.email, password: PORTAL_ACC.password }),
      });
      const json = await res.json().catch(() => ({}));
      if (json?.data?.access_token) return json.data.access_token;
      await sleep(4000);
    }
    throw new Error("jwt login failed");
  };
  const reg = await fetch("http://localhost:8000/api/v1/auth/register", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: PORTAL_ACC.email, password: PORTAL_ACC.password, full_name: PORTAL_ACC.name }),
  });
  if (reg.status !== 201) throw new Error(`portal account register → ${reg.status}`);
  const portalUid = psql(`SELECT id FROM users WHERE email='${PORTAL_ACC.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${portalUid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await fetch("http://localhost:8000/api/v1/auth/verify-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: plaintext }) });
  const TOKEN = await jwtLogin();
  console.log(`[setup] portal account ${PORTAL_ACC.email} verified`);

  const portal = await ctxA.newPage();
  await portal.goto(`${PORTAL}/login`);
  await portal.getByLabel(/Email/i).fill(PORTAL_ACC.email);
  await portal.locator("#login-password").fill(PORTAL_ACC.password);
  await portal.getByRole("button", { name: /Đăng nhập/i }).click();
  await portal.waitForURL((u) => !String(u).includes("/login"), { timeout: 30000 });
  await portal.goto(`${PORTAL}/settings`);
  await portal.waitForSelector("[data-rh-settings]", { timeout: 30000 });
  await sleep(800);

  // F12-C1 (phần portal): gõ domain vào tag input → Enter → chip hiện trong list.
  // (Phần extension của F12-C1 — teardown + banner — đã check ở block trên.)
  const blInput = portal.locator("[data-rh-blacklist] input");
  await blInput.fill("localhost");
  await blInput.press("Enter");
  let chipShown = false;
  try {
    await portal.locator("[data-rh-blacklist] li", { hasText: "localhost" }).first().waitFor({ timeout: 8000 });
    chipShown = true;
  } catch { /* none */ }
  check("F12-C1 (phần portal) gõ domain → Enter → chip domain hiện trong list", chipShown, `chip=${chipShown}`);
  await portal.getByRole("button", { name: "Xóa localhost" }).click().catch(() => null);
  await sleep(600);

  // C1: bật gaze lần đầu → consent card TRƯỚC khi lưu
  const gazeToggle = portal.locator("input[data-rh-permission-gaze]");
  await gazeToggle.click({ force: true });
  const dialog = portal.getByRole("dialog");
  let consentShown = false;
  try {
    await dialog.getByText("Bật gaze tracking?").waitFor({ timeout: 6000 });
    consentShown = true;
  } catch { /* none */ }
  // C5: từ chối → không lưu
  await dialog.getByRole("button", { name: "Để sau" }).click().catch(() => null);
  await sleep(1000);
  const s1 = await fetch("http://localhost:8000/api/v1/users/me/settings", { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json()).then((j) => j.data);
  check("F08-C1 bật gaze lần đầu → consent card hiện TRƯỚC khi lưu", consentShown, `consent=${consentShown}`);
  check("F08-C5 từ chối trong consent card → setting KHÔNG lưu", s1.gaze_assist_enabled === false, `gaze=${s1.gaze_assist_enabled}`);

  // C1 (tiếp): đồng ý → lưu
  await gazeToggle.click({ force: true });
  await dialog.getByText("Bật gaze tracking?").waitFor({ timeout: 6000 }).catch(() => null);
  await dialog.getByRole("button", { name: /Đồng ý & bật/ }).click().catch(() => null);
  await sleep(1500);
  const s2 = await fetch("http://localhost:8000/api/v1/users/me/settings", { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json()).then((j) => j.data);
  check("F08-C1 (tiếp) đồng ý → gaze lưu ON (chạy local, không lưu ảnh, tắt được — đúng copy consent)", s2.gaze_assist_enabled === true, `gaze=${s2.gaze_assist_enabled}`);

  // C4: gaze ON + Privacy Mode ON → note engine tạm dừng
  const pmToggle = portal.locator('[data-rh-privacy-mode] button[role="switch"]').first();
  await pmToggle.click();
  await sleep(1500);
  const note = await portal.locator("[data-rh-gaze-paused-note]").isVisible().catch(() => false);
  check("F08-C4 gaze ON + Privacy Mode ON → note 'engine tạm dừng' hiện cạnh toggle", note, `note=${note}`);

  await portal.close();
}

/* ================= cleanup ================= */
psql(`DELETE FROM users WHERE id='${UID}'`);
psql(`DELETE FROM users WHERE email LIKE 'f07-g2-portal-%@readhead.test'`);
console.log("[cleanup] profile user + portal probe account đã xóa (cascade)");
await ctxA.close().catch(() => undefined);
await ctxB?.close().catch(() => undefined);
server.close();
console.log(`\n=== F07 group 2: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail > 0 ? 1 : 0);
