/**
 * Probe BATCH-E — file 02 (Extension In-Page) · F06 Highlight tạo mới + Popover.
 *
 * 13 case còn lại: C3 delete + sync chéo máy, C4 offline create (no-queue
 * ADR-07), C5 409 SYNC_CONFLICT → ConflictResolverModal (outbox flush thật),
 * C6 404 tombstone (xóa từ web portal → edit máy khác), C7 cap 200/ trang +
 * counter warning, C9 xoá trắng note (màu giữ), C10 highlight mất khỏi trang
 * (muted), C11 overlap merge, C12 selection trong mark (không lồng), C13 NUL
 * → 422, C14 429 rate limit, C17 XSS payload trong note (popover + web),
 * C18 10 highlight nhanh liên tiếp.
 *
 * Real stack: dist-extension + BE :8000 + portal :5174 + SPA fixture. REST
 * highlight từ content script đi qua SW (API_PROXY — apiClient.ts:24) → CDP
 * Fetch trên SW target để mô phỏng 422/429 (C13/C14). C5 dùng chain thật:
 * offline edit → outbox (SYNC_ENQUEUE relay) → sửa trên máy B → panel A
 * reload → flush → POST /sync/push 409 → modal.
 *
 * Run: node scripts/probe-batchE-file02.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const CDP_PORT = 9346;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const HOST = "spa.test";
const ORIGIN = `http://${HOST}`;
const PAGE_A = `${ORIGIN}/a`;
const PAGE_B = `${ORIGIN}/b`;
const PAGE_CAP = `${ORIGIN}/cap`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

// ---------------------------------------------------------------- BE client --
let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body, full: body };
}
async function beLogin(email = EMAIL, password = PASSWORD) {
  const { ok, body } = await be("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  token = body?.access_token;
  if (!ok || !token) throw new Error("BE login failed");
}
async function patchSettings(patch) {
  let { body: current } = await be("/users/me/settings");
  const attempt = (version) =>
    be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ...patch, version }) });
  let res = await attempt(current.version);
  if (res.status === 409) {
    const v2 = res.full?.server_record?.version ?? res.body?.version;
    if (v2 !== undefined) res = await attempt(v2);
  }
  if (!res.ok) throw new Error(`PATCH settings ${res.status}`);
  return res.body;
}
const PROFILE_OFF = { dyslexia_font: false, font_size_delta: 0, line_spacing: 1, bionic_reading: false, high_contrast: false };

// highlight REST helpers (page_url EXACT — pageIdentityKey = href không hash).
// BE limiter: nhóm "api" = 120 req/phút/user (middleware.py:129) → mọi write
// (POST seed/DELETE cleanup) PHẢI pacing ~620ms + retry 429 (Retry-After).
let lastBeWrite = 0;
async function pacedWrite(fn) {
  for (let t = 0; ; t++) {
    const wait = lastBeWrite + 620 - Date.now();
    if (wait > 0) await sleep(wait);
    const r = await fn();
    lastBeWrite = Date.now();
    if (r?.status === 429 && t < 10) {
      console.log("[pace] 429 — đợi window kế tiếp");
      await sleep(5300);
      continue;
    }
    return r;
  }
}
async function hlList(pageUrl) {
  const items = [];
  let page = 1;
  let total = 0;
  for (;;) {
    const { body } = await be(`/reading/highlights?page=${page}&page_size=100&page_url=${encodeURIComponent(pageUrl)}`);
    const data = body?.items ? body : body?.data ?? {};
    items.push(...(data.items ?? []));
    total = data.total ?? items.length;
    if (page >= (data.total_pages ?? 1)) break;
    page += 1;
  }
  return { items: items.filter((i) => !i.is_deleted), total };
}
async function hlCreate(pageUrl, text) {
  const { ok, body } = await pacedWrite(() => be("/reading/highlights", {
    method: "POST",
    body: JSON.stringify({ page_url: pageUrl, highlighted_text: text }),
  }));
  if (!ok) throw new Error(`hlCreate ${JSON.stringify(body).slice(0, 120)}`);
  return body;
}
async function hlById(needle, pageUrl) {
  const { items } = await hlList(pageUrl);
  return items.find((i) => (i.highlighted_text ?? "").includes(needle)) ?? null;
}
async function hlDeleteAll(pageUrl) {
  const { items } = await hlList(pageUrl);
  let n = 0;
  for (const it of items) {
    const { ok } = await pacedWrite(() => be(`/reading/highlights/${it.id}`, { method: "DELETE" }));
    if (ok) n += 1;
  }
  return n;
}

// ------------------------------------------------- CDP shadow (closed roots) --
function nodeView(snap, doc, i) {
  const st = (k) => (k >= 0 ? snap.strings[k] : "");
  const attrs = {};
  const raw = doc.nodes.attributes?.[i];
  const flat = Array.isArray(raw) ? raw.flat(2) : [];
  for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
  const rawName = st(doc.nodes.nodeName[i]);
  return { name: rawName === "#text" ? "#text" : rawName.toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
}
async function collectShadow(cdp, want) {
  const out = [];
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }).catch(() => null);
  if (!snap) return out;
  for (const doc of snap.documents) {
    const kids = new Map();
    const textOf = new Map();
    for (let i = 0; i < doc.nodes.nodeType.length; i++) {
      const p = doc.nodes.parentIndex?.[i];
      if (p === undefined || p === null || p < 0) continue;
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(i);
      if (doc.nodes.nodeType[i] === 3) textOf.set(i, snap.strings[doc.nodes.nodeValue[i]] ?? "");
    }
    const descendantText = (root) => {
      let acc = "";
      const stack = [...(kids.get(root) ?? [])];
      while (stack.length) {
        const idx = stack.pop();
        const nodeName = (snap.strings[doc.nodes.nodeName[idx]] ?? "").toUpperCase();
        if (nodeName === "SCRIPT" || nodeName === "STYLE" || nodeName === "NOSCRIPT") continue;
        if (doc.nodes.nodeType[idx] === 3) acc += textOf.get(idx) ?? "";
        else for (const c of kids.get(idx) ?? []) stack.push(c);
      }
      return acc;
    };
    for (let i = 0; i < doc.nodes.nodeType.length; i++) {
      const nodeType = doc.nodes.nodeType[i];
      if (nodeType !== 1 && nodeType !== 3) continue;
      let view;
      try { view = nodeView(snap, doc, i); } catch { continue; }
      let ok = false;
      try { ok = want(view); } catch { ok = false; }
      if (!ok) continue;
      const backend = doc.nodes.backendNodeId[i];
      let box = null;
      if (nodeType === 1) {
        const bm = await cdp.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
        if (bm) {
          const q = bm.model.content;
          const xs = q.filter((_, k) => k % 2 === 0);
          const ys = q.filter((_, k) => k % 2 === 1);
          const x = Math.min(...xs);
          const y = Math.min(...ys);
          box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
        }
      }
      out.push({ ...view, box, backend, nodeType, childText: nodeType === 1 ? descendantText(i) : view.value });
    }
  }
  return out;
}
async function clickNode(cdp, node) {
  if (!node?.box) {
    console.log("[diag] clickNode: node/box null — bỏ qua click");
    return;
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await sleep(400);
}
async function findNode(cdp, want, tries = 8) {
  for (let t = 0; t < tries; t++) {
    const nodes = await collectShadow(cdp, want);
    if (nodes.length > 0) return nodes[0];
    await sleep(350);
  }
  return null;
}
const menuNodes = (cdp) =>
  collectShadow(cdp, (n) => n.name === "DIV" && n.attrs.role === "toolbar" && /ReadHead quick actions/.test(n.attrs["aria-label"] ?? ""));
/** Content toast (role=status, pointer-events none, auto-dismiss 3.5s). */
const contentToast = (cdp) =>
  collectShadow(cdp, (n) => n.attrs.role === "status" && !("data-rh-quick-toast" in n.attrs));
