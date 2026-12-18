/**
 * DIAG 4v3 — tab nền có document.hidden=true không? (công thức run18)
 *
 * diag4/v2: chrome spawn với 2 URL command-line → ZERO request (profile copy
 * restore session chặn URL startup?). run18 CHỨNG MINH tab tạo qua SW
 * chrome.tabs.create load bình thường (POST fired). → v3 dùng đúng skeleton
 * part3: spawn --remote-debugging-port + sidepanel URL, attach SW, tạo 2 tab
 * beacon qua chrome.tabs.create (tab1 bg → tab2 active). KHÔNG CDP-attach
 * page nào → visibility native. Mock/BE không cần.
 *
 * Log: %TEMP%\opencode\batchF-diag4v3.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const CDP_PORT = 9361;
const SITE_PORT = 8804;
const EXT_ID = "ephbmdbeeojcakflcclkghdgoabmkfga";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readings = new Map();
const t0 = Date.now();
const site = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const tag = u.pathname === "/bg" ? "bg" : u.pathname === "/fg" ? "fg" : (u.searchParams.get("tag") ?? "?");
  if (u.pathname === "/vis") {
    const h = u.searchParams.get("h");
    if (!readings.has(tag)) readings.set(tag, []);
    readings.get(tag).push({ at: Date.now(), hidden: h });
    console.log(`[t+${((Date.now() - t0) / 1000).toFixed(0)}s] tab ${tag}: hidden=${h}`);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body><p>diag4v3 beacon ${tag}</p><script>
    setInterval(function () {
      try { fetch("/vis?tag=" + ${JSON.stringify(tag)} + "&h=" + document.hidden); } catch (e) {}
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
  if (r?.exceptionDetails) console.log(`[eval-err] ${String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 160)}`);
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
  console.log("[eval-err] evalTask timeout");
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
  const profile = mkdtempSync(join(tmp, "rh-diag4v3-"));
  cpSync(srcProfile, profile, { recursive: true });
  console.log(`[setup] profile copy từ ${srcProfile.split("\\").pop()}`);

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
  if (!swInfo) throw new Error("SW không thấy");
  const { sessionId: swSid } = await bs.send("Target.attachToTarget", { targetId: swInfo.targetId, flatten: false });
  const sw = makeRawSession(bs, swSid);
  const ping = await evalIn(sw, "1+1");
  console.log(`[setup] SW ping: ${ping}`);

  const base = `http://127.0.0.1:${SITE_PORT}`;
  // tab bg — active lúc tạo
  const tabBg = await evalTask(sw, `
    chrome.tabs.create({ url: "${base}/bg", active: true }, (t) => {
      globalThis.__rhTask = { done: true, value: t ? { id: t.id, windowId: t.windowId } : null };
    });
  `);
  console.log(`[setup] tab bg: ${JSON.stringify(tabBg)}`);
  await sleep(6000); // bg tab beacon vài lần lúc active
  // tab fg — active → tab bg thành NỀN (cùng cơ chế cover của part3)
  const tabFg = await evalTask(sw, `
    chrome.tabs.create({ url: "${base}/fg", active: true }, (t) => {
      globalThis.__rhTask = { done: true, value: t ? { id: t.id, windowId: t.windowId } : null };
    });
  `);
  console.log(`[setup] tab fg: ${JSON.stringify(tabFg)}`);

  await sleep(15000);
  const bg = readings.get("bg") ?? [];
  const fg = readings.get("fg") ?? [];
  const bgAfter = bg.filter((r) => r.at > Date.now() - 14000);
  const bgHidden = bgAfter.filter((r) => r.hidden === "true").length;
  const fgHidden = fg.filter((r) => r.hidden === "true").length;
  console.log(`\n[bg] tổng ${bg.length} readings; sau khi thành nền: ${bgAfter.length} — hidden=true: ${bgHidden}`);
  console.log(`[fg] ${fg.length} readings — hidden=true: ${fgHidden}`);
  console.log(`\nKẾT LUẬN: ${bgAfter.length > 0 && bgHidden === bgAfter.length && fgHidden === 0
    ? "tab NỀN hidden=true NATIVE (cùng cơ chế tạo tab của run18) → run18 POST-lúc-ẩn là HÀNH VI EXTENSION THẬT → nghi BUG sản phẩm: chip fire khi tab ẩn — điều tra DwellTracker doc.hidden wiring"
    : "tab nền KHÔNG hidden trong chromium build này (dù cùng cơ chế run18) → harness limitation: switch-tab không sinh document.hidden → C8 ghi rõ limitation + unit test DwellTracker.test.ts đã phủ hidden-pause"}`);

  try { browser.close(); } catch { /* */ }
  if (chromeProc.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
} catch (e) {
  console.error("FATAL:", e);
  if (chromeProc?.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
  process.exitCode = 1;
}
