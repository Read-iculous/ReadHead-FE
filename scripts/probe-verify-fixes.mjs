/**
 * Probe 5 — VERIFY the two cold-start fixes on a real https page:
 *   A) article extraction race: TAB_CONTEXT_SWITCHED fires before the
 *      content script boots → previously article=null forever. The
 *      PAGE_CONTENT_EXTRACTED listener must heal it (generate ENABLED).
 *   B) pending-quiz-open drain: a persisted flag must auto-open the quiz
 *      card after a panel reload (the cold-open race path).
 * Run: node scripts/probe-verify-fixes.mjs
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

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-verify-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const panel = await ctx.newPage();
const panelLogs = [];
panel.on("pageerror", (e) => panelLogs.push(`[panel pageerror] ${String(e).slice(0, 240)}`));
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

// ---- A) article race on a FRESH navigation (content script boots late).
const article = await ctx.newPage();
await article.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await article.bringToFront();
await sleep(12000); // generous: late boot + extraction + broadcast

const tabCtx = await panel.evaluate(
  () =>
    new Promise((res) =>
      chrome.storage.local.get("readhead_tabcontext", (v) => res(v?.readhead_tabcontext ?? null)),
    ),
).catch(() => null);
const articleSet = Boolean(tabCtx?.article?.textContent?.length);
console.log(`[probe] A) persisted tab-context article: ${articleSet ? `SET (${tabCtx.article.textContent.length} chars)` : "NULL ❌"}`);

// Open the quiz card via the header trigger → generate must be ENABLED.
const trigger = await panel.$("[data-rh-quiz-trigger]");
await trigger.click();
await sleep(1500);
const genBtn = await panel.$("[data-rh-quiz-generate]");
const genDisabled = genBtn ? await genBtn.evaluate((el) => el.disabled) : null;
console.log(`[probe] A) header-trigger card: generateDisabled=${genDisabled} ${genDisabled === false ? "✅" : "❌"}`);
await trigger.click(); // close
await sleep(800);

// ---- B) pending-open drain: write the flag, reload the panel, expect the
// card to auto-open for the article tab.
const tabId = await panel.evaluate(
  () =>
    new Promise((res) =>
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => res(tabs[0]?.id ?? -1)),
    ),
).catch(() => -1);
await panel.evaluate(
  (tabId) =>
    new Promise((res) =>
      chrome.storage.session.set(
        { ["readhead.pendingQuizOpen"]: { tabId, requestedAt: Date.now() } },
        () => res(true),
      ),
    ),
  tabId,
).catch(() => null);
await panel.reload();
await panel.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
await sleep(3500); // boot + view activation
const card = await panel.$("[data-rh-quiz-card]");
const cardStatus = card ? await card.getAttribute("data-status") : "no-card";
console.log(`[probe] B) pending-drain after reload: card=${Boolean(card)} status=${cardStatus} ${card && cardStatus === "idle" ? "✅" : "❌"}`);

console.log("\n[probe] panel pageerrors:", panelLogs.length ? panelLogs.join("\n") : "(none)");
await ctx.close();
