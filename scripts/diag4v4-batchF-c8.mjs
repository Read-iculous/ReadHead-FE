/**
 * DIAG 4v4 — minimize cửa sổ có sinh document.hidden=true không?
 * diag4v3: switch-tab không ẩn tab trong chromium build này (native, beacon
 * sạch). Thử nốt MINIMIZE — action user thật, qua CDP Browser.setWindowBounds
 * (browser-level, KHÔNG attach page). Beacon page tự báo mỗi giây.
 *
 * Log: %TEMP%\opencode\batchF-diag4v4.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const CDP_PORT = 9362;
const SITE_PORT = 8805;
const EXT_ID = "ephbmdbeeojcakflcclkghdgoabmkfga";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readings = [];
const t0 = Date.now();
const site = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/vis") {
    const h = u.searchParams.get("h");
    readings.push({ at: Date.now(), hidden: h });
    console.log(`[t+${((Date.now() - t0) / 1000).toFixed(0)}s] hidden=${h}`);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body><p>diag4v4 beacon</p><script>
    setInterval(function () {
      try { fetch("/vis?h=" + document.hidden + "&v=" + document.visibilityState); } catch (e) {}
    }, 1000);
  </script></body></html>`);
});
site.listen(SITE_PORT, "127.0.0.1");

function makeRawSession(bs, sessionId) {
  const pending = new Map();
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
    }
  });
  return {
    async send(method, params = {}) {
      const id = nextId++;
      const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      await bs.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) });
      return p;
    },
  };
}
async function evalIn(session, expression) {
  const r = await session.send("Runtime.evaluate", { expression, returnByValue: true });
  return r?.result?.value;
}
async function evalTask(session, setupExpr, maxMs = 12000) {
  const G = "globalThis";
  await session.send("Runtime.evaluate", {
    expression: `${G}.__rhTask = { done: false, value: null };\ntry {\n${setupExpr}\n} catch (e) { ${G}.__rhTask = { done: true, value: null, err: String((e && e.message) || e) }; }\n"setup-ok"`,
    returnByValue: true,
  }).catch(() => {});
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const r = await session.send("Runtime.evaluate", {
      expression: `${G}.__rhTask && ${G}.__rhTask.done ? JSON.stringify(${G}.__rhTask) : undefined`,
      returnByValue: true,
    }).catch(() => null);
    if (r?.result?.value !== undefined) {
      try { return JSON.parse(r.result.value).value; } catch { return undefined; }
    }
    await sleep(300);
  }
  return undefined;
}

let chromeProc = null;
try {
  const tmp = tmpdir();
  const candidates = readdirSync(tmp)
    .filter((d) => d.startsWith("rh-batchF") || d.startsWith("rh-diagF"))
    .map((d) => join(tmp, d))
    .filter((p) => existsSync(join(p, "Default", "Local Extension Settings", EXT_ID)));
  const srcProfile = candidates[candidates.length - 1];
  const profile = mkdtempSync(join(tmp, "rh-diag4v4-"));
  cpSync(srcProfile, profile, { recursive: true });

  const exe = chromium.executablePath();
  chromeProc = spawn(String(exe), [
    `--user-data-dir=${profile}`,
    `--disable-extensions-except=${join(process.cwd(), "dist-extension")}`,
    `--load-extension=${join(process.cwd(), "dist-extension")}`,
    `--remote-debugging-port=${CDP_PORT}`,
    "--window-size=1200,800",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    `chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`,
  ], { detached: false, stdio: "ignore" });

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
  const { sessionId: swSid } = await bs.send("Target.attachToTarget", { targetId: swInfo.targetId, flatten: false });
  const sw = makeRawSession(bs, swSid);

  const tab = await evalTask(sw, `
    chrome.tabs.create({ url: "http://127.0.0.1:${SITE_PORT}/beacon", active: true }, (t) => {
      globalThis.__rhTask = { done: true, value: t ? { id: t.id, windowId: t.windowId } : null };
    });
  `);
  console.log(`[setup] beacon tab: ${JSON.stringify(tab)}`);
  for (let i = 0; i < 8 && readings.length === 0; i++) await sleep(1000);
  console.log(`[base] readings=${readings.length} hidden=${readings[readings.length - 1]?.hidden} (kỳ vọng false)`);

  // MINIMIZE qua CDP browser-level (không attach page) — windowId từ chrome.tabs
  const windowId = tab?.windowId;
  console.log(`[minimize] windowId=${windowId}`);
  const boundsRes = await bs.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } }).catch((e) => ({ err: String(e).slice(0, 100) }));
  console.log(`[minimize] setWindowBounds: ${JSON.stringify(boundsRes)}`);
  await sleep(1500);
  const boundsNow = await bs.send("Browser.getWindowBounds", { windowId }).catch((e) => ({ err: String(e).slice(0, 80) }));
  console.log(`[minimize] window state sau set: ${JSON.stringify(boundsNow)}`);
  await sleep(8000);
  const after = readings[readings.length - 1];
  console.log(`[after-minimize 8s] hidden=${after?.hidden}`);

  // restore
  await bs.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } }).catch(() => {});
  await sleep(5000);
  const restored = readings[readings.length - 1];
  const hiddenCount = readings.filter((r) => r.hidden === "true").length;
  console.log(`[restored] hidden=${restored?.hidden}`);
  console.log(`\nKẾT LUẬN: ${hiddenCount > 0
    ? "MINIMIZE sinh document.hidden=true → C8 CÓ THỂ PASS thật: dùng minimize làm hành vi ẩn trong part3!"
    : "minimize cũng không ẩn tab trong chromium build này → C8 = harness limitation chốt (diag4v3 + v4)"}`);

  try { browser.close(); } catch { /* */ }
  if (chromeProc.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
} catch (e) {
  console.error("FATAL:", e);
  if (chromeProc?.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
  process.exitCode = 1;
}
