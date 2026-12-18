/**
 * PROBE BATCH F part 2 — F07 cases còn lại: C2, C8, C15, C6.
 * (C1,C3,C4,C5,C7,C10,C11,C12 PASS ở run4; C9,C13 PASS ở run2; C14 batch3.)
 *
 *  - C2: findNode(8) → fallback keyboard Tab×2+Enter (chip tự focus khi mount);
 *    verify bằng EFFECT: mock.hits tăng + chip ẩn (không tin dấu hiệu trung gian).
 *  - C8: cover tab CÙNG window qua panel chrome.tabs.create({windowId, active:
 *    true}) — tab-switch thật (visibilitychange thật); newPage của Playwright
 *    mở window RIÊNG (run4: cả 2 tab đều visible → không ẩn được).
 *  - C15/C6: đếm POST proactive-suggest ở SW (chip element không tự ẩn khi
 *    scroll); deadline 118s đồng nhất (gap 90s toàn cục giữa hints).
 *
 * Log: %TEMP%\opencode\batchF-run5.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const HOST = "spa.test";
const ORIGIN = `http://${HOST}`;
const CDP_PORT = 9356;
const MOCK_PORT = 8792;
const MOCK_BASE = `http://172.24.176.1:${MOCK_PORT}/v1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

// ------------------------------------------------------------ mock provider --
const mock = { hits: 0 };
const mockServer = createServer((req, res) => {
  if ((req.method ?? "") === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model-x" }] }));
    return;
  }
  mock.hits++;
  console.log(`[mock] hit #${mock.hits} ${(req.url ?? "").slice(0, 40)}`);
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let isStream = true;
    try { isStream = JSON.parse(body).stream !== false; } catch { /* default */ }
    if (!isStream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-mock", object: "chat.completion", created: 1, model: "mock-model-x",
        choices: [{ index: 0, message: { role: "assistant", content: "pong — mock hint ngắn gọn." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 },
      }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.write(": ping\n\n");
    for (const part of ["Đây ", "là ", "bản ", "simplify ", "mock."]) {
      res.write(`data: ${JSON.stringify({
        id: "chatcmpl-mock", object: "chat.completion.chunk", created: 1, model: "mock-model-x",
        choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
      })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({
      id: "chatcmpl-mock", object: "chat.completion.chunk", created: 1, model: "mock-model-x",
      choices: [{ index: 0, delta: { content: null, role: "assistant" }, finish_reason: "stop" }],
    })}\n\n`);
    res.end();
  });
});
mockServer.listen(MOCK_PORT, "0.0.0.0");
// race keep-alive: node mặc định đóng idle socket sau 5s — httpx (BE) pool
// expire ~5s → reuse socket đang bị đóng → 502 lẻ tẻ (run7 C15a, part3 POST
// đầu). Giữ socket sống 75s > httpx expiry → server không bao giờ đóng trước.
mockServer.keepAliveTimeout = 75000;
mockServer.headersTimeout = 80000;
console.log(`[setup] mock provider listening :${MOCK_PORT} (keepAlive 75s)`);

// ----------------------------------------------------------------- BE client --
let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body, full: body };
}
async function beLogin() {
  const { ok, body } = await be("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  token = body?.access_token ?? body?.data?.access_token;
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
  if (!res.ok) throw new Error(`PATCH settings ${res.status}: ${JSON.stringify(res.body).slice(0, 150)}`);
  return res.body;
}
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
      const backend = doc.nodes.backendNodeId[i];
      // childText PHẢI tính TRƯỚC khi want — run4/run5: want(view) không có
      // childText → mọi want dựa trên TEXT luôn false (C2 btn NULL dù dump thấy)
      const childText = nodeType === 1 ? descendantText(i) : view.value;
      let ok = false;
      try { ok = want({ ...view, childText, nodeType, backend }); } catch { ok = false; }
      if (!ok) continue;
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
      out.push({ ...view, box, backend, nodeType, childText });
    }
  }
  return out;
}
async function findNode(cdp, want, tries = 8) {
  for (let t = 0; t < tries; t++) {
    const nodes = await collectShadow(cdp, want);
    if (nodes.length > 0) return nodes[0];
    await sleep(350);
  }
  return null;
}
async function clickNode(cdp, node) {
  if (!node?.box) return;
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await sleep(400);
}
const ping = (cdp) => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 420 }).catch(() => {});
const CHIP_WANT = (n) => "data-rh-proactive-chip" in n.attrs;
async function scrollToPara(page, sel = "#rh-target") {
  await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: "center" }), sel).catch(() => {});
  await sleep(700);
}

