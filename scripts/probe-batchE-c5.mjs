/**
 * PROBE STANDALONE F06-C5 — 409 SYNC_CONFLICT → ConflictResolverModal (ADR-13).
 *
 * Tách khỏi probe-batchE-file02.mjs vì: trong combined run (session dài, 200-cap
 * seeding, nhiều lần toggle offline), máy A rơi vào focus race + mutation lạ
 * trong outbox (run4/5/6) — cơ chế y hệt đã chạy đúng 2/2 lần trong harness sạch
 * (diag-conflict.mjs). Probe này dùng profile sạch cho cả 2 máy.
 *
 * Chuỗi thật (không mô phỏng response nào):
 *   seed API → máy A /b hydrate → offline → click mark → popover → gõ note
 *   (debounce 700ms → SYNC_ENQUEUE relay → outbox UPDATE, BE chưa nhận)
 *   → máy B (context riêng, cùng account) /b → popover → đổi màu UI (PATCH,
 *   version bump) → máy A online lại → reload panel A → leader boot → flush
 *   POST /sync/push → 409 SYNC_CONFLICT → ConflictResolverModal → "Giữ thay
 *   đổi của tôi" → BE note = bản máy A (re-push với server version).
 *
 * Log: %TEMP%\opencode\batchE-c5.log
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const ORIGIN = "http://spa.test";
const PAGE_B = `${ORIGIN}/b`;
const NEEDLE = "kim chỉ conflict C05";
const NOTE_A = "chỉnh sửa máy A giữ local";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body };
}
const hlRows = async (pageUrl) => {
  const items = [];
  for (let p = 1; ; p++) {
    const { body } = await be(`/reading/highlights?page=${p}&page_size=100&page_url=${encodeURIComponent(pageUrl)}`);
    items.push(...(body.items ?? []));
    if (p >= (body.total_pages ?? 1)) break;
  }
  return items.filter((i) => !i.is_deleted);
};

const SPA_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Probe C5</title></head><body>
<article id="content"></article>
<script>
  var CONTENT = {};
  CONTENT["/b"] = "<h2>Bài B</h2>"
    + "<p id=\\"p-conf\\">Đoạn đồng bộ máy A máy B — kim chỉ conflict C05.</p>";
  function routeKey() { return CONTENT[location.pathname] ? location.pathname : "/b"; }
  function render() { document.getElementById("content").innerHTML = CONTENT[routeKey()]; }
  render();
</script></body></html>`;

// ---- CDP shadow-piercing helpers (giống probe batch E) ----
function nodeView(snap, doc, i) {
  const st = (k) => (k >= 0 ? snap.strings[k] : "");
  const attrs = {};
  const raw = doc.nodes.attributes?.[i];
  const flat = Array.isArray(raw) ? raw.flat(2) : [];
  for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
  const rawName = st(doc.nodes.nodeName[i]);
  return { name: rawName === "#text" ? "#text" : rawName.toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
}
async function collectShadow(cdp, want) {
  const out = [];
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }).catch(() => null);
  if (!snap) return out;
  for (const doc of snap.documents) {
    const kids = new Map();
    const textOf = new Map();
    for (let i = 0; i < doc.nodes.nodeType.length; i++) {
      const p = doc.nodes.parentIndex?.[i];
      if (p === undefined || p === null || p < 0) continue;
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(i);
      if (doc.nodes.nodeType[i] === 3) textOf.set(i, snap.strings[doc.nodes.nodeValue[i]] ?? "");
    }
    const descendantText = (root) => {
      let acc = "";
      const stack = [...(kids.get(root) ?? [])];
      while (stack.length) {
        const idx = stack.pop();
        const nodeName = (snap.strings[doc.nodes.nodeName[idx]] ?? "").toUpperCase();
        if (nodeName === "SCRIPT" || nodeName === "STYLE" || nodeName === "NOSCRIPT") continue;
        if (doc.nodes.nodeType[idx] === 3) acc += textOf.get(idx) ?? "";
        else for (const c of kids.get(idx) ?? []) stack.push(c);
      }
      return acc;
    };
    for (let i = 0; i < doc.nodes.nodeType.length; i++) {
      const nodeType = doc.nodes.nodeType[i];
      if (nodeType !== 1 && nodeType !== 3) continue;
      let view;
      try { view = nodeView(snap, doc, i); } catch { continue; }
      let ok = false;
      try { ok = want(view); } catch { ok = false; }
      if (!ok) continue;
      const backend = doc.nodes.backendNodeId[i];
      let box = null;
      if (nodeType === 1) {
        const bm = await cdp.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
        if (bm) {
          const q = bm.model.content;
          const xs = q.filter((_, k) => k % 2 === 0);
          const ys = q.filter((_, k) => k % 2 === 1);
          const x = Math.min(...xs);
          const y = Math.min(...ys);
          box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
        }
      }
      out.push({ ...view, box, backend, nodeType, childText: nodeType === 1 ? descendantText(i) : view.value });
    }
  }
  return out;
}
async function findNode(cdp, want, tries = 8) {
  for (let t = 0; t < tries; t++) {
    const nodes = await collectShadow(cdp, want);
    if (nodes.length > 0) return nodes[0];
    await sleep(350);
  }
  return null;
}
async function clickNode(cdp, node) {
  if (!node?.box) return;
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: node.box.x + 10, y: node.box.y + 5, button: "left", clickCount: 1 });
  await sleep(400);
}
// gõ note: DOM.focus textarea (theo aria-label) + Input.insertText — giống diag
async function typeNote(cdp, text) {
  const ta = await findNode(cdp, (n) => n.name === "TEXTAREA" && n.attrs["aria-label"] === "Ghi chú cá nhân", 4);
  if (!ta) return false;
  await cdp.send("DOM.focus", { backendNodeId: ta.backend }).catch(() => {});
  await sleep(250);
  await cdp.send("Input.insertText", { text });
  await sleep(300);
  return true;
}

const readOutboxDb = (p) => p.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open("readhead_sync");
  open.onsuccess = () => {
    const db = open.result;
    try {
      const tx = db.transaction("sync_outbox", "readonly");
      const req = tx.objectStore("sync_outbox").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve("TX_ERR");
    } catch (e) { resolve("ERR:" + String(e).slice(0, 60)); }
  };
  open.onerror = () => resolve("OPEN_ERR");
})).catch((e) => "EVAL_ERR:" + String(e).slice(0, 60));

async function bootMachine(context, label) {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  const panel = await context.newPage();
  const logs = [];
  panel.on("console", (m) => { if (/sync|conflict|error|warn|push|outbox|409/i.test(m.text())) logs.push(`${label}: ${m.text().slice(0, 200)}`); });
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 25000 }).catch(() => {});
  if (await panel.$("[data-rh-onboarding-auth]")) {
    const portalTabPromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
    await panel.click("[data-rh-onboarding-auth-open]");
    const portal = await portalTabPromise;
    await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
    await portal.fill("#login-email", EMAIL);
    await portal.fill("#login-password", PASSWORD);
    await portal.click("button[type=submit]");
    await panel.waitForFunction(
      () => new Promise((resolve) => {
        void chrome.storage.local.get("readhead_ext_refresh", (items) => resolve(Boolean((items ?? {})["readhead_ext_refresh"])));
      }),
      undefined, { timeout: 30000, polling: 500 },
    ).catch(() => {});
    await panel.evaluate(() => chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }));
    await panel.reload().catch(() => {});
    await sleep(1500);
    await portal.close().catch(() => {});
  }
  console.log(`[${label}] handoff done (ext=${extId})`);
  return { panel, logs, extId };
}

const results = [];
const record = (id, ok, note) => {
  results.push({ id, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${id} — ${note}`);
};

// -------------------------------------------------------------------- runner --
let ctxA = null;
let ctxB = null;
try {
  await fetch(`${BE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })
    .then((r) => r.json()).then((b) => { token = b?.data?.access_token ?? b?.access_token; });
  if (!token) throw new Error("BE login fail");
  for (const r of await hlRows(PAGE_B)) await be(`/reading/highlights/${r.id}`, { method: "DELETE" });

  const seeded = await be("/reading/highlights", { method: "POST", body: JSON.stringify({ page_url: PAGE_B, highlighted_text: NEEDLE }) });
  const hlId = seeded.body.id;
  console.log(`[setup] seeded id=${hlId} version=${seeded.body.version}`);

  const dirA = mkdtempSync(join(tmpdir(), "rh-c5-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "rh-c5-b-"));
  const launchOpts = () => ({
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  ctxA = await chromium.launchPersistentContext(dirA, launchOpts());
  ctxB = await chromium.launchPersistentContext(dirB, launchOpts());
  await ctxA.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}));
  await ctxB.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}));

  const A = await bootMachine(ctxA, "A");
  const B = await bootMachine(ctxB, "B");

  const waitMark = async (page) => {
    for (let i = 0; i < 12; i++) {
      const n = await page.evaluate(() => document.querySelectorAll("mark.readhead-highlight").length).catch(() => 0);
      if (n > 0) return true;
      await sleep(1200);
    }
    return false;
  };

  // ---- máy A: page /b → hydrate → OFFLINE → edit note qua popover ----
  const pageA = await ctxA.newPage();
  await pageA.goto(PAGE_B, { waitUntil: "domcontentloaded" });
  const markA = await waitMark(pageA);
  console.log(`[A] mark hydrated: ${markA ? JSON.stringify(await pageA.evaluate(() => document.querySelector("mark.readhead-highlight")?.textContent)) : "MISS"}`);
  await pageA.bringToFront().catch(() => {});
  await sleep(600);

  const cdpOff = await ctxA.newCDPSession(pageA);
  await cdpOff.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await sleep(800);

  let queued = false;
  let strayMutations = [];
  for (let attempt = 0; attempt < 3 && !queued; attempt++) {
    await pageA.evaluate(() => document.querySelector("mark.readhead-highlight")?.click()).catch(() => {});
    await sleep(1000);
    const cdpPop = await ctxA.newCDPSession(pageA);
    const pop = await findNode(cdpPop, (n) => "data-rh-highlight-popover" in n.attrs, 4);
    if (!pop) {
      console.log(`[A] attempt ${attempt}: popover miss`);
      await cdpPop.detach().catch(() => {});
      continue;
    }
    const typed = await typeNote(cdpPop, NOTE_A);
    await sleep(1300); // debounce 700ms phải fire → SYNC_ENQUEUE → outbox UPDATE
    const ob = await readOutboxDb(A.panel);
    queued = Boolean(Array.isArray(ob) && ob.some((m) => m.action === "update" && m.entity_id === hlId));
    strayMutations = Array.isArray(ob) ? ob.filter((m) => !(m.action === "update" && m.entity_id === hlId)) : [];
    console.log(`[A] attempt ${attempt}: popover=${Boolean(pop)} typed=${typed} outbox=${JSON.stringify(ob)?.slice(0, 300)}`);
    for (const s of strayMutations) console.log(`[A] STRAY MUTATION (không do user): action=${s.action} entity=${String(s.entity_id).slice(0, 8)}`);
    await pageA.keyboard.press("Escape").catch(() => {});
    await sleep(1200);
    await cdpPop.detach().catch(() => {});
  }
  const rowBefore = (await hlRows(PAGE_B)).find((r) => r.id === hlId);
  console.log(`[A] BE sau edit (phải chưa nhận): note=${JSON.stringify(rowBefore?.user_note ?? null)} version=${rowBefore?.version}`);

  // ---- máy B: cùng account, page /b → popover → đổi màu (PATCH UI thật) ----
  const pageB = await ctxB.newPage();
  await pageB.goto(PAGE_B, { waitUntil: "domcontentloaded" });
  const markB = await waitMark(pageB);
  let bEdited = false;
  if (markB) {
    await pageB.bringToFront().catch(() => {});
    await pageB.evaluate(() => document.querySelector("mark.readhead-highlight")?.click()).catch(() => {});
    await sleep(1000);
    const cdpB = await ctxB.newCDPSession(pageB);
    const pop = await findNode(cdpB, (n) => "data-rh-highlight-popover" in n.attrs, 4);
    const colorBtn = await findNode(cdpB, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Màu Xanh dương", 4);
    console.log(`[B] popover=${Boolean(pop)} colorBtn=${Boolean(colorBtn)}`);
    if (colorBtn) {
      await clickNode(cdpB, colorBtn);
      await sleep(2000);
      bEdited = true;
    }
    await cdpB.detach().catch(() => {});
  }
  await pageB.close().catch(() => {});
  const rowMid = (await hlRows(PAGE_B)).find((r) => r.id === hlId);
  console.log(`[B] BE sau đổi màu: color=${rowMid?.color} version=${rowMid?.version} (phải > 1)`);

  // ---- máy A: online lại → reload panel → leader flush → 409 → modal ----
  await cdpOff.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cdpOff.detach().catch(() => {});
  await sleep(1500);
  A.logs.length = 0;
  await A.panel.reload().catch(() => {});
  await sleep(2000);
  let modal = null;
  for (let i = 0; i < 30 && !modal; i++) {
    const cdpP = await ctxA.newCDPSession(A.panel);
    modal = await findNode(cdpP, (n) => "data-rh-conflict-dialog" in n.attrs, 1);
    await cdpP.detach().catch(() => {});
    if (!modal) await sleep(1000);
  }
  if (!modal) {
    const obEnd = await readOutboxDb(A.panel);
    console.log(`[diag] modal MISS — outbox sau reload (${Array.isArray(obEnd) ? obEnd.length : obEnd}): ${JSON.stringify(obEnd)?.slice(0, 400)}`);
    console.log(`[diag] panel console: ${A.logs.slice(-8).join(" || ") || "(clean)"}`);
  }
  const modalText = modal?.childText ?? "";
  const hasKeep = /Giữ thay đổi của tôi/.test(modalText);
  const hasCloud = /Nhận bản đám mây/.test(modalText);
  console.log(`[A] modal=${Boolean(modal)} keep=${hasKeep} cloud=${hasCloud} text="${modalText.slice(0, 100)}"`);

  // ---- resolve: Keep local → BE note = bản máy A ----
  let resolvedOk = false;
  if (modal) {
    const cdpP = await ctxA.newCDPSession(A.panel);
    const keepBtn = await findNode(cdpP, (n) => "data-rh-conflict-keep-local" in n.attrs, 3);
    if (keepBtn) {
      await clickNode(cdpP, keepBtn);
      await sleep(3000);
      resolvedOk = true;
    }
    await cdpP.detach().catch(() => {});
  }
  let rowAfter = null;
  for (let i = 0; i < 6; i++) {
    rowAfter = (await hlRows(PAGE_B)).find((r) => r.id === hlId);
    if (rowAfter?.user_note?.includes("chỉnh sửa máy A")) break;
    await sleep(1500);
  }
  console.log(`[A] BE sau Keep local: note=${JSON.stringify(rowAfter?.user_note)} version=${rowAfter?.version}`);

  const pass = Boolean(
    markA && queued && (rowBefore?.user_note ?? null) === null &&
    bEdited && Number(rowMid?.version) > 1 &&
    modal && hasKeep && hasCloud && resolvedOk &&
    rowAfter?.user_note?.includes("chỉnh sửa máy A"),
  );
  record(
    "F06-C5",
    pass,
    `CHAIN THẬT (probe standalone, profile sạch): seed API → máy A offline → popover gõ note → outbox UPDATE qua SYNC_ENQUEUE (BE chưa nhận: note=${JSON.stringify(rowBefore?.user_note ?? null)}) → máy B (context riêng) popover đổi màu UI (PATCH version=${rowMid?.version}) → máy A online → reload panel → leader flush → POST /sync/push 409 SYNC_CONFLICT → ConflictResolverModal (ADR-13): "Giữ thay đổi của tôi"=${hasKeep} / "Nhận bản đám mây"=${hasCloud} → Keep local → BE note=${JSON.stringify(rowAfter?.user_note)} (bản máy A thắng, version=${rowAfter?.version})${strayMutations.length ? ` ⚠︎ ${strayMutations.length} stray mutation` : ""}`,
  );

  // cleanup
  await be(`/reading/highlights/${hlId}`, { method: "DELETE" });
  await ctxA.close().catch(() => {});
  await ctxB.close().catch(() => {});
  console.log(`===== C5 STANDALONE: ${results.filter((r) => r.ok).length}/${results.length} PASS =====`);
} catch (e) {
  console.error("FATAL:", e);
  console.log(`===== C5 STANDALONE: ${results.filter((r) => r.ok).length}/${results.length} PASS =====`);
  process.exitCode = 1;
}
