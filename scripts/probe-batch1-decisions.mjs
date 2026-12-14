/**
 * Probe BATCH-1 — 7 case quyết định owner đã accept (14/12, file 12-owner-decisions).
 * REAL STACK: Playwright Chromium + dist-extension (build mới) → BE :8000 → PostgreSQL.
 *
 * S1 F01-C6  domain gate normalize: blacklist `info.cern.ch` chặn cả www-variant
 * S2 F01-C10 gate fail-CLOSED: xóa cache settings → KHÔNG surface chạy (trang trắng list)
 * S3 F01-C5  master OFF → mark biến mất; ON → mark quay lại
 * S4 F06-C15 offline + bấm Highlight → KHÔNG mark, KHÔNG row DB (no-queue)
 * S5 F03-C4  highlight tồn tại → reload trang → mark re-attach
 * S6 F04-C15 menu selection → cuộn → menu ẩn
 * S7 F03-C7  popup home → FOCUS tab portal cũ (không mở tab mới)
 *
 * Run: node scripts/probe-batch1-decisions.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const DIST = join(process.cwd(), "dist-extension");
const SETTINGS_KEY = "readhead_settings";

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) {
    passed++;
    console.log(`✅ ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`❌ ${name} — ${detail}`);
  }
};

/* ---------- account ---------- */
psql(`DELETE FROM users WHERE email LIKE 'fb1-%'`);
const email = `fb1-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
const password = "FB1#Probe2026a";
const reg = await fetch(`${BE0}/api/v1/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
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
console.log(`setup: ${email}`);