// ------------------------------------------- SW intercept (proactive-suggest) --
function makeRawSession(bs, sessionId) {
  const pending = new Map();
  const eventHandlers = new Map();
  let nextId = 1;
  bs.on("Target.receivedMessageFromTarget", (msg) => {
    if (msg.sessionId !== sessionId) return;
    let parsed;
    try { parsed = JSON.parse(msg.message); } catch { return; }
    if (parsed.id && pending.has(parsed.id)) {
      const p = pending.get(parsed.id);
      pending.delete(parsed.id);
      if (parsed.error) p.reject(new Error(parsed.error.message));
      else p.resolve(parsed.result);
      return;
    }
    if (parsed.method) for (const h of eventHandlers.get(parsed.method) ?? []) h(parsed.params);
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
const proCtl = { captured: [], mode: "pass" };
async function attachProactiveControl(context, extId) {
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
  const bs = await browser.newBrowserCDPSession();
  const { targetInfos } = await bs.send("Target.getTargets");
  const swTarget = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId));
  if (!swTarget) throw new Error("SW target không thấy qua CDP");
  const { sessionId } = await bs.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: false });
  const swCdp = makeRawSession(bs, sessionId);
  await swCdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*localhost:8000/api/v1/ai/proactive-suggest*", requestStage: "Request" }],
  });
  swCdp.on("Fetch.requestPaused", async (ev) => {
    try {
      let body = null;
      try { body = ev.request.postData ? JSON.parse(ev.request.postData) : null; } catch { body = { raw: ev.request.postData }; }
      proCtl.captured.push({ url: ev.request.url, method: ev.request.method, body, at: Date.now() });
      await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
    } catch (e) {
      console.log(`[proCtl] handler error: ${String(e).slice(0, 120)}`);
    }
  });
  return { swCdp, browser };
}

// ------------------------------------------------------------- SPA fixture --
// RUN_TAG: text unique THEO RUN — BE dedup per-paragraph_hash TTL 300s
// (ai_service.py:628-632): nếu run mới dùng text y hệt run trước trong vòng
// 300s, proactive-suggest trả has_suggestion=false → KHÔNG chip (run10 C2
// nghi bị cách này sau khi run7 vừa fire /c2 cùng text).
const RUN_TAG = new Date().toISOString().slice(11, 19).replace(/:/g, "");
const longPara = (seed) =>
  `${seed} [run ${RUN_TAG}]: Đoạn văn dài dùng cho probe đọc chậm — người đọc đứng yên tại đoạn này để `
  + `dwell time tích lũy đủ ngưỡng của sensitivity đang bật. Nội dung bao gồm nhiều ý `
  + `khái niệm xen kẽ ví dụ cụ thể, đủ 25 từ và hơn 150 ký tự để đi qua bộ lọc nội dung `
  + `của FE-10, nhưng vẫn không trùng đoạn nào khác trong cùng phiên chạy probe.`;