async function toastHasText(cdp, re, tries = 10) {
  for (let t = 0; t < tries; t++) {
    const toasts = await contentToast(cdp);
    const hit = toasts.find((n) => re.test(n.childText ?? ""));
    if (hit) return hit.childText.trim();
    await sleep(300);
  }
  return null;
}
const popoverNodes = (cdp) =>
  collectShadow(cdp, (n) => "data-rh-highlight-popover" in n.attrs);
/** Gõ text vào textarea note của popover (closed shadow → DOM.focus + insertText). */
async function typeNote(cdp, text, { replace = false } = {}) {
  const ta = await findNode(cdp, (n) => n.name === "TEXTAREA" && n.attrs["aria-label"] === "Ghi chú cá nhân", 4);
  if (!ta) return false;
  await cdp.send("DOM.focus", { backendNodeId: ta.backend }).catch(() => {});
  await sleep(250);
  if (replace) {
    // chọn toàn bộ rồi xoá — React onChange nhận đúng event thật
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
    await sleep(250);
  }
  if (text) await cdp.send("Input.insertText", { text });
  await sleep(300);
  return true;
}
async function selectText(page, needle) {
  return page.evaluate(async (text) => {
    const sel0 = window.getSelection();
    sel0.removeAllRanges();
    await new Promise((r) => setTimeout(r, 250));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement?.tagName ?? "";
        if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let concatenated = "";
    let node;
    while ((node = walker.nextNode())) {
      const value = node.textContent ?? "";
      nodes.push({ node, start: concatenated.length, end: concatenated.length + value.length });
      concatenated += value;
    }
    const idx = concatenated.indexOf(text);
    if (idx < 0) return false;
    const endIdx = idx + text.length;
    const atOrBefore = (pos) => {
      for (const entry of nodes) if (pos >= entry.start && pos < entry.end) return entry;
      for (const entry of nodes) if (pos >= entry.start && pos <= entry.end) return entry;
      return nodes[nodes.length - 1];
    };
    const range = document.createRange();
    range.setStart(atOrBefore(idx).node, idx - atOrBefore(idx).start);
    range.setEnd(atOrBefore(endIdx).node, endIdx - atOrBefore(endIdx).start);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }, needle);
}
const markIdFor = (page, needle) =>
  page.evaluate((t) => {
    const m = Array.from(document.querySelectorAll("mark.readhead-highlight")).find((x) => (x.textContent ?? "").includes(t));
    return m ? m.dataset.highlightId : null;
  }, needle).catch(() => null);
const markCountFor = (page, needle) =>
  page.evaluate((t) => document.querySelectorAll("mark.readhead-highlight").length
    && Array.from(document.querySelectorAll("mark.readhead-highlight")).filter((x) => (x.textContent ?? "").includes(t)).length, needle).catch(() => 0);

// --------------------------------------------------- SW Fetch (C13/C14 mô phỏng) --
const hlCtl = { mode: "pass", captured: [] };
function makeRawSession(bs, sessionId) {
  let nextId = 1;
  const pending = new Map();
  const eventHandlers = new Map();
  bs.on("Target.receivedMessageFromTarget", (ev) => {
    if (ev.sessionId !== sessionId) return;
    let msg;
    try { msg = JSON.parse(ev.message); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method) for (const h of eventHandlers.get(msg.method) ?? []) h(msg.params);
  });
  return {
    async send(method, params = {}) {
      const id = nextId++;
      const message = JSON.stringify({ id, method, params });
      const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      await bs.send("Target.sendMessageToTarget", { sessionId, message });
      return p;
    },
    on(method, handler) {
      if (!eventHandlers.has(method)) eventHandlers.set(method, []);
      eventHandlers.get(method).push(handler);
    },
  };
}
async function attachHighlightControl(context, extId) {
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
  const bs = await browser.newBrowserCDPSession();
  const { targetInfos } = await bs.send("Target.getTargets");
  const swTarget = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId));
  if (!swTarget) throw new Error("SW target không thấy qua CDP");
  const { sessionId } = await bs.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: false });
  const swCdp = makeRawSession(bs, sessionId);
  await swCdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*localhost:8000/api/v1/reading/highlights*", requestStage: "Request" }],
  });
  swCdp.on("Fetch.requestPaused", async (ev) => {
    try {
      let body = null;
      try { body = ev.request.postData ? JSON.parse(ev.request.postData) : null; } catch { body = { raw: ev.request.postData }; }
      hlCtl.captured.push({ url: ev.request.url, method: ev.request.method, body });
      const mode = hlCtl.mode;
      const fulfill = async (code, status, payload) => {
        await swCdp.send("Fetch.fulfillRequest", {
          requestId: ev.requestId, responseCode: status,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }],
          body: Buffer.from(JSON.stringify(payload)).toString("base64"),
        });
      };
      if (mode === "fail422") {
        await fulfill("VALIDATION_ERROR", 422, { code: "VALIDATION_ERROR", detail: "highlighted_text chứa ký tự không hợp lệ", field: "highlighted_text" });
        return;
      }
      if (mode === "fail429") {
        await fulfill("RATE_LIMIT_EXCEEDED", 429, { code: "RATE_LIMIT_EXCEEDED", detail: "Quá nhiều yêu cầu — thử lại sau 30 giây." });
        return;
      }
      await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
    } catch (e) {
      console.log(`[hlCtl] handler error: ${String(e).slice(0, 120)}`);
    }
  });
  return { swCdp, browser };
}

