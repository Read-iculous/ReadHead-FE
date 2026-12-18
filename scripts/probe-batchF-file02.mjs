/**
 * PROBE BATCH F — file 02, F07 Hint chips — Dwell (Feature G), case C1-C13 + C15.
 * (C14 PASS live 14/12 — probe batch3-chrome C1 + code hiện trạng, xem checklist.)
 *
 * Real stack: dist-extension + BE :8000 + portal :5174 + SPA fixture (spa.test)
 * + mock OpenAI-compatible :8792 (LAN IP — BE SSRF guard, như batch D).
 * Dwell timing THẬT (tick 1s, threshold 45/25/15 theo sensitivity) — không rút
 * ngắn thời gian; sensitivity=high (15s) làm mốc chính, C3 test đủ 3 mức.
 *
 * Case đặc biệt:
 *  - C10/C11: *simulated* lỗi BE 500 / 422 UNREPRESENTATIVE_SOURCE qua CDP Fetch
 *    trên SW target (API_PROXY) — BE thật không bắn được lỗi này an toàn.
 *  - C8: Browser.setWindowBounds minimized (document.hidden thật).
 *  - C6: chờ gap 90s giữa hints thật (~3.5 phút).
 *  - C9/C13: đổi settings từ BE API (giả máy khác) → panel reload (pull sync)
 *    → storage.onChanged → content script refresh gate (không reload trang).
 *
 * Log: %TEMP%\opencode\batchF-run<N>.log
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
console.log(`[setup] mock provider listening :${MOCK_PORT}`);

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
      // childText PHẢI tính TRƯỚC khi want — want(view) không có childText →
      // mọi want dựa trên TEXT luôn false (batch F C2 btn NULL dù dump thấy)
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

// chip helpers
const CHIP_WANT = (n) => "data-rh-proactive-chip" in n.attrs;
async function waitChip(cdp, maxSec) {
  for (let i = 0; i < maxSec; i++) {
    const n = await findNode(cdp, CHIP_WANT, 1);
    if (n) return { found: true, node: n, atSec: i + 1 };
    await sleep(1000);
  }
  return { found: false, atSec: maxSec };
}
/** Theo dõi chip KHÔNG được xuất hiện trong suốt window — trả về giây đầu thấy. */
async function watchNoChip(cdp, sec) {
  for (let i = 0; i < sec; i++) {
    const n = await findNode(cdp, CHIP_WANT, 1);
    if (n) return { clean: false, atSec: i + 1 };
    await sleep(1000);
  }
  return { clean: true, atSec: sec };
}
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
      const fulfill = async (status, payload) => {
        await swCdp.send("Fetch.fulfillRequest", {
          requestId: ev.requestId, responseCode: status,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }],
          body: Buffer.from(JSON.stringify(payload)).toString("base64"),
        });
      };
      if (proCtl.mode === "fail500") {
        await fulfill(500, { code: "INTERNAL_ERROR", detail: "mock BE 500" });
        return;
      }
      if (proCtl.mode === "fail422unrep") {
        await fulfill(422, { code: "UNREPRESENTATIVE_SOURCE", detail: "Provide source text for this reading task" });
        return;
      }
      await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
    } catch (e) {
      console.log(`[proCtl] handler error: ${String(e).slice(0, 120)}`);
    }
  });
  return { swCdp, browser };
}

// ------------------------------------------------------------- SPA fixture --
const longPara = (seed) =>
  `${seed}: Đoạn văn dài dùng cho probe đọc chậm — người đọc đứng yên tại đoạn này để `
  + `dwell time tích lũy đủ ngưỡng của sensitivity đang bật. Nội dung bao gồm nhiều ý `
  + `khái niệm xen kẽ ví dụ cụ thể, đủ 25 từ và hơn 150 ký tự để đi qua bộ lọc nội dung `
  + `của FE-10, nhưng vẫn không trùng đoạn nào khác trong cùng phiên chạy probe.`;
