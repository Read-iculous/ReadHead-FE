/**
 * Probe F (v3) — extension THẬT (dist-extension) trên stack thật.
 * Bug user report 13/12: "không ghi chú được highlight — không có nút lưu".
 *
 * Kỹ thuật: floating menu + popover nằm trong CLOSED shadow root — Playwright
 * locator không pierce được → CDP: DOMSnapshot.captureSnapshot (pierce closed
 * shadow, trả backendNodeId) → DOM.getBoxModel (tọa độ CSS chuẩn) → click thật
 * qua Input.dispatchMouseEvent; drag-select thật cho selection. Xác minh qua
 * PostgreSQL (bảng highlights), không mock.
 *  - A: gõ note → click RA NGOÀI (blur) → PATCH lên BE?
 *  - B: gõ note → Escape (unmount, KHÔNG blur) → note mất? (repro bug)
 *  - C: đổi màu xanh dương → PATCH color=blue?
 *  - D: Xóa → tombstone is_deleted=true?
 * Run: node scripts/probe-manual-f-extension.mjs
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
psql(`DELETE FROM users WHERE email LIKE 'fext-%'`);
const email = `fext-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
const password = "FEXT#Probe2026a";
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

let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-fext-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;

  /* --- handoff login (panel wizard → portal → chrome.storage) --- */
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
  check("Setup: portal login → handoff token vào extension", handed);
  await panel.reload().catch(() => {});

  /* --- trang nội dung + CDP helpers --- */
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto("https://example.com/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("readhead-overlay-root", { timeout: 15000 });
  await sleep(800);

  function nodeView(snap, doc, i) {
    const st = (k) => (k >= 0 ? snap.strings[k] : "");
    const attrs = {};
    const raw = doc.nodes.attributes?.[i];
    const flat = Array.isArray(raw) ? raw.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
    return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
  }

  /** Tìm node theo predicate trong CẢ closed shadow → click center thật. */
  async function clickShadow(want, label, tries = 10) {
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
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
        return { x, y };
      }
      await sleep(400);
    }
    throw new Error(`không tìm thấy trong shadow: ${label}`);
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

  const createHighlight = async (selector) => {
    await dragSelect(selector);
    await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight");
    await clickShadow((n) => n.name === "TEXTAREA", "popover textarea");
  };

  /* --- TEST A: note + click RA NGOÀI (blur) --- */
  await createHighlight("p");
  await page.keyboard.type("Note A — lưu khi click ra ngoài");
  await page.mouse.click(20, 860); // góc dưới trái — ngoài popover
  await sleep(1200);
  const noteA = psql(`SELECT user_note FROM highlights WHERE user_id='${uid}' ORDER BY created_at LIMIT 1`);
  check(
    "A. Gõ note → click RA NGOÀI (blur) → note lưu lên BE",
    noteA.includes("Note A"),
    `DB user_note="${noteA.slice(0, 42)}" (extension fetch qua service worker — không bắt network từ page, DB là evidence)`,
  );

  /* --- TEST C: đổi màu xanh dương (popover #1 qua click mark) --- */
  await clickShadow((n) => n.name === "MARK" && n.attrs["data-highlight-id"] !== undefined, "mark #1");
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Màu Xanh dương", "nút màu xanh dương");
  await sleep(1200);
  const color = psql(`SELECT color FROM highlights WHERE user_id='${uid}' ORDER BY created_at LIMIT 1`);
  check("C. Bấm 'Xanh dương' → color=blue trên BE", color === "blue", `DB color=${color}`);

  /* --- TEST D: Xóa highlight #1 (tombstone) — popover #1 đang mở sẵn --- */
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["data-rh-highlight-delete"] !== undefined, "nút Xóa");
  await sleep(1200);
  const tomb = psql(`SELECT is_deleted FROM highlights WHERE user_id='${uid}' ORDER BY created_at LIMIT 1`);
  check("D. Nút 'Xóa' → DELETE tombstone lên BE", tomb === "t", `DB is_deleted=${tomb}`);

  /* --- Highlight #2 + TEST B: note + Escape (không blur) — repro bug --- */
  // Chọn NỬA SAU của <p> (text khác lần 1 → không dính dedupe guard; <a> đầu
  // trang có thể quá ngắn → menu không show). Selection programmatic + mouseup
  // dispatch — SelectionWatcher nghe capture trên document, nhận được.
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
  await clickShadow((n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "chip Highlight (lần 2)");
  await clickShadow((n) => n.name === "TEXTAREA", "popover textarea #2");
  await page.keyboard.type("Note B — Escape phải giữ");
  await page.keyboard.press("Escape");
  await sleep(1500);
  const noteRow = psql(
    `SELECT COALESCE(user_note,'~NULL~') || '|' || version FROM highlights WHERE user_id='${uid}' ORDER BY created_at DESC LIMIT 1`,
  );
  const [noteB, verB] = noteRow.split("|");
  const noteLost = !noteB.includes("Note B");
  check(
    "B. Gõ note → Escape đóng popover → note còn không?",
    !noteLost,
    noteLost
      ? `💥 BUG XÁC NHẬN: DB user_note=${noteB === "~NULL~" ? "NULL" : `"${noteB}"`} (version=${verB}) — note người dùng ĐÃ GỮ bị MẤT: Escape unmount textarea, onBlur không fire → không PATCH. Người dùng gõ note rồi bấm Escape (hoặc popover đóng vì lý do khác) → note mất im lặng`
      : `DB user_note="${noteB}" (version=${verB}) — được giữ`,
  );

  console.log(
    '\nKết luận: popover KHÔNG có nút Lưu (i18n có key "Lưu" nhưng không dùng); note chỉ lưu onBlur —',
    "Escape/closed-overlay làm mất note đã gõ. Chờ owner chọn fix: debounce auto-save khi gõ (đúng spec \"áp dụng ngay\") hoặc thêm nút Lưu.",
  );
} catch (error) {
  console.log(`💥 FATAL: ${String(error).slice(0, 300)}`);
  process.exitCode = 1;
} finally {
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fext-%'`);
    console.log("cleanup: fext-* đã dọn (cascade highlights)");
  } catch {
    /* ignore */
  }
  await ctx?.close().catch(() => {});
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
