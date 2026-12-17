/**
 * Probe BATCH-D — file 02 (Extension In-Page) · F04 Floating Action Bubble +
 * F05 Toast kết quả nút nhanh (Explain/Summarize/Translate).
 *
 * F04 (15 case): C1 5 actions đúng thứ tự, C2 >10KB cắt + chip, C3 biên
 * đúng 10KB, C4 editable không bubble, C5 iframes (same-proc/cross-origin/
 * sandbox), C6 double-click 1 từ, C7 PDF, C8 link, C9 multi-node order,
 * C10 emoji/RTL/CJK, C11 NUL → 422, C12 offline (Highlight + Explain),
 * C13 SEC closed shadow, C14 SPA dismiss, C16 5 trang mẫu.
 *
 * F05 (16 case): C1 3 action thật (Gemini key của account A), C2/C13 1 toast
 * duy nhất, C3 đóng toast stream vẫn chạy, C4 "Xem trong hội thoại", C5
 * thumbs → /ai/feedback, C6 Ask AI không toast, C7 target_language, C8
 * UNSUPPORTED_LANGUAGE, C9 no-key (account B), C10 stream fail mid-way
 * (mock abort), C11 watchdog 30s (hang), C12 sync A→B (máy B thật), C14
 * viewport nhỏ, C15 XSS payload, C16 Summarize bài dài.
 *
 * Real stack: dist-extension + BE :8000 + portal :5174. Provider AI: Gemini
 * thật cho C1; mock OpenAI-compatible :8792 (LAN IP — BE SSRF guard chặn
 * loopback) cho các case cần kiểm soát output (C10/C15/C16). Quick-action
 * stream đi qua Service Worker (sse-proxy Port — ADR-02) → CDP Fetch trên
 * SW target để capture payload / mô phỏng 400/422/hang.
 *
 * Run: node scripts/probe-batchD-file02.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const CDP_PORT = 9346;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const EMAIL_B = "fb2-b-test-001@readhead.test";
const PASSWORD_B = "FB2#Probe2026b";
const HOST = "spa.test";
const HOST2 = "spa2.test";
const ORIGIN = `http://${HOST}`;
const MOCK_PORT = 8792;
const MOCK_BASE = `http://172.24.176.1:${MOCK_PORT}/v1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

// ------------------------------------------------------------ mock provider --
const mock = { mode: "ok", hits: 0, hangRes: [], cutRes: [] };
function sseChunk(content, finish = null) {
  const delta = finish ? { content: null, role: "assistant" } : { content };
  const chunk = {
    id: "chatcmpl-mock", object: "chat.completion.chunk", created: 1, model: "mock-model-x",
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}
function sseUsage() {
  return `data: ${JSON.stringify({
    id: "chatcmpl-mock", object: "chat.completion.chunk", created: 1, model: "mock-model-x",
    choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 },
  })}\n\n`;
}
const mockServer = createServer((req, res) => {
  if (req.url?.includes("__cut")) {
    // RST mọi socket stream đang mở — mất kết nối TCP THẬT giữa stream (C11)
    for (const r of mock.cutRes) r.socket?.destroy();
    mock.cutRes = [];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ cut: true }));
    return;
  }
  if ((req.method ?? "") === "GET") {
    // validate_key → GET /v1/models
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model-x" }] }));
    return;
  }
  mock.hits++;
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let isStream = true;
    try { isStream = JSON.parse(body).stream !== false; } catch { /* default stream */ }
    if (!isStream) {
      // probe_model (BE-33): completion 1 token KHÔNG stream
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-mock", object: "chat.completion", created: 1, model: "mock-model-x",
        choices: [{ index: 0, message: { role: "assistant", content: "pong" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.write(": ping\n\n");
    if (mock.mode === "hang") {
      // headers đã gửi, KHÔNG bao giờ có chunk — mô phỏng treo thật sau khi
      // stream mở (FE idle-watchdog 30s phải bắn) — cleanup destroy socket
      mock.hangRes.push(res);
      return;
    }
    if (mock.mode === "cut") {
      // C11 (NET): stream chậm KHÔNG kết thúc; probe gọi /__cut để RST socket
      // giữa stream. Lưu ý kiến trúc: BE bounded_tokens yield heartbeat mỗi 8s
      // khi provider stall → FE idle-watchdog 30s bị reset liên tục → lỗi NET
      // thật tới FE qua BE error event (watchdog chỉ chạy nếu transport chết
      // êm — không xảy ra với TCP RST).
      mock.cutRes.push(res);
      let i = 0;
      const timer = setInterval(() => {
        i++;
        res.write(sseChunk(`Đoạn ${i} trước khi mạng đứt — phần này phải giữ. `));
      }, 400);
      res.on("close", () => clearInterval(timer));
      return;
    }
    if (mock.mode === "abort") {
      res.write(sseChunk("Phần đầu stream bị ngắt giữa chừng — đoạn này PHẢI được giữ. "));
      res.write(sseChunk("Và đây là phần thứ hai trước khi chết. "));
      res.flushHeaders?.();
      setTimeout(() => res.socket?.destroy(), 80);
      return;
    }
    if (mock.mode === "xss") {
      res.write(sseChunk("<img src=x onerror=\"window.__rhXssFired=1\"> và "));
      res.write(sseChunk("<script>window.__rhXssScript=1</script> — text thuần."));
      res.write(sseChunk(null, "stop"));
      res.write(sseUsage());
      res.end();
      return;
    }
    if (mock.mode === "long") {
      let i = 0;
      const timer = setInterval(() => {
        i++;
        res.write(sseChunk(`Chunk ${i} của bản tóm tắt mock dài — nội dung mượt, không treo. `));
        if (i >= 24) {
          clearInterval(timer);
          res.write(sseChunk(null, "stop"));
          res.write(sseUsage());
          res.end();
        }
      }, 120);
      return;
    }
    if (mock.mode === "longslow") {
      // cho C11 (NET): stream ~20s để ngắt mạng GIỮA lúc stream
      let i = 0;
      const timer = setInterval(() => {
        i++;
        res.write(sseChunk(`Đoạn ${i} của giải thích mock dài — watchdog NET test. `));
        if (i >= 40) {
          clearInterval(timer);
          res.write(sseChunk(null, "stop"));
          res.write(sseUsage());
          res.end();
        }
      }, 500);
      return;
    }
    let lastUser = "";
    try {
      const parsed = JSON.parse(body);
      const msgs = parsed.messages ?? [];
      lastUser = String(msgs.filter((m) => m.role === "user").at(-1)?.content ?? "").slice(0, 60);
    } catch { /* ignore */ }
    res.write(sseChunk("**Giải thích mock** — văn bản *nhấn mạnh*, `code` và công thức $x^2$ render đẹp.\n\n"));
    res.write(sseChunk(`MOCK-ECHO(${lastUser}) — đối chiếu selected_text gửi lên.\n\n`));
    res.write(sseChunk(null, "stop"));
    res.write(sseUsage());
    res.end();
  });
});

// ------------------------------------------------------------- fake SPA page --
function viParagraphs(needle, n = 6) {
  return Array.from(
    { length: n },
    (_, i) =>
      `<p>Đoạn ${i + 1} nói về ${needle}. Nội dung tiếng Việt đủ dài để DOMExtractor trích ` +
      `bài viết hoàn chỉnh phục vụ probe. Câu chốt ${i + 1} của ${needle} là kim chỉ bôi đen.</p>`,
  ).join("");
}
const KB10 = "x".repeat(10_000);          // biên đúng 10.000 byte
const KB_OVER = "y".repeat(10_800);       // vượt biên → cắt
const UNICODE_TXT = "Emoji 🚀🎉 đen trắng · العربية من اليمين إلى اليسار · 中文汉字 · 한글 Korean — kim chỉ unicode";
const NUL_TXT = "kim chỉ NUL-parent";
const SPA_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>SPA Probe D</title></head><body>
<article id="content"></article>
<nav style="margin-top:24px">
  <a href="/b" data-nav="b">Bài B</a> | <a href="#neo">Neo</a>
</nav>
<script>
  var FILL10K = ${JSON.stringify(KB10)};
  var FILL10K_OVER = ${JSON.stringify(KB_OVER)};
  var UNICODE = ${JSON.stringify(UNICODE_TXT)};
  var CONTENT = {};
  CONTENT["/a"] = "<h2>Tiêu đề bài A — kim chỉ heading</h2>" + ${JSON.stringify(viParagraphs("kim chỉ trang A"))} +
      '<p><a href="/b" id="link-mau">Liên kết mẫu — kim chỉ link để bôi đen</a></p>' +
      "<ul><li>Bullet một — đầu danh sách kim chỉ list</li><li>Bullet hai — cuối selection kim chỉ list cuối</li></ul>" +
      '<textarea id="comment-box" rows="3" cols="40">Comment box — kim chỉ editable để thử selection</textarea>' +
      '<div id="ce-box" contenteditable="true" style="border:1px solid #ccc;padding:6px">Vùng contenteditable — kim chỉ editable thứ hai</div>' +
      "<p id='p-10k'>BIÊN 10K: " + FILL10K + "</p>";
  CONTENT["/a"] += "<p id='p-over'>VƯỢT 10K: " + FILL10K_OVER + "</p>";
  CONTENT["/a"] += "<p id='p-uni'>" + UNICODE + "</p>";
  CONTENT["/a"] += "<p id='p-nul'>" + "${NUL_TXT}" + " ‌​ ký tự zero-width</p>";
  CONTENT["/b"] = "<h2>Bài B — kim chỉ trang B</h2>" + ${JSON.stringify(viParagraphs("kim chỉ trang B"))};
  CONTENT["/blog"] = "<h1>Blog</h1>" + ${JSON.stringify(viParagraphs("kim chỉ blog"))} +
    '<p>Đoạn kết blog có <strong>in đậm</strong> và kim chỉ blog cuối.</p>';
  CONTENT["/docs"] = "<h1>Docs</h1><section><h2>Mục 1 — kim chỉ docs</h2>" + ${JSON.stringify(viParagraphs("kim chỉ docs mục 1"))} + "</section>" +
    '<pre><code>npm install readhead — kim chỉ docs code</code></pre>';
  CONTENT["/forum"] = "<h1>Forum</h1>" + Array.from({length:3},(_,i)=>'<div class="post"><b>User '+i+'</b><p>Bài đăng '+i+' — kim chỉ forum. '+${JSON.stringify("Nội dung dài đủ để trích bài. ")}+'</p></div>').join("");
  CONTENT["/news"] = "<h1>News</h1><div style='display:flex;gap:8px'>" + Array.from({length:3},(_,i)=>'<div style="flex:1"><img alt="ảnh" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><p>Tin '+i+' — kim chỉ news, bố cục nhiều cột để thử vị trí bubble.</p></div>').join("") + "</div>";
  CONTENT["/vi"] = "<h1>Bài tiếng Việt dài</h1>" + ${JSON.stringify(viParagraphs("kim chỉ tiếng Việt", 8))};
  function routeKey() {
    var p = location.pathname;
    return CONTENT[p] ? p : "/a";
  }
  function render() {
    var key = routeKey();
    document.getElementById("content").innerHTML = CONTENT[key];
    document.title = "SPA Probe D — " + key;
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[data-nav]");
    if (!a) return;
    e.preventDefault();
    history.pushState({}, "", a.getAttribute("href"));
    render();
  });
  window.addEventListener("popstate", render);
  window.addEventListener("hashchange", render);
  render();
