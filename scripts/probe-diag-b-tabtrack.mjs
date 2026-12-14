/**
 * Mini-diag — tại sao TAB_CONTEXT_SWITCHED ngừng cập nhật tabcontext sau khi
 * mở/đóng portal tab (mô phỏng C3)? Theo dõi rh.activeTabId + tabcontext.
 * Chạy: node scripts/probe-diag-b-tabtrack.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SPA_HTML =
  "<!doctype html><html><body><article>" +
  "<p id='a'>Bài A — kim chỉ trang A. " + "Câu dài đủ cho extractor. ".repeat(20) + "</p>" +
  "<p id='b' style='display:none'>Bài B — kim chỉ trang B.</p>" +
  "<nav><a href='/b' data-nav='b'>Sang B</a></nav>" +
  "<script>document.querySelector('a').onclick=function(e){e.preventDefault();history.pushState({},'','/b');" +
  "document.getElementById('a').style.display='none';document.getElementById('b').style.display='block';document.title='SPA — /b';};</script>" +
  "</article></body></html>";

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-diag-tt-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  await ctx.route("http://spa.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal0 = await portalP;
  await portal0.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal0.fill("#login-email", EMAIL);
  await portal0.fill("#login-password", PASSWORD);
  await portal0.click("button[type=submit]");
  await panel.waitForFunction(
    () => new Promise((resolve) => {
      void chrome.storage.local.get("readhead_ext_refresh", (items) => resolve(Boolean((items ?? {})["readhead_ext_refresh"])));
    }),
    undefined, { timeout: 30000, polling: 500 },
  ).catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  if (await panel.$("[data-rh-onboarding-finish]")) { await panel.click("[data-rh-onboarding-finish]").catch(() => {}); await sleep(1000); }
  await portal0.close().catch(() => {});

  const swLogs = [];
  const trackSw = (w, label) => {
    w.on("console", (m) => swLogs.push(`[${label}] ${m.text().slice(0, 110)}`));
  };
  trackSw(sw, "sw0");
  ctx.on("serviceworker", (w) => trackSw(w, "swN"));

  const page = await ctx.newPage();
  await page.goto("http://spa.test/", { waitUntil: "domcontentloaded" });
  await sleep(1800);
  await page.bringToFront().catch(() => {});
  await sleep(1000);

  const dump = async (label) => {
    const d = await panel
      .evaluate(async () => {
        const sess = await chrome.storage.session.get("rh.activeTabId");
        const loc = await chrome.storage.local.get("readhead_tabcontext");
        let swAlive = "unknown";
        try {
          const r = await chrome.runtime.sendMessage({ type: "GET_TAB_INFO" });
          swAlive = `ok(${JSON.stringify(r)?.slice(0, 40)})`;
        } catch (e) {
          swAlive = `err(${String(e).slice(0, 60)})`;
        }
        return { active: sess["rh.activeTabId"] ?? null, tc: loc.readhead_tabcontext?.pageUrl ?? null, swAlive };
      })
      .catch((e) => ({ err: String(e).slice(0, 80) }));
    console.log(`[${label}] ${JSON.stringify(d)}`);
  };

  await dump("boot");
  await page.click("a[data-nav='b']");
  await sleep(1500);
  await dump("nav /b (đợt 1)");
  await page.goBack().catch(() => {});
  await sleep(1200);
  await dump("back /a");

  // MÔ PHỎNG C3: mở portal tab → nó thành active → đóng
  const portal = await ctx.newPage();
  await portal.goto(`${PORTAL}/conversations`, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
  await sleep(2500);
  await dump("portal tab active");
  await portal.close().catch(() => {});
  await sleep(1500);
  await dump("portal closed (spa lại active?)");

  await page.bringToFront().catch(() => {});
  await sleep(800);
  await page.click("a[data-nav='b']");
  await sleep(1500);
  await dump("nav /b (đợt 2 — SAU portal dance)");
  await sleep(3000);
  await dump("+3s");
  if (swLogs.length) console.log("SW logs:\n  " + swLogs.slice(-8).join("\n  "));
} finally {
  await ctx.close().catch(() => {});
}
