/**
 * Probe: REAL completion-prompt chip flow on a SECURE (https) page — exactly
 * the user's reported scenario: chip click → POST /quiz/generate → Side Panel
 * QuizCard must restore the generated questions from the shared cache.
 * Closed shadow DOM → chip located via CDP performSearch, fallback to
 * coordinate clicks on the bottom-left overlay area.
 * Run: node scripts/probe-quiz-chip.mjs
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

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-quiz-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

// ---- 1. Sign in via panel onboarding → portal login.
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log("[probe] extension id:", extId);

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
      await panel
        .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 20000 })
        .catch(() => {});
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
if (!authed) {
  console.log(panelLogs.slice(-25).join("\n"));
  await ctx.close();
  process.exit(1);
}

// ---- 2. Network capture: /quiz/generate request + response questions count.
let generateSeenAt = 0;
ctx.on("request", (req) => {
  if (req.url().includes("/quiz/generate")) {
    generateSeenAt = Date.now();
    console.log("[net →] POST /quiz/generate");
  }
});
ctx.on("response", async (res) => {
  if (res.url().includes("/quiz/generate")) {
    try {
      const json = await res.json();
      const data = json?.data ?? {};
      console.log(
        "[net ←]", res.status(), "/quiz/generate",
        `quiz_id=${data.quiz_id} questions=${Array.isArray(data.questions) ? data.questions.length : "???"}`,
      );
    } catch {
      console.log("[net ←]", res.status(), "/quiz/generate (no json)");
    }
  }
});

// ---- 3. REAL https article, scroll to the bottom (chip gate).
const article = await ctx.newPage();
const articleLogs = [];
article.on("pageerror", (e) => articleLogs.push(`[page pageerror] ${String(e).slice(0, 240)}`));
await article.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await sleep(5000); // extraction cache + boot

for (let i = 0; i < 25; i++) {
  await article.mouse.wheel(0, 1200);
  await sleep(350);
}
await sleep(3000);
const atBottom = await article.evaluate(() =>
  window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 200,
);
console.log("[probe] at bottom:", atBottom);

// ---- 4. Locate + click the chip (closed shadow DOM).
const cdp = await ctx.newCDPSession(article);
let chipPoint = null;
try {
  await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
  const search = await cdp.send("DOM.performSearch", { query: "[data-rh-quiz-prompt-action]" });
  console.log("[probe] performSearch chip hits:", search.resultCount);
  if (search.resultCount > 0) {
    const { nodeIds } = await cdp.send("DOM.getSearchResults", {
      searchId: search.searchId, fromIndex: 0, toIndex: 1,
    });
    const box = await cdp.send("DOM.getBoxModel", { nodeId: nodeIds[0] });
    const quad = (Array.isArray(box.model.content) ? box.model.content.flat(2) : []).map(Number);
    if (quad.length >= 8) {
      chipPoint = { x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4, y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4 };
    }
  }
} catch (e) {
  console.log("[probe] CDP search failed:", String(e).slice(0, 120));
}
if (!chipPoint) {
  // Fallback: the chip is a fixed overlay at the bottom-LEFT — blind-click a
  // small grid; success is detected by the POST /quiz/generate appearing.
  console.log("[probe] falling back to bottom-left grid clicks");
  const vh = 900;
  const candidates = [
    { x: 110, y: vh - 45 }, { x: 140, y: vh - 50 }, { x: 90, y: vh - 60 },
    { x: 160, y: vh - 40 }, { x: 70, y: vh - 45 }, { x: 200, y: vh - 55 },
  ];
  for (const pt of candidates) {
    await article.mouse.click(pt.x, pt.y);
    await sleep(4000);
    if (generateSeenAt) { chipPoint = pt; break; }
  }
} else {
  await article.mouse.click(chipPoint.x, chipPoint.y);
}
console.log("[probe] chip click at", JSON.stringify(chipPoint), new Date().toISOString());

// ---- 5. Watch the panel QuizCard for up to 150s.
let last = "";
for (let t = 0; t < 75; t++) {
  const card = await panel.$("[data-rh-quiz-card]");
  if (card) {
    const status = await card.getAttribute("data-status");
    const active = await panel.$("[data-rh-quiz-active]");
    const radios = active ? (await panel.$$("[data-rh-quiz-active] [role=radiogroup]")).length : 0;
    const idle = Boolean(await panel.$("[data-rh-quiz-idle]"));
    const generating = Boolean(await panel.$("[data-rh-quiz-generating]"));
    const err = await panel.$("[data-rh-quiz-error]");
    const errText = err ? ((await err.textContent()) ?? "").replace(/\s+/g, " ").slice(0, 90) : "";
    const info = `t+${t * 2}s status=${status} radios=${radios} idle=${idle} generating=${generating}${errText ? ` error="${errText}"` : ""}`;
    if (info !== last) { console.log("[probe]", info); last = info; }
    if (status === "active" || status === "graded") break;
  } else if (last !== "no-card") {
    console.log(`[probe] t+${t * 2}s NO [data-rh-quiz-card] in panel`);
    last = "no-card";
  }
  await sleep(2000);
}

// ---- 6. Dump chrome.storage.session quiz_* keys (panel = trusted context).
const sessionKeys = await panel.evaluate(
  () => new Promise((res) => chrome.storage.session.get(null, (items) => res(Object.keys(items ?? {}).filter((k) => k.startsWith("quiz_"))))),
).catch(() => ["(evaluate failed)"]);
console.log("[probe] storage.session quiz keys:", sessionKeys);

console.log("\n[probe] panel console (last 20):");
console.log(panelLogs.slice(-20).join("\n") || "(none)");
console.log("\n[probe] article console (last 10):");
console.log(articleLogs.slice(-10).join("\n") || "(none)");
await ctx.close();
