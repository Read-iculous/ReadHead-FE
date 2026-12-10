/** One-off SW + proxy diagnostics. */
import { chromium } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = "C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/dist-extension";
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-diag-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  await context.waitForEvent("serviceworker", { timeout: 15_000 }).catch(() => undefined);
  const workers = context.serviceWorkers();
  console.log("[diag] workers:", workers.map((w) => w.url()));
  let sw = workers.find((w) => w.url().includes("background"));
  if (!sw) sw = workers[0];
  sw.on("console", (m) => console.log("[sw]", m.type(), m.text().slice(0, 250)));
  sw.on("pageerror", (e) => console.log("[sw-pageerror]", String(e).slice(0, 400)));
  sw.evaluate(() => console.info("[RH-SW] alive test from evaluate"));

  // 1. direct fetch from the SW
  const direct = await sw
    .evaluate(async () => {
      try {
        const r = await fetch("http://localhost:8001/api/v1/ai/check-sensitive", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-User-ID": "00000000-0000-0000-0000-000000000000" },
          body: JSON.stringify({ text: "xin chao" }),
        });
        return { status: r.status, body: (await r.text()).slice(0, 120) };
      } catch (e) {
        return { error: String(e).slice(0, 200) };
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 200) }));
  console.log("[diag] SW direct fetch:", JSON.stringify(direct));

  // 1a. let the MV3 worker idle-stop (~30s), then wake it — captures boot logs
  console.log("[diag] waiting 35s for SW idle stop…");
  await new Promise((r) => setTimeout(r, 35_000));
  const wake = await sw
    .evaluate(async () => {
      try {
        const r = await fetch("http://localhost:8001/api/v1/ai/check-sensitive", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-User-ID": "00000000-0000-0000-0000-000000000000" },
          body: JSON.stringify({ text: "wake" }),
        });
        return { status: r.status, listeners: chrome.runtime.onMessage.hasListeners() };
      } catch (e) {
        return { error: String(e).slice(0, 200) };
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 300) }));
  console.log("[diag] after wake:", JSON.stringify(wake));

  // 1b. re-import the SW bundle to surface module-eval crashes
  const boot = await sw
    .evaluate(async () => {
      try {
        await import(chrome.runtime.getURL("service-worker-loader.js"));
        return "import ok, listeners=" + chrome.runtime.onMessage.hasListeners();
      } catch (e) {
        return "IMPORT FAILED: " + String(e?.stack ?? e).slice(0, 600);
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 300) }));
  console.log("[diag] SW boot re-import:", boot);

  // 2. API_PROXY round trip from an extension page (+ bogus type as control)
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(sw.url()).host}/src/extension/popup/index.html`);
  page.on("console", (m) => console.log("[popup]", m.text().slice(0, 200)));
  const listeners = await sw.evaluate(() => chrome.runtime.onMessage.hasListeners());
  console.log("[diag] SW onMessage.hasListeners:", listeners);
  const bootError = await page.evaluate(async () => {
    const items = await chrome.storage.local.get("rh_boot_error");
    return items.rh_boot_error ?? null;
  });
  console.log("[diag] rh_boot_error:", bootError);
  const bogus = await page
    .evaluate(async () => {
      try {
        return await Promise.race([
          chrome.runtime.sendMessage({ type: "NO_SUCH_TYPE" }).then(
            (r) => "RESOLVED " + JSON.stringify(r)?.slice(0, 100),
            (e) => "REJECTED " + String(e).slice(0, 120),
          ),
          new Promise((r) => setTimeout(() => r("TIMEOUT_5S"), 5000)),
        ]);
      } catch (e) {
        return "THREW: " + String(e).slice(0, 200);
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 200) }));
  console.log("[diag] bogus type from popup:", bogus);
  const proxied = await page
    .evaluate(async () => {
      try {
        const result = await Promise.race([
          chrome.runtime.sendMessage({
            type: "API_PROXY",
            method: "POST",
            url: "http://localhost:8001/api/v1/ai/check-sensitive",
            headers: { "Content-Type": "application/json", "X-User-ID": "00000000-0000-0000-0000-000000000000" },
            body: JSON.stringify({ text: "xin chao" }),
          }),
          new Promise((r) => setTimeout(() => r("TIMEOUT_5S"), 5000)),
        ]);
        return JSON.stringify(result)?.slice(0, 200);
      } catch (e) {
        return "THREW: " + String(e).slice(0, 200);
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 200) }));
  console.log("[diag] API_PROXY from popup:", proxied);

  // 3. same from a REAL content script context (article page)
  const http = await import("node:http");
  const server = http.createServer((_q, s) => {
    s.writeHead(200, { "Content-Type": "text/html" });
    s.end("<html><body><p>hello</p></body></html>");
  });
  await new Promise((r) => server.listen(8898, r));
  const page2 = await context.newPage();
  await page2.goto("http://localhost:8898/");
  await page2.waitForTimeout(2000);
  const fromContent = await page2
    .evaluate(async () => {
      try {
        const result = await Promise.race([
          chrome.runtime.sendMessage({
            type: "API_PROXY",
            method: "POST",
            url: "http://localhost:8001/api/v1/ai/check-sensitive",
            headers: { "Content-Type": "application/json", "X-User-ID": "00000000-0000-0000-0000-000000000000" },
            body: JSON.stringify({ text: "xin chao" }),
          }),
          new Promise((r) => setTimeout(() => r("TIMEOUT_5S"), 5000)),
        ]);
        return JSON.stringify(result)?.slice(0, 200);
      } catch (e) {
        return "THREW: " + String(e).slice(0, 200);
      }
    })
    .catch((e) => ({ evalError: String(e).slice(0, 200) }));
  console.log("[diag] API_PROXY from content:", fromContent);
  server.close();
} finally {
  await context.close();
}
