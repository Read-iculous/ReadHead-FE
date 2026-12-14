/** Debug: what is reachable inside chrome://extensions (shadow piercing)? */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-extdbg-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const page = await ctx.newPage();
await page.goto("chrome://extensions/");
await sleep(3000);
const info = await page.evaluate(() => {
  const q = (sel) => Boolean(document.querySelector(sel));
  return {
    url: location.href,
    bodyLen: document.body?.innerHTML.length ?? 0,
    hasManager: q("extensions-manager"),
    hasToolbar: q("extensions-toolbar"),
    hasItemList: q("extensions-item-list"),
    hasItem: q("extensions-item"),
    devModeInToolbar: q("extensions-toolbar #devMode"),
    topChildren: Array.from(document.body?.children ?? []).map((c) => c.tagName).slice(0, 8),
  };
});
console.log("main-world:", JSON.stringify(info, null, 2));

for (const sel of ["extensions-toolbar", "extensions-manager", "extensions-item-list", "extensions-item", `extensions-item[id="${extId}"]`]) {
  console.log(`locator "${sel}" count:`, await page.locator(sel).count());
}
const devToggleCount = await page.locator("#devMode").count();
console.log("locator #devMode:", devToggleCount);
if (devToggleCount > 0) {
  const t = page.locator("#devMode").first();
  console.log("devMode aria-pressed:", await t.getAttribute("aria-pressed").catch(() => "n/a"));
}
const reloadCount = await page.locator("#dev-reload").count();
console.log("locator #dev-reload:", reloadCount);
await ctx.close().catch(() => {});
console.log("done");
