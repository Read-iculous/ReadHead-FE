/** Probe v3: rapid toggle cycles (owner report 14/12) + external-site bubble mount. */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const BE0 = "http://localhost:8000";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const H2 = "http://127.0.0.1:18780";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP = { x: 1180, y: 740, width: 260, height: 160 };

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    "<!doctype html><html><body><article><p>" +
      "Nội dung kiểm tra nút bật tắt ReadHead. ".repeat(40) +
      "</p></article></body></html>",
  );
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const ACCESS = (await login.json()).data.access_token;
console.log("login:", login.status);

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-toggle3-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  console.log("SW alive:", extensionId);

  // handoff login (same pattern as the boot probe)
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
  await sleep(2000);
  console.log("handoff done");

  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push("pageerror: " + String(err).slice(0, 160)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text().slice(0, 160));
  });
  await page.goto(`${H2}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);
  const baseline = await page.screenshot({ clip: CLIP });
  console.log("STEP1 bubble ON ✓");

  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extensionId}/src/extension/popup/index.html`);
  await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });

  // ---- RAPID cycles: owner's "bấm mấy lượt" ----
  for (let i = 0; i < 6; i++) {
    await popup.click("[data-rh-popup-master]");
    await sleep(250);
    await popup.click("[data-rh-popup-master]");
    await sleep(250);
  }
  // ensure final state = ON
  const pressed = await popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  if (pressed !== "true") await popup.click("[data-rh-popup-master]");
  await sleep(2500);
  const afterRapid = await page.screenshot({ clip: CLIP });
  console.log("STEP2 after 6 rapid OFF/ON cycles (final ON) → bubble back:", afterRapid.equals(baseline) ? "YES ✓" : "NO — REPRODUCE!");

  // ---- gentle cycle after the rapid ones ----
  await popup.click("[data-rh-popup-master]");
  await sleep(1500);
  const off = await page.screenshot({ clip: CLIP });
  await popup.click("[data-rh-popup-master]");
  let back = false;
  for (let i = 0; i < 8 && !back; i++) {
    await sleep(500);
    back = (await page.screenshot({ clip: CLIP })).equals(baseline);
  }
  console.log("STEP3 gentle OFF→ON after rapid cycles → bubble back:", back ? "YES ✓" : "NO — REPRODUCE!", "| OFF worked:", !off.equals(baseline) ? "YES" : "NO");

  // ---- external sites (issue B) ----
  for (const site of ["https://example.com/", "https://news.ycombinator.com/", "https://vi.wikipedia.org/wiki/Hanoi"]) {
    const p = await ctx.newPage();
    const siteErr = [];
    p.on("pageerror", (err) => siteErr.push(String(err).slice(0, 120)));
    try {
      await p.goto(site, { waitUntil: "domcontentloaded", timeout: 25000 });
      await p.waitForSelector("readhead-overlay-root", { timeout: 15000 });
      console.log("SITE ✓ bubble script booted:", site, siteErr.length ? "| errors: " + siteErr[0] : "");
    } catch {
      console.log("SITE ✗ NO bubble in 15s:", site, siteErr.length ? "| errors: " + siteErr[0] : "");
    }
    await p.close().catch(() => {});
  }

  console.log("console/page errors (main test page):", errors.length ? errors.slice(0, 6) : "none");
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("probe v3 done");
