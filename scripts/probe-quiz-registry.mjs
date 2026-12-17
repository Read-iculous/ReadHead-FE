/**
 * Probe 3: dump the REAL tabSession registry shape + session keys for the
 * active tab, to see exactly which quiz_* key the panel would read.
 * Run: node scripts/probe-quiz-registry.mjs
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

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-reg-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const panel = await ctx.newPage();
panel.on("pageerror", (e) => console.log("[panel pageerror]", String(e).slice(0, 200)));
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
await article.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await article.bringToFront();
await sleep(5000);

const dump = await panel.evaluate(
  () =>
    new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tabId = tabs[0]?.id;
        chrome.storage.local.get(null, (all) => {
          const regKeys = Object.keys(all ?? {}).filter((k) => k.includes("tabsession"));
          const registry = {};
          for (const k of regKeys) registry[k] = all[k];
          chrome.storage.session.get(null, (sess) => {
            resolve({
              tabId,
              url: tabs[0]?.url,
              tabContext: all["readhead_tabcontext"] ?? null,
              registry,
              sessionQuizKeys: Object.keys(sess ?? {}).filter((k) => k.startsWith("quiz_")),
              sessionAllKeys: Object.keys(sess ?? {}),
            });
          });
        });
      });
    }),
).catch((e) => ({ error: String(e).slice(0, 300) }));
console.log(JSON.stringify(dump, null, 2));
await ctx.close();
