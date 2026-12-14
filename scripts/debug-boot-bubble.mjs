/** Boot sanity: handoff login → bubble mounts + sidepanel opens + SW alive. */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const BE0 = "http://localhost:8000";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const H2 = "http://127.0.0.1:18779";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><body><article><p>" + "Nội dung kiểm tra boot bubble. ".repeat(40) + "</p></article></body></html>");
});
await new Promise((r) => server.listen(18779, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const ACCESS = (await login.json()).data.access_token;
console.log("login:", login.status);

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-boot-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  console.log("SW alive:", extensionId);

  // handoff login (same pattern as batch-3 probes)
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 15000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 15000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel.waitForFunction(
    () =>
      new Promise((resolve) => {
        void chrome.storage.local.get("readhead_ext_refresh", (items) =>
          resolve(Boolean((items ?? {})[`readhead_ext_refresh`])),
        );
      }),
    { timeout: 30000, polling: 500 },
  ).then(() => true).catch(() => false);
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(2500);
  console.log("handoff done — mở article page");

  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err).slice(0, 200)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text().slice(0, 200));
  });
  await page.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
  await sleep(1200); // chrome.storage sync-pull + domain gate
  try {
    await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
    console.log("BUBBLE: mounted (readhead-overlay-root)");
  } catch {
    console.log("BUBBLE: NOT mounted trong 15s — lỗi thật");
  }

  console.log("page errors:", errors.length ? errors.slice(0, 5) : "none");
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("boot probe done");
