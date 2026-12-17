/**
 * Probe v2 — highlight NOTE popover behavior (user report 2026-12-16):
 *  A) after typing a note the popover never auto-closes;
 *  B) after deleting the highlight, re-selecting the same text and clicking
 *     Highlight must create a fresh highlight (DB-verified — API calls run in
 *     the service worker, invisible to page-level network listeners).
 * Run: node scripts/probe-highlight-note.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const ARTICLE_URL = "https://vi.wikipedia.org/wiki/H%E1%BB%8Dc_s%C3%A2u";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-note-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

// ---- Sign in (content script gates on identity).
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const panel = await ctx.newPage();
await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
await panel
  .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 25000 })
  .catch(() => {});
let authed = false;
for (let attempt = 1; attempt <= 3 && !authed; attempt++) {
  if (!(await panel.$("[data-rh-composer-input]"))) {
    if (await panel.$("[data-rh-onboarding-auth]")) {
      const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
      await panel.click("[data-rh-onboarding-auth-open]");
      const portal = await portalP;
      if (portal) {
        await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 }).catch(() => {});
        await portal.fill("#login-email", "fb2-073124@readhead.test").catch(() => {});
        await portal.fill("#login-password", "FB2#Probe2026a").catch(() => {});
        await portal.click('button[type="submit"]').catch(() => {});
        await sleep(5000);
      }
    }
  }
  authed = Boolean(await panel.$("[data-rh-composer-input]"));
  if (!authed) await panel.reload().catch(() => {});
}
console.log("[probe] panel authed:", authed);
await panel.close();

const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => {
  const t = m.text();
  if (!t.includes("jquery.ui")) logs.push(`[${m.type()}] ${t.slice(0, 200)}`);
});
page.on("pageerror", (e) => logs.push(`[pageerror] ${String(e).slice(0, 250)}`));

await page.goto(ARTICLE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.bringToFront();
await sleep(6000);

const cdp = await ctx.newCDPSession(page);
async function count(selector) {
  for (let i = 0; i < 2; i++) {
    try {
      await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
      const r = await cdp.send("DOM.performSearch", { query: selector });
      if (r.resultCount >= 0) return r.resultCount;
    } catch {
      await sleep(300);
    }
  }
  return -1;
}
async function box(selector) {
  try {
    await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
    const { searchId, resultCount } = await cdp.send("DOM.performSearch", { query: selector });
    if (resultCount < 1) return null;
    const { nodeIds } = await cdp.send("DOM.getSearchResults", {
      searchId,
      fromIndex: 0,
      toIndex: 1,
    });
    const { model } = await cdp.send("DOM.getBoxModel", { nodeId: nodeIds[0] });
    const q = model.content.flat(2);
    const xs = q.filter((_, i) => i % 2 === 0);
    const ys = q.filter((_, i) => i % 2 === 1);
    return {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    };
  } catch (e) {
    console.log("[probe] box() failed:", String(e).slice(0, 120));
    return null;
  }
}
async function selectFirstParagraph() {
  const rect = await page.evaluate(() => {
    for (const p of document.querySelectorAll("#mw-content-text p")) {
      if ((p.textContent || "").trim().length < 200) continue;
      const r = p.getBoundingClientRect();
      if (r.width > 500 && r.top > 100 && r.bottom < 700) {
        return { x: r.left, y: r.top, w: r.width };
      }
    }
    return null;
  });
  if (!rect) return false;
  await page.mouse.move(rect.x + 40, rect.y + 10);
  await page.mouse.down();
  await page.mouse.move(rect.x + 500, rect.y + 30, { steps: 14 });
  await page.mouse.up();
  await sleep(1200);
  const sel = await page.evaluate(() => document.getSelection().toString().slice(0, 40));
  console.log("[probe] selection:", JSON.stringify(sel));
  return true;
}
async function markCount() {
  return page.evaluate(() => document.querySelectorAll("mark.readhead-highlight").length);
}

// ---------- Flow A ----------
console.log("--- Flow A: note + dismissal ---", page.url().slice(0, 60));
await selectFirstParagraph();
const chip1 = await box('[aria-label="Highlight"]');
console.log("[probe] chip:", Boolean(chip1));
if (chip1) {
  await page.mouse.click(chip1.x, chip1.y);
  await sleep(2500);
}
console.log("[probe] marks:", await markCount(), "popover:", await count("[data-rh-highlight-popover]"));

const ta = await box("[data-rh-highlight-popover] textarea");
if (ta) {
  await page.mouse.click(ta.x, ta.y);
  await page.keyboard.type("Ghi chú probe A", { delay: 25 });
  await sleep(2500); // debounce + PATCH
  // 1) click OUTSIDE on a safe empty spot (left margin)
  await page.mouse.click(30, 500);
  await sleep(1200);
  console.log("[probe] url still article:", page.url().includes("H%E1%BB%8Dc"));
  console.log("[probe] popover after outside-click:", await count("[data-rh-highlight-popover]"));
  console.log("[probe] marks:", await markCount());
  // 2) Escape fallback
  if ((await count("[data-rh-highlight-popover]")) > 0) {
    await page.keyboard.press("Escape");
    await sleep(600);
    console.log("[probe] popover after Escape:", await count("[data-rh-highlight-popover]"));
  }
}

// ---------- Flow B ----------
console.log("--- Flow B: delete → re-highlight ---");
console.log("[probe] mark box:", await page.evaluate(() => {
  const m = document.querySelector("mark.readhead-highlight");
  return m ? `${m.textContent.slice(0, 30)} @ ${m.getBoundingClientRect().top}` : null;
}));
const markBox = await page.evaluate(() => {
  const m = document.querySelector("mark.readhead-highlight");
  if (!m) return null;
  const r = m.getBoundingClientRect();
  return { x: r.left + Math.min(30, r.width / 2), y: r.top + r.height / 2 };
});
if (markBox) {
  await page.mouse.click(markBox.x, markBox.y);
  await sleep(1500);
  console.log("[probe] popover reopened:", await count("[data-rh-highlight-popover]"));
  const del = await box("[data-rh-highlight-delete]");
  if (del) {
    await page.mouse.click(del.x, del.y);
    await sleep(2500);
    console.log("[probe] marks after delete:", await markCount());
    console.log("[probe] popover after delete:", await count("[data-rh-highlight-popover]"));
  }
}
// Re-select the SAME paragraph and create again.
await selectFirstParagraph();
const chip2 = await box('[aria-label="Highlight"]');
console.log("[probe] chip re-appeared:", Boolean(chip2));
if (chip2) {
  await page.mouse.click(chip2.x, chip2.y);
  await sleep(2500);
  console.log("[probe] marks after re-create:", await markCount());
  console.log("[probe] popover after re-create:", await count("[data-rh-highlight-popover]"));
}
// ---------- Flow C: type note → Xóa IMMEDIATELY (version race) ----------
console.log("--- Flow C: note + immediate delete (version race) ---");
// Close whatever popover is still open (the new outside-click dismissal).
await page.mouse.click(30, 500);
await sleep(800);
await page.evaluate(() => window.scrollBy(0, 400));
await sleep(800);
await selectFirstParagraph();
const chipC = await box('[aria-label="Highlight"]');
console.log("[probe] flow C chip:", Boolean(chipC));
if (chipC) {
  await page.mouse.click(chipC.x, chipC.y);
  await sleep(2500);
}
console.log("[probe] marks before flow C:", await markCount());
const taC = await box("[data-rh-highlight-popover] textarea");
const delC0 = await box("[data-rh-highlight-delete]");
console.log("[probe] flow C popover/textarea:", Boolean(taC), "delete btn:", Boolean(delC0));
if (taC && delC0) {
  await page.mouse.click(taC.x, taC.y);
  await page.keyboard.type("race note", { delay: 20 });
  // Click Xóa WITHIN the 700ms debounce window — the user's exact flow.
  const delC = await box("[data-rh-highlight-delete]");
  if (delC) await page.mouse.click(delC.x, delC.y);
  await sleep(3000); // PATCH + DELETE round-trips
  console.log("[probe] marks after immediate delete:", await markCount());
  console.log("[probe] popover after immediate delete:", await count("[data-rh-highlight-popover]"));
}
console.log("[probe] console tail:", logs.slice(-12).join(" | ") || "(clean)");
console.log("[probe] DB rows for page:");
console.log(
  psql(
    "SELECT u.email, h.is_deleted, h.user_note IS NOT NULL AS has_note, h.version, LEFT(h.highlighted_text, 30) FROM highlights h JOIN users u ON u.id=h.user_id WHERE u.email='fb2-073124@readhead.test' AND h.page_url LIKE '%H%E1%BB%8Dc%' ORDER BY h.created_at DESC LIMIT 4",
  ),
);
await ctx.close();
