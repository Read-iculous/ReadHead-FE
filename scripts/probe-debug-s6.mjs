/**
 * Debug S6 — wheel có scroll thật không + scroll event có nổ ở isolated world?
 * Run: node scripts/probe-debug-s6.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BE0 = "http://localhost:8000";
const DIST = join(process.cwd(), "dist-extension");

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

psql(`DELETE FROM users WHERE email LIKE 'fs6-%'`);
const email = `fs6-${Date.now()}@readhead.test`;
const password = "FS6#Probe2026a";
await fetch(`${BE0}/api/v1/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
const plaintext = randomBytes(32).toString("base64url");
psql(
  `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
);
await fetch(`${BE0}/api/v1/auth/verify-email`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ token: plaintext }),
});

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-fs6-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;

  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 15000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 15000 });
  await portal.fill("#login-email", email);
  await portal.fill("#login-password", password);
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})["readhead_ext_refresh"])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.reload().catch(() => {});
  await sleep(1200);

  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto("https://example.com/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);

  // Đếm scroll events ở MAIN world
  await page.evaluate(() => {
    window.__scrollCount = 0;
    document.addEventListener(
      "scroll",
      () => {
        window.__scrollCount++;
      },
      { passive: true, capture: true },
    );
    document.body.style.minHeight = "3000px";
  });

  // Select text → menu
  const r = await page.evaluate(() => {
    const b = document.querySelector("p").getBoundingClientRect();
    return { x1: Math.round(b.left + 6), y1: Math.round(b.top + b.height / 2), x2: Math.round(b.right - 6) };
  });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x1, y: r.y1, button: "left", clickCount: 1 });
  for (let step = 1; step <= 5; step++) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(r.x1 + ((r.x2 - r.x1) * step) / 5), y: r.y1, button: "left" });
    await sleep(50);
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x2, y: r.y1, button: "left", clickCount: 1 });
  await sleep(600);

  // Vị trí chuột ĐANG ở cuối selection (nơi menu render) — đúng như batch probe
  const before = await page.evaluate(() => ({ y: window.scrollY, c: window.__scrollCount }));
  console.log("BEFORE wheel (cursor vẫn ở menu):", JSON.stringify(before));
  await page.mouse.wheel(0, 400);
  await sleep(1000);
  const after = await page.evaluate(() => ({ y: window.scrollY, c: window.__scrollCount }));
  console.log("AFTER wheel:", JSON.stringify(after));

  // Chip còn không?
  function nodeView(snap, doc, i) {
    const st = (k) => (k >= 0 ? snap.strings[k] : "");
    const attrs = {};
    const raw = doc.nodes.attributes?.[i];
    const flat = Array.isArray(raw) ? raw.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
    return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs };
  }
  let chipFound = false;
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
  const doc = snap.documents[0];
  for (let i = 0; i < doc.nodes.nodeType.length; i++) {
    let v;
    try {
      v = nodeView(snap, doc, i);
    } catch {
      continue;
    }
    if (v.name === "BUTTON" && v.attrs["aria-label"] === "Highlight") {
      chipFound = true;
      break;
    }
  }
  console.log("CHIP sau scroll:", chipFound);
} catch (error) {
  console.log(`FATAL: ${String(error).slice(0, 300)}`);
} finally {
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fs6-%'`);
  } catch {}
  await ctx?.close().catch(() => {});
}
