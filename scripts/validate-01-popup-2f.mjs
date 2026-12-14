/**
 * Probe 2f — diagnostic for F04-C2 after a REAL extension reload.
 * Distinguishes: (A) old overlay still renders but ignores toggles vs
 * (B) old overlay visually dead after reload. Plus shadow-root emptiness.
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const DIST = join(process.cwd(), "dist-extension");
const BE0 = "http://localhost:8000";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLIP = { x: 1180, y: 740, width: 260, height: 160 };

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><body><article><p>" + "Nội dung chẩn đoán F04-C2 ReadHead. ".repeat(40) + "</p></article></body></html>");
});
await new Promise((r) => server.listen(18780, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
await login.json();

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01p2f-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP_URL = `chrome-extension://${extId}/src/extension/popup/index.html`;

  // handoff
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})[`readhead_ext_refresh`])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await portal.close().catch(() => {});

  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push("pageerror: " + String(err).slice(0, 120)));
  await page.goto("http://127.0.0.1:18780/", { waitUntil: "domcontentloaded" });
  await sleep(1000);
  await page.waitForSelector("readhead-overlay-root", { timeout: 20000 }).catch(() => {});
  await sleep(800);
  const baseline = await page.screenshot({ clip: CLIP });

  // shadow-root state probe helper
  const shadowState = () =>
    page.evaluate(() => {
      const el = document.querySelector("readhead-overlay-root");
      if (!el) return { present: false };
      const sr = el.shadowRoot; // open → object; closed → null
      return {
        present: true,
        open: Boolean(sr),
        childCount: sr ? sr.childElementCount : -1,
      };
    });

  console.log("PRE-reload shadow:", JSON.stringify(await shadowState()));

  // real reload
  const extPage = await ctx.newPage();
  await extPage.goto("chrome://extensions/");
  await sleep(1500);
  const rr = await extPage.evaluate(async (id) => {
    try {
      await chrome.developerPrivate.reload(id, { failQuietly: false });
      return "reloaded";
    } catch (err) {
      return "error: " + String(err).slice(0, 80);
    }
  }, extId);
  await extPage.close().catch(() => {});
  let swBack = false;
  for (let i = 0; i < 20 && !swBack; i++) {
    await sleep(1000);
    swBack = ctx.serviceWorkers().some((w) => new URL(w.url()).host === extId);
  }
  await sleep(2500);
  console.log("reload:", rr, "| SW back:", swBack);

  const shot0 = await page.screenshot({ clip: CLIP });
  console.log("POST-reload shadow:", JSON.stringify(await shadowState()));
  console.log("POST-reload visual == baseline (bubble still renders?):", shot0.equals(baseline));

  const popup = await ctx.newPage();
  await popup.goto(POPUP_URL);
  await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  const pressed0 = await popup.getAttribute("[data-rh-popup-master]", "aria-pressed");
  await popup.click("[data-rh-popup-master]"); // OFF
  await sleep(2000);
  const shot1 = await page.screenshot({ clip: CLIP });
  console.log("after OFF: shot==baseline?", shot1.equals(baseline), "| shot==shot0?", shot1.equals(shot0));
  await popup.click("[data-rh-popup-master]"); // ON
  await sleep(2500);
  const shot2 = await page.screenshot({ clip: CLIP });
  console.log("after ON: shot==baseline?", shot2.equals(baseline));
  console.log("popup master aria-pressed initial:", pressed0);
  console.log("page errors:", errors.length ? errors[0] : "none");
  await popup.close().catch(() => {});
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("probe 2f done");