/* ---------- settings PATCH helper (optimistic version) ---------- */
async function patchSettings(patch) {
  const login = await fetch(`${BE0}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const token = (await login.json()).data.access_token;
  const cur = await fetch(`${BE0}/api/v1/users/me/settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const version = (await cur.json()).data.version;
  const res = await fetch(`${BE0}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...patch, version }),
  });
  if (res.status !== 200) throw new Error(`PATCH settings → ${res.status}: ${await res.text()}`);
}

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-fb1-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;

  /* --- handoff login --- */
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
  const handed = await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})["readhead_ext_refresh"])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .then(() => true)
    .catch(() => false);
  check("Setup: handoff token vào extension", handed);
  await panel.reload().catch(() => {});
  await sleep(1500);

  /* --- CDP helpers (pierce closed shadow) --- */
  let page = await ctx.newPage();
  let cdp = await ctx.newCDPSession(page);

  function nodeView(snap, doc, i) {
    const st = (k) => (k >= 0 ? snap.strings[k] : "");
    const attrs = {};
    const raw = doc.nodes.attributes?.[i];
    const flat = Array.isArray(raw) ? raw.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
    return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
  }

  async function findInShadow(want, tries = 8) {
    for (let t = 0; t < tries; t++) {
      const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
      const doc = snap.documents[0];
      for (let i = 0; i < doc.nodes.nodeType.length; i++) {
        let view;
        try {
          view = nodeView(snap, doc, i);
        } catch {
          continue;
        }
        let ok = false;
        try {
          ok = want(view);
        } catch {
          ok = false;
        }
        if (!ok) continue;
        const backend = doc.nodes.backendNodeId[i];
        const box = await cdp.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
        if (!box) continue;
        const q = box.model.content;
        const xs = q.filter((_, k) => k % 2 === 0);
        const ys = q.filter((_, k) => k % 2 === 1);
        const x = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
        const y = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
        if (x <= 0 || x > 1440 || y <= 0 || y > 900) continue;
        return { x, y };
      }
      await sleep(350);
    }
    return null;
  }

  async function clickShadow(want, label) {
    const at = await findInShadow(want);
    if (!at) throw new Error(`không tìm thấy trong shadow: ${label}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await sleep(400);
    return at;
  }

  async function dragSelect(selector) {
    const r = await page.evaluate((sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      return { x1: Math.round(b.left + 6), y1: Math.round(b.top + b.height / 2), x2: Math.round(b.right - 6) };
    }, selector);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x1, y: r.y1, button: "left", clickCount: 1 });
    for (let step = 1; step <= 5; step++) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(r.x1 + ((r.x2 - r.x1) * step) / 5), y: r.y1, button: "left" });
      await sleep(50);
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x2, y: r.y1, button: "left", clickCount: 1 });
  }

  const markCount = () =>
    page.evaluate(() => document.querySelectorAll("mark[data-highlight-id]").length);
  const overlayPresent = () =>
    page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root")));

  async function syncSettingsCache() {
    // Panel reload → hydrate() → cache mới; chờ cache có nội dung.
    await panel.reload().catch(() => {});
    await panel
      .waitForFunction(
        (key) =>
          new Promise((resolve) => {
            void chrome.storage.local.get(key, (items) =>
              resolve(Boolean((items ?? {})[key])),
            );
          }),
        { timeout: 15000, polling: 300 },
        SETTINGS_KEY,
      )
      .catch(() => {});
    await sleep(800);
  }

  /* ================= S1 — F01-C6 domain normalization ================= */
  await patchSettings({ blacklisted_domains: ["example.org"] });
  await syncSettingsCache();

  await page.goto("https://example.org/", { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const blockedApex = !(await overlayPresent());

  await page.goto("https://www.example.org/", { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const blockedWww = !(await overlayPresent());

  await page.goto("https://example.com/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 }).catch(() => {});
  await sleep(800);
  const allowedExample = await overlayPresent();

  check(
    "S1/F01-C6 blacklist `example.org` chặn apex + www (normalize)",
    blockedApex && blockedWww && allowedExample,
    `apex blocked=${blockedApex}, www blocked=${blockedWww}, example.com chạy=${allowedExample}`,
  );

  /* ================= S2 — F01-C10 fail-closed ================= */
  await panel.evaluate((key) => chrome.storage.local.remove(key), SETTINGS_KEY);
  await sleep(600);
  await page.reload({ waitUntil: "domcontentloaded" });
  await sleep(1800);
  const failClosed = !(await overlayPresent());
  check(
    "S2/F01-C10 KHÔNG có cache settings → gate fail-CLOSED (không chạy gì)",
    failClosed,
    failClosed
      ? "trang example.com không có overlay khi cache bị xóa — đúng quyết định #5"
      : "overlay vẫn chạy dù không có settings — vẫn fail-open, LỆCH quyết định",
  );

  await syncSettingsCache();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 }).catch(() => {});
  await sleep(800);
  const restored = await overlayPresent();
  check("S2b. Sync lại settings → gate mở lại bình thường", restored, `overlay=${restored}`);

  /* ================= S3 — F01-C5 master OFF → mark biến mất ================= */
  await dragSelect("p");
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight");
  await sleep(1500);
  const marksBefore = await markCount();
  const rowsBefore = Number(psql(`SELECT count(*) FROM highlights WHERE user_id='${uid}' AND is_deleted=false`));

  // Bật popup → tắt master switch
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extensionId}/src/extension/popup/index.html`);
  await popup.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  await popup.click("[data-rh-popup-master]");
  await sleep(1500);
  const marksOff = await markCount();
  await popup.click("[data-rh-popup-master]"); // bật lại
  await sleep(1800);
  const marksBack = await markCount();
  check(
    "S3/F01-C5 master OFF → mark biến mắt khỏi trang; ON → quay lại",
    marksBefore > 0 && marksOff === 0 && marksBack > 0,
    `marks before=${marksBefore}, OFF=${marksOff}, ON lại=${marksBack}`,
  );

  /* ================= S4 — F06-C15 offline no-queue ================= */
  await ctx.setOffline(true);
  await sleep(500);
  await page.evaluate(() => {
    const tn = document.querySelector("p").firstChild;
    const len = tn.textContent.length;
    const range = document.createRange();
    range.setStart(tn, Math.floor(len / 2));
    range.setEnd(tn, len);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.querySelector("p").dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
  });
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight (offline)");
  await sleep(2000);
  const marksOffline = await markCount();
  const rowsOffline = Number(psql(`SELECT count(*) FROM highlights WHERE user_id='${uid}' AND is_deleted=false`));
  await ctx.setOffline(false);
  await sleep(800);
  check(
    "S4/F06-C15 offline + Highlight → KHÔNG mark, KHÔNG row DB (no-queue)",
    marksOffline === marksBefore && rowsOffline === rowsBefore,
    `marks=${marksOffline} (trước ${marksBefore}), rows DB=${rowsOffline} (trước ${rowsBefore})`,
  );

  /* ================= S5 — F03-C4 orphan mark re-attach ================= */
  await page.reload({ waitUntil: "domcontentloaded" });
  await sleep(2200);
  const marksAfterReload = await markCount();
  check(
    "S5/F03-C4 highlight có trong DB → reload trang → mark re-attach",
    marksAfterReload >= marksBefore,
    `marks sau reload=${marksAfterReload} (trước ${marksBefore})`,
  );

  /* ================= S7 — F03-C7 popup focus tab cũ ================= */
  const portalPages = () => ctx.pages().filter((p) => p.url().startsWith("http://localhost:5174")).length;
  const before = portalPages();
  await popup.bringToFront().catch(() => {});
  await popup.goto(`chrome-extension://${extensionId}/src/extension/popup/index.html`);
  await popup.waitForSelector("[data-rh-popup-home]", { timeout: 10000 });
  await popup.click("[data-rh-popup-home]");
  await sleep(2000);
  const after = portalPages();
  check(
    "S7/F03-C7 popup home → FOCUS tab portal cũ (không mở tab mới)",
    before >= 1 && after === before,
    `portal tabs trước=${before}, sau=${after}`,
  );

  /* ================= S6 — F04-C15 menu ẩn khi cuộn (tab SẠCH, không mark) ================= */
  // Tab mới: mousedown không đổ vào mark nào → không popover/backdrop chặn scroll.
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  await page.goto("https://example.com/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);
  await page.evaluate(() => {
    // example.com không cuộn được — dựng chiều cao để scroll event thật sự nổ.
    document.body.style.minHeight = "3000px";
    window.__scrollCount = 0;
    document.addEventListener(
      "scroll",
      () => {
        window.__scrollCount++;
      },
      { passive: true, capture: true },
    );
  });
  await sleep(300);
  await dragSelect("p");
  await sleep(600);
  const menuVisible = await findInShadow(
    (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight",
    6,
  );
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, 400);
  await sleep(800);
  const scrollDiag = await page.evaluate(() => ({ y: window.scrollY, c: window.__scrollCount }));
  const menuAfterScroll = await findInShadow(
    (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight",
    3,
  );
  check(
    "S6/F04-C15 menu selection ẦN khi cuộn trang",
    Boolean(menuVisible) && !menuAfterScroll && scrollDiag.y > 0,
    `menu hiện=${Boolean(menuVisible)}, sau scroll=${Boolean(menuAfterScroll)}, scrollY=${scrollDiag.y}, events=${scrollDiag.c}`,
  );
} catch (error) {
  console.log(`💥 FATAL: ${String(error).slice(0, 400)}`);
  process.exitCode = 1;
} finally {
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fb1-%'`);
    console.log("cleanup: fb1-* đã dọn (cascade highlights)");
  } catch {
    /* ignore */
  }
  await ctx?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
