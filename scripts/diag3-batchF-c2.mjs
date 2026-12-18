/**
 * DIAG3 batch F — tái hiện ĐÚNG context probe C2 (remote-debugging-port +
 * attachProactiveControl boot + pageCdp multi-session) và LOG TỪNG TRY của
 * button search: khi nào button xuất hiện trong snapshot? + click verify effect.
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
const CDP_PORT = 9357;
const MOCK_PORT = 8793;
const MOCK_BASE = `http://172.24.176.1:${MOCK_PORT}/v1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    try { isStream = JSON.parse(body).stream !== false; } catch { /* */ }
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

const PARA =
  "C2 kim chỉ dwell: Đoạn văn dài dùng cho probe đọc chậm — người đọc đứng yên tại đoạn này để "
  + "dwell time tích lũy đủ ngưỡng của sensitivity đang bật. Nội dung bao gồm nhiều ý khái niệm "
  + "xen kẽ ví dụ cụ thể, đủ 25 từ và hơn 150 ký tự để đi qua bộ lọc nội dung của FE-10.";
const FIXTURE = `<!doctype html><html><body><article id="content" style="max-width:760px;margin:24px auto"><p id="rh-target">${PARA}</p></article></body></html>`;

let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body, full: body };
}
async function patchSettings(patch) {
  let { body: current } = await be("/users/me/settings");
  const attempt = async (version) => be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ...patch, version }) });
  let res = await attempt(current.version);
  if (res.status === 409) {
    const v2 = res.full?.server_record?.version ?? res.body?.version;
    if (v2 !== undefined) res = await attempt(v2);
  }
  if (!res.ok) throw new Error(`PATCH ${res.status}`);
  return res.body;
}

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
const CHIP_WANT = (n) => "data-rh-proactive-chip" in n.attrs;

// SW intercept như probe (REQUEST stage, continue)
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
async function attachProactiveControl(context, extId) {
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
  const bs = await browser.newBrowserCDPSession();
  const { targetInfos } = await bs.send("Target.getTargets");
  const swTarget = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId));
  const { sessionId } = await bs.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: false });
  const swCdp = makeRawSession(bs, sessionId);
  await swCdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*proactive-suggest*", requestStage: "Request" }],
  });
  swCdp.on("Fetch.requestPaused", async (ev) => {
    try {
      console.log(`[proCtl] POST captured: ${ev.request.url.slice(-40)}`);
      await swCdp.send("Fetch.continueRequest", { requestId: ev.requestId });
    } catch { /* */ }
  });
  return { browser };
}

let ctx = null;
try {
  await be("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })
    .then(({ body }) => { token = body?.access_token ?? body?.data?.access_token; });
  await be("/api-keys/custom", { method: "DELETE" }).catch(() => {});
  const saved = await be("/api-keys", {
    method: "POST",
    body: JSON.stringify({ provider: "custom", api_key: "sk-mock-valid-123", base_url: MOCK_BASE, model: "mock-model-x", set_active: true }),
  });
  console.log(`[setup] mock key: ${saved.status}`);
  await patchSettings({ proactive_assistance_enabled: true, proactive_sensitivity: "high", dwell_tracking_enabled: true, privacy_mode_enabled: false, presentation_mode: "bubble", blacklisted_domains: [] });

  const dir = mkdtempSync(join(tmpdir(), "rh-diagF3-"));
  ctx = await chromium.launchPersistentContext(dir, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--remote-debugging-port=${CDP_PORT}`],
  });
  await ctx.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE }).catch(() => {}));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 25000 }).catch(() => {});
  if (await panel.$("[data-rh-onboarding-auth]")) {
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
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
  await panel.reload().catch(() => {});
  await sleep(3000);
  const pro = await attachProactiveControl(ctx, extId);
  console.log("[setup] SW intercept armed");

  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/c1`, { waitUntil: "domcontentloaded" });
  await sleep(1800);
  await page.evaluate(() => document.querySelector("#rh-target")?.scrollIntoView({ block: "center" })).catch(() => {});

  // đúng pattern probe: waitChip trên session riêng, btn search trên session khác
  const s1 = await ctx.newCDPSession(page);
  let chip = null;
  for (let i = 0; i < 30 && !chip; i++) {
    const n = await collectShadow(s1, CHIP_WANT);
    if (n.length) chip = n[0];
    else await sleep(1000);
  }
  console.log(`[chip] found=${Boolean(chip)} box=${JSON.stringify(chip?.box ?? null)} mockHits=${mock.hits}`);

  const s2 = await ctx.newCDPSession(page);
  let btn = null;
  for (let t = 0; t < 14 && !btn; t++) {
    const all = await collectShadow(s2, (n) => n.name === "BUTTON");
    const match = all.find((n) => (n.childText ?? "").includes("Đơn giản hóa đoạn này"));
    console.log(`[try ${t}] t+${t * 0.85}s BUTTONs=${all.length} match=${match ? "YES" : "no"} [${all.map((b) => JSON.stringify((b.childText ?? "").slice(0, 22))).join(",")}]`);
    if (match) { btn = match; break; }
    await sleep(850);
  }
  if (!btn) {
    console.log("[result-search] NULL sau 14 tries — bỏ qua click");
  } else {
    console.log(`[result-search] FOUND sau try, box=${JSON.stringify(btn.box)}`);
    await s2.send("Input.dispatchMouseEvent", { type: "mousePressed", x: btn.box.x + 30, y: btn.box.y + 8, button: "left", clickCount: 1 });
    await s2.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: btn.box.x + 30, y: btn.box.y + 8, button: "left", clickCount: 1 });
    await sleep(2500);
    const after = await collectShadow(s2, CHIP_WANT);
    console.log(`[result] chip sau click=${after.length > 0 ? "VẪN ĐÓ" : "ĐÃ ẨN"} mockHits=${mock.hits}`);
  }
} catch (e) {
  console.error("FATAL:", e);
} finally {
  await ctx?.close().catch(() => {});
  mockServer.close();
}