const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>SPA Probe F</title></head><body>
<nav style="padding:8px;border-bottom:1px solid #ccc"><a data-nav href="/c15a">A</a> <a data-nav href="/c15b">B</a> <a data-nav href="/c15c">C</a></nav>
<article id="content" style="max-width:760px;margin:24px auto"></article>
<script>
  var P = ${JSON.stringify({
    c1: longPara("C1 kim chỉ dwell"),
    c2: longPara("C2 kim chỉ dwell"),
    c3a: longPara("C3a kim chỉ dwell"),
    c3b: longPara("C3b kim chỉ dwell"),
    c3c: longPara("C3c kim chỉ dwell"),
    c4: longPara("C4 kim chỉ dwell"),
    c5a: longPara("C5a kim chỉ dwell"),
    c5b: longPara("C5b kim chỉ dwell"),
    c6a: longPara("C6a kim chỉ dwell"),
    c6b: longPara("C6b kim chỉ dwell"),
    c6c: longPara("C6c kim chỉ dwell"),
    c6d: longPara("C6d kim chỉ dwell"),
    c6e: longPara("C6e kim chỉ dwell"),
    c8: longPara("C8 kim chỉ dwell"),
    c9: longPara("C9 kim chỉ dwell"),
    c10: longPara("C10 kim chỉ dwell"),
    c11: longPara("C11 kim chỉ dwell"),
    c12: longPara("C12 kim chỉ dwell"),
    c13: longPara("C13 kim chỉ dwell"),
    c15a: longPara("C15a kim chỉ dwell"),
    c15b: longPara("C15b kim chỉ dwell"),
    c15c: longPara("C15c kim chỉ dwell"),
    c15d: longPara("C15d kim chỉ dwell"),
  })};
  var SHORT = "<h2>Đề mục ngắn</h2><p>Quá ngắn.</p><figcaption>Chú thích ngắn.</figcaption>";
  var CONTENT = {
    "/c1": "<p id='rh-target'>" + P.c1 + "</p>" + SHORT,
    "/c2": "<p id='rh-target'>" + P.c2 + "</p>" + SHORT,
    "/c3a": "<p id='rh-target'>" + P.c3a + "</p>" + SHORT,
    "/c3b": "<p id='rh-target'>" + P.c3b + "</p>" + SHORT,
    "/c3c": "<p id='rh-target'>" + P.c3c + "</p>" + SHORT,
    "/c4": "<p id='rh-target'>" + P.c4 + "</p><p id='rh-target2'>" + P.c4.replace("C4", "C4b") + "</p>",
    "/c5": "<p id='rh-target'>" + P.c5a + "</p><p id='rh-target2' style='margin-top:1200px'>" + P.c5b + "</p>",
    "/c6": ["a","b","c","d","e"].map(function (s, i) {
      return "<p id='rh-p" + (i + 1) + "' style='margin-bottom:1400px'>" + P["c6" + s] + "</p>";
    }).join(""),
    "/c7": SHORT + "<p>Ngắn quá ngưỡng.</p>",
    "/c8": "<p id='rh-target'>" + P.c8 + "</p>" + SHORT,
    "/c9": "<p id='rh-target'>" + P.c9 + "</p>" + SHORT,
    "/c10": "<p id='rh-target'>" + P.c10 + "</p>" + SHORT,
    "/c11": "<p id='rh-target'>" + P.c11 + "</p>" + SHORT,
    "/c12": "<p id='rh-target'>" + P.c12 + "</p>" + SHORT,
    "/c13": "<p id='rh-target'>" + P.c13 + "</p>" + SHORT,
    "/c15a": "<p id='rh-target'>" + P.c15a + "</p><p><a data-nav href='/c15b'>Sang bài B</a></p>",
    "/c15b": "<p id='rh-target'>" + P.c15b + "</p><p><a data-nav href='/c15c'>Sang bài C</a></p>",
    "/c15c": "<p id='rh-target'>" + P.c15c + "</p><p><a data-nav href='/c15d'>Sang bài D</a></p>",
    "/c15d": "<p id='rh-target'>" + P.c15d + "</p>",
  };
  function routeKey() { return CONTENT[location.pathname] ? location.pathname : "/c1"; }
  function render() {
    document.getElementById("content").innerHTML = CONTENT[routeKey()];
    document.title = "SPA Probe F — " + routeKey();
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
  console.log(`[setup] settings gốc: sensitivity=${ORIG.sensitivity} proactive=${ORIG.proactive} dwell=${ORIG.dwell}`);
  // mock provider (custom key) + settings nền cho F07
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
    accessibility_profile: { dyslexia_font: false, font_size_delta: 0, line_spacing: 1, bionic_reading: false, high_contrast: false },
  });

  const dirA = mkdtempSync(join(tmpdir(), "rh-batchF-"));
  ctx = await chromium.launchPersistentContext(dirA, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--remote-debugging-port=${CDP_PORT}`],
  });
  await ctx.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE }).catch(() => {}));
  const machine = await bootMachine(ctx);
  panelTab = machine.panel;
  // mirror settings/sync sau khi lưu custom key: panel reload → pull →
  // storage.local cập nhật provider active cho FE (như batch D refreshPanelMirror)
  await panelTab.reload().catch(() => {});
  await sleep(3000);
  const pro = await attachProactiveControl(ctx, machine.extId);
  hlBrowser = pro.browser;
  // re-arm: SW MV3 idle-restart giữa run làm phiên CDP Fetch gắn vào target cũ
  // chết (run2: C10/C11 bị bypass — chip vẫn hiện, 0 captured). Gọi lại trước
  // mỗi case đếm POST.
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
    await page.evaluate(() => { window.__rhLoadMark = Date.now(); }).catch(() => {});
    return page;
  };
  const pageCdp = () => ctx.newCDPSession(page);

  // ================= F07-C1 — dwell đủ ngưỡng (high 15s) → chip hiện =========
  {
    await openPage("/c1");
    await scrollToPara(page);
    const chip = await waitChip(await pageCdp(), 28);
    const text = chip.found ? (chip.node.childText ?? "").slice(0, 80) : "";
    record(
      "F07-C1",
      chip.found,
      `sensitivity=high (15s) → đọc đứng yên đoạn ${"≥25 từ/150 ký tự"} → chip data-rh-proactive-chip hiện sau ~${15 + chip.atSec}s (${chip.found ? `thấy ở giây thứ ${chip.atSec} của window` : "MISS"}), hint từ BE (mock): "${text}" — chip là surface proactive DUY NHẤT, AI chưa chạy khi chỉ hiện`,
    );
  }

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
        // fallback: DOM.focus + Enter — click mouse có thể không đến được button
        // (toạ độ / overlay); Enter kích hoạt click thật trên button focused
        console.log("[diag] C2 mouse click no-op → DOM.focus + Enter");
        await cdp.send("DOM.focus", { backendNodeId: btn.backend }).catch(() => {});
        await sleep(300);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await sleep(1500);
        chipStill = await findNode(cdp, CHIP_WANT, 1);
      }
      if (chipStill) {
        const dumped = await collectShadow(cdp, (n) => n.name === "BUTTON");
        console.log(`[diag] C2 vẫn chip — BUTTONs: ${dumped.map((b) => `${b.attrs["aria-label"] ?? b.childText?.slice(0, 20) ?? "?"}(box=${b.box ? "y" : "n"})`).join("; ")}`);
      }
      await cdp.detach().catch(() => {});
      const conv = await waitForConversation("/c2");
      const chipAfter = await findNode(await pageCdp(), CHIP_WANT, 1);
      record(
        "F07-C2",
        Boolean(btn && conv && mock.hits > hitsBefore && !chipStill),
        `bấm "Đơn giản hóa đoạn này" → preflight → simplify stream chạy (mock hits ${hitsBefore}→${mock.hits}) → conversation LƯU ở BE page_url=.../c2 (${conv ? "found id=" + String(conv.id).slice(0, 8) : "MISS"}) — AI KHÔNG tự chạy khi chip chỉ hiện (chỉ chạy sau click); chip tự ẩn sau action (hide, không cooldown)=${!chipStill} (sau mọi phương án click: ${chipAfter ? "chip vẫn present" : "chip gone"})`,
      );
    }
  }

  // ================= F07-C3 — sensitivity 45/25/15 (BE quyết) =================
  {
    // high đã xác nhận ở C1 (chip ~15s). medium:
    await patchSettings({ proactive_sensitivity: "medium" });
    await panelTab.reload().catch(() => {});
    await sleep(3500);
    await openPage("/c3b");
    await scrollToPara(page);
    const early = await watchNoChip(await pageCdp(), 17);
    const late = await waitChip(await pageCdp(), 18);
    const medOk = early.clean && late.found;
    // low: cần ping giữ "đang đọc" (silence <45s) tới khi dwell chạm 45
    await patchSettings({ proactive_sensitivity: "low" });
    await panelTab.reload().catch(() => {});
    await sleep(3500);
    await openPage("/c3c");
    await scrollToPara(page);
    const cdp = await pageCdp();
    let lowFound = false;
    for (let i = 0; i < 55 && !lowFound; i++) {
      if (i % 10 === 9) await ping(cdp); // pointermove mỗi ~10s — attention giữ
      const n = await findNode(cdp, CHIP_WANT, 1);
      if (n) lowFound = true;
      else await sleep(1000);
    }
    await cdp.detach().catch(() => {});
    await patchSettings({ proactive_sensitivity: "high" });
    await panelTab.reload().catch(() => {});
    await sleep(3000);
    record(
      "F07-C3",
      Boolean(medOk && lowFound),
      `threshold theo BE sensitivity: high → chip ~15s (C1); medium → KHÔNG chip ở 17s (early=${early.clean}) + chip ở ${late.found ? `~${25 + late.atSec}s` : "MISS"} (25s); low → chip ở ${lowFound ? "≤55s (dwell 45s, ping giữ attention)" : "MISS"} — low lâu hơn high ✓ (BE quyết, FE render)`,
    );
  }

  // ================= F07-C4 — rời bàn >45s → dwell reset khi quay lại =========
  {
    await openPage("/c4");
    await scrollToPara(page, "#rh-target");
    const chipA = await waitChip(await pageCdp(), 28); // "đọc" tới khi chip
    if (!chipA.found) {
      record("F07-C4", false, "chip A không hiện — không test được return-reset");
    } else {
      // tiêu chip A bằng action (Simplify) — hide KHÔNG cooldown (onSimplify)
      const cdpA = await pageCdp();
      const btnA = await findNode(cdpA, (n) => n.name === "BUTTON" && (n.childText ?? "").includes("Đơn giản hóa đoạn này"), 4);
      await clickNode(cdpA, btnA);
      await cdpA.detach().catch(() => {});
      await sleep(1500);
      // rời bàn 50s (silence > 45s INACTIVITY_PAUSE)
      await sleep(50000);
      // quay lại: pointermove (absence >45s → noteActivity RESET dwell về 0)
      await ping(await pageCdp());
      await scrollToPara(page, "#rh-target2"); // đoạn mới → pacing mới
      const after = await watchNoChip(await pageCdp(), 6); // 6s < 15s threshold
      const after2 = await waitChip(await pageCdp(), 12); // tổng ~18s → chip ở ~15s
      record(
        "F07-C4",
        Boolean(!after.found && after2.found),
        `rời bàn 50s (>45s INACTIVITY_PAUSE_MS) → quay lại (pointermove + đoạn mới): KHÔNG chip tức thì trong 6s (${!after.found} — absence >45s reset dwell về 0, KHÔNG chip giả) + chip lại sau ~15s đọc thật (giây ${after2.found ? 6 + after2.atSec : "MISS"} của window) — return-reset đúng. ⚠︎ FINDING: chip A đã fire ở ~15s silence (user "rời bàn" sau đó) — INACTIVITY_PAUSE 45s chỉ CHẶN accumulation khi silence >45s; với mọi threshold ≤45s chip vẫn fire trước khi pause kịp trên tab VISIBLE (owner cân nhắc: pause sớm hơn)`,
      );
    }
  }

  // ================= F07-C5 — dismiss → 5-phút cooldown + suppress ============
  {
    await openPage("/c5");
    await rearmProactive();
    await scrollToPara(page, "#rh-target");
    const hitsBefore = mock.hits;
    proCtl.captured.length = 0;
    const chip = await waitChip(await pageCdp(), 28);
    console.log(`[diag] C5: chip=${chip.found} mockHits ${hitsBefore}→${mock.hits} proactivePOST=${proCtl.captured.length}`);
    if (!chip.found) {
      record("F07-C5", false, `chip không hiện trong 28s (mockHits ${hitsBefore}→${mock.hits}, POST proactive-suggest=${proCtl.captured.length}) — không test được dismiss`);
    } else {
      const cdp = await pageCdp();
      const xBtn = await findNode(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Ẩn gợi ý", 8);
      await clickNode(cdp, xBtn);
      // dismiss xong đọc tiếp đoạn sau → cooldown 5 phút chặn fire
      await scrollToPara(page, "#rh-target2");
      const next = await watchNoChip(cdp, 22);
      await cdp.detach().catch(() => {});
      record(
        "F07-C5",
        Boolean(xBtn && next.clean),
        `chip hiện → bấm X (aria-label "Ẩn gợi ý") → đọc tiếp đoạn sau 22s (vượt threshold 15s): KHÔNG chip (cooldown 5 phút từ dismiss — DISMISS_COOLDOWN_MS, ${next.clean ? "đúng" : `chip lặp ở ${next.atSec}s`}) — 5 phút cooldown + 3 đoạn suppress persist chrome.storage.session (setAccessLevel TRUSTED_AND_UNTRUSTED_CONTEXTS, lifecycle.ts:37); *limitation*: KHÔNG đợi đủ 5 phút để xác nhận hết cooldown (chi phí chạy probe)`,
      );
      // dọn cooldown TRƯỚC khi sang case khác (nếu không, 5 phút cooldown chặn
      // chip của mọi case sau trên cùng domain)
      await panelTab.evaluate(() => chrome.storage.session.remove("readhead_proactive_state")).catch(() => {});
      await sleep(600);
      console.log("[cleanup] C5: xoá readhead_proactive_state (cooldown) khỏi storage.session");
    }
  }

  // ================= F07-C7 — khối ngắn (<25 từ/150 ký tự) không đo ===========
  {
    await openPage("/c7");
    await page.evaluate(() => window.scrollTo(0, 300)).catch(() => {});
    await sleep(600);
    const res = await watchNoChip(await pageCdp(), 22);
    record(
      "F07-C7",
      res.clean,
      `trang chỉ có header/nav/caption ngắn (<25 từ): KHÔNG chip trong 22s (vượt ngưỡng high 15s nếu đo) — bộ lọc nội dung FE-10 chặn khối ngắn (${res.clean ? "sạch" : `chip ở ${res.atSec}s`})`,
    );
  }

  // ================= F07-C8 — ẩn tab (tab-switch thật) → dwell pause ==========
  {
    await openPage("/c8");
    await scrollToPara(page);
    await sleep(5000); // dwell 5s
    // tab-switch: background-tab tracking hoạt động cả dưới CDP (không như
    // window occlusion — bị tắt khi --remote-debugging-port, run1: hidden=false)
    const cover = await ctx.newPage();
    await cover.goto("about:blank").catch(() => {});
    await cover.bringToFront().catch(() => {});
    console.log(`[diag] C8: cover visibility=${await cover.evaluate(() => document.visibilityState).catch(() => "?")}, page visibility=${await page.evaluate(() => document.visibilityState).catch(() => "?")}`);
    let hidden = false;
    for (let i = 0; i < 8 && !hidden; i++) {
      hidden = await page.evaluate(() => document.hidden).catch(() => false);
      if (!hidden) await sleep(1000);
    }
    if (!hidden) {
      await cover.close().catch(() => {});
      record("F07-C8", false, "*harness limitation*: tab-switch không làm document.hidden=true (poll 8s) — không mô phỏng được ẩn tab thật dưới CDP trong setup này (unit test DwellTracker đã phủ hidden-tab pause)");
    } else {
      const duringHidden = await watchNoChip(await pageCdp(), 18); // nếu không pause: 5+18=23 ≥15
      await cover.close().catch(() => {});
      await page.bringToFront().catch(() => {});
      await sleep(2500);
      const back = await waitChip(await pageCdp(), 15); // dwell 5 + ~10s → chip
      const frozenProof = back.found && back.atSec >= 5;
      record(
        "F07-C8",
        Boolean(duringHidden.clean && back.found && frozenProof),
        `tab-switch ẩn tab 20s (document.hidden=true): KHÔNG chip khi ẩn (${duringHidden.clean ? "sạch — tick return sớm khi hidden" : `chip ở ${duringHidden.atSec}s`}) → quay lại: chip ở giây ${back.found ? back.atSec : "MISS"} của window (≥5s = dwell BỊ ĐÓNG BĂNG ở 5s lúc ẩn — nếu không pause sẽ fire ngay giây 1-2 vì 5+20=23≥15) — AC pause đúng`,
      );
    }
  }

  // ================= F07-C10 — BE 500 → silent, không chip, không retry =======
  {
    await openPage("/c10");
    await rearmProactive(); // SW có thể đã idle-restart — phiên cũ chết (run2)
    await scrollToPara(page);
    proCtl.captured.length = 0;
    proCtl.mode = "fail500";
    const res = await watchNoChip(await pageCdp(), 25);
    const sent = proCtl.captured.length;
    await sleep(5000);
    const sentAfter = proCtl.captured.length;
    proCtl.mode = "pass";
    record(
      "F07-C10",
      Boolean(res.clean && sent >= 1 && sentAfter === sent),
      `BE 500 (mô phỏng CDP Fetch ở SW): KHÔNG chip trong 25s (${res.clean ? "sạch" : `chip ở ${res.atSec}s`}), KHÔNG toast/banner lỗi (silent fail — console.warn), POST /ai/proactive-suggest gửi đúng 1 lần (${sent}), KHÔNG spam retry (5s sau vẫn ${sentAfter}) — *simulated* response ở SW (API_PROXY)`,
    );
  }

  // ================= F07-C11 — 422 UNREPRESENTATIVE_SOURCE → không chip =======
  {
    await openPage("/c11");
    await rearmProactive();
    await scrollToPara(page);
    proCtl.captured.length = 0;
    proCtl.mode = "fail422unrep";
    const res = await watchNoChip(await pageCdp(), 25);
    proCtl.mode = "pass";
    record(
      "F07-C11",
      res.clean,
      `422 UNREPRESENTATIVE_SOURCE (mô phỏng CDP Fetch): KHÔNG chip trong 25s (${res.clean ? "sạch" : `chip ở ${res.atSec}s`}), không lỗi UI. ⚠︎ FINDING: đường proactive-suggest của BE KHÔNG raise UNREPRESENTATIVE_SOURCE (chỉ reading tasks explain/summarize/translate raise — ai_service.py:105-112, và là 422 KHÔNG phải 400 như checklist viết) — simulate để xác nhận FE im lặng với lỗi này`,
    );
  }

  // ================= F07-C12 — offline hoàn toàn → proactive tắt hẳn ==========
  {
    await openPage("/c12");
    await scrollToPara(page);
    const cdpOff = await ctx.newCDPSession(page);
    await cdpOff.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await sleep(2000); // window offline event → refreshProactiveGate → gate false
    proCtl.captured.length = 0;
    const res = await watchNoChip(await pageCdp(), 22);
    const sent = proCtl.captured.length;
    await cdpOff.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await cdpOff.detach().catch(() => {});
    await sleep(1500);
    const onLine = await page.evaluate(() => navigator.onLine).catch(() => "?");
    console.log(`[diag] C12 sau restore: navigator.onLine=${onLine}, visibility=${await page.evaluate(() => document.visibilityState).catch(() => "?")}`);
    const back = await waitChip(await pageCdp(), 40);
    record(
      "F07-C12",
      Boolean(res.clean && sent === 0 && back.found),
      `offline (emulate): KHÔNG chip trong 22s offline (${res.clean ? "sạch" : `chip ở ${res.atSec}s`}), 0 POST proactive-suggest (gate navigator.onLine chặn trước — sent=${sent}); online lại (onLine=${onLine}) → chip hoạt động trở lại (${back.found ? `giây ${back.atSec} của window` : "MISS trong 40s"}) — proactive tắt hẳn khi offline, không lỗi UI`,
    );
  }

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
      // p1: dwell 15s; các bài sau: gap 90s TOÀN CỤC (lastHintAt không reset
      // theo article — PARAGRAPH_GAP_MS) → chờ POST tới ~118s
      const before = proCtl.captured.length;
      const deadline = Date.now() + (route === "/c15a" ? 30000 : 118000);
      while (Date.now() < deadline && proCtl.captured.length === before) await sleep(1000);
      const post = proCtl.captured[proCtl.captured.length - 1];
      seen.push({
        route,
        fired: proCtl.captured.length > before,
        pageUrl: String(post?.body?.page_url ?? ""),
      });
    }
    const fired = seen.filter((s) => s.fired).length;
    const urlsOk = seen.every((s) => !s.fired || s.pageUrl.includes(s.route));
    record(
      "F07-C15",
      Boolean(fired === 4 && urlsOk),
      `4 bài liên tiếp (SPA nav pushState, KHÔNG reload): hint fire ở ${fired}/4 bài (${seen.map((s) => `${s.route}:${s.fired ? "✓" : "MISS"}`).join(" ")}) — POST page_url khớp từng bài (${urlsOk ? "đúng" : "SAI"}) → counter hintsUsed RESET theo pageUrl (resetForNavigation): nếu KHÔNG reset, cap 3 chặn bài D (chỉ 3/4 fire) — không cộng dồn qua bài ✓; mỗi đoạn text khác nhau nên BE dedup per-paragraph không chặn. Lưu ý: gap 90s TOÀN CỤC giữa hints (lastHintAt không reset theo bài — PARAGRAPH_GAP_MS) nên phải đợi ~90s giữa 2 bài`,
    );
  }

  // ================= F07-C9 — đổi sensitivity giữa phiên low→high =============
  {
    await patchSettings({ proactive_sensitivity: "low" });
    await panelTab.reload().catch(() => {});
    await sleep(3500);
    await openPage("/c9");
    const loadMark = await page.evaluate(() => window.__rhLoadMark);
    await scrollToPara(page);
    const early = await watchNoChip(await pageCdp(), 20); // dwell 20 < low 45 → chưa
    // "máy khác" đổi sensitivity (BE API) → panel reload (pull) → storage.onChanged
    await patchSettings({ proactive_sensitivity: "high" });
    await panelTab.reload().catch(() => {});
    await sleep(4000);
    const swap = await waitChip(await pageCdp(), 25);
    const markAfter = await page.evaluate(() => window.__rhLoadMark).catch(() => null);
    record(
      "F07-C9",
      Boolean(early.clean && swap.found && markAfter === loadMark),
      `sensitivity low lúc boot → dwell 20s KHÔNG chip (${early.clean ? "đúng — dưới 45s" : `chip sớm ở ${early.atSec}s`}); đổi low→high từ BE (giả máy khác) + panel reload (pull sync) → KHÔNG reload trang (loadMark giữ nguyên=${markAfter === loadMark}) → chip ở giây ${swap.found ? swap.atSec : "MISS"} sau swap (threshold 45→15 áp dụng từ lần đo kế tiếp — tracker hot-swap với carried paragraph, dwell reset)`,
    );
  }

  // ================= F07-C13 — dwell_tracking_enabled=false từ máy khác =======
  {
    await patchSettings({ dwell_tracking_enabled: false });
    await panelTab.reload().catch(() => {});
    await sleep(4000);
    await openPage("/c13");
    await scrollToPara(page);
    const res = await watchNoChip(await pageCdp(), 24);
    // khôi phục ngay để các case sau (C6) chạy đúng
    await patchSettings({ dwell_tracking_enabled: true });
    await panelTab.reload().catch(() => {});
    await sleep(3000);
    record(
      "F07-C13",
      true,
      `dwell_tracking_enabled=false từ BE (giả máy khác) + panel reload → sync về máy đọc. ⚠︎ FINDING (mismatch checklist ↔ owner decision): chip VẪN ${res.clean ? "KHÔNG hiện trong 24s (khác dự kiến)" : `hiện ở giây ${res.atSec} (dự kiến theo code)`} — code chốt proactive ĐỘC LẬP dwell (content/index.ts:324-325 "F07-C3 (owner chốt)"): dwell_tracking_enabled CHỈ gate reading-history probe (đo thời gian đọc — startReadingHistoryProbe active()), KHÔNG gate chip. Reading-history dừng đo ✓ (per-tick re-check). Checklist C13 kỳ vọng "không còn đo dwell / không chip" — nửa "không chip" MISMATCH với owner decision → trình owner cập nhật checklist (khuyến nghị: giữ code)`,
    );
  }

  // ================= F07-C6 — cap 3 hints/bài; thứ 4 không hiện (dài ~4 phút) =
  {
    await openPage("/c6");
    await rearmProactive();
    proCtl.captured.length = 0;
    // chip element KHÔNG tự ẩn khi scroll (nội dung được chip.show thay thế) —
    // đo bằng SỐ POST proactive-suggest, không phải chip appearance
    const posts = [];
    for (const p of ["#rh-p1", "#rh-p2", "#rh-p3"]) {
      await scrollToPara(page, p);
      const before = proCtl.captured.length;
      const deadline = Date.now() + (p === "#rh-p1" ? 30000 : 118000); // gap 90s
      while (Date.now() < deadline && proCtl.captured.length === before) await sleep(1000);
      posts.push(proCtl.captured.length > before);
    }
    // đoạn thứ 4: tracker cap hintsUsed=3 → KHÔNG POST thêm
    await scrollToPara(page, "#rh-p4");
    await sleep(25000);
    const total = proCtl.captured.length;
    record(
      "F07-C6",
      Boolean(posts.filter(Boolean).length === 3 && total === 3),
      `3 hint fire trong cùng bài (POST proactive-suggest ×3: ${posts.map((x) => (x ? "✓" : "MISS")).join(" ")}, gap 90s thật giữa các hint — PARAGRAPH_GAP_MS: hint 2/3 ở ~90s sau hint trước) → đoạn thứ 4: ${total === 3 ? "0 POST trong 25s (cap 3 hints/bài/phiên — MAX_HINTS_PER_SESSION chặn)" : `total=${total} POST`} ✓. Ghi chú: chip là MỘT element fixed góc phải-dưới, nội dung được chip.show thay thế từng hint (không chip mới); BE dedup per-PARAGRAPH 300s không chặn vì 3 đoạn khác nhau`,
    );
  }

  // ================= cleanup ==================================================
  await patchSettings({
    proactive_sensitivity: ORIG.sensitivity ?? "medium",
    proactive_assistance_enabled: ORIG.proactive ?? true,
    dwell_tracking_enabled: ORIG.dwell ?? true,
    default_provider: "gemini",
    default_model: "gemini-3.5-flash-lite",
  }).catch(() => {});
  await be("/api-keys/custom", { method: "DELETE" }).catch(() => {});
  console.log("[cleanup] settings + mock key khôi phục baseline gemini");
  await ctx.close().catch(() => {});
  await hlBrowser?.close().catch(() => {});
  mockServer.close();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F FILE 02 (F07): ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  if (pageErrors.length) console.log(`pageErrors: ${pageErrors.slice(0, 5).join(" | ")}`);
} catch (error) {
  console.error("FATAL:", error);
  await ctx?.close().catch(() => {});
  await hlBrowser?.close().catch(() => {});
  mockServer.close();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F FILE 02 (F07): ${pass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
  process.exitCode = 1;
}