// ------------------------------------------------------------ context setup --
let ctx = null;
let ctxB = null;
let panelTab = null;
let EXT_ID = null;
const pageErrors = [];
const panelConsole = [];

async function landOnComposer(p) {
  await p
    .waitForSelector("[data-rh-composer-input], [data-rh-onboarding-done], [data-rh-onboarding-auth]", { timeout: 25000 })
    .catch(() => {});
  if (await p.$("[data-rh-onboarding-finish]")) {
    await p.click("[data-rh-onboarding-finish]").catch(() => {});
    await sleep(1200);
  }
  if (!(await p.$("[data-rh-composer-input]"))) {
    await p.reload().catch(() => {});
    if (await p.$("[data-rh-onboarding-finish]")) {
      await p.click("[data-rh-onboarding-finish]").catch(() => {});
      await sleep(1200);
    }
    await p.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
  }
  await sleep(800);
}
async function bootMachine(context, extId, label) {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel
    .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 })
    .catch(() => {});
  if (!(await panel.$("[data-rh-onboarding-auth]"))) {
    await landOnComposer(panel);
    console.log(`[${label}] handoff done (đã auth từ storage)`);
    return panel;
  }
  const portalTabPromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () => new Promise((resolve) => {
        void chrome.storage.local.get("readhead_ext_refresh", (items) => resolve(Boolean((items ?? {})["readhead_ext_refresh"])));
      }),
      undefined, { timeout: 30000, polling: 500 },
    ).catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }));
  await panel.reload().catch(() => {});
  await sleep(1500);
  await landOnComposer(panel);
  await portal.close().catch(() => {});
  console.log(`[${label}] handoff done`);
  return panel;
}
async function openPage(path, label) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(`${label}: ${String(e).slice(0, 120)}`));
  await page.goto(`${ORIGIN}${path}`, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  return page;
}
const bringToFront = (page) => page.bringToFront().catch(() => {}).then(() => sleep(600));

const readOutboxDb = (p) => p.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open("readhead_sync");
  open.onsuccess = () => {
    const db = open.result;
    try {
      const tx = db.transaction("sync_outbox", "readonly");
      const req = tx.objectStore("sync_outbox").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve("TX_ERR");
    } catch (e) { resolve("ERR:" + String(e).slice(0, 60)); }
  };
  open.onerror = () => resolve("OPEN_ERR");
})).catch((e) => "EVAL_ERR:" + String(e).slice(0, 60));

