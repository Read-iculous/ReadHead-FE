/**
 * Probe 2: panel RESTORE path — inject a quiz snapshot into
 * chrome.storage.session (mimicking the content script's persist), then
 * fire QUIZ_OPEN_REQUESTED from the service worker. The panel tab must
 * mount QuizCard and render the questions.
 * Run: node scripts/probe-quiz-restore.mjs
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

const QUESTIONS = Array.from({ length: 5 }, (_, i) => ({
  question_id: i + 1,
  question_text: `Câu hỏi kiểm thử số ${i + 1} — học sâu là gì?`,
  options: ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
}));

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-restore-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log("[probe] extension id:", extId);

// ---- Sign in (panel tab → portal).
const panel = await ctx.newPage();
const panelLogs = [];
panel.on("console", (m) => panelLogs.push(`[panel ${m.type()}] ${m.text().slice(0, 220)}`));
panel.on("pageerror", (e) => panelLogs.push(`[panel pageerror] ${String(e).slice(0, 260)}`));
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
if (!authed) { console.log(panelLogs.slice(-20).join("\n")); await ctx.close(); process.exit(1); }

// ---- Article tab active.
const article = await ctx.newPage();
await article.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await article.bringToFront();
await sleep(4000);

// ---- Extra check: does the panel's tab-context pageText arrive on a real page?
const trigger = await panel.$("[data-rh-quiz-trigger]");
if (trigger) {
  await trigger.click();
  await sleep(2500);
  const idle = await panel.$("[data-rh-quiz-idle]");
  const genBtn = await panel.$("[data-rh-quiz-generate]");
  const disabled = genBtn ? await genBtn.evaluate((el) => el.disabled) : null;
  const amber = await panel.$eval("[data-rh-quiz-idle] .text-amber-600", (el) => el.textContent?.slice(0, 60)).catch(() => null);
  console.log(`[probe] header-trigger card: idle=${Boolean(idle)} generateDisabled=${disabled} amber="${amber ?? "-"}"`);
  await trigger.click(); // close again before the injection test
  await sleep(800);
}

// ---- Resolve tabId + sessionId, then inject the snapshot.
const injected = await panel.evaluate(
  ({ questions }) =>
    new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
        const tabId = tabs[0]?.id;
        if (!tabId) { resolve({ error: "no active tab" }); return; }
        const regKey = `readhead.tabsession.${tabId}`;
        chrome.storage.local.get(regKey, async (reg) => {
          const entry = reg[regKey];
          const pageKey = (url) => (url ? url.split("#")[0] : "");
          const pages = entry?.pages ?? [];
          const target =
            pages.find((p) => p.pageKey === pageKey(tabs[0]?.url)) ?? pages[pages.length - 1];
          let sessionId = target?.sessionId;
          if (!sessionId) sessionId = crypto.randomUUID();
          const key = `quiz_${tabId}_${sessionId}`;
          const snapshot = {
            status: "active",
            quizId: "00000000-0000-4000-8000-000000000000",
            questions,
            answers: {},
            result: null,
            error: null,
            invalidQuestions: [],
          };
          await chrome.storage.session.set({ [key]: snapshot });
          // Point the registry at our sessionId if there was no page entry.
          if (!target) {
            const pages2 = [...pages, { pageKey: pageKey(tabs[0]?.url), sessionId }];
            await chrome.storage.local.set({ [regKey]: { pages: pages2 } });
          }
          resolve({ tabId, sessionId, key, hadRegistry: Boolean(entry), matchedPage: Boolean(target) });
        });
      });
    }),
  { questions: QUESTIONS },
).catch((e) => ({ error: String(e).slice(0, 200) }));
console.log("[probe] injected:", JSON.stringify(injected));
if (!injected || injected.error) { await ctx.close(); process.exit(1); }

// ---- Fire QUIZ_OPEN_REQUESTED from the SW (like lifecycle.ts does).
const sent = await sw.evaluate(
  (tabId) =>
    new Promise((res) => {
      chrome.runtime.sendMessage({ type: "QUIZ_OPEN_REQUESTED", tabId }, (r) => {
        res({ ok: !chrome.runtime.lastError, reply: r ?? null, err: chrome.runtime.lastError?.message ?? null });
      });
    }),
  injected.tabId,
).catch((e) => ({ err: String(e).slice(0, 200) }));
console.log("[probe] QUIZ_OPEN_REQUESTED from SW:", JSON.stringify(sent));

// ---- Watch for the QuizCard rendering the 5 questions.
let last = "";
for (let t = 0; t < 15; t++) {
  const card = await panel.$("[data-rh-quiz-card]");
  if (card) {
    const status = await card.getAttribute("data-status");
    const qEls = await panel.$$("[data-rh-quiz-question]");
    const texts = await panel.$$eval("[data-rh-quiz-question]", (els) =>
      els.slice(0, 2).map((el) => (el.textContent ?? "").replace(/\s+/g, " ").slice(0, 60)),
    );
    const info = `t+${t}s status=${status} questions=${qEls.length} first="${texts[0] ?? "-"}"`;
    if (info !== last) { console.log("[probe]", info); last = info; }
    if (status === "active" && qEls.length === 5) { console.log("[probe] ✅ RESTORE PATH WORKS"); break; }
  } else if (last !== "no-card") {
    console.log(`[probe] t+${t}s NO card`);
    last = "no-card";
  }
  await sleep(1000);
}

console.log("\n[probe] panel console (last 15):");
console.log(panelLogs.slice(-15).join("\n") || "(none)");
await ctx.close();
