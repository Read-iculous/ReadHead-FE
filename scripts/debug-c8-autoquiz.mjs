/**
 * Mini debug probe — C8 auto-quiz ONLY. Captures console từ content script,
 * đọc marker `readhead.autoquiz` (chrome.storage.session) + settings sau khi
 * đủ điều kiện, để xác định evaluate có fire và gate nào chặn.
 * Run: node scripts/debug-c8-autoquiz.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const BE0 = "http://localhost:8000";
const DIST = join(process.cwd(), "dist-extension");
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const H2 = "http://127.0.0.1:18778";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

const PROSE_PLAIN = `<p>${"Đây là một đoạn văn dài dùng để đo thời gian đọc trong probe batch-3 với nhiều từ khác nhau. ".repeat(80)}</p>`;
const HTML = `<!doctype html><html lang="vi"><head><title>Debug C8</title></head><body><article><h1>Bài debug</h1>${PROSE_PLAIN}</article></body></html>`;
const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(HTML);
});
await new Promise((r) => server.listen(18778, "127.0.0.1", r));

const login = await fetch(`${BE0}/api/v1/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const ACCESS = (await login.json()).data.access_token;
const uid = psql(`SELECT id FROM users WHERE email='${EMAIL}'`);
psql(`DELETE FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%debug-c8%'`);

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-dbg-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;

  // handoff login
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
  await sleep(2500);

  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  page.on("console", (msg) => {
    const t = msg.text();
    if (t.includes("ReadHead") || t.includes("quiz") || t.includes("Quiz") || msg.type() === "error" || msg.type() === "warning") {
      console.log(`   [console.${msg.type()}] ${t.slice(0, 220)}`);
    }
  });

  await page.goto(`${H2}/article?debug-c8=1`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await page.mouse.move(700, 400);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(800);

  // đo các gate trong page context
  const pageMetrics = await page.evaluate(() => {
    const text = document.querySelector("article")?.textContent ?? "";
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    const doc = document.documentElement;
    const scrollable = doc.scrollHeight - window.innerHeight;
    return {
      words,
      scrollHeight: doc.scrollHeight,
      scrollable,
      scrollY: window.scrollY,
      progress: scrollable > 0 ? window.scrollY / scrollable : 0,
      hidden: document.hidden,
    };
  });
  console.log("   pageMetrics:", JSON.stringify(pageMetrics));

  // dwell 48s có activity
  for (let s = 0; s < 48; s++) {
    await page.mouse.move(700 + ((Date.now() + s * 11) % 120), 400 + ((Date.now() + s * 7) % 80));
    await sleep(1000);
  }
  // fire scroll events (evaluate cadence)
  await page.evaluate(() => window.scrollBy(0, -40));
  await sleep(400);
  await page.evaluate(() => window.scrollBy(0, 40));
  console.log("   wiggle done — poll marker + quiz_records 45s");

  for (let k = 0; k < 15; k++) {
    await sleep(3000);
    const marker = await panel.evaluate(
      () =>
        new Promise((resolve) => {
          chrome.storage.session.get("readhead.autoquiz", (items) => resolve(items["readhead.autoquiz"] ?? null));
        }),
    ).catch((e) => `ERR:${e.message}`);
    const quizCount = Number(psql(`SELECT count(*) FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%debug-c8%'`));
    if (k % 5 === 4 || quizCount > 0 || (marker && typeof marker === "object")) {
      console.log(`   t=${(k + 1) * 3}s marker=${JSON.stringify(marker)} quizRows=${quizCount}`);
    }
    if (quizCount > 0) break;
  }

  const settings = await panel.evaluate(
    () =>
      new Promise((resolve) => {
        chrome.storage.local.get("readhead_settings", (items) => {
          const s = items["readhead_settings"];
          resolve(s ? { auto_quiz: s.auto_quiz_enabled, proactive: s.proactive_assistance_enabled, dwell: s.dwell_tracking_enabled, privacy: s.privacy_mode_enabled, blacklist: s.blacklisted_domains } : null);
        });
      }),
  ).catch((e) => `ERR:${e.message}`);
  console.log("   settings:", JSON.stringify(settings));
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}
console.log("debug probe done");
