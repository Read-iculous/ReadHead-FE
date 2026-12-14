/** Re-probe F03-C5 (S09) with the corrected scenario: NO portal tab open
 * before going offline, so the home button must CREATE a tab (the earlier
 * "(no tab opened)" was the F03-C7 focus-existing path swallowing the click). */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const DIST = join(process.cwd(), "dist-extension");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><body><article><p>" + "Nội dung F03-C5. ".repeat(40) + "</p></article></body></html>");
});
await new Promise((r) => server.listen(18781, "127.0.0.1", r));

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-01c5-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:18781/", { waitUntil: "domcontentloaded" });
  await sleep(1000);

  // PRIME: visit the PROD portal online so the service worker installs and
  // the shell lands in the Cache API (the realistic scenario — the user has
  // opened the portal before the network died).
  const portalPrime = await ctx.newPage();
  await portalPrime.goto("http://localhost:5174/", { waitUntil: "domcontentloaded" });
  const swReady = await portalPrime
    .waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => Boolean(r?.active)), null, {
      timeout: 15000,
      polling: 500,
    })
    .then(() => true)
    .catch(() => false);
  await sleep(1500); // let the runtime asset cache warm up
  const portalPrimeTitle = await portalPrime.title().catch(() => "(n/a)");
  console.log("SW registered+active:", swReady, "| portal title online:", portalPrimeTitle);
  await portalPrime.close().catch(() => {});
  await sleep(500);

  const portalTabsBefore = ctx.pages().filter((p) => /localhost:5174/.test(p.url())).length;
  await ctx.setOffline(true);
  await sleep(500);
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await popup.waitForSelector("[data-rh-popup-home]", { timeout: 10000 });
  const newTabPromise = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await popup.click("[data-rh-popup-home]");
  const newTab = await newTabPromise;
  await sleep(3000);
  const portalTabsAfter = ctx.pages().filter((p) => /localhost:5174/.test(p.url())).length;
  let rendered = "(n/a)";
  let ownUi = false;
  if (newTab) {
    const title = (await newTab.title().catch(() => "")) || "(empty title)";
    const body = ((await newTab.textContent("body").catch(() => "")) ?? "").replace(/\s+/g, " ").slice(0, 120);
    // Chrome's dino error page: title "localhost" + no ReadHead UI. The
    // portal's OWN offline render shows the app shell (login/bootFailed UI).
    ownUi = /ReadHead|ReadHead/i.test(title + body);
    rendered = `title="${title}" | body: ${body}`;
  }
  const pass = Boolean(newTab) && ownUi;
  console.log(
    `${pass ? "PASS" : "FAIL"} F03-C5 offline (PROD build): portal tabs ${portalTabsBefore}→${portalTabsAfter} (mong +1); SW primed=${swReady}; render: ${rendered}`,
  );
  await ctx.setOffline(false);
  await popup.close().catch(() => {});
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("re-probe F03-C5 done");