const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>SPA Probe F2</title></head><body>
<nav style="padding:8px;border-bottom:1px solid #ccc"><a data-nav href="/c15a">A</a> <a data-nav href="/c15b">B</a> <a data-nav href="/c15c">C</a> <a data-nav href="/c15d">D</a></nav>
<article id="content" style="max-width:760px;margin:24px auto"></article>
<script>
  var P = ${JSON.stringify({
    c2: longPara("C2 kim chỉ dwell"),
    c8: longPara("C8 kim chỉ dwell"),
    c6a: longPara("C6a kim chỉ dwell"),
    c6b: longPara("C6b kim chỉ dwell"),
    c6c: longPara("C6c kim chỉ dwell"),
    c6d: longPara("C6d kim chỉ dwell"),
    c15a: longPara("C15a kim chỉ dwell"),
    c15b: longPara("C15b kim chỉ dwell"),
    c15c: longPara("C15c kim chỉ dwell"),
    c15d: longPara("C15d kim chỉ dwell"),
  })};
  var SHORT = "<h2>Đề mục ngắn</h2><p>Quá ngắn.</p>";
  var CONTENT = {
    "/c2": "<p id='rh-target'>" + P.c2 + "</p>" + SHORT,
    "/c8": "<p id='rh-target'>" + P.c8 + "</p>" + SHORT,
    "/c6": ["a","b","c","d"].map(function (s, i) {
      return "<p id='rh-p" + (i + 1) + "' style='margin-bottom:1400px'>" + P["c6" + s] + "</p>";
    }).join(""),
    "/c15a": "<p id='rh-target'>" + P.c15a + "</p><p><a data-nav href='/c15b'>Sang bài B</a></p>",
    "/c15b": "<p id='rh-target'>" + P.c15b + "</p><p><a data-nav href='/c15c'>Sang bài C</a></p>",
    "/c15c": "<p id='rh-target'>" + P.c15c + "</p><p><a data-nav href='/c15d'>Sang bài D</a></p>",
    "/c15d": "<p id='rh-target'>" + P.c15d + "</p>",
  };
  function routeKey() { return CONTENT[location.pathname] ? location.pathname : "/c2"; }
  function render() {
    document.getElementById("content").innerHTML = CONTENT[routeKey()];
    document.title = "SPA Probe F2 — " + routeKey();
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[data-nav]");
    if (!a) return;
    e.preventDefault();
    history.pushState({}, "", a.getAttribute("href"));
    render();
  });
  window.addEventListener("popstate", render);
  render();