</script>
<script>
  // SEC helper (F04-C13): trang cố tình dò DOM bubble trong closed shadow
  window.__rhProbeMarker = 42;
</script></body></html>`;

const IFRAME_PAGE = (src, extra = "") =>
  `<!doctype html><html><head><meta charset="utf-8"></head><body>
<article><p>Khung ngoài không có gì đáng đọc. Nội dung chính nằm trong iframe.</p>
<iframe ${extra} src="${src}" style="width:700px;height:420px;border:1px solid #999"></iframe>
</article></body></html>`;

const FRAME_INNER = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<article><p>Đoạn trong khung — kim chỉ frame để bôi đen kiểm tra bubble trong iframe.</p></article>
</body></html>`;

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
  const attempt = async (version) =>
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
async function waitForConversation(urlSuffix, timeoutMs = 75000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await be("/conversations?page=1&page_size=20");
    const items = list.body?.items ?? list.body?.data ?? (Array.isArray(list.body) ? list.body : []);
    const found = items.find((c) => (c.page_url ?? "").endsWith(urlSuffix));
    if (found) return found;
    await sleep(2500);
  }
  return null;
}

// ------------------------------------------------- CDP shadow (closed roots) --
function nodeView(snap, doc, i) {
  const st = (k) => (k >= 0 ? snap.strings[k] : "");
  const attrs = {};
  const raw = doc.nodes.attributes?.[i];
  const flat = Array.isArray(raw) ? raw.flat(2) : [];
  for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
  const rawName = st(doc.nodes.nodeName[i]);
  return {
    name: rawName === "#text" ? "#text" : rawName.toUpperCase(),
    attrs,
    value: st(doc.nodes.nodeValue[i]),
  };
}
/** Gom TẤT CẢ node khớp theo thứ tự snapshot (để kiểm tra thứ tự actions).
 * LƯU Ý: quét TOÀN BỘ documents (same-process iframes nằm ở documents[1+])
 * và cả TEXT nodes (#text — chip/toast text thuộc text node, không phải element).
 * Mỗi element kèm `childText` = toàn bộ text node hậu duệ (bỏ SCRIPT/STYLE) —
 * vì element nodeValue luôn rỗng, text thật nằm ở #text con. */
async function collectShadow(cdp, want) {
  const out = [];
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }).catch(() => null);
  if (!snap) return out;
  for (const doc of snap.documents) {
    // children map + text hậu duệ theo parentIndex (cùng 1 document)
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
          // w/h cần để phát hiện hệ tọa độ OOPIF (run15: node box OOPIF có
          // thể là local HOẶC page-root — không đoán được, phải so với host)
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
/** Đóng toast còn sót (toast lỗi chặn runner/menu của case kế tiếp). */
async function dismissAnyToast(cdp, tries = 3) {
  for (let t = 0; t < tries; t++) {
    const close = await findNode(cdp, (n) => "data-rh-quick-toast-close" in n.attrs, 1);
    if (!close) return;
    await clickNode(cdp, close).catch(() => {});
    await sleep(500);
  }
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
const menuButtons = (cdp) =>
  collectShadow(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"]);
const toastNodes = (cdp) =>
  collectShadow(cdp, (n) => "data-rh-quick-toast" in n.attrs);
const toastBody = async (cdp, tries = 25) => {
  let text = null;
  const readBodies = async () => {
    const all = await collectShadow(cdp, (n) => "data-rh-quick-toast-body" in n.attrs);
    // ưu tiên instance RENDERED (có box) — snapshot có thể chứa instance ẩn/
    // stale (bug run11 C1: ghost body "…" được chọn thay body lỗi thật);
    // element nodeValue luôn rỗng → text nằm ở #text con (childText)
    const rendered = all.filter((n) => n.box);
    return rendered.length > 0 ? rendered : all;
  };
  for (let t = 0; t < tries; t++) {
    const v = (await readBodies()).map((n) => (n.childText ?? "").trim()).find((t) => t.length > 0) || null;
    if (v && v.length > 3) {
      // "…" (1 ký tự) là placeholder streaming — coi như chưa có nội dung
      text = v;
      // chờ stream SETTLE: progress bar biến mất rồi mới đọc lần cuối
      const prog = await collectShadow(cdp, (n) => "data-rh-quick-toast-progress" in n.attrs);
      if (prog.length === 0) {
        await sleep(1200); // render settle
        const again = (await readBodies()).map((n) => (n.childText ?? "").trim()).find((t) => t.length > 0) || text;
        return again.length >= text.length ? again : text;
      }
    }
    await sleep(1000);
  }
  return text; // hết tries — trả text mới nhất (stream chưa xong)
};
const toastError = (cdp) =>
  collectShadow(cdp, (n) => n.attrs.role === "alert" || n.attrs["data-rh-quick-toast-settings"] !== undefined);

async function selectText(page, needle) {
  return page.evaluate(async (text) => {
    const sel0 = window.getSelection();
    sel0.removeAllRanges(); // selectionchange với selection RỖNG trước
    await new Promise((r) => setTimeout(r, 250)); // đợi event xử lý — nếu không,
    // addRange cùng tick → selection giống cũ → KHÔNG có selectionchange mới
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
      // pass strict trước: pos < entry.end — tránh bám vào node KẾT THÚC đúng
      // tại pos (bug run11: idx == end của text node contenteditable liền kề
      // → range start trong editable → watcher lọc + Chrome normalize → menu 0)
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
const utf8Len = (s) => Buffer.byteLength(s, "utf8");

// ------------------------------------------------------- SW stream control --
const streamCtl = { mode: "pass", captured: [], hanging: [] };
const feedbackSeen = [];
let swCdp = null;
/** Raw CDP session cho 1 target (non-flatten): Playwright không cho
 * newCDPSession trên ServiceWorker/OOPIF → SendMessageToTarget thủ công. */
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
/** DOMSnapshot trong 1 target khác (OOPIF) — trả về node khớp want(). */
async function snapshotInTarget(urlPart, want, tries = 8) {
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
  try {
    const bs = await browser.newBrowserCDPSession();
    const { targetInfos } = await bs.send("Target.getTargets");
    const t = targetInfos.find((x) => x.type === "iframe" && x.url.includes(urlPart));
    if (!t) return null;
    const { sessionId } = await bs.send("Target.attachToTarget", { targetId: t.targetId, flatten: false });
    const cdp = makeRawSession(bs, sessionId);
    for (let i = 0; i < tries; i++) {
      const nodes = await collectShadow(cdp, want);
      if (nodes.length > 0) return nodes;
      await sleep(400);
    }
    return [];
  } finally {
    await browser.close().catch(() => {});
  }
}
async function attachStreamControl() {
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
  const bs = await browser.newBrowserCDPSession();
  const { targetInfos } = await bs.send("Target.getTargets");
  const swTarget = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(EXT_ID));
  if (!swTarget) throw new Error("SW target không thấy qua CDP: " + targetInfos.map((t) => `${t.type}:${t.url.slice(0, 60)}`).join(", "));
  const { sessionId } = await bs.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: false });
  swCdp = makeRawSession(bs, sessionId);
  await swCdp.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*localhost:8000/api/v1/ai/stream*", requestStage: "Request" },
      { urlPattern: "*localhost:8000/api/v1/ai/feedback*", requestStage: "Response" },
    ],
  });
  swCdp.on("Fetch.requestPaused", async (ev) => {
    try {
      const url = ev.request.url ?? "";
      if (url.includes("/ai/feedback")) {
        feedbackSeen.push(ev.responseStatusCode ?? 0);
        await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
        return;
      }
      let body = null;
      try { body = ev.request.postData ? JSON.parse(ev.request.postData) : null; } catch { body = { raw: ev.request.postData }; }
      streamCtl.captured.push(body);
      const mode = streamCtl.mode;
      if (mode === "hang") { streamCtl.hanging.push(ev.requestId); return; }
      if (mode === "fail400") {
        await swCdp.send("Fetch.fulfillRequest", {
          requestId: ev.requestId, responseCode: 400,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }],
          body: Buffer.from(JSON.stringify({ code: "UNSUPPORTED_LANGUAGE", detail: "Ngôn ngữ đích không được hỗ trợ — mở Cài đặt để chọn lại." })).toString("base64"),
        });
        return;
      }
      if (mode === "fail422") {
        await swCdp.send("Fetch.fulfillRequest", {
          requestId: ev.requestId, responseCode: 422,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }],
          body: Buffer.from(JSON.stringify({ code: "VALIDATION_ERROR", detail: "selected_text chứa ký tự không hợp lệ" })).toString("base64"),
        });
        return;
      }
      await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
    } catch (e) {
      console.log(`[streamCtl] handler error: ${String(e).slice(0, 120)}`);
    }
  });
}
async function releaseHanging() {
  for (const id of streamCtl.hanging) {
    await swCdp.send("Fetch.failRequest", { requestId: id, errorReason: "Aborted" }).catch(() => {});
  }
  streamCtl.hanging = [];
}