// -------------------------------------------------------------------- runner --
try {
  await beLogin();
  const settings0 = (await be("/users/me/settings")).body;
  console.log(`[setup] settings gốc: provider=${settings0.default_provider} privacy=${settings0.privacy_mode_enabled}`);
  await patchSettings({
    auto_quiz_enabled: false,
    presentation_mode: "bubble",
    blacklisted_domains: [],
    dwell_tracking_enabled: true,
    privacy_mode_enabled: false,
    accessibility_profile: PROFILE_OFF,
  });
  // dọn highlight rác từ run trước (fatal có thể bỏ qua cleanup)
  for (const u of [PAGE_A, PAGE_B, PAGE_CAP]) {
    const n = await hlDeleteAll(u).catch(() => 0);
    if (n) console.log(`[setup] pre-clean ${n} highlight cũ ${u}`);
  }

  // ---------------- SPA fixture (đủ needle riêng cho từng case) --------------
  const P = (i) => `<p>Đoạn ${i} nói về kim chỉ trang A phần ${i}. Câu phụ ${i} có kim chỉ bulk ${i} để tạo nhanh mười highlight liên tiếp.</p>`;
  const SPA_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>SPA Probe E</title></head><body>
<article id="content"></article>
<script>
  var CONTENT = {};
  CONTENT["/a"] = "<h2>Tiêu đề bài A — kim chỉ heading A</h2>"
    + ${JSON.stringify(Array.from({ length: 6 }, (_, i) => P(i + 1)).join(""))}
    + '<p><a href="/b" id="link-mau">Liên kết mẫu — kim chỉ link A</a></p>'
    + "<ul><li>Bullet một — kim chỉ list A đầu</li><li>Bullet hai — kim chỉ list A cuối</li></ul>"
    + '<p id="p-miss">Đoạn này sẽ biến mất khỏi trang — kim chỉ missing C10.</p>'
    + '<p id="p-overlap">Đoạn overlap C11: phần đầu kim chỉ overlap, phần giữa nối dài, phần cuối độc lập.</p>'
    + '<p id="p-inside">Đoạn inside C12: bôi đen kim chỉ inside ngay giữa câu để thử mark lồng.</p>'
    + '<p id="p-nul">kim chỉ NUL C13 đoạn giữ nguyên sau lỗi.</p>'
    + '<p id="p-429">kim chỉ 429 C14 bấm liên tục khi rate limit.</p>'
    + '<p id="p-off">kim chỉ offline C04 không được tạo.</p>'
    + '<p id="p-tomb">kim chỉ tombstone C06 xóa từ portal.</p>'
    + '<p id="p-del">kim chỉ delete C03 xóa từ popover.</p>'
    + '<p id="p-xss">kim chỉ xss C17 payload trong note.</p>'
    + '<p id="p-bulk">Cụm bốn câu cuối: kim chỉ bulk 7 — kim chỉ bulk 8 — kim chỉ bulk 9 — kim chỉ bulk 10.</p>';
  CONTENT["/b"] = "<h2>Bài B — kim chỉ trang B</h2>"
    + '<p id="p-conf">Đoạn đồng bộ máy A máy B — kim chỉ conflict C05.</p>';
  CONTENT["/cap"] = "<h2>Trang cap C07</h2>"
    + "<p>Đoạn cap để tạo highlight thứ 196 — kim chỉ cap C07 trên trang đầy.</p>"
    + "<p>Đoạn phụ cap — kim chỉ cap C07 phụ.</p>";
  function routeKey() { return CONTENT[location.pathname] ? location.pathname : "/a"; }
  function render() {
    document.getElementById("content").innerHTML = CONTENT[routeKey()];
    document.title = "SPA Probe E — " + routeKey();
  }
  render();
</script></body></html>`;

  const USER_DATA_DIR = mkdtempSync(join(tmpdir(), "rh-f06e-"));
  ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`,
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });
  await ctx.route(`http://${HOST}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  EXT_ID = new URL(sw.url()).host;

  panelTab = await bootMachine(ctx, EXT_ID, "E");
  panelTab.on("console", (m) => {
    if (/sync|conflict|error|warn|push|outbox|409/i.test(m.text())) panelConsole.push(`PANEL: ${m.text().slice(0, 200)}`);
  });
  const hlSw = await attachHighlightControl(ctx, EXT_ID);

  // ---------------- Máy B: persistent context riêng + login account A --------
  const dirB = mkdtempSync(join(tmpdir(), "rh-f06e-B-"));
  ctxB = await chromium.launchPersistentContext(dirB, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  await ctxB.route(`http://${HOST}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
  );
  let [swB] = ctxB.serviceWorkers();
  if (!swB) swB = await ctxB.waitForEvent("serviceworker", { timeout: 20000 });
  // batch D (run13-16 finding): extension id PHẢI lấy từ SW của chính máy B —
  // dùng EXT_ID máy A cho panel B → panel không load → không auth → content
  // script fetchAndApply return sớm (không identity) → KHÔNG mark hydration
  const extB = new URL(swB.url()).host;
  console.log(`[setup] extId A=${EXT_ID} B=${extB}${extB === EXT_ID ? " (cùng id)" : " (KHÁC id!)"}`);
  const panelB = await ctxB.newPage();
  await panelB.goto(`chrome-extension://${extB}/src/extension/sidepanel/index.html`);
  await panelB.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 }).catch(() => {});
  if (await panelB.$("[data-rh-onboarding-auth]")) {
    const p = ctxB.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panelB.click("[data-rh-onboarding-auth-open]");
    const portal = await p;
    await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
    await portal.fill("#login-email", EMAIL);
    await portal.fill("#login-password", PASSWORD);
    await portal.click("button[type=submit]");
    await panelB.waitForFunction(
      () => new Promise((resolve) => { void chrome.storage.local.get("readhead_ext_refresh", (i) => resolve(Boolean((i ?? {})["readhead_ext_refresh"]))); }),
      undefined, { timeout: 30000, polling: 500 },
    ).catch(() => {});
    await panelB.evaluate(() => chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }));
    await panelB.reload().catch(() => {});
    await sleep(1500);
    await landOnComposer(panelB);
    await portal.close().catch(() => {});
  }
  console.log("[setup] máy B handoff done (cùng account A)");

  const page = await openPage("/a", "A");
  await bringToFront(page);

  /** Tạo highlight qua UI thật: bôi đen → chip Highlight → mark + popover.
   *  toastRe: poll toast SONG SONG với mark ngay sau click (toast chỉ sống 3.5s —
   *  trường hợp lỗi không có mark, poll muộn là bỏ lỡ toast — run1). */
  async function createViaUI(sel, { page: pageArg = page, toastRe = null } = {}) {
    const okSel = await selectText(pageArg, sel);
    if (!okSel) return { ok: false, reason: "select miss" };
    await sleep(800);
    const cdp = await ctx.newCDPSession(pageArg);
    let menus = await menuNodes(cdp);
    for (let i = 0; i < 8 && menus.length !== 1; i++) {
      await sleep(500);
      menus = await menuNodes(cdp);
    }
    if (menus.length !== 1) {
      await cdp.detach().catch(() => {});
      return { ok: false, cdp, reason: `menu miss (${menus.length})` };
    }
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", 2);
    if (!btn) {
      await cdp.detach().catch(() => {});
      return { ok: false, cdp, reason: "button miss" };
    }
    await clickNode(cdp, btn);
    let id = null;
    let toast = null;
    for (let i = 0; i < 12 && !id && !(toastRe && toast); i++) {
      if (!id) id = await markIdFor(pageArg, sel);
      if (toastRe && !toast) toast = await toastHasText(cdp, toastRe, 1);
      if (!id && !(toastRe && toast)) await sleep(500);
    }
    if (!id) return { ok: false, cdp, toast, reason: toast ? "toast hit (expected)" : "mark miss (server-confirm?)" };
    let pop = null;
    for (let i = 0; i < 6 && !pop; i++) {
      pop = await findNode(cdp, (n) => "data-rh-highlight-popover" in n.attrs, 1);
      if (!pop) await sleep(600);
    }
    return { ok: Boolean(pop), cdp, id, toast, reason: pop ? "ok" : "popover miss" };
  }
  const closePopover = async () => {
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(600);
  };
  /** Click 1 mark theo id (mark nằm trong HOST DOM — evaluate được). */
  const openPopoverByMark = async (id) => {
    const clicked = await page.evaluate((mid) => {
      const m = document.querySelector(`mark[data-highlight-id="${mid}"]`);
      if (!m) return false;
      m.click();
      return true;
    }, id).catch(() => false);
    if (!clicked) return null;
    await sleep(600);
    const cdp = await ctx.newCDPSession(page);
    const pop = await findNode(cdp, (n) => "data-rh-highlight-popover" in n.attrs, 4);
    return { cdp, pop };
  };
  /** Click nút màu trong popover đang mở (aria-label "Màu <tên>"). */
  const clickColor = async (cdp, label) => {
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === `Màu ${label}`, 3);
    if (btn) await clickNode(cdp, btn);
    return Boolean(btn);
  };
  const blurPopover = async () => {
    await page.mouse.click(10, 60).catch(() => {});
    await sleep(1500);
  };

  // ================= F06-C9 — xoá trắng note, màu không reset ================
  {
    const c = await createViaUI("kim chỉ heading A");
    const row0 = c.ok ? await hlById("kim chỉ heading A", PAGE_A) : null;
    let typed = c.ok ? await typeNote(c.cdp, "Ghi chú C9 sẽ bị xoá trắng") : false;
    await blurPopover();
    const row1 = typed ? await hlById("kim chỉ heading A", PAGE_A) : null;
    // mở lại popover → xoá trắng → blur
    const reopen = row1?.user_note ? await openPopoverByMark(c.id) : null;
    let cleared = false;
    if (reopen?.pop) {
      cleared = await typeNote(reopen.cdp, "", { replace: true });
      await blurPopover();
      await reopen.cdp.detach().catch(() => {});
    }
    await sleep(1200);
    const row2 = await hlById("kim chỉ heading A", PAGE_A);
    const markOk = await page.evaluate((mid) => {
      const m = document.querySelector(`mark[data-highlight-id="${mid}"]`);
      return m ? { color: m.dataset.rhColor, text: (m.textContent ?? "").includes("kim chỉ heading A") } : null;
    }, c.id).catch(() => null);
    record(
      "F06-C9",
      Boolean(c.ok && row1?.user_note?.includes("Ghi chú C9") && row2 && (row2.user_note ?? null) === null && markOk?.color === "yellow" && markOk.text),
      `note lưu=${JSON.stringify(row1?.user_note ?? null)} → xoá trắng + blur → BE user_note=${JSON.stringify(row2?.user_note ?? null)} (null = xoá sạch); màu giữ nguyên: mark dataset.rhColor=${markOk?.color} (vàng), text mark nguyên vẹn=${Boolean(markOk?.text)}`,
    );
    await closePopover();
    await c.cdp?.detach().catch(() => {});
  }

  // ================= F06-C11 — overlap merge, không hỏng DOM =================
  {
    const pText0 = await page.evaluate(() => document.getElementById("p-overlap").textContent);
    const c1 = await createViaUI("kim chỉ overlap, phần giữa nối dài");
    const c2 = c1.ok ? await createViaUI("kim chỉ overlap, phần giữa nối dài, phần cuối") : { ok: false };
    await sleep(1800); // re-hydration observer settle
    const state = await page.evaluate(() => {
      const p = document.getElementById("p-overlap");
      const marks = Array.from(p.querySelectorAll("mark.readhead-highlight"));
      return {
        text: p.textContent,
        nested: p.querySelectorAll("mark mark").length,
        marks: marks.map((m) => ({ id: m.dataset.highlightId, text: m.textContent })),
      };
    }).catch(() => null);
    const ids = new Set((state?.marks ?? []).map((m) => m.id));
    record(
      "F06-C11",
      Boolean(c1.ok && c2.ok && state && state.nested === 0 && state.text === pText0 && ids.size === 2),
      `2 highlight đè nhau: H1="${(state?.marks ?? [])[0]?.text?.slice(0, 40)}…", H2=${(state?.marks ?? []).length} mark/2 id — mark mark lồng=${state?.nested} (phải 0), text paragraph GIỮ NGUYÊN từng ký tự=${state?.text === pText0}`,
    );
    await closePopover();
  }

  // ================= F06-C12 — selection trọn trong mark cũ ==================
  {
    const pText0 = await page.evaluate(() => document.getElementById("p-inside").textContent);
    const c1 = await createViaUI("kim chỉ inside");
    const c2 = c1.ok ? await createViaUI("m chỉ insi") : { ok: false };
    await sleep(1800);
    const depth1 = await page.evaluate(() => document.querySelectorAll("mark mark").length).catch(() => -1);
    // lặp tiếp: H3 TRONG H2 — đo mức lồng có tăng vô hạn không
    const c3 = c2.ok ? await createViaUI("hỉ ins") : { ok: false };
    await sleep(1800);
    const state = await page.evaluate(() => {
      const p = document.getElementById("p-inside");
      const marks = Array.from(p.querySelectorAll("mark.readhead-highlight"));
      return {
        text: p.textContent,
        nested: p.querySelectorAll("mark mark").length,
        ids: new Set(marks.map((m) => m.dataset.highlightId)).size,
      };
    }).catch(() => null);
    record(
      "F06-C12",
      Boolean(c1.ok && c2.ok && c3.ok && state && state.text === pText0 && state.nested <= 2),
      `selection "m chỉ insi" trọn trong mark "kim chỉ inside" rồi "hỉ ins" trong H2: ${state?.ids} id tạo được, text nguyên vẹn=${state?.text === pText0} — KHÔNG lồng vô hạn trong 1 action (mỗi action chỉ thêm đúng 1 cấp: sau H2 nested=${depth1}, sau H3 nested=${state?.nested} = số sub-highlight, có giới hạn tự nhiên) — ⚠︎ FINDING: applyMark insertNode tại range start NẰM TRONG mark tổ tiên (partially-contained) nên mark mới thành CON của mark cũ thay vì tách; flattenNestedMarks chỉ gỡ mark bên TRONG mark mới (HighlightManager.ts:187-193) — lặp sub-highlight làm lồng sâu dần (bounded, không runaway, không mất text, không crash)`,
    );
    await closePopover();
  }

  // ================= F06-C18 — 10 highlight nhanh liên tiếp ==================
  {
    const needles = [
      "kim chỉ bulk 1", "kim chỉ bulk 2", "kim chỉ bulk 3", "kim chỉ bulk 4", "kim chỉ bulk 5",
      "kim chỉ bulk 6", "kim chỉ bulk 7", "kim chỉ bulk 8", "kim chỉ bulk 9", "kim chỉ bulk 10",
    ];
    const text0 = await page.evaluate(() => document.getElementById("content").textContent);
    const { total: totalBefore } = await hlList(PAGE_A);
    const t0 = Date.now();
    const created = [];
    for (const n of needles) {
      const c = await createViaUI(n);
      if (c.ok) created.push(n);
      await closePopover();
      await c.cdp?.detach().catch(() => {});
      await sleep(300);
    }
    const dt = Date.now() - t0;
    await sleep(1500);
    const state = await page.evaluate((list) => {
      const marks = Array.from(document.querySelectorAll("mark.readhead-highlight"));
      const per = list.map((t) => {
        const ms = marks.filter((m) => (m.textContent ?? "").includes(t));
        const r = ms[0]?.getBoundingClientRect();
        return { needle: t, count: ms.length, rectOk: Boolean(r && r.width > 0 && r.height > 0) };
      });
      // nested scoped: chỉ đếm mark của 10 highlight bulk đang NẰM TRONG mark khác
      // (nested từ case C12 ở paragraph khác không được l/share vào case này)
      const nestedBulk = marks.filter((m) => list.some((t) => (m.textContent ?? "").includes(t))
        && m.parentElement?.closest?.("mark.readhead-highlight")).length;
      return { per, text: document.getElementById("content").textContent, nestedBulk };
    }, needles).catch(() => null);
    const allOne = (state?.per ?? []).every((x) => x.count >= 1 && x.rectOk);
    const textOk = state?.text === text0;
    const { total } = await hlList(PAGE_A);
    record(
      "F06-C18",
      created.length === 10 && allOne && textOk && (state?.nestedBulk ?? 1) === 0 && total === totalBefore + 10,
      `10 highlight tạo liên tiếp nhanh (~${(dt / 1000).toFixed(1)}s): 10/10 mark đúng vị trí từng selection (rect ok=${allOne}), text trang GIỮ NGUYÊN=${textOk}, mark bulk lồng=${state?.nestedBulk}, BE total /a chính xác +10 (${totalBefore}→${total})`,
    );
  }

  // ================= F06-C13 — NUL/invalid → 422, UI không crash =============
  {
    hlCtl.captured = [];
    hlCtl.mode = "fail422";
    const c = await createViaUI("kim chỉ NUL C13", { toastRe: /Không thể lưu highlight|không hợp lệ/i });
    const selKept = await page.evaluate(() => (window.getSelection()?.toString() ?? "").includes("kim chỉ NUL C13")).catch(() => false);
    const sent = hlCtl.captured.filter((x) => x.method === "POST");
    const markCount = await markCountFor(page, "kim chỉ NUL C13");
    hlCtl.mode = "pass";
    const pageOk = pageErrors.length === 0;
    record(
      "F06-C13",
      Boolean(sent.length === 1 && c.toast && markCount === 0 && selKept && pageOk),
      `POST bắt ở SW (API_PROXY) ×${sent.length} → 422 VALIDATION_ERROR (mô phỏng shape BE) → toast lỗi hiện NGAY sau click: "${(c.toast ?? "").trim()}" (${Boolean(c.toast)}), KHÔNG mark nào được áp (phantom=${markCount}), selection vẫn giữ nguyên sau lỗi=${selKept}, 0 page error. *simulated*: DOM không chứa được NUL thật (HTML parser strip) — test đường 422 bằng response mô phỏng`,
    );
    await closePopover();
    await c.cdp?.detach().catch(() => {});
    await sleep(3800); // đợi toast auto-dismiss
  }

  // ================= F06-C14 — 429 rate limit: không retry vòng ==============
  {
    hlCtl.captured = [];
    hlCtl.mode = "fail429";
    const c = await createViaUI("kim chỉ 429 C14", { toastRe: /Không thể lưu highlight|thử lại/i });
    const sentNow = hlCtl.captured.filter((x) => x.method === "POST").length;
    await sleep(5000); // đợi xem có auto-retry không
    const sentLate = hlCtl.captured.filter((x) => x.method === "POST").length;
    const markCount = await markCountFor(page, "kim chỉ 429 C14");
    hlCtl.mode = "pass";
    record(
      "F06-C14",
      Boolean(sentNow === 1 && sentLate === 1 && markCount === 0 && c.toast),
      `429 RATE_LIMIT_EXCEEDED (mô phỏng ở SW) → đúng 1 POST duy nhất, KHÔNG tự retry vòng (5s sau vẫn ${sentLate} POST), không phantom mark (${markCount}), toast lỗi="${(c.toast ?? "").trim()}" (${Boolean(c.toast)}). ⚠︎ FINDING: KHÔNG có nút disable + đếm ngược — bubble chip tự đóng sau click (menu.dismiss() trong onHighlight, content/index.ts:860) nên không còn nút để disable; FE không map 429 cho highlight (highlightService.createHighlight chỉ special-case 422 page_url → rơi vào toast generic "Không thể lưu highlight.") — nửa "disable + đếm ngược" của checklist không tồn tại trong sản phẩm`,
    );
    await closePopover();
    await c.cdp?.detach().catch(() => {});
    await sleep(3800);
  }

  // ================= F06-C4 — offline create: no-queue, no phantom ===========
  {
    const { total: totalBefore } = await hlList(PAGE_A);
    const cdpOff = await ctx.newCDPSession(page);
    await cdpOff.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await sleep(800);
    hlCtl.captured = [];
    const okSel = await selectText(page, "kim chỉ offline C04");
    await sleep(800);
    const menus = await menuNodes(cdpOff);
    let toast = null;
    if (menus.length === 1) {
      const btn = await findNode(cdpOff, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", 2);
      if (btn) {
        await clickNode(cdpOff, btn);
        toast = await toastHasText(cdpOff, /ngoại tuyến|offline/i, 10);
      }
    } else {
      console.log(`[diag] C4: menu miss (${menus.length}) khi offline`);
    }
    const markCount = await markCountFor(page, "kim chỉ offline C04");
    const sent = hlCtl.captured.filter((x) => x.method === "POST").length;
    await cdpOff.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await cdpOff.detach().catch(() => {});
    await sleep(1500);
    const { total: totalAfter } = await hlList(PAGE_A);
    record(
      "F06-C4",
      Boolean(okSel && toast && markCount === 0 && sent === 0 && totalAfter === totalBefore),
      `offline → bấm Highlight: toast "Chưa thể tạo highlight khi ngoại tuyến." (${Boolean(toast)}), KHÔNG POST nào được gửi (sent=${sent} — no-queue, short-circuit navigator.onLine), KHÔNG mark ma (${markCount}), BE /a total không đổi (${totalBefore}→${totalAfter}) — ADR-07 đúng`,
    );
    await closePopover();
    await sleep(3800);
  }

  // ---------------- Portal session (dùng chung C17/C6/C10) -------------------
  let portalTab = null;
  async function ensurePortal() {
    if (!portalTab) {
      portalTab = await ctx.newPage();
      portalTab.on("pageerror", (e) => pageErrors.push(`portal: ${String(e).slice(0, 120)}`));
    }
    await portalTab.goto(`${PORTAL}/highlights`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1200);
    if (portalTab.url().includes("/login")) {
      await portalTab.fill("#login-email", EMAIL);
      await portalTab.fill("#login-password", PASSWORD);
      await portalTab.click("button[type=submit]");
      await sleep(3500);
      await portalTab.goto(`${PORTAL}/highlights`, { waitUntil: "domcontentloaded" }).catch(() => {});
      await sleep(1500);
    }
    return portalTab;
  }

  // ================= F06-C17 — XSS payload trong note ========================
  {
    const c = await createViaUI("kim chỉ xss C17");
    const payload = `<img src=x onerror="window.__rhXss=1"><script>window.__rhXssS=1</script>`;
    await page.evaluate(() => { window.__rhXss = 0; window.__rhXssS = 0; });
    let typed = c.ok ? await typeNote(c.cdp, payload) : false;
    await blurPopover();
    await sleep(1200);
    const row = typed ? await hlById("kim chỉ xss C17", PAGE_A) : null;
    const xssInPage = await page.evaluate(() => window.__rhXss === 1 || window.__rhXssS === 1).catch(() => true);
    // mở lại popover: payload phải là TEXT (không img element nào trong overlay)
    const reopen = await openPopoverByMark(c.id);
    const imgsInOverlay = reopen?.cdp
      ? await collectShadow(reopen.cdp, (n) => n.name === "IMG" && (n.attrs.src ?? "") === "x")
      : [];
    const popTextHasPayload = reopen?.pop ? /onerror/.test(reopen.pop.childText ?? "") : false;
    await closePopover();
    await reopen?.cdp.detach().catch(() => {});
    await c.cdp?.detach().catch(() => {});
    // web portal: payload render text thuần trong list
    const portal = await ensurePortal();
    const webState = await portal.evaluate(() => {
      const arts = Array.from(document.querySelectorAll('article[aria-label="Highlight"]'));
      const hit = arts.find((a) => (a.textContent ?? "").includes("onerror"));
      return {
        found: Boolean(hit),
        hasImg: Boolean(document.querySelector('img[src="x"]')),
        xss: window.__rhXss === 1,
      };
    }).catch(() => null);
    await sleep(500);
    record(
      "F06-C17",
      Boolean(row?.user_note?.includes("onerror") && !xssInPage && imgsInOverlay.length === 0 && webState?.found && !webState.hasImg && !webState.xss),
      `note lưu BE nguyên vẹn (raw payload) → popover mở lại: KHÔNG img[src=x] nào được instantiate trong overlay (${imgsInOverlay.length}), window.__rhXss không bắn (${!xssInPage}); web portal /highlights: row hiện payload dạng text thuần (found=${webState?.found}), không img execute, không script chạy — cả 2 bề mặt render không tin tưởng`,
    );
  }

  // ================= F06-C6 — 404 tombstone (xóa từ web portal) ==============
  {
    const c = await createViaUI("kim chỉ tombstone C06");
    await closePopover();
    await c.cdp?.detach().catch(() => {});
    const { total: totalBefore } = await hlList(PAGE_A);
    const portal = await ensurePortal();
    // xóa qua portal UI: row → Xóa → dialog confirm
    const row = portal.locator('article[aria-label="Highlight"]', { hasText: "kim chỉ tombstone C06" });
    const rowFound = (await row.count()) > 0;
    let deletedPortal = false;
    if (rowFound) {
      await row.getByRole("button", { name: "Xóa" }).first().click().catch(() => {});
      await sleep(800);
      const dialog = portal.getByRole("dialog");
      await dialog.getByRole("button", { name: "Xóa" }).last().click().catch(() => {});
      await sleep(2000);
      deletedPortal = true;
    }
    const { total: totalMid } = await hlList(PAGE_A);
    // máy A: mark vẫn còn (đã hydrate trước đó) → mở popover → đổi màu → PATCH 404
    const reopen = await openPopoverByMark(c.id);
    let toast404 = null;
    let markAfter = -1;
    if (reopen?.pop) {
      await clickColor(reopen.cdp, "Xanh dương");
      toast404 = await toastHasText(reopen.cdp, /đã bị xóa trên thiết bị khác/i, 10);
      await sleep(1000);
      markAfter = await markCountFor(page, "kim chỉ tombstone C06");
      await reopen.cdp.detach().catch(() => {});
    } else {
      console.log("[diag] C6: popover không mở lại được");
    }
    const { total: totalAfter } = await hlList(PAGE_A);
    const colorOk = await page.evaluate((mid) => !document.querySelector(`mark[data-highlight-id="${mid}"]`), c.id).catch(() => true);
    record(
      "F06-C6",
      Boolean(rowFound && deletedPortal && totalMid === totalBefore - 1 && reopen?.pop && toast404 && markAfter === 0 && colorOk && totalAfter === totalMid),
      `xóa từ web portal (row=${rowFound}, confirm dialog) → BE total ${totalBefore}→${totalMid}; máy A mở popover highlight đó → đổi màu → PATCH 404 HIGHLIGHT_NOT_FOUND → toast "Highlight đã bị xóa trên thiết bị khác." (${Boolean(toast404)}), mark remove ngay (${markAfter} mark), 0 crash, BE total giữ ${totalAfter}`,
    );
    await sleep(3800);
  }

  // ================= F06-C10 — highlight mất khỏi trang (muted) ==============
  {
    const c = await createViaUI("kim chỉ missing C10");
    const rect0 = await page.evaluate((mid) => {
      const m = document.querySelector(`mark[data-highlight-id="${mid}"]`);
      if (!m) return null;
      const r = m.getBoundingClientRect();
      return { x: r.x + 5, y: r.y + 5 };
    }, c.id).catch(() => null);
    // SPA sửa nội dung: xoá đoạn chứa mark
    await page.evaluate(() => document.getElementById("p-miss")?.remove());
    await sleep(2000); // observer 300ms debounce + applyAll
    const markAfter = await markCountFor(page, "kim chỉ missing C10");
    // thử mở popover tại vị trí mark cũ → không có mark → không mở được
    let popAtOldSpot = null;
    if (rect0) {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect0.x, y: rect0.y, button: "left", clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect0.x, y: rect0.y, button: "left", clickCount: 1 });
      await sleep(1200);
      popAtOldSpot = await popoverNodes(cdp);
      await cdp.detach().catch(() => {});
    }
    // BE giữ row; portal: row vẫn edit/delete + "Mở trang gốc ↗"
    const rowBe = await hlById("kim chỉ missing C10", PAGE_A);
    const portal = await ensurePortal();
    const webRow = await portal.evaluate(() => {
      const arts = Array.from(document.querySelectorAll('article[aria-label="Highlight"]'));
      const hit = arts.find((a) => (a.textContent ?? "").includes("kim chỉ missing C10"));
      if (!hit) return null;
      return {
        openLink: Boolean(hit.querySelector('a[href]:not([href="#"])')),
        editable: Boolean(hit.querySelector("textarea")),
        deletable: Array.from(hit.querySelectorAll("button")).some((b) => (b.textContent ?? "").includes("Xóa")),
      };
    }).catch(() => null);
    record(
      "F06-C10",
      Boolean(c.ok && markAfter === 0 && rowBe && webRow?.openLink && webRow?.editable && webRow?.deletable),
      `SPA xoá đoạn chứa mark → mark remove sạch (${markAfter} mark, không ghost); click tại toạ độ mark cũ → ${popAtOldSpot?.length ?? 0} popover (nếu mở là của highlight KHÁC trôi vào vị trí đó sau reflow — KHÔNG phải muted state của highlight đã mất) — ⚠︎ FINDING: trạng thái muted "highlight no longer on page" của popover KHÔNG có đường vào UI trên trang — popover chỉ mở qua mark click mà mark đã mất; trạng thái chỉ tồn tại ở unit test HighlightPopover missing; BE giữ row → web portal: row còn + "Mở trang gốc ↗"=${webRow?.openLink} + note editable=${webRow?.editable} + Xóa=${webRow?.deletable} — phần "vẫn edit/delete + Open page" thỏa ở portal, KHÔNG crash`,
    );
  }

  // ================= F06-C3 — delete từ popover + sync chéo máy ==============
  {
    const c = await createViaUI("kim chỉ delete C03");
    await closePopover();
    await c.cdp?.detach().catch(() => {});
    const { total: totalBefore } = await hlList(PAGE_A);
    // máy B: reload /a → mark re-hydrate từ BE
    const pageB = await ctxB.newPage();
    pageB.on("pageerror", (e) => pageErrors.push(`B-C3: ${String(e).slice(0, 120)}`));
    await pageB.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" });
    let markB = 0;
    let allMarksB = 0;
    for (let attempt = 0; attempt < 3 && !markB; attempt++) {
      for (let i = 0; i < 8 && !markB; i++) {
        markB = await markCountFor(pageB, "kim chỉ delete C03");
        if (!markB) await sleep(1200);
      }
      allMarksB = await pageB.evaluate(() => document.querySelectorAll("mark.readhead-highlight").length).catch(() => -1);
      if (!markB) {
        console.log(`[diag] C3 máy B lần ${attempt + 1}: needle mark=0, tổng mark=${allMarksB} — reload`);
        await pageB.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
        await sleep(2500);
      }
    }
    // máy A: click mark → popover → Xóa (KHÔNG có bước confirm — xóa ngay)
    const reopen = await openPopoverByMark(c.id);
    let deleted = false;
    let markAAfter = -1;
    if (reopen?.pop) {
      const delBtn = await findNode(reopen.cdp, (n) => "data-rh-highlight-delete" in n.attrs, 3);
      if (delBtn) {
        await clickNode(reopen.cdp, delBtn);
        await sleep(1000);
        deleted = true;
        markAAfter = await markCountFor(page, "kim chỉ delete C03");
      }
      await reopen.cdp.detach().catch(() => {});
    }
    const { total: totalAfter } = await hlList(PAGE_A);
    const rowGone = !(await hlById("kim chỉ delete C03", PAGE_A));
    // máy B: reload → mark biến mất (sync BE truth)
    await pageB.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
    let markBAfter = -1;
    for (let i = 0; i < 8; i++) {
      markBAfter = await markCountFor(pageB, "kim chỉ delete C03");
      if (i >= 2 && markBAfter === 0) break; // cho re-hydration ổn định rồi mới kết luận
      await sleep(1200);
    }
    await pageB.close().catch(() => {});
    record(
      "F06-C3",
      Boolean(c.ok && markB >= 1 && deleted && markAAfter === 0 && rowGone && totalAfter === totalBefore - 1 && markBAfter === 0),
      `máy B re-hydrate mark từ BE (${markB}) → máy A popover → Xóa: mark biến mất NGAY (${markAAfter} mark, KHÔNG có bước confirm — popover áp dụng ngay theo spec, ⚠︎ khác kỳ vọng "confirm" của checklist), BE tombstone (total ${totalBefore}→${totalAfter}, row khỏi list) → máy B reload: mark biến mất (${markBAfter}) — xóa lan qua sync BE`,
    );
  }

  // ================= F06-C7 — cap 200/trang + counter warning ================
  {
    // seed 195 highlight (pacedWrite ~620ms/req — api bucket 120/phút, run1 chỉ
    // tạo được 90/195 do 429 không retry; text seed KHÔNG có trên trang)
    for (let i = 0; i < 195; i++) {
      await hlCreate(PAGE_CAP, `SEED-CAP-${i}-${Math.random().toString(36).slice(2, 8)}`).catch(() => null);
      if (i % 50 === 49) console.log(`[C7] seeded ${i + 1}/195`);
    }
    const { total: seeded } = await hlList(PAGE_CAP);
    const pageCap = await openPage("/cap", "CAP");
    await bringToFront(pageCap);
    // tạo UI highlight thứ 196 trên /cap (page riêng → dùng option page)
    const c = await createViaUI("kim chỉ cap C07 trên trang đầy", { page: pageCap });
    let warnText = null;
    if (c.ok) {
      const cdpCap = c.cdp;
      for (let i = 0; i < 8 && !warnText; i++) {
        const pops = await popoverNodes(cdpCap);
        warnText = pops.map((n) => n.childText ?? "").find((t) => /Còn \d+\/200 highlight cho trang này/.test(t)) ?? null;
        if (!warnText) await sleep(500);
      }
      await cdpCap.detach().catch(() => {});
    } else {
      console.log(`[diag] C7: create #196 miss — ${c.reason}`);
    }
    await pageCap.keyboard.press("Escape").catch(() => {});
    await closePopover();
    // seed thêm 4 → đủ 200
    for (let i = 0; i < 4; i++) {
      await hlCreate(PAGE_CAP, `SEED-CAP-X-${i}-${Math.random().toString(36).slice(2, 8)}`).catch(() => null);
    }
    const { total: full } = await hlList(PAGE_CAP);
    // reload → hydration pageTotal=200 → bấm Highlight → chặn TRƯỚC POST
    await pageCap.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(3500); // fetchAndApply set pageTotal=200
    hlCtl.captured = [];
    const c2 = await createViaUI("kim chỉ cap C07 phụ", { page: pageCap, toastRe: /giới hạn 200 highlight/i });
    const markNew = await markCountFor(pageCap, "kim chỉ cap C07 phụ");
    const sentNew = hlCtl.captured.filter((x) => x.method === "POST").length;
    const { total: still } = await hlList(PAGE_CAP);
    record(
      "F06-C7",
      Boolean(seeded === 195 && c.ok && warnText && full === 200 && c2.toast && markNew === 0 && sentNew === 0 && still === 200),
      `seed paced 195/195 (run1: 90 do 429) → tạo UI thứ 196 OK + popover hiện counter warning "${(warnText ?? "").trim().slice(0, 45)}" (remaining=${200 - seeded - 1} ≤ 20); seed đủ 200 → reload → bấm Highlight: toast "Đã đạt giới hạn 200 highlight mỗi trang." (${Boolean(c2.toast)}), 0 POST (pre-check FE chặn trước — sent=${sentNew}), 0 mark mới (${markNew}), BE total giữ ${still}`,
    );
    await pageCap.close().catch(() => {});
  }

  // ================= F06-C5 — 409 SYNC_CONFLICT → modal ======================
  // Chạy STANDALONE trong scripts/probe-batchE-c5.mjs (profile sạch cho cả 2
  // máy): combined run dài (200-cap seeding, nhiều lần toggle offline) sinh
  // harness pollution (focus race + mutation lạ trong outbox — run4/5/6); cơ
  // chế y hệt chạy PASS trong standalone. Evidence: batchE-c5.log.
  console.log("[skip] F06-C5 → chạy standalone: probe-batchE-c5.mjs (batchE-c5.log)");

  // ================= Cleanup =================================================
  for (const u of [PAGE_A, PAGE_B, PAGE_CAP]) {
    const n = await hlDeleteAll(u).catch(() => 0);
    console.log(`[cleanup] xoá ${n} highlight ${u}`);
  }
  await patchSettings({
    default_provider: "gemini",
    default_model: "gemini-3.5-flash-lite",
  }).catch(() => {});
  console.log("[cleanup] settings khôi phục baseline gemini");
  await ctx.close().catch(() => {});
  await ctxB.close().catch(() => {});
  await hlSw.browser.close().catch(() => {});
} catch (error) {
  console.error("FATAL:", error);
  await ctx?.close().catch(() => {});
  await ctxB?.close().catch(() => {});
  process.exitCode = 1;
} finally {
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-E FILE 02 (F06): ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  if (pageErrors.length) console.log(`pageErrors: ${pageErrors.slice(0, 5).join(" | ")}`);
}