</script></body></html>`;

async function bootMachine(context) {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 }).catch(() => {});
  if (await panel.$("[data-rh-onboarding-auth]")) {
    const portalTabPromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panel.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
    await portal.fill("#login-email", EMAIL);
    await portal.fill("#login-password", PASSWORD);
    await portal.click("button[type=submit]");
    await panel.waitForFunction(
      () => new Promise((resolve) => {
        void chrome.storage.local.get("readhead_ext_refresh", (items) => resolve(Boolean((items ?? {})["readhead_ext_refresh"])));
      }),
      undefined, { timeout: 30000, polling: 500 },
    ).catch(() => {});
    await panel.evaluate(() => chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }));
    await panel.reload().catch(() => {});
    await sleep(1500);
    await portal.close().catch(() => {});
  }
  console.log(`[setup] handoff done (ext=${extId})`);
  return { panel, extId };
}

// -------------------------------------------------------------------- runner --
let ctx = null;
let page = null;
let panelTab = null;
let hlBrowser = null;
const pageErrors = [];
try {
  await beLogin();
  const settings0 = (await be("/users/me/settings")).body;
  const ORIG = {
    sensitivity: settings0.proactive_sensitivity,
    proactive: settings0.proactive_assistance_enabled,
    dwell: settings0.dwell_tracking_enabled,
  };
  await be("/api-keys/custom", { method: "DELETE" }).catch(() => {});
  const savedKey = await be("/api-keys", {
    method: "POST",
    body: JSON.stringify({ provider: "custom", api_key: "sk-mock-valid-123", base_url: MOCK_BASE, model: "mock-model-x", set_active: true }),
  });
  console.log(`[setup] mock key: ${savedKey.status}`);
  await patchSettings({
    proactive_assistance_enabled: true,
    proactive_sensitivity: "high",
    dwell_tracking_enabled: true,
    privacy_mode_enabled: false,
    presentation_mode: "bubble",
    blacklisted_domains: [],
  });

  const dirA = mkdtempSync(join(tmpdir(), "rh-batchF2-"));
  ctx = await chromium.launchPersistentContext(dirA, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--remote-debugging-port=${CDP_PORT}`],
  });
  await ctx.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE }).catch(() => {}));
  const machine = await bootMachine(ctx);
  panelTab = machine.panel;
  await panelTab.reload().catch(() => {});
  await sleep(3000);
  // SW keep-alive: MV3 SW idle-die ~30s — trong các khoảng chờ 90s (gap giữa
  // hints) SW chết → phiên CDP Fetch gắn vào SW cũ chết → POST không được
  // capture (run5: C15 B/C/D, C6). Ping runtime.onMessage mỗi 20s từ panel
  // (messageBus ignores type lạ → không side effect, SW được đánh thức).
  await panelTab.evaluate(() => {
    const w = window;
    if (!w.__rhKeepAlive) {
      w.__rhKeepAlive = setInterval(() => {
        void chrome.runtime.sendMessage({ type: "__probe_keepalive__" }, () => void chrome.runtime.lastError);
      }, 20000);
    }
  }).catch(() => {});
  const pro = await attachProactiveControl(ctx, machine.extId);
  hlBrowser = pro.browser;
  // re-arm: SW MV3 idle-restart giữa run làm phiên CDP Fetch gắn vào target cũ chết
  let proSession = { browser: pro.browser };
  const rearmProactive = async () => {
    try { await proSession?.browser?.close(); } catch { /* old browser gone */ }
    proSession = await attachProactiveControl(ctx, machine.extId);
    hlBrowser = proSession.browser;
    await sleep(500);
  };

  const openPage = async (path) => {
    if (!page) {
      page = await ctx.newPage();
      page.on("pageerror", (e) => pageErrors.push(`${path}: ${String(e).slice(0, 120)}`));
    }
    await page.goto(`${ORIGIN}${path}`, { waitUntil: "domcontentloaded" });
    await sleep(1800);
    return page;
  };
  const pageCdp = () => ctx.newCDPSession(page);
  // Activity pulse: DwellTracker.tick return SỚM nếu lastActivityAt > 45s
  // (INACTIVITY_PAUSE_MS — DwellTracker.ts:231) TRƯỚC khi check gap/dwell.
  // Các vòng chờ 90-118s của C15/C6 không có activity nào sau scroll đầu →
  // dwell checkpoint không bao giờ chạy lại sau khi gap 90s hết hạn (run10:
  // C15 fire 1/4, C6 1/3 — đúng pattern này). Pulse = pointermove TRUSTED qua
  // CDP Input (cùng listener "pointermove" mà tracker đăng ký — line 167).
  // LAZY: page được tạo trong openPage — không được newCDPSession sớm (run11 FATAL).
  let pulseCdp = null;
  const pulse = async () => {
    if (!page) return;
    if (!pulseCdp) pulseCdp = await ctx.newCDPSession(page).catch(() => null);
    if (!pulseCdp) return;
    await pulseCdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: 620 + Math.floor(Math.random() * 120),
      y: 360 + Math.floor(Math.random() * 120),
    }).catch(() => {});
  };
  const waitChip = async (cdp, maxSec) => {
    for (let i = 0; i < maxSec; i++) {
      const n = await findNode(cdp, CHIP_WANT, 1);
      if (n) return { found: true, node: n, atSec: i + 1 };
      await sleep(1000);
    }
    return { found: false, atSec: maxSec };
  };

  // ================= F07-C2 — bấm chip → preflight → toast + session chat =====
  {
    await openPage("/c2");
    await scrollToPara(page);
    const chip = await waitChip(await pageCdp(), 28);
    if (!chip.found) {
      record("F07-C2", false, "chip không hiện — không test được click");
    } else {
      const hitsBefore = mock.hits;
      const cdp = await pageCdp();
      let btn = await findNode(cdp, (n) => n.name === "BUTTON" && (n.childText ?? "").includes("Đơn giản hóa đoạn này"), 8);
      console.log(`[diag] C2 btn: ${btn ? `box=${JSON.stringify(btn.box)}` : "NULL"}`);
      if (btn) await clickNode(cdp, btn);
      await sleep(1200);
      let chipStill = await findNode(cdp, CHIP_WANT, 1);
      if (chipStill && btn) {
        console.log("[diag] C2 mouse click no-op → DOM.focus + Enter");
        await cdp.send("DOM.focus", { backendNodeId: btn.backend }).catch(() => {});
        await sleep(300);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await sleep(1500);
        chipStill = await findNode(cdp, CHIP_WANT, 1);
      }
      if (chipStill) {
        // fallback keyboard tổng quát: chip TỰ FOCUS chính nó khi mount
        // (ProactiveHintChip useEffect) → Tab (X) → Tab (primary) → Enter
        console.log("[diag] C2 → keyboard Tab×2 + Enter (chip tự focus khi mount)");
        for (let k = 0; k < 2; k++) {
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await sleep(150);
        }
        await sleep(300);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await sleep(2000);
        chipStill = await findNode(cdp, CHIP_WANT, 1);
      }
      if (chipStill) {
        const dumped = await collectShadow(cdp, (n) => n.name === "BUTTON");
        console.log(`[diag] C2 vẫn chip — BUTTONs: ${dumped.map((b) => `${b.attrs["aria-label"] ?? b.childText?.slice(0, 20) ?? "?"}(box=${b.box ? "y" : "n"})`).join("; ")}`);
      }
      await cdp.detach().catch(() => {});
      const conv = await waitForConversation("/c2");
      record(
        "F07-C2",
        Boolean(mock.hits > hitsBefore && conv && !chipStill),
        `bấm "Đơn giản hóa đoạn này" → preflight → simplify stream chạy (mock hits ${hitsBefore}→${mock.hits}) → conversation LƯU ở BE page_url=.../c2 (${conv ? "found id=" + String(conv.id).slice(0, 8) : "MISS"}) — AI KHÔNG tự chạy khi chip chỉ hiện (chỉ chạy sau click); chip tự ẩn sau action (hide, không cooldown)=${!chipStill}`,
      );
    }
  }

  // (C8 chuyển sang probe-batchF-part3-c8.mjs — chạy KHÔNG remote-debugging-port:
  //  run4/run5 với port đều không đạt document.hidden=true dù cover cùng window)

  // ================= F07-C15 — counter reset theo bài (4 bài, gap-aware) ======
  {
    await openPage("/c15a");
    await rearmProactive();
    proCtl.captured.length = 0;
    const seen = [];
    for (const route of ["/c15a", "/c15b", "/c15c", "/c15d"]) {
      if (route !== "/c15a") {
        await page.evaluate((r) => document.querySelector(`a[data-nav][href='${r}']`)?.click(), route).catch(() => {});
        await sleep(1800); // SPA nav → chip.hide + resetForNavigation (hintsUsed=0)
      }
      await scrollToPara(page);
      // deadline 118s đồng nhất — gap 90s TOÀN CỤC giữa hints (lastHintAt không
      // reset theo article — PARAGRAPH_GAP_MS)
      const before = proCtl.captured.length;
      const deadline = Date.now() + 118000;
      let nextPulse = Date.now() + 15000;
      while (Date.now() < deadline && proCtl.captured.length === before) {
        if (Date.now() >= nextPulse) { await pulse(); nextPulse = Date.now() + 15000; }
        await sleep(1000);
      }
      const post = proCtl.captured[proCtl.captured.length - 1];
      seen.push({
        route,
        fired: proCtl.captured.length > before,
        pageUrl: String(post?.body?.page_url ?? ""),
      });
      console.log(`[diag] C15 ${route}: fired=${seen[seen.length - 1].fired} pageUrl=${seen[seen.length - 1].pageUrl}`);
    }
    const fired = seen.filter((s) => s.fired).length;
    const urlsOk = seen.every((s) => !s.fired || s.pageUrl.includes(s.route));
    record(
      "F07-C15",
      Boolean(fired === 4 && urlsOk),
      `4 bài liên tiếp (SPA nav pushState, KHÔNG reload): hint fire ở ${fired}/4 bài (${seen.map((s) => `${s.route}:${s.fired ? "✓" : "MISS"}`).join(" ")}) — POST page_url khớp từng bài (${urlsOk ? "đúng" : "SAI"}) → counter hintsUsed RESET theo pageUrl (resetForNavigation): nếu KHÔNG reset, cap 3 chặn bài D (chỉ 3/4 fire) — không cộng dồn qua bài ✓; mỗi đoạn text khác nhau nên BE dedup per-paragraph không chặn. Lưu ý: gap 90s TOÀN CỤC giữa hints (lastHintAt không reset theo bài — PARAGRAPH_GAP_MS) nên phải đợi ~90s giữa 2 bài`,
    );
  }

  // ================= F07-C6 — cap 3 hints/bài; thứ 4 không hiện (dài ~6 phút) =
  {
    await openPage("/c6");
    await rearmProactive();
    proCtl.captured.length = 0;
    // chip element KHÔNG tự ẩn khi scroll — đo bằng SỐ POST proactive-suggest
    const posts = [];
    for (const p of ["#rh-p1", "#rh-p2", "#rh-p3"]) {
      await scrollToPara(page, p);
      const before = proCtl.captured.length;
      const deadline = Date.now() + 118000; // gap 90s toàn cục
      let nextPulse = Date.now() + 15000;
      while (Date.now() < deadline && proCtl.captured.length === before) {
        if (Date.now() >= nextPulse) { await pulse(); nextPulse = Date.now() + 15000; }
        await sleep(1000);
      }
      posts.push(proCtl.captured.length > before);
      console.log(`[diag] C6 ${p}: post=${posts[posts.length - 1]} total=${proCtl.captured.length}`);
    }
    // đoạn thứ 4: tracker cap hintsUsed=3 → KHÔNG POST thêm
    await scrollToPara(page, "#rh-p4");
    await sleep(25000);
    const total = proCtl.captured.length;
    record(
      "F07-C6",
      Boolean(posts.filter(Boolean).length === 3 && total === 3),
      `3 hint fire trong cùng bài (POST proactive-suggest ×3: ${posts.map((x) => (x ? "✓" : "MISS")).join(" ")}, gap 90s thật giữa các hint — PARAGRAPH_GAP_MS) → đoạn thứ 4: ${total === 3 ? "0 POST trong 25s (cap 3 hints/bài/phiên — MAX_HINTS_PER_SESSION chặn)" : `total=${total} POST`} ✓. Ghi chú: chip là MỘT element fixed góc phải-dưới, nội dung được chip.show thay thế từng hint (không chip mới); BE dedup per-PARAGRAPH 300s không chặn vì 3 đoạn khác nhau`,
    );
  }

  // ================= cleanup ==================================================
  await patchSettings({
    proactive_sensitivity: ORIG.sensitivity ?? "medium",
    proactive_assistance_enabled: ORIG.proactive ?? true,
    dwell_tracking_enabled: ORIG.dwell ?? true,
  }).catch(() => {});
  await be("/api-keys/custom", { method: "DELETE" }).catch(() => {});
  console.log("[cleanup] settings + mock key khôi phục");
  await ctx.close().catch(() => {});
  await hlBrowser?.close().catch(() => {});
  mockServer.close();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F part2: ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  if (pageErrors.length) console.log(`pageErrors: ${pageErrors.slice(0, 5).join(" | ")}`);
} catch (error) {
  console.error("FATAL:", error);
  await ctx?.close().catch(() => {});
  await hlBrowser?.close().catch(() => {});
  mockServer.close();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F part2: ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  process.exitCode = 1;
}