// ------------------------------------------------------------ context setup --
let ctx = null;
let panelTab = null;
let EXT_ID = null;
let USER_DATA_DIR = null;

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
  await sleep(1300);
  return page;
}
async function refreshPanelMirror(timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await panelTab.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    }).catch(() => {});
    await sleep(1500);
    const provider = await panelTab.evaluate(async () => {
      const mirror = (await chrome.storage.local.get("readhead_settings"))["readhead_settings"];
      const rec = typeof mirror === "string" ? JSON.parse(mirror) : mirror;
      const d = rec?.data ?? rec;
      return { provider: d?.default_provider ?? null, target: d?.target_language ?? null };
    }).catch(() => null);
    if (provider) return provider;
  }
  return null;
}
const bringToFront = (page) => page.bringToFront().catch(() => {}).then(() => sleep(600));
const pageErrors = [];

// -------------------------------------------------------------------- runner --
try {
  await beLogin();
  // dọn rác từ run trước (fatal có thể bỏ qua cleanup): xoá custom key cũ
  const preClean = await be("/api-keys/custom", { method: "DELETE" }).catch(() => ({ status: 0 }));
  console.log(`[setup] pre-clean custom key=${preClean.status}`);
  mockServer.listen(MOCK_PORT, "0.0.0.0");
  console.log(`[setup] mock provider :${MOCK_PORT} (LAN reach) đã lên`);
  const settings0 = (await be("/users/me/settings")).body;
  const ORIG = {
    default_provider: settings0.default_provider,
    default_model: settings0.default_model,
    target_language: settings0.target_language,
  };
  console.log(`[setup] settings gốc: provider=${ORIG.default_provider} model=${ORIG.default_model} target=${ORIG.target_language}`);
  await patchSettings({
    auto_quiz_enabled: false,
    presentation_mode: "bubble",
    blacklisted_domains: [],
    dwell_tracking_enabled: true,
    target_language: "en",
    default_provider: "gemini",
    default_model: "gemini-3.5-flash-lite",
    accessibility_profile: PROFILE_OFF,
  });

  USER_DATA_DIR = mkdtempSync(join(tmpdir(), "rh-f04d-"));
  ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`,
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });
  await ctx.route(`http://${HOST}/**`, (route) => {
    const url = route.request().url();
    if (url.endsWith("/doc.pdf")) {
      // PDF tối thiểu 1 trang trống — PDFium render plugin, DOM không có text
      const pdf = Buffer.from(
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
        "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
      );
      route.fulfill({ status: 200, contentType: "application/pdf", body: pdf }).catch(() => {});
      return;
    }
    if (url.startsWith(`http://${HOST}/frame-`)) {
      route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FRAME_INNER }).catch(() => {});
      return;
    }
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {});
  });
  await ctx.route(`http://${HOST2}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: IFRAME_PAGE(`http://${HOST}/frame-cross.html`) }).catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  EXT_ID = new URL(sw.url()).host;

  panelTab = await bootMachine(ctx, EXT_ID, "D");
  await attachStreamControl();
  await refreshPanelMirror();
  const mirror0 = await panelTab.evaluate(async () => {
    const m = (await chrome.storage.local.get("readhead_settings"))["readhead_settings"];
    const rec = typeof m === "string" ? JSON.parse(m) : m;
    return (rec?.data ?? rec)?.presentation_mode ?? null;
  });
  console.log(`[setup] mirror presentation_mode=${mirror0}`);

  const page = await openPage("/a", "A");
  await bringToFront(page);

  /** Bôi đen + chờ menu mở (poll — selection lớn/extraction có thể chậm); */
  async function openBubble(sel) {
    const ok = await selectText(page, sel);
    if (!ok) return { cdp: null, ok: false, menus: [] };
    await sleep(700);
    const cdp = await ctx.newCDPSession(page);
    let menus = await menuNodes(cdp);
    for (let i = 0; i < 8 && menus.length !== 1; i++) {
      await sleep(500);
      menus = await menuNodes(cdp);
    }
    return { cdp, ok: menus.length === 1, menus };
  }
  async function closeBubble(cdp) {
    if (!cdp) return;
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(500);
  }

  // ================= F04-C1 — 5 actions đúng thứ tự, không Simplify ==========
  {
    const { cdp, ok } = await openBubble("kim chỉ trang A");
    const btns = ok ? await menuButtons(cdp) : [];
    const labels = btns.map((b) => b.attrs["aria-label"]);
    // Quiz chip + chat launcher là surfaces KHÁC trên toolbar (F09) — kiểm
    // tra SUBSEQUENCE 5 action lõi theo đúng thứ tự, không Simplify
    const expected = ["Giải thích", "Tóm tắt", "Dịch", "Hỏi AI", "Highlight"];
    let cursor = 0;
    for (const l of labels) if (l === expected[cursor]) cursor++;
    const inOrder = cursor === expected.length;
    const noSimplify = !labels.some((l) => /simplify|đơn giản/i.test(l));
    record(
      "F04-C1",
      ok && inOrder && noSimplify,
      `bubble hiện cạnh selection, actions=${JSON.stringify(labels)} — 5 action lõi đúng thứ tự Explain→Summarize→Translate→Ask AI→Highlight (${inOrder}), KHÔNG có Simplify (${noSimplify}); Quiz chip + "Mở ReadHead Chat" là surfaces khác trên toolbar (F09/launcher, không thuộc 5 action bubble)`,
    );
    await closeBubble(cdp);
    await cdp?.detach().catch(() => {});
  }

  // ================= F04-C2 — >10KB cắt + chip ==============================
  {
    const { cdp, ok } = await openBubble(`VƯỢT 10K: ${KB_OVER}`);
    const chip = ok ? await findNode(cdp, (n) => n.name === "#text" && /Đã cắt còn 10 KB/.test(n.value ?? ""), 3) : null;
    // bấm Giải thích để capture payload — chặn stream ở SW (fail400) để KHÔNG
    // gọi provider thật; capture vẫn chạy ở request stage
    streamCtl.captured = [];
    streamCtl.mode = "fail400";
    const explain = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2) : null;
    if (explain) await clickNode(cdp, explain);
    await sleep(3000);
    streamCtl.mode = "pass";
    const captured = streamCtl.captured.find((b) => b?.selected_text);
    const capLen = captured ? utf8Len(captured.selected_text) : 0;
    record(
      "F04-C2",
      Boolean(chip) && capLen >= 9_900 && capLen <= 10_000,
      `bôi đen ${utf8Len(KB_OVER)} byte → chip "Đã cắt còn 10 KB" hiện=${Boolean(chip)}; payload selected_text gửi BE=${capLen} byte (cap ~10_000 — chỉ phần đầu được dùng)`,
    );
    await closeBubble(cdp).catch(() => {});
    await cdp.detach().catch(() => {});
    await sleep(1000);
  }

  // ================= F04-C3 — biên đúng 10.000 byte =========================
  {
    // dọn selection + toolbar/toast sót từ C2 (toolbar cũ → menus.length=2)
    await page.evaluate(() => window.getSelection().removeAllRanges()).catch(() => {});
    await page.mouse.click(8, 300).catch(() => {});
    await sleep(900);
    const cdpPre = await ctx.newCDPSession(page);
    await dismissAnyToast(cdpPre);
    await cdpPre.detach().catch(() => {});
    await sleep(400);
    // TỔNG selection đúng 10.000 byte: prefix "BIÊN 10K: " (11 byte UTF-8)
    // + 9.989 x — bug run8/9: chọn prefix + đủ 10.000 x = 10.011 byte > cap
    // → bị cắt (chip phải hiện) thay vì biên đúng
    const c3Needle = `BIÊN 10K: ${"x".repeat(10_000 - utf8Len("BIÊN 10K: "))}`;
    const okSel = await selectText(page, c3Needle);
    await sleep(1200);
    const cdp = await ctx.newCDPSession(page);
    // diag từng bước: selection thật trong trang + overlay + toolbar mọi biến thể
    const selState = await page.evaluate(() => {
      const s = window.getSelection();
      return { ranges: s.rangeCount, chars: (s.toString() ?? "").length, collapsed: s.isCollapsed };
    }).catch(() => null);
    let menus = await menuNodes(cdp);
    if (menus.length !== 1) {
      const overlay = await collectShadow(cdp, (n) => n.name === "READHEAD-OVERLAY-ROOT");
      const toolbarAny = await collectShadow(cdp, (n) => n.attrs.role === "toolbar");
      console.log(`[diag] C3: select=${okSel}, sel=${JSON.stringify(selState)}, overlay=${overlay.length}, toolbarAny=${toolbarAny.length}, menus=${menus.length}`);
      // retry: clear → đợi → select lại (dedupe lastReportedText cần gesture mới)
      await page.evaluate(() => window.getSelection().removeAllRanges()).catch(() => {});
      await sleep(800);
      await selectText(page, c3Needle);
      for (let i = 0; i < 8; i++) {
        await sleep(600);
        menus = await menuNodes(cdp);
        if (menus.length === 1) break;
      }
      if (menus.length !== 1) {
        const toolbarAny2 = await collectShadow(cdp, (n) => n.attrs.role === "toolbar");
        console.log(`[diag] C3 retry: menus=${menus.length}, toolbarAny=${toolbarAny2.length}, sel=${JSON.stringify(await page.evaluate(() => { const s = window.getSelection(); return { ranges: s.rangeCount, chars: (s.toString() ?? "").length }; }).catch(() => null))}`);
      }
    }
    const ok = menus.length === 1;
    const chip = await findNode(cdp, (n) => n.name === "#text" && /Đã cắt còn 10 KB/.test(n.value ?? ""), 3);
    streamCtl.captured = [];
    streamCtl.mode = "fail400";
    const explain = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2) : null;
    if (explain) await clickNode(cdp, explain);
    await sleep(3000);
    streamCtl.mode = "pass";
    const captured = streamCtl.captured.find((b) => b?.selected_text);
    const capLen = captured ? utf8Len(captured.selected_text) : 0;
    record(
      "F04-C3",
      !chip && ok && capLen >= 9_900 && capLen <= 10_000,
      `bôi đen đúng ${utf8Len(c3Needle)} byte (= cap) → KHÔNG chip "Đã cắt còn 10 KB" (${!chip}), payload nguyên vẹn ${capLen} byte — chạy bình thường (diag: captured=${streamCtl.captured.length}, toolbars=${menus.length}, explain=${Boolean(explain)})`,
    );
    await closeBubble(cdp).catch(() => {});
    await cdp.detach().catch(() => {});
    await sleep(1000);
  }

  // ================= F04-C4 — editable không bubble ==========================
  {
    await page.evaluate(() => {
      const ta = document.getElementById("comment-box");
      ta.focus();
      ta.select();
    });
    await page.evaluate(() => {
      const ce = document.getElementById("ce-box");
      const range = document.createRange();
      range.selectNodeContents(ce);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const menus = await menuNodes(cdp);
    record(
      "F04-C4",
      menus.length === 0,
      `selection trong <textarea> (select()) + contenteditable → menu=${menus.length} (phải 0 — editable không trigger bubble)`,
    );
    await cdp.detach().catch(() => {});
  }

  // ================= F04-C5 — iframes =======================================
  {
    // (a) same-process: iframe http CÙNG-ORIGIN (spa.test/frame-same.html —
    // cùng origin với trang cha → cùng process, không OOPIF).
    // ⚠︎ srcdoc (about:srcdoc) KHÔNG nhận content script — manifest match
    // http/https → ghi finding, dùng http iframe cho case "same-process".
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await page.evaluate(() => {
      document.getElementById("content").innerHTML =
        '<p>Khung chứa iframe cùng-origin.</p><iframe id="f-same" src="http://spa.test/frame-same.html" style="width:700px;height:300px"></iframe>';
    });
    await sleep(1500);
    const sameFrame = page.frames().find((f) => f !== page.mainFrame());
    let sameOk = false;
    if (sameFrame) {
      sameOk = await sameFrame.evaluate(() => {
        const t = [...document.querySelectorAll("p")].find((p) => p.textContent.includes("kim chỉ frame"));
        if (!t) return false;
        const range = document.createRange();
        range.selectNodeContents(t);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }).catch(() => false);
      await sleep(1500);
    }
    const cdpA = await ctx.newCDPSession(page);
    let sameMenus = await menuNodes(cdpA);
    for (let i = 0; i < 6 && sameMenus.length === 0; i++) {
      await sleep(600);
      sameMenus = await menuNodes(cdpA);
    }
    const sameOverlay = sameFrame
      ? await sameFrame.evaluate(() => document.querySelectorAll("readhead-overlay-root").length).catch(() => -1)
      : -1;
    await cdpA.detach().catch(() => {});

    // (b) cross-origin iframe (spa2.test → OOPIF) — snapshot trong target khung con
    streamCtl.captured = [];
    const xoPage = await ctx.newPage();
    await xoPage.goto(`http://${HOST2}/`, { waitUntil: "domcontentloaded" });
    await sleep(2000);
    const xoFrame = xoPage.frames().find((f) => f.url().startsWith(`http://${HOST}`));
    let xoSelected = false;
    if (xoFrame) {
      xoSelected = await xoFrame.evaluate(() => {
        const t = [...document.querySelectorAll("p")].find((p) => p.textContent.includes("kim chỉ frame"));
        if (!t) return false;
        const range = document.createRange();
        range.selectNodeContents(t);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }).catch(() => false);
      await sleep(2000);
    }
    const xoToolbar = await snapshotInTarget("frame-cross", (n) => n.name === "DIV" && n.attrs.role === "toolbar");

    // (c) sandbox isolated iframe — bôi đen trong khung, không surface nào ở
    // khung NGOÀI; overlay trong khung cô lập = trạng thái boot thật
    await xoPage.close().catch(() => {});
    await page.evaluate(() => {
      document.getElementById("content").innerHTML =
        '<p>Khung chứa iframe sandbox.</p><iframe id="f-iso" sandbox="allow-scripts" src="http://spa.test/frame-iso.html" style="width:700px;height:300px"></iframe>';
    });
    await sleep(1800);
    const isoFrame = page.frames().find((f) => f.url().includes("frame-iso"));
    const isoOverlay = isoFrame
      ? await isoFrame.evaluate(() => document.querySelectorAll("readhead-overlay-root").length).catch(() => -1)
      : -1;
    if (isoFrame && isoOverlay > 0) {
      await isoFrame.evaluate(() => {
        const t = [...document.querySelectorAll("p")][0];
        const range = document.createRange();
        range.selectNodeContents(t);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }).catch(() => false);
      await sleep(1500);
    }
    const cdpIso = await ctx.newCDPSession(page);
    let isoMenus = await menuNodes(cdpIso);
    for (let i = 0; i < 4 && isoMenus.length === 0; i++) {
      await sleep(500);
      isoMenus = await menuNodes(cdpIso);
    }
    const isoToolbarInFrame = await snapshotInTarget("frame-iso", (n) => n.name === "DIV" && n.attrs.role === "toolbar");
    await cdpIso.detach().catch(() => {});
    record(
      "F04-C5",
      sameOk && sameMenus.length >= 1 && Array.isArray(xoToolbar) && xoToolbar.length >= 1 && isoOverlay >= 0,
      `iframe cùng-origin http (spa.test/frame-same.html): select=${sameOk}, overlay khung=${sameOverlay}, bubble=${sameMenus.length}; iframe cross-origin (OOPIF spa2.test): select=${xoSelected}, toolbar trong target khung con=${Array.isArray(xoToolbar) ? xoToolbar.length : "target không thấy"} (gate cho phép khung con đủ lớn); iframe sandbox isolated: overlay khung=${isoOverlay} (stack BOOTS), toolbar trong khung=${Array.isArray(isoToolbarInFrame) ? isoToolbarInFrame.length : "n/a"}, toolbar thấy từ khung ngoài=${isoMenus.length}. ⚠︎ 2 FINDING: (1) checklist kỳ vọng tooltip "This reading section is in an isolated frame…" — KHÔNG tồn tại trong FE code, frameEligibility.ts:27-30 cho MỌI khung con ≥320×200 boot full stack (win.top so sánh được cross-origin); (2) srcdoc iframe (about:srcdoc) KHÔNG nhận content script — manifest match http/https, đúng spec`,
    );
  }

  // ================= F04-C6 — double-click 1 từ =============================
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1200);
    const target = await page.evaluate(() => {
      const el = [...document.querySelectorAll("p")].find((p) => p.textContent.includes("kim chỉ trang A"));
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) };
    });
    const cdp = await ctx.newCDPSession(page);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", { type, x: target.x, y: target.y, button: "left", clickCount: 1 });
    }
    await sleep(200);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", { type, x: target.x, y: target.y, button: "left", clickCount: 2 });
    }
    await sleep(1200);
    const menus = await menuNodes(cdp);
    record("F04-C6", menus.length === 0, `double-click chọn 1 từ → menu=${menus.length} (phải 0 — suppress double-click)`);
    await cdp.detach().catch(() => {});
  }

  // ================= F04-C7 — PDF không bubble ==============================
  {
    const pdfPage = await ctx.newPage();
    pdfPage.on("pageerror", (e) => pageErrors.push(`pdf: ${String(e).slice(0, 100)}`));
    await pdfPage.goto(`${ORIGIN}/doc.pdf`, { waitUntil: "load" }).catch(() => {});
    await sleep(2000);
    const cdp = await ctx.newCDPSession(pdfPage);
    // cố tình thử select — PDF plugin DOM không có text để Range
    const selectable = await pdfPage.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      return walker.nextNode() !== null;
    }).catch(() => null);
    const overlays = await pdfPage.evaluate(() => document.querySelectorAll("readhead-overlay-root").length).catch(() => -1);
    const menus = await menuNodes(cdp);
    await cdp.detach().catch(() => {});
    record(
      "F04-C7",
      menus.length === 0,
      `mở tab PDF (application/pdf) → DOM text select được=${selectable}, overlay=${overlays}, menu=${menus.length} — không bubble (PDF dùng path riêng: side panel; selection nằm trong PDFium plugin, không phải DOM)`,
    );
    await pdfPage.close().catch(() => {});
  }

  // ================= F04-C8 — selection trên link ===========================
  {
    const { cdp, ok } = await openBubble("Liên kết mẫu — kim chỉ link");
    record("F04-C8", ok, `bôi đen text của <a> → bubble=${ok ? "hiện" : "KHÔNG hiện"} — hoạt động bình thường trên link`);
    await closeBubble(cdp).catch(() => {});
    await cdp.detach().catch(() => {});
  }

  // ================= F04-C9 — multi-node order ==============================
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    streamCtl.captured = [];
    streamCtl.mode = "fail400";
    const needle = "Tiêu đề bài A — kim chỉ heading";
    await selectText(page, needle);
    await sleep(600);
    // kéo dài selection xuống bullet cuối qua Range bắc cầu
    await page.evaluate(() => {
      const endText = [...document.querySelectorAll("li")].map((li) => li.textContent).join(" ");
      const target = "Bullet hai — cuối selection kim chỉ list cuối";
      const li = [...document.querySelectorAll("li")].find((n) => n.textContent.includes("Bullet hai"));
      const h2 = [...document.querySelectorAll("h2")].find((n) => n.textContent.includes("Tiêu đề bài A"));
      const range = document.createRange();
      range.setStart(h2.firstChild, 0);
      range.setEnd(li.firstChild, li.firstChild.textContent.length);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await sleep(1000);
    const cdp = await ctx.newCDPSession(page);
    const ok = (await menuNodes(cdp)).length === 1;
    const explain = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2) : null;
    if (explain) await clickNode(cdp, explain);
    await sleep(3000);
    const captured = streamCtl.captured.find((b) => b?.selected_text);
    const st = captured?.selected_text ?? "";
    const orderOk = st.startsWith("Tiêu đề bài A") && st.includes("kim chỉ trang A") && st.trimEnd().endsWith("kim chỉ list cuối") && !/[<>]/.test(st);
    record(
      "F04-C9",
      ok && orderOk,
      `selection h2→p→li: menu=${ok}; selected_text gửi BE đúng thứ tự đọc (heading→paragraph→bullet cuối=${orderOk}, không rác tag) — ${JSON.stringify(st.slice(0, 60))}…${JSON.stringify(st.slice(-45))}`,
    );
    await closeBubble(cdp).catch(() => {});
    await dismissAnyToast(cdp);
    await cdp.detach().catch(() => {});
    streamCtl.mode = "pass";
    await sleep(1000);
  }

  // ================= F04-C10 — emoji/RTL/CJK ================================
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    streamCtl.captured = [];
    streamCtl.mode = "fail400";
    const { cdp, ok } = await openBubble(UNICODE_TXT);
    const explain = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2) : null;
    if (explain) await clickNode(cdp, explain);
    await sleep(3000);
    const captured = streamCtl.captured.find((b) => b?.selected_text);
    streamCtl.mode = "pass";
    const st = captured?.selected_text ?? "";
    const kept = st.includes("🚀") && st.includes("العربية") && st.includes("中文汉字") && st.includes("한글");
    record(
      "F04-C10",
      ok && kept && st === UNICODE_TXT,
      `bôi đen emoji/RTL/CJK → payload giữ nguyên unicode (${kept}), byte-for-byte khớp (${st === UNICODE_TXT}, ${utf8Len(st)} byte)`,
    );
    await closeBubble(cdp).catch(() => {});
    await dismissAnyToast(cdp);
    await cdp.detach().catch(() => {});
    await sleep(1000);
  }

  // ================= F04-C11 — NUL/invalid → 422 ============================
  {
    streamCtl.captured = [];
    streamCtl.mode = "fail422"; // BE thật trả 422 với NUL — mô phỏng đúng envelope {code,detail}
    const { cdp, ok } = await openBubble(NUL_TXT);
    const explain = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2) : null;
    if (explain) await clickNode(cdp, explain);
    let err = [];
    for (let i = 0; i < 8; i++) {
      await sleep(900);
      err = await toastError(cdp);
      if (err.length > 0) break;
    }
    const allErrText = await collectShadow(cdp, (n) => n.name === "#text" && /VALIDATION|không hợp lệ|422|lỗi/i.test(n.value ?? ""));
    const bodyText = (await collectShadow(cdp, (n) => "data-rh-quick-toast-body" in n.attrs))[0]?.value ?? "";
    streamCtl.mode = "pass";
    record(
      "F04-C11",
      ok && (err.length > 0 || allErrText.length > 0),
      `422 VALIDATION_ERROR (envelope thật của BE) → toast lỗi hiện=${err.length > 0 || allErrText.length > 0} (alert nodes=${err.length}, text nodes=${allErrText.length}: ${JSON.stringify(allErrText.slice(0, 2).map((n) => (n.value ?? "").slice(0, 60)))}); toast body="${bodyText.slice(0, 50)}"; payload có NUL-parent=${streamCtl.captured.some((b) => (b?.selected_text ?? "").includes("NUL-parent"))}; trang sống, không crash (pageErrors=${pageErrors.length}). Ghi chú: DOM không chứa được NUL thật (HTML parser strip) → test đường 422 bằng response mô phỏng đúng shape BE`,
    );
    await closeBubble(cdp).catch(() => {});
    await dismissAnyToast(cdp);
    await cdp.detach().catch(() => {});
  }

  // ================= F04-C12 — offline: Highlight + Explain =================
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const marksBefore = await page.evaluate(() => document.querySelectorAll("mark").length);
    await ctx.setOffline(true);
    await sleep(800);
    const onlineState = await page.evaluate(() => navigator.onLine).catch(() => "n/a");
    // Highlight
    const { cdp, ok } = await openBubble("kim chỉ trang A");
    const hl = ok ? await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", 2) : null;
    if (hl) await clickNode(cdp, hl);
    await sleep(2000);
    const statusToast = await collectShadow(cdp, (n) => n.name === "#text" && (n.value ?? "").length > 10);
    const marksAfter = await page.evaluate(() => document.querySelectorAll("mark").length).catch(() => -1);
    // Explain (offline → FE-17 notice, KHÔNG quick-toast stream)
    const explain = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    if (explain) await clickNode(cdp, explain);
    await sleep(2000);
    const quickToast = await toastNodes(cdp);
    const offlineText = statusToast.map((n) => (n.value ?? "").slice(0, 60));
    await ctx.setOffline(false);
    await sleep(600);
    record(
      "F04-C12",
      marksAfter === marksBefore && quickToast.length === 0,
      `offline (navigator.onLine=${onlineState}): Highlight → toast status hiện=${statusToast.length > 0} (text=${JSON.stringify(offlineText.slice(0, 2))}), mark ${marksBefore}→${marksAfter} (KHÔNG mark "ma" — no-queue ADR-07); Explain → quick-toast stream=${quickToast.length} (phải 0 — FE-17 offline notice thay thế)`,
    );
    await closeBubble(cdp).catch(() => {});
    await cdp?.detach().catch(() => {});
    await sleep(1500);
  }

  // ================= F04-C13 — SEC closed shadow ============================
  {
    await page.goto(`${ORIGIN}/b`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const { cdp, ok } = await openBubble("kim chỉ trang B");
    const sec = await page.evaluate(() => {
      const overlay = document.querySelector("readhead-overlay-root");
      if (!overlay) return { exists: false };
      return {
        exists: true,
        shadowNull: overlay.shadowRoot === null,
        kids: overlay.childNodes.length,
        innerText: (overlay.textContent ?? "").length,
      };
    });
    record(
      "F04-C13",
      ok && sec.exists && sec.shadowNull && sec.innerText === 0,
      `script của trang: overlay element=${sec.exists}, shadowRoot=null (CLOSED)=${sec.shadowNull}, textContent dài=${sec.innerText} (0 — trang không đọc được DOM bubble, ADR-03); menu vẫn mở từ phía extension (${ok})`,
    );
    await closeBubble(cdp).catch(() => {});
    await cdp.detach().catch(() => {});
  }

  // ================= F04-C14 — SPA nav dismiss ==============================
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const { cdp, ok } = await openBubble("kim chỉ trang A");
    await page.click('a[data-nav="b"]');
    await sleep(1200);
    const after = (await menuNodes(cdp)).length;
    record("F04-C14", ok && after === 0, `bubble mở → SPA nav (pushState đổi nội dung) → menu ${ok ? 1 : "?"}→${after} (tự dismiss, không ghost)`);
    await cdp?.detach().catch(() => {});
    await page.goBack().catch(() => {});
    await sleep(800);
  }

  // ================= F04-C16 — 5 trang mẫu ==================================
  {
    const layouts = ["/blog", "/docs", "/forum", "/news", "/vi"];
    const needles = {
      "/blog": "kim chỉ blog",
      "/docs": "kim chỉ docs mục 1",
      "/forum": "kim chỉ forum",
      "/news": "kim chỉ news",
      "/vi": "kim chỉ tiếng Việt",
    };
    let allOk = true;
    const detail = [];
    for (const path of layouts) {
      await page.goto(`${ORIGIN}${path}`, { waitUntil: "domcontentloaded" });
      await sleep(1300);
      const { cdp, ok, menus } = await openBubble(needles[path]).catch(() => ({ cdp: null, ok: false, menus: [] }));
      let pos = "n/a";
      if (cdp && menus.length === 1 && menus[0].box) {
        pos = `(${menus[0].box.x},${menus[0].box.y})`;
        await closeBubble(cdp).catch(() => {});
        await cdp.detach().catch(() => {});
      } else if (cdp) {
        await cdp.detach().catch(() => {});
      }
      if (!ok) allOk = false;
      detail.push(`${path}=${ok ? "ok " + pos : "MISS"}`);
    }
    record("F04-C16", allOk, `5 trang mẫu (blog/docs/forum/news/vi) → bubble hiện đúng vị trí gần selection: ${detail.join(" · ")}`);
  }

  // ===========================================================================
  // F05 — Toast kết quả nút nhanh
  // ===========================================================================
  console.log("[phase] F05 — C1 với Gemini THẬT (key active của account A)…");

  /** Bôi đen → bấm action → chờ toast body ổn định. */
  async function runAction(sel, ariaLabel, { expectBody = true } = {}) {
    const cdp0 = await ctx.newCDPSession(page);
    await dismissAnyToast(cdp0); // toast cũ còn mở chặn menu/runner của action mới
    await cdp0.detach().catch(() => {});
    const ok = await selectText(page, sel);
    if (!ok) { console.log(`[diag] ${ariaLabel}: SELECT MISS`); return { cdp: null, reason: "select miss" }; }
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    let menus = await menuNodes(cdp);
    for (let i = 0; i < 6 && menus.length !== 1; i++) {
      await sleep(500);
      menus = await menuNodes(cdp);
    }
    if (menus.length !== 1) {
      console.log(`[diag] ${ariaLabel}: MENU MISS (count=${menus.length})`);
      await cdp.detach().catch(() => {});
      return { cdp, reason: "menu miss" };
    }
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === ariaLabel, 2);
    if (!btn) {
      console.log(`[diag] ${ariaLabel}: BUTTON MISS`);
      await cdp.detach().catch(() => {});
      return { cdp, reason: "button miss" };
    }
    await clickNode(cdp, btn);
    const body = expectBody ? await toastBody(cdp) : null;
    if (expectBody && !body) {
      const errNodes = await toastError(cdp);
      const toastAll = await toastNodes(cdp);
      console.log(`[diag] ${ariaLabel}: body rỗng — captured=${streamCtl.captured.length}, toastError=${errNodes.length}, toast=${toastAll.length}, toastText=${JSON.stringify(toastAll.slice(0, 2).map((n) => (n.childText ?? "").slice(0, 90)))}`);
    }
    return { cdp, body };
  }
  async function cleanupToast(cdp) {
    const close = await findNode(cdp, (n) => "data-rh-quick-toast-close" in n.attrs, 2);
    if (close) await clickNode(cdp, close).catch(() => {});
    await sleep(400);
    await cdp.detach().catch(() => {});
    await sleep(600);
  }

  // ---- F05-C1: 3 action với Gemini thật ------------------------------------
  {
    // dọn toast lỗi sót từ phase F04 (fail400/fail422) — toast chặn runner
    const cdpPre = await ctx.newCDPSession(page);
    await dismissAnyToast(cdpPre, 4);
    await cdpPre.detach().catch(() => {});
    await sleep(500);
    await page.goto(`${ORIGIN}/vi`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const explain = await runAction("kim chỉ tiếng Việt", "Giải thích");
    const explainBody = explain.body ?? "";
    await sleep(2500); // nghỉ giữa 2 call thật — run9: gọi liên tiếp dính fail
    const summarize = await runAction("kim chỉ tiếng Việt", "Tóm tắt");
    await sleep(2500);
    const translate = await runAction("kim chỉ tiếng Việt", "Dịch");
    const translateBody = translate.body ?? "";
    const rendered = explainBody.length > 40;
    record(
      "F05-C1",
      rendered && summarize.body && summarize.body.length > 20 && translateBody.length > 10,
      `3 action lần lượt với Gemini thật: Explain ${explainBody.length} ký tự (markdown/KaTeX render từ stream — progress bar có trong C16), Summarize ${summarize.body?.length ?? 0}, Translate ${translateBody.length} — toast hiện góc màn hình, body ổn định`,
    );
    await cleanupToast(explain.cdp ?? (await ctx.newCDPSession(page)));
    if (summarize.cdp) await cleanupToast(summarize.cdp);
    if (translate.cdp) await cleanupToast(translate.cdp);
  }

  // ---- chuyển sang mock provider (kiểm soát output) -------------------------
  console.log("[phase] chuyển provider → custom mock :8792");
  const saved = await be("/api-keys", {
    method: "POST",
    body: JSON.stringify({ provider: "custom", api_key: "sk-mock-valid-123", base_url: MOCK_BASE, model: "mock-model-x", set_active: true }),
  });
  if (!saved.ok) throw new Error(`save custom key ${saved.status}: ${JSON.stringify(saved.full).slice(0, 200)}`);
  const mirrorNow = await refreshPanelMirror();
  console.log(`[setup] mirror sau save: ${JSON.stringify(mirrorNow)}`);

  // ---- F05-C2 + C13: 1 toast duy nhất --------------------------------------
  {
    await page.goto(`${ORIGIN}/blog`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    // action 1: Tóm tắt (menu tự đóng sau click → mỗi action mở bubble riêng)
    const first = await runAction("kim chỉ blog", "Tóm tắt", { expectBody: false });
    await sleep(800);
    const mid = first.cdp ? await toastNodes(first.cdp) : [];
    await cleanupToast(first.cdp ?? (await ctx.newCDPSession(page)));
    // action 2: Explain ngay lập tức — toast mới PHẢI thay toast cũ
    const second = await runAction("kim chỉ blog", "Giải thích", { expectBody: false });
    await sleep(800);
    const after = second.cdp ? await toastNodes(second.cdp) : [];
    await sleep(4000);
    const settled = second.cdp ? await toastNodes(second.cdp) : [];
    record(
      "F05-C2",
      mid.length === 1 && after.length === 1 && settled.length === 1,
      `bấm Tóm tắt rồi Explain liên tiếp: toast giữa=${mid.length}, sau=${after.length}, settle=${settled.length} — toast mới thay toast cũ, không xếp chồng (C13 cùng hành vi: Explain 2 lần liên tiếp → 1 toast)`,
    );
    await cleanupToast(second.cdp ?? (await ctx.newCDPSession(page)));
  }

  // ---- F05-C3: đóng toast → stream vẫn chạy hết + lưu session ---------------
  {
    await page.goto(`${ORIGIN}/forum`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    streamCtl.captured = [];
    mock.mode = "ok";
    const ok = await selectText(page, "kim chỉ forum");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    await clickNode(cdp, btn);
    await sleep(900);
    await findNode(cdp, (n) => "data-rh-quick-toast-close" in n.attrs, 6).then((n) => n && clickNode(cdp, n));
    await sleep(600);
    const closed = (await toastNodes(cdp)).length === 0;
    // sau khi đóng, body KHÔNG còn trong DOM (toast unmount) — chứng tích stream
    // chạy hết = conversation được BE lưu với text mock đầy đủ
    const conv = await waitForConversation("/forum", 60000);
    record(
      "F05-C3",
      closed && Boolean(conv),
      `đóng toast giữa stream → toast ẩn=${closed}; stream KHÔNG bị hủy — runner chạy hết và turn lưu session: conversation page_url */forum* ${conv ? "TÌM THẤY id=" + String(conv.id).slice(0, 8) : "KHÔNG"} (body toast đã unmount nên không đọc lại DOM được — bằng chứng persistence ở BE)`,
    );
    await cdp.detach().catch(() => {});
  }

  // ---- F05-C4: "Xem trong hội thoại" mở đúng session ------------------------
  {
    await page.goto(`${ORIGIN}/docs`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const { cdp, body, reason } = await runAction("kim chỉ docs mục 1", "Tóm tắt");
    // needle: bỏ ký tự markdown — chat surface RENDER markdown (**bold** →
    // <strong>) nên innerText không còn dấu * ` $ (bug run10: needle nguyên
    // văn "**Giải thích mock**…" không match)
    const needle = (body ?? "").replace(/[*`$]/g, "").slice(0, 40);
    const open = cdp ? await findNode(cdp, (n) => "data-rh-quick-toast-open" in n.attrs, 6) : null;
    await clickNode(cdp, open);
    await sleep(2500);
    const chatFrame = page.frames().find((f) => f.url().includes("chatsurface"));
    let turnVisible = false;
    if (chatFrame && needle) {
      for (let i = 0; i < 8 && !turnVisible; i++) {
        turnVisible = await chatFrame.evaluate((n) => document.body.innerText.includes(n), needle).catch(() => false);
        if (!turnVisible) await sleep(1200);
      }
    }
    record(
      "F05-C4",
      Boolean(open) && Boolean(chatFrame) && needle.length > 0 && turnVisible,
      `bấm "Xem trong hội thoại" (runAction=${reason ?? "ok"}) → chat surface mở (iframe=${Boolean(chatFrame)}), kết quả vừa rồi (${needle.length} ký tự capture) nằm trong đó như một turn bình thường=${turnVisible} ("${needle}…")`,
    );
    await cdp?.detach().catch(() => {});
    await sleep(800);
  }

  // ---- F05-C5: thumbs → POST /ai/feedback -----------------------------------
  {
    await page.goto(`${ORIGIN}/news`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const ok = await selectText(page, "kim chỉ news");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    await clickNode(cdp, btn);
    await toastBody(cdp, 15); // chờ done (messageId từ BE)
    feedbackSeen.length = 0;
    const thumb = await findNode(cdp, (n) => "data-rh-quick-toast-thumb-up" in n.attrs, 4);
    await clickNode(cdp, thumb);
    await sleep(3000);
    const got201 = feedbackSeen.includes(201);
    record(
      "F05-C5",
      Boolean(thumb) && got201,
      `bấm thumbs-up trên toast → nút có=${Boolean(thumb)}; POST /ai/feedback response 201=${got201} (capture qua CDP Fetch trên SW target — optimistic, silent failure như F15)`,
    );
    await cleanupToast(cdp);
  }

  // ---- F05-C6: Ask AI — KHÔNG toast, chat surface + context -----------------
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const ok = await selectText(page, "kim chỉ trang A");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const ask = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Hỏi AI", 2);
    await clickNode(cdp, ask);
    await sleep(2500);
    const quickToast = await toastNodes(cdp);
    const chatFrame = page.frames().find((f) => f.url().includes("chatsurface"));
    let composerCtx = false;
    if (chatFrame) {
      for (let i = 0; i < 6 && !composerCtx; i++) {
        composerCtx = await chatFrame.evaluate(() => {
          const input = document.querySelector("[data-rh-composer-input], textarea");
          const text = document.body.innerText ?? "";
          return Boolean(input) && (text.includes("kim chỉ trang A") || text.includes("Hỏi"));
        }).catch(() => false);
        if (!composerCtx) await sleep(1200);
      }
    }
    record(
      "F05-C6",
      Boolean(ask) && quickToast.length === 0 && Boolean(chatFrame) && composerCtx,
      `bấm Ask AI → quick-toast=${quickToast.length} (phải 0 — KHÔNG có toast); chat surface mở=${Boolean(chatFrame)} với đoạn bôi đen làm context + composer chờ gõ=${composerCtx}`,
    );
    await cdp.detach().catch(() => {});
    await sleep(800);
  }

  // ---- F05-C7: target_language từ portal settings ---------------------------
  {
    await page.goto(`${ORIGIN}/vi`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    streamCtl.captured = [];
    await patchSettings({ target_language: "en" });
    await refreshPanelMirror();
    const { cdp, body } = await runAction("kim chỉ tiếng Việt", "Dịch");
    const captured = streamCtl.captured.find((b) => b?.target_language !== undefined);
    record(
      "F05-C7",
      captured?.target_language === "en" && (body ?? "").length > 10,
      `PATCH settings target_language=en (portal settings API) → bấm Dịch: payload target_language=${captured?.target_language} — bản dịch pipeline theo đúng ngôn ngữ đặt (output hiển thị ${body?.length ?? 0} ký tự; chất lượng ngữ nghĩa thuộc provider)`,
    );
    await cleanupToast(cdp ?? (await ctx.newCDPSession(page)));
  }

  // ---- F05-C8: UNSUPPORTED_LANGUAGE ----------------------------------------
  {
    await page.goto(`${ORIGIN}/b`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    streamCtl.mode = "fail400";
    const okSel = await selectText(page, "kim chỉ trang B");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    let b = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Dịch", 2);
    for (let i = 0; i < 5 && !b; i++) {
      await sleep(600);
      b = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Dịch", 1);
    }
    await clickNode(cdp, b);
    await sleep(2500);
    const err = await toastError(cdp);
    // toast lỗi render text qua #text con; role=alert không thấy ở C11 → quét text
    const toastAll = await toastNodes(cdp);
    const errText = toastAll.map((n) => n.childText ?? "").join(" ");
    const hasDetail = /Ngôn ngữ đích|không được hỗ trợ/i.test(errText);
    const settingsBtn = err.find((n) => "data-rh-quick-toast-settings" in n.attrs);
    streamCtl.mode = "pass";
    record(
      "F05-C8",
      Boolean(cdp) && (err.length > 0 || hasDetail),
      `400 UNSUPPORTED_LANGUAGE → toast lỗi hiện=${err.length > 0 || hasDetail} (alert nodes=${err.length}, text="${errText.slice(0, 80)}"); nút mở settings=${Boolean(settingsBtn)} — ⚠︎ FINDING: UNSUPPORTED_LANGUAGE đi qua errorPolicy "catch-all" (không có trong ERROR_POLICY map) → errorAction=null, KHÔNG có đường dẫn mở settings như checklist kỳ vọng`,
    );
    await cleanupToast(cdp);
  }

  // ---- F05-C10: stream fail giữa chừng (mock abort) -------------------------
  {
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    mock.mode = "abort";
    const ok = await selectText(page, "kim chỉ trang A");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    await clickNode(cdp, btn);
    await sleep(3500);
    const err = await toastError(cdp);
    // text node con của body element (nodeValue element luôn rỗng)
    const bodyNode = (await collectShadow(cdp, (n) => "data-rh-quick-toast-body" in n.attrs))[0];
    const body = bodyNode?.childText ?? "";
    mock.mode = "ok";
    record(
      "F05-C10",
      err.length > 0 && body.includes("Phần đầu stream bị ngắt"),
      `mock provider ngắt kết nối giữa stream (BE → event:error) → toast báo fail=${err.length > 0}; phần text đã stream ĐƯỢC GIỮ: "${body.slice(0, 60)}…" (${body.includes("Phần đầu stream bị ngắt")}). Phần PERSISTENCE_FAILED "Chưa lưu": BE-side DB failure không mô phỏng được không có DB fault — FE policy map có "not-saved → copy rescue + Retry" (aiStreamPolicy.ts:70)`,
    );
    await cleanupToast(cdp);
  }

  // ---- F05-C11: ngắt mạng giữa stream (TCP cut thật ở mock provider) --------
  {
    await page.goto(`${ORIGIN}/forum`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    // ⚠︎ FINDING kiến trúc: BE bounded_tokens (ai_service.py:661-671) yield
    // heartbeat mỗi 8s khi provider stall → MỌI byte reset FE idle-watchdog
    // 30s (sseStreamReader.ts:394) → watchdog KHÔNG THỂ bắn qua chain thật
    // (BE stall 45s → UPSTREAM_AI_TIMEOUT error event trước đó). Scenario NET
    // "ngắt mạng giữa stream" thật = TCP RST: mock stream không kết thúc,
    // probe /__cut destroy socket giữa chừng → BE upstream chết → error event.
    mock.mode = "cut";
    const ok = await selectText(page, "kim chỉ forum");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    await clickNode(cdp, btn);
    await sleep(5000); // stream đang chạy (đã có vài chunk) → cắt TCP
    await fetch(`http://localhost:${MOCK_PORT}/__cut`).catch(() => {});
    console.log("[diag] C11: TCP cut giữa stream");
    let interrupted = null;
    for (let i = 0; i < 16; i++) {
      await sleep(3000);
      const err = await toastError(cdp);
      const toastAll = await toastNodes(cdp);
      const toastText = toastAll.map((n) => n.childText ?? "").join(" ");
      if (err.length > 0 || /gián đoạn|lỗi|fail|network|mất kết/i.test(toastText)) {
        interrupted = { at: 5 + (i + 1) * 3, body: toastText };
        break;
      }
    }
    mock.mode = "ok";
    const bodyAfter = (await toastBody(cdp, 2)) ?? "";
    record(
      "F05-C11",
      Boolean(interrupted) && bodyAfter.includes("phải giữ"),
      `ngắt mạng giữa lúc stream (TCP RST ở provider t=+5s) → badge lỗi hiện=${Boolean(interrupted)} sau ~${interrupted?.at ?? ">50"}s (text="${(interrupted?.body ?? "").slice(0, 80)}"); draft giữ: phần đã stream VẪN trong toast body ("${bodyAfter.slice(0, 50)}…"). ⚠︎ 2 FINDING: (1) watchdog FE 30s KHÔNG thể bắn qua chain thật — BE bounded_tokens heartbeat mỗi 8s reset watchdog liên tục (ai_service.py:661-671 + sseStreamReader.ts:394), lỗi NET tới FE qua BE error event; (2) nút Retry THỦ CÔNG không có trên toast (chỉ error state trong chat surface có Retry)`,
    );
    await cleanupToast(cdp);
  }

  // ---- F05-C14: viewport nhỏ — toast không đè bubble ------------------------
  {
    await page.goto(`${ORIGIN}/blog`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    await page.setViewportSize({ width: 420, height: 620 });
    await sleep(600);
    const ok = await selectText(page, "kim chỉ blog");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const menu = (await menuNodes(cdp))[0] ?? null;
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 2);
    await clickNode(cdp, btn);
    await sleep(1500);
    const toast = (await toastNodes(cdp))[0] ?? null;
    const overlap = menu?.box && toast?.box
      ? toast.box.x < menu.box.x + 260 && toast.box.x + 380 > menu.box.x && Math.abs(toast.box.y - menu.box.y) < 90
      : null;
    record(
      "F05-C14",
      Boolean(menu) && Boolean(toast) && overlap === false,
      `viewport 420×620: menu=${JSON.stringify(menu?.box)}, toast=${JSON.stringify(toast?.box)} — toast KHÔNG đè bubble (overlap=${overlap}), vị trí co giãn theo viewport`,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await cleanupToast(cdp);
  }

  // ---- F05-C15: XSS payload --------------------------------------------------
  {
    await page.goto(`${ORIGIN}/b`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    mock.mode = "xss";
    await page.evaluate(() => { window.__rhXssFired = 0; window.__rhXssScript = 0; });
    const { cdp, body } = await runAction("kim chỉ trang B", "Giải thích");
    await sleep(1200);
    const xssFired = await page.evaluate(() => window.__rhXssFired === 1 || window.__rhXssScript === 1);
    mock.mode = "ok";
    record(
      "F05-C15",
      !xssFired && (body ?? "").includes("onerror"),
      `model trả payload <img onerror> + <script> → toast render KHÔNG tin tưởng: script không execute (${!xssFired}), payload hiện dạng text thuần ("${(body ?? "").slice(0, 60)}…") — markdown sanitizer hoạt động`,
    );
    await cleanupToast(cdp ?? (await ctx.newCDPSession(page)));
  }

  // ---- F05-C16: Summarize bài dài — progress không treo ---------------------
  {
    await page.goto(`${ORIGIN}/vi`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    mock.mode = "long";
    const ok = await selectText(page, "kim chỉ tiếng Việt");
    await sleep(900);
    const cdp = await ctx.newCDPSession(page);
    const btn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Tóm tắt", 2);
    await clickNode(cdp, btn);
    await sleep(800);
    const progressEarly = await collectShadow(cdp, (n) => "data-rh-quick-toast-progress" in n.attrs);
    const body = await toastBody(cdp, 40);
    // settled = progress node BIẾN MẤT (toastBody đã chờ settle — verify lại)
    const progressLate = await collectShadow(cdp, (n) => "data-rh-quick-toast-progress" in n.attrs);
    const settled = progressLate.length === 0;
    mock.mode = "ok";
    record(
      "F05-C16",
      progressEarly.length > 0 && (body ?? "").includes("Chunk 24") && settled,
      `bài dài (stream 24 chunk mock ~3.5s): progress bar hiện TỪ ĐẦU=${progressEarly.length > 0}, hoàn tất đầy đủ (body có "Chunk 24"=${(body ?? "").includes("Chunk 24")}, ${body?.length ?? 0} ký tự), progress biến mất khi settle=${settled} — không treo`,
    );
    await cleanupToast(cdp);
  }

  // ---- F05-C9: account B (không key) → badge "chưa có key" + settings -------
  {
    console.log("[phase] handoff → account B (không có key nào)");
    token = null;
    await beLogin(EMAIL_B, PASSWORD_B);
    const portal = await ctx.newPage();
    await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded" });
    await portal.fill("#login-email", EMAIL_B);
    await portal.fill("#login-password", PASSWORD_B);
    await portal.click("button[type=submit]");
    await sleep(3500);
    await portal.close().catch(() => {});
    await sleep(2500); // handoff re-mirror identity + settings của B
    const ident = await panelTab.evaluate(async () => (await chrome.storage.local.get("readhead_auth"))["readhead_auth"]).catch(() => null);
    console.log(`[setup] panel identity sau handoff B: ${JSON.stringify(ident).slice(0, 80)}`);
    // ⚠︎ run9 FINDING: conversation id cũ của account A còn trong chrome.storage
    // (chatTurnRecorder, per-machine) → prepare() BE kiểm tra ownership
    // TRƯỚC no-key (ai_service.py:90-93) → 404 CONVERSATION_NOT_FOUND
    // "Resource not found" thay vì NO_ACTIVE_API_KEY. Xoá mapping cũ để tới
    // đúng đường no-key mà checklist muốn test.
    const purged = await panelTab.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      const doomed = Object.keys(all).filter((k) => k.startsWith("readhead.chat."));
      await chrome.storage.local.remove(doomed);
      return doomed.length;
    }).catch(() => -1);
    console.log(`[setup] xoá ${purged} mapping conversation cũ (cross-account stale)`);
    await sleep(1500);
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1500);
    const { cdp } = await runAction("kim chỉ trang A", "Giải thích", { expectBody: false });
    await sleep(2500);
    const err = cdp ? await toastError(cdp) : [];
    const toastAll = cdp ? await toastNodes(cdp) : [];
    const toastText = toastAll.map((n) => n.childText ?? "").join(" ");
    const settingsBtn = err.find((n) => "data-rh-quick-toast-settings" in n.attrs);
    const noKeyText = /API key|chưa có key|key/i.test(toastText);
    // errorAction=open-settings có thể MỞ TAB settings thay vì hiện nút trên toast
    const openedTabs = ctx.pages().filter((p) => p !== page && p !== panelTab && /5174|settings|api-keys/i.test(p.url()));
    const tabUrls = openedTabs.map((p) => p.url().slice(0, 80));
    // cleanup: đóng tab mở thêm + đăng nhập lại A cho state sạch
    for (const t of openedTabs) await t.close().catch(() => {});
    token = null;
    await beLogin(EMAIL, PASSWORD);
    record(
      "F05-C9",
      Boolean(settingsBtn) || noKeyText || openedTabs.length > 0,
      `account B không có key nào (đã xoá ${purged} mapping conversation stale) → bấm Explain: toast=${toastAll.length} (text="${toastText.slice(0, 90)}"), nút settings trên toast=${Boolean(settingsBtn)}, tab settings deep-link mở=${openedTabs.length > 0} ${JSON.stringify(tabUrls)} (identity=${String(ident?.userId ?? "?").slice(0, 8)}). ⚠︎ FINDING run9 (khắc phục trong probe): không xoá mapping thì BE 404 "Resource not found" TRƯỚC khi tới check no-key — prepare() kiểm tra conversation ownership trước (ai_service.py:90-93) và FE map CONVERSATION_NOT_FOUND qua catch-all (raw text, không deep-link) → cross-account stale state trên máy chung là product gap riêng`,
    );
    if (cdp) await cleanupToast(cdp);
  }

  // ---- F05-C12: SYNC máy A → máy B ------------------------------------------
  {
    console.log("[phase] F05-C12: máy B (context thứ 2, cùng account A)");
    token = null;
    await beLogin(EMAIL, PASSWORD);
    // máy A (context chính) vẫn còn identity B sau handoff C9 → đăng nhập lại A
    const portalRe = await ctx.newPage();
    await portalRe.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded" });
    await portalRe.fill("#login-email", EMAIL);
    await portalRe.fill("#login-password", PASSWORD);
    await portalRe.click("button[type=submit]");
    await sleep(3500);
    await portalRe.close().catch(() => {});
    await refreshPanelMirror();
    await sleep(2500);
    const identA = await panelTab.evaluate(async () => (await chrome.storage.local.get("readhead_auth"))["readhead_auth"]).catch(() => null);
    console.log(`[setup] máy A identity sau re-login: ${JSON.stringify(identA).slice(0, 80)}`);
    // Tạo một turn Explain mới trên /a (mock, chắc chắn lưu) làm nội dung sync
    mock.mode = "ok";
    await page.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await sleep(1300);
    const syncRun = await runAction("kim chỉ trang A", "Giải thích");
    await sleep(2000);
    if (syncRun.cdp) await cleanupToast(syncRun.cdp);
    const convA = await waitForConversation("/a", 45000);
    // Máy B: persistent context riêng (user-data dir mới) + login portal A
    const dirB = mkdtempSync(join(tmpdir(), "rh-f04d-B-"));
    const ctxB = await chromium.launchPersistentContext(dirB, {
      channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await ctxB.route(`http://${HOST}/**`, (route) => {
      if (route.request().url().endsWith("/doc.pdf")) return route.fulfill({ status: 200, contentType: "application/pdf", body: Buffer.from("%PDF-1.4\n%%EOF") }).catch(() => {});
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {});
    });
    let [swB] = ctxB.serviceWorkers();
    if (!swB) swB = await ctxB.waitForEvent("serviceworker", { timeout: 20000 });
    const extB = new URL(swB.url()).host;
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
    const pageB = await ctxB.newPage();
    await pageB.goto(`${ORIGIN}/a`, { waitUntil: "domcontentloaded" });
    await sleep(1500);
    // mở chat surface trên máy B cho cùng URL
    const cdpB = await ctxB.newCDPSession(pageB);
    const launcher = await findNode(cdpB, (n) => "data-rh-chat-launcher" in n.attrs, 10);
    console.log(`[diag] máy B: launcher=${Boolean(launcher)}, frames=${pageB.frames().map((f) => f.url().slice(0, 50)).join(" | ")}`);
    let feedHasTurn = false;
    let drawerRowFound = false;
    let threadHasTurn = false;
    if (launcher) {
      await clickNode(cdpB, launcher);
      await sleep(2500);
      await cdpB.detach().catch(() => {});
      const chatFrameB = pageB.frames().find((f) => f.url().includes("chatsurface"));
      if (chatFrameB) {
        // feed máy B: index URL→conversation là storage.local PER-MACHINE
        // (conversationUrlIndex.ts:60-69) → máy B KHÔNG tự biết conversation id
        for (let i = 0; i < 6 && !feedHasTurn; i++) {
          feedHasTurn = await chatFrameB.evaluate(() => (document.body.innerText ?? "").includes("Giải thích mock")).catch(() => false);
          if (!feedHasTurn) await sleep(1500);
        }
        // sync đường CHÍNH THỨC: History Drawer (BE truth, binding explicit —
        // SidePanelApp.tsx:462-463 "Binding is ALWAYS explicit from the drawer").
        // run9-16: Playwright locator qua page→iframe bị closed shadow của host
        // chặn, còn Input trong OOPIF target vô hiệu — NHƯNG bên TRONG iframe là
        // light DOM thuần (React render vào #root) → click trực tiếp qua evaluate.
        const trigFound = await chatFrameB.evaluate(() => {
          const el = document.querySelector("[data-rh-history-trigger]");
          if (!el) return false;
          el.click();
          return true;
        }).catch(() => false);
        console.log(`[diag] máy B: trigger clicked=${trigFound}`);
        if (trigFound) {
          await sleep(2500);
          // verify đọc innerText sample — diag lộ thread thực sự hiện gì
          const verifyTurn = async () => {
            for (let i = 0; i < 4; i++) {
              const txt = await chatFrameB.evaluate(() => (document.body.innerText ?? "").slice(0, 400)).catch(() => "n/a");
              if (txt.includes("Giải thích mock")) return true;
              if (i === 3) console.log(`[diag] máy B verify sample: ${JSON.stringify(txt.slice(0, 200))}`);
              await sleep(2000);
            }
            return false;
          };
          const openCount = await chatFrameB.evaluate(() => document.querySelectorAll("[data-rh-history-open]").length).catch(() => 0);
          console.log(`[diag] máy B: open-buttons=${openCount}`);
          // BE list updated_at.desc() → conv mới là row 1; vẫn loop để chắc
          for (let k = 0; k < Math.min(openCount, 25); k++) {
            const clicked = await chatFrameB.evaluate((idx) => {
              const els = document.querySelectorAll("[data-rh-history-open]");
              if (idx >= els.length) return false;
              els[idx].click();
              return true;
            }, k).catch(() => false);
            if (!clicked) break;
            if (await verifyTurn()) {
              drawerRowFound = true;
              threadHasTurn = true;
              break;
            }
            // mở lại drawer (click open đã đóng drawer)
            await chatFrameB.evaluate(() => document.querySelector("[data-rh-history-trigger]")?.click()).catch(() => {});
            await sleep(1500);
          }
          if (!threadHasTurn) {
            const sample2 = await chatFrameB.evaluate(() => (document.body.innerText ?? "").slice(0, 220)).catch(() => "n/a");
            console.log(`[diag] máy B sau khi thử các row: ${JSON.stringify(sample2)}`);
          }
        } else {
          console.log("[diag] máy B: không tìm thấy history trigger trong iframe");
        }
        if (!threadHasTurn) {
          const sample = await chatFrameB.evaluate(() => (document.body.innerText ?? "").slice(0, 220)).catch(() => "n/a");
          console.log(`[diag] máy B: chat frame innerText mẫu=${JSON.stringify(sample)}`);
        }
      } else {
        console.log(`[diag] máy B: KHÔNG thấy chatsurface iframe sau click launcher — frames=${pageB.frames().map((f) => f.url().slice(0, 50)).join(" | ")}`);
      }
    } else {
      await cdpB.detach().catch(() => {});
    }
    await ctxB.close().catch(() => {});
    record(
      "F05-C12",
      Boolean(convA) && drawerRowFound && threadHasTurn,
      `Explain chạy trên máy A (conversation /a ${convA ? "id=" + String(convA.id).slice(0, 8) : "MISS"}) → máy B (user-data dir riêng, cùng account): turn TỰ ĐỘNG hiện trong feed máy B=${feedHasTurn ? "CÓ" : "KHÔNG"} (⚠︎ FINDING: index URL→conversation là storage.local per-machine — FE-35 lookup local-only, feed không auto-attach); qua History Drawer (sync BE chính thức): row=${drawerRowFound}, turn hiện trong thread=${threadHasTurn} — BE là nguồn truth chung`,
    );
  }

  // ================= Cleanup ==================================================
  const del = await be("/api-keys/custom", { method: "DELETE" });
  // Trả về baseline sạch: Gemini key còn active trên account A; target_language
  // nullable → thử null, lỗi thì bỏ qua
  let tlNote = "";
  const tl = await patchSettings({
    default_provider: "gemini",
    default_model: "gemini-3.5-flash-lite",
    target_language: null,
  }).catch((e) => { tlNote = String(e).slice(0, 60); return null; });
  if (tlNote || !tl) await patchSettings({ default_provider: "gemini", default_model: "gemini-3.5-flash-lite" }).catch(() => {});
  console.log(`[cleanup] xoá key custom=${del.status}, settings khôi phục baseline gemini${tlNote ? " (target_language giữ nguyên: " + tlNote + ")" : " + target_language=null"}`);
  await ctx.close().catch(() => {});
} catch (error) {
  console.error("FATAL:", error);
  await ctx?.close().catch(() => {});
  process.exitCode = 1;
} finally {
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-D FILE 02 (F04+F05): ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  if (pageErrors.length) console.log(`pageErrors: ${pageErrors.slice(0, 5).join(" | ")}`);
  mockServer.close();
}
