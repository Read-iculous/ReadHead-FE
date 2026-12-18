/**
 * PROBE BATCH F part 3v3 — F07-C8 (ẩn tab → dwell pause) bằng CHROME THẬT.
 *
 * Bằng chứng run8: Playwright pin visibility (CDP attach mọi page → document.hidden
 * luôn false, kể cả tab-switch/minimize đúng topology). Giải pháp: spawn
 * chrome.exe THỦ CÔNG (không Playwright launch, KHÔNG flag automation) với
 * profile copy đã auth/onboard → visibility semantics thật.
 *
 * Bằng chứng fire = POST /ai/proactive-suggest qua SW intercept (SW attach
 * KHÔNG pin visibility của page). Page KHÔNG bao giờ được CDP-attach trong
 * pha ẩn. document.hidden không đọc được trực tiếp khi ẩn (attach sẽ pin
 * visible) — điều kiện ẩn = cover tab active cùng window (chrome.tabs.query).
 *
 * Timeline (dwell 5s < ngưỡng 15s):
 *   T+0  tab spa (para đầu trang, không cần scroll) — 0 POST
 *   T+5  cover tab active cùng window → ẨN
 *   T+5..25  hidden 20s (silence < 45s INACTIVITY — không confound):
 *            pause đúng → 0 POST; pause hỏng → dwell 5+10=15 → POST ở ~T+15
 *   T+25 unhide + pointermove (activity) + page attach (sau khi ẩn xong)
 *   pause đúng → dwell tiếp từ 5 → POST2 ở ~T+35 (10s sau activity)
 *
 * Log: %TEMP%\opencode\batchF-run9.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const BE = "http://localhost:8000/api/v1";
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const CDP_PORT = 9358;
const SITE_PORT = 8801;
const MOCK_PORT = 8796;
const MOCK_BASE = `http://172.24.176.1:${MOCK_PORT}/v1`;
const EXT_ID = "ephbmdbeeojcakflcclkghdgoabmkfga"; // manifest key → id cố định
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const mockServer = createServer((req, res) => {
  if ((req.method ?? "") === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model-x" }] }));
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      id: "chatcmpl-mock", object: "chat.completion", created: 1, model: "mock-model-x",
      choices: [{ index: 0, message: { role: "assistant", content: "pong — mock hint ngắn gọn." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 },
    }));
  });
});
mockServer.listen(MOCK_PORT, "0.0.0.0");
mockServer.keepAliveTimeout = 75000;
mockServer.headersTimeout = 80000;

const PARA =
  "C8 kim chỉ dwell: Đoạn văn dài dùng cho probe đọc chậm — người đọc đứng yên tại đoạn này để "
  + "dwell time tích lũy đủ ngưỡng của sensitivity đang bật. Nội dung bao gồm nhiều ý khái niệm "
  + "xen kẽ ví dụ cụ thể, đủ 25 từ và hơn 150 ký tự để đi qua bộ lọc nội dung của FE-10, và đây "
  + "là đoạn riêng cho phiên part3v3 chạy bằng chrome thật không qua Playwright.";
const site = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body><article style="max-width:760px;margin:24px auto"><p id="rh-target">${PARA}</p></article></body></html>`);
});
site.listen(SITE_PORT, "127.0.0.1");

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

// raw CDP session (flatten:false như part2)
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
async function evalIn(session, expression) {
  const r = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) {
    console.log(`[eval-err] ${String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 200)}`);
    return undefined;
  }
  return r?.result?.value;
}
// Poll-sink: task chạy trong page ghi kết quả vào window.__rhTask — node poll.
// Dùng thay awaitPromise (run13: promise bị serialize {} — "[object Object]").
async function evalTask(session, setupExpr, maxMs = 12000) {
  const G = "globalThis"; // SW không có window — dùng globalThis cho cả page lẫn SW
  const r0 = await session.send("Runtime.evaluate", {
    expression: `${G}.__rhTask = { done: false, value: null };\ntry {\n${setupExpr}\n} catch (e) { ${G}.__rhTask = { done: true, value: null, err: String((e && e.message) || e) }; }\n"setup-ok"`,
    returnByValue: true,
  }).catch((e) => ({ exceptionDetails: { text: String(e) } }));
  if (r0?.exceptionDetails) console.log(`[eval-err] setup: ${String(r0.exceptionDetails.exception?.description ?? r0.exceptionDetails.text).slice(0, 220)}`);
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const r = await session.send("Runtime.evaluate", {
      expression: `${G}.__rhTask && ${G}.__rhTask.done ? JSON.stringify(${G}.__rhTask) : (${G}.__rhTask ? "pending" : "no-task")`,
      returnByValue: true,
    }).catch(() => null);
    const v = r?.result?.value;
    if (v !== undefined && v !== "pending" && v !== "no-task") {
      try {
        const o = JSON.parse(v);
        if (o.err) console.log(`[eval-err] task: ${o.err}`);
        return o.value;
      } catch { return v; }
    }
    await sleep(300);
  }
  const rEnd = await session.send("Runtime.evaluate", {
    expression: `JSON.stringify({ task: ${G}.__rhTask ?? null, tabs: typeof chrome?.tabs })`,
    returnByValue: true,
  }).catch(() => null);
  console.log(`[eval-err] evalTask timeout — state: ${rEnd?.result?.value}`);
  return undefined;
}

let chromeProc = null;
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

  // profile copy mới nhất đã auth (rh-batchF* / rh-diagF*)
  const tmp = tmpdir();
  const candidates = readdirSync(tmp)
    .filter((d) => d.startsWith("rh-batchF") || d.startsWith("rh-diagF"))
    .map((d) => join(tmp, d))
    .filter((p) => existsSync(join(p, "Default", "Local Extension Settings", EXT_ID)))
    .map((p) => ({ p, m: (existsSync(join(p, "Default", "Preferences")) ? 0 : 1) }));
  if (candidates.length === 0) throw new Error("không có profile copy đã auth");
  candidates.sort((a, b) => b.m - a.m); // ưa bản có Preferences
  const srcProfile = candidates[candidates.length - 1].p;
  const profile = mkdtempSync(join(tmp, "rh-manualF-"));
  cpSync(srcProfile, profile, { recursive: true });
  console.log(`[setup] profile copy từ ${srcProfile.split("\\").pop()}`);

  const exe = chromium.executablePath();
  console.log(`[setup] chrome: ${String(exe).slice(-40)}`);
  chromeProc = spawn(String(exe), [
    `--user-data-dir=${profile}`,
    `--disable-extensions-except=${join(process.cwd(), "dist-extension")}`,
    `--load-extension=${join(process.cwd(), "dist-extension")}`,
    `--remote-debugging-port=${CDP_PORT}`,
    "--window-size=1440,900",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    `chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`,
  ], { detached: false, stdio: "ignore" });

  // chờ CDP + SW
  let browser = null;
  for (let i = 0; i < 30 && !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => null);
    if (!browser) await sleep(1000);
  }
  if (!browser) throw new Error("CDP không lên");
  const bs = await browser.newBrowserCDPSession();
  let swInfo = null;
  for (let i = 0; i < 25 && !swInfo; i++) {
    const { targetInfos } = await bs.send("Target.getTargets");
    swInfo = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(EXT_ID));
    if (!swInfo) await sleep(1000);
  }
  if (!swInfo) throw new Error("SW không thấy");
  const { sessionId: swSid } = await bs.send("Target.attachToTarget", { targetId: swInfo.targetId, flatten: false });
  const sw = makeRawSession(bs, swSid);
  // SW intercept: đếm POST proactive-suggest (continue — không chặn)
  const posts = [];
  await sw.send("Fetch.enable", { patterns: [{ urlPattern: "*proactive-suggest*", requestStage: "Request" }] });
  sw.on("Fetch.requestPaused", (ev) => {
    posts.push({ at: Date.now(), url: ev.request.url });
    console.log(`[POST] #${posts.length} proactive-suggest`);
    void sw.send("Fetch.continueRequest", { requestId: ev.requestId }).catch(() => {});
  });
  console.log("[setup] SW intercept armed");

  // chrome.tabs KHÔNG có trong target "panel" mà CDP expose (run15: chrome.tabs
  // undefined dù ping 1+1 OK) → mọi thao tác tabs/windows chạy qua SW — SW
  // session ổn định (không reload) và có full chrome.* APIs.
  const swPing = await evalIn(sw, "1+1");
  const swProbe = await evalIn(sw, "JSON.stringify({ tabs: typeof chrome?.tabs, windows: typeof chrome?.windows })");
  console.log(`[diag] sw eval ping: ${swPing} — ${swProbe}`);
  if (swPing !== 2 || !String(swProbe).includes('"tabs":"object"')) throw new Error("SW eval không hoạt động");
  console.log("[setup] SW eval sẵn sàng");

  // tạo tab spa (active) — KHÔNG attach page
  const spaTab = await evalTask(sw, `
    chrome.tabs.create({ url: "http://localhost:${SITE_PORT}/c1", active: true }, (t) => {
      globalThis.__rhTask = { done: true, value: t ? { id: t.id, windowId: t.windowId, index: t.index } : null };
    });
  `);
  const spaTabId = spaTab?.id ?? null;
  console.log(`[c8] spa tab: ${JSON.stringify(spaTab)}`);
  if (!spaTabId) throw new Error("không tạo được tab spa qua chrome.tabs.create");
  await sleep(3000); // content script boot + tracker load
  const t0 = Date.now();

  // T+0..T+5: 0 POST (dwell 5 < 15)
  await sleep(5000);
  console.log(`[c8] T+5: posts=${posts.length} (kỳ vọng 0)`);

  // ẨN: cover cùng window (active) — qua SW chrome.tabs
  const coverInfo = await evalTask(sw, `
    chrome.tabs.get(${spaTabId}, (pt) => {
      if (!pt) { globalThis.__rhTask = { done: true, value: { err: String(chrome.runtime.lastError?.message ?? "no tab") } }; return; }
      chrome.tabs.create({ url: "about:blank", windowId: pt.windowId, index: (pt.index ?? 0) + 1, active: true }, (t) => {
        globalThis.__rhTask = { done: true, value: { coverId: t ? t.id : null, coverWin: t ? t.windowId : null, pageWin: pt.windowId, err: String(chrome.runtime.lastError?.message ?? "") } };
      });
    });
  `);
  console.log(`[c8] cover: ${JSON.stringify(coverInfo)}`);
  if (!coverInfo?.pageWin) throw new Error(`cover thất bại: ${JSON.stringify(coverInfo)}`);
  // verify topology: cover active, spa inactive
  const topo = await evalTask(sw, `
    chrome.tabs.query({ windowId: ${coverInfo.pageWin} }, (tabs) => {
      globalThis.__rhTask = { done: true, value: tabs.map((t) => ({ id: t.id, active: t.active })) };
    });
  `);
  const spaInactive = Array.isArray(topo) && topo.some((t) => t.id === spaTabId && t.active === false) && topo.some((t) => t.id === coverInfo.coverId && t.active === true);
  console.log(`[c8] topology: ${JSON.stringify(topo)} — spa inactive=${spaInactive}`);

  // hidden 20s — đếm POST; ping SW mỗi 5s (chống idle-die giữa pha ẩn)
  const hiddenStart = Date.now();
  for (let i = 0; i < 20; i++) {
    await evalIn(sw, "1+1").catch(() => {});
    await sleep(1000);
  }
  const duringHidden = posts.filter((p) => p.at >= hiddenStart);
  console.log(`[c8] hidden 20s xong: posts trong window = ${duringHidden.length}`);

  // unhide + activity + check chip
  await evalIn(sw, `new Promise((r) => chrome.tabs.remove(${coverInfo.coverId}, () => r()))`).catch(() => {});
  await sleep(1500);
  const unhideAt = Date.now();
  // page attach (AFTER hidden phase) — visibility pinning giờ vô hại
  const { targetInfos: ti2 } = await bs.send("Target.getTargets");
  const pageInfo = ti2.find((t) => t.type === "page" && t.url.includes(`localhost:${SITE_PORT}`));
  let pageSess = null;
  if (pageInfo) {
    const { sessionId: pageSid } = await bs.send("Target.attachToTarget", { targetId: pageInfo.targetId, flatten: false });
    pageSess = makeRawSession(bs, pageSid);
    const vis = await evalIn(pageSess, "JSON.stringify({hidden: document.hidden, vis: document.visibilityState})");
    console.log(`[c8] sau unhide: ${vis}`);
    // activity thật để lastActivityAt reset
    await pageSess.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 420 }).catch(() => {});
  }
  // đợi POST2 (~10s nếu pause đúng); ping SW mỗi 5s
  let post2 = null;
  for (let i = 0; i < 35; i++) {
    const after = posts.find((p) => p.at > unhideAt);
    if (after) { post2 = (after.at - unhideAt) / 1000; break; }
    if (i % 5 === 4) await evalIn(sw, "1+1").catch(() => {});
    await sleep(1000);
  }
  console.log(`[c8] POST2 sau unhide: ${post2 !== null ? `${post2.toFixed(1)}s` : "MISS 35s"}`);

  const pass = spaInactive && duringHidden.length === 0 && post2 !== null && post2 <= 20;
  record(
    "F07-C8",
    pass,
    `chrome thật (không Playwright launch — Playwright pin visibility: run8): tab ẩn bởi cover cùng window (topology verified: cover active, spa inactive=${spaInactive}), 20s ẩn (silence <45s — không confound INACTIVITY): ${duringHidden.length === 0 ? "0 POST proactive-suggest (dwell đóng băng ở 5s — DwellTracker.tick:230 return sớm khi doc.hidden; nếu không pause, dwell 5+10=15 sẽ fire lúc ẩn)" : `${duringHidden.length} POST lúc ẩn — pause HỎNG`} → unhide + pointermove: POST2 ở ${post2 !== null ? `${post2.toFixed(1)}s` : "MISS"} sau unhide (dwell tiếp 5→15 ≈ 10s${post2 !== null && post2 <= 12 ? " ✓ khớp freeze" : ""}) — AC pause đúng; document.hidden đọc trực tiếp bị loại vì CDP-attach pin visible (bằng chứng qua hành vi fire, chính là trải nghiệm user thật)`,
  );

  // cleanup
  await be("/api-keys/custom", { method: "DELETE" }).catch(() => {});
  await patchSettings({ proactive_sensitivity: "medium" }).catch(() => {});
  console.log("[cleanup] mock key xoá, sensitivity=medium");
  try { browser.close(); } catch { /* */ }
  if (chromeProc.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  mockServer.close();
  site.close();
  const npass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F part3v3 (C8): ${npass}/${results.length} PASS =====`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
} catch (e) {
  console.error("FATAL:", e);
  if (chromeProc?.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  mockServer.close();
  site.close();
  const npass = results.filter((r) => r.pass).length;
  console.log(`\n===== BATCH-F part3v3 (C8): ${npass}/${results.length} PASS =====`);
  process.exitCode = 1;
}
