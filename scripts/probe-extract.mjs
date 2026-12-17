/**
 * Probe 4: raw EXTRACT_PAGE_CONTENT round-trip from the panel context to the
 * article tab — prints the exact reply to find which layer drops pageText.
 * Run: node scripts/probe-extract.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const ARTICLE_URL = "https://vi.wikipedia.org/wiki/H%E1%BB%8Dc_s%C3%A2u";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-ext-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const panel = await ctx.newPage();
panel.on("console", (m) => console.log(`[panel ${m.type()}]`, m.text().slice(0, 200)));
await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
await panel
  .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 })
  .catch(() => {});
let authed = false;
for (let attempt = 1; attempt <= 3 && !authed; attempt++) {
  if (!(await panel.$("[data-rh-composer-input]"))) {
    if (!(await panel.$("[data-rh-onboarding-auth]"))) {
      await panel.reload().catch(() => {});
      await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
    }
    if (await panel.$("[data-rh-onboarding-auth]")) {
      const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
      await panel.click("[data-rh-onboarding-auth-open]");
      const portal = await portalP;
      if (portal) {
        await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 }).catch(() => {});
        await portal.fill("#login-email", EMAIL).catch(() => {});
        await portal.fill("#login-password", PASSWORD).catch(() => {});
        await portal.click('button[type="submit"]').catch(() => {});
        await sleep(5000);
      }
    }
  }
  authed = Boolean(await panel.$("[data-rh-composer-input]"));
  if (!authed) await panel.reload().catch(() => {});
}
console.log("[probe] panel authed:", authed);
if (!authed) { await ctx.close(); process.exit(1); }

const article = await ctx.newPage();
const articleLogs = [];
article.on("console", (m) => articleLogs.push(`[page ${m.type()}] ${m.text().slice(0, 180)}`));
article.on("pageerror", (e) => articleLogs.push(`[page pageerror] ${String(e).slice(0, 200)}`));
await article.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await article.bringToFront();
await sleep(6000); // extraction + broadcast settle

const result = await panel.evaluate(
  () =>
    new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tabId = tabs[0]?.id;
        const url = tabs[0]?.url;
        const t0 = Date.now();
        chrome.tabs.sendMessage(tabId, { type: "EXTRACT_PAGE_CONTENT" }, (reply) => {
          const err = chrome.runtime.lastError?.message ?? null;
          let shape = "undefined";
          let textLen = 0;
          if (reply !== undefined && reply !== null) {
            shape = Object.keys(reply).join(",");
            const value = reply?.value;
            if (value?.ok && value?.article?.textContent) textLen = value.article.textContent.length;
            else if (reply?.article?.textContent) textLen = reply.article.textContent.length;
          }
          resolve({ tabId, url, ms: Date.now() - t0, lastError: err, shape, textLen, reply: reply === undefined ? "undefined" : JSON.stringify(reply).slice(0, 300) });
        });
      });
    }),
).catch((e) => ({ error: String(e).slice(0, 300) }));
console.log("[probe] raw reply:", JSON.stringify(result, null, 2));
console.log("\n[probe] article console (last 12):");
console.log(articleLogs.slice(-12).join("\n") || "(none)");
await ctx.close();
