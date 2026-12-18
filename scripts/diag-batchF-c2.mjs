/**
 * DIAG batch F — C2 button không tìm thấy qua collectShadow (run3 FATAL btn=null).
 * Mở /c1 (sensitivity high), chờ chip, dump TẤT CẢ BUTTON nodes + chip subtree.
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const HOST = "spa.test";
const ORIGIN = `http://${HOST}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PARA =
  "C1 kim chỉ dwell: Đoạn văn dài dùng cho probe đọc chậm — người đọc đứng yên tại đoạn này để "
  + "dwell time tích lũy đủ ngưỡng của sensitivity đang bật. Nội dung bao gồm nhiều ý khái niệm "
  + "xen kẽ ví dụ cụ thể, đủ 25 từ và hơn 150 ký tự để đi qua bộ lọc nội dung của FE-10.";
const FIXTURE = `<!doctype html><html><body><article id="content" style="max-width:760px;margin:24px auto"><p id="rh-target">${PARA}</p></article></body></html>`;

let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body: body.data ?? body, full: body };
}

// ---- collectShadow (copy từ probe) ----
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
const CHIP_WANT = (n) => "data-rh-proactive-chip" in n.attrs;

let ctx = null;
try {
  await be("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })
    .then(({ body }) => { token = body?.access_token ?? body?.data?.access_token; });
  const s0 = (await be("/users/me/settings")).body;
  let v = s0.version;
  const patch = async (p) => {
    const r = await be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ...p, version: v }) });
    if (r.status === 409) { v = r.full?.server_record?.version ?? r.body?.version; return patch(p); }
    v = r.body?.version ?? v;
    return r;
  };
  await patch({ proactive_assistance_enabled: true, proactive_sensitivity: "high", dwell_tracking_enabled: true, privacy_mode_enabled: false, presentation_mode: "bubble", blacklisted_domains: [] });
  console.log("[setup] settings high OK");

  const dir = mkdtempSync(join(tmpdir(), "rh-diagF-"));
  ctx = await chromium.launchPersistentContext(dir, {
    channel: "chromium", headless: false, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--remote-debugging-port=9356`],
  });
  await ctx.route(`http://spa.test/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE }).catch(() => {}));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input]", { timeout: 25000 }).catch(() => {});
  if (await panel.$("[data-rh-onboarding-auth]")) {
    const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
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
  console.log("[setup] auth done");

  // custom key từ run trước còn active (provider=custom) mà mock server không
  // chạy ở diag → xoá để BE quay về Gemini
  const del = await be("/api-keys/custom", { method: "DELETE" });
  console.log(`[setup] xoá custom key: ${del.status}`);
  // provider active có thể còn trỏ "custom" (đã xoá) → NO_ACTIVE_API_KEY; quay về gemini
  const s1 = (await be("/users/me/settings")).body;
  const gp = await be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ default_provider: "gemini", version: s1.version }) });
  console.log(`[setup] default_provider=gemini: ${gp.status}`);
  await panel.reload().catch(() => {});
  await sleep(3000);

  // diag: trạng thái panel + storage mirror
  const panelState = await panel.evaluate(() => new Promise((resolve) => {
    chrome.storage.local.get(null, (items) => {
      const keys = Object.keys(items ?? {});
      const settings = keys.includes("readhead_settings") ? items["readhead_settings"] : null;
      resolve({
        keys,
        settings: settings ? {
          proactive: settings.proactive_assistance_enabled,
          sensitivity: settings.proactive_sensitivity,
          provider: settings.default_provider ?? settings.active_provider,
          version: settings.version,
        } : null,
        hasRefresh: Boolean(items["readhead_ext_refresh"]),
        hasToken: keys.some((k) => k.toLowerCase().includes("token") || k.toLowerCase().includes("auth")),
      });
    });
  })).catch((e) => `eval-err: ${String(e).slice(0, 100)}`);
  console.log(`[diag] panel storage: ${JSON.stringify(panelState).slice(0, 400)}`);
  const panelHasAuth = await panel.$("[data-rh-onboarding-auth]").catch(() => null);
  const panelHasComposer = await panel.$("[data-rh-composer-input]").catch(() => null);
  console.log(`[diag] panel auth=${Boolean(panelHasAuth)} composer=${Boolean(panelHasComposer)}`);

  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/c1`, { waitUntil: "domcontentloaded" });
  await sleep(1800);
  await page.evaluate(() => document.querySelector("#rh-target")?.scrollIntoView({ block: "center" })).catch(() => {});
  const overlay = await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root"))).catch(() => "?");
  const onLine = await page.evaluate(() => navigator.onLine).catch(() => "?");
  const vis = await page.evaluate(() => document.visibilityState).catch(() => "?");
  console.log(`[diag] overlay-root=${overlay} onLine=${onLine} visibility=${vis}`);
  const cdp = await ctx.newCDPSession(page);

  // SW intercept ở RESPONSE stage — đọc BE trả gì cho proactive-suggest
  const browserC = await chromium.connectOverCDP("http://localhost:9356");
  const bs = await browserC.newBrowserCDPSession();
  const { targetInfos } = await bs.send("Target.getTargets");
  const swTarget = targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId));
  console.log(`[diag] SW target=${Boolean(swTarget)}`);
  if (swTarget) {
    const { sessionId } = await bs.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: false });
    const pending = new Map();
    const handlers = new Map();
    let nextId = 1;
    bs.on("Target.receivedMessageFromTarget", (msg) => {
      if (msg.sessionId !== sessionId) return;
      let p2; try { p2 = JSON.parse(msg.message); } catch { return; }
      if (p2.id && pending.has(p2.id)) { const fn = pending.get(p2.id); pending.delete(p2.id); p2.error ? fn.reject(new Error(p2.error.message)) : fn.resolve(p2.result); return; }
      if (p2.method) for (const h of handlers.get(p2.method) ?? []) h(p2.params);
    });
    const sw = {
      send(m, pr = {}) { const id = nextId++; const message = JSON.stringify({ id, method: m, params: pr }); const pr2 = new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej })); return bs.send("Target.sendMessageToTarget", { sessionId, message }).then(() => pr2); },
      on(m, h) { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(h); },
    };
    await sw.send("Fetch.enable", { patterns: [{ urlPattern: "*proactive-suggest*", requestStage: "Response" }] });
    sw.on("Fetch.requestPaused", async (ev) => {
      let bodyTxt = "";
      try { const rb = await sw.send("Fetch.getResponseBody", { requestId: ev.requestId }); bodyTxt = Buffer.from(rb.body, rb.base64Encoded ? "base64" : "utf8").toString(); } catch { /* */ }
      console.log(`[BE] ${ev.responseStatus ?? "?"} proactive-suggest → ${bodyTxt.slice(0, 300)}`);
      await sw.send("Fetch.continueRequest", { requestId: ev.requestId }).catch(() => {});
    });
  }

  let chip = null;
  for (let i = 0; i < 30 && !chip; i++) {
    const n = await collectShadow(cdp, CHIP_WANT);
    if (n.length) chip = n[0];
    else await sleep(1000);
  }
  console.log(`[chip] found=${Boolean(chip)} box=${JSON.stringify(chip?.box ?? null)}`);
  if (!chip) throw new Error("chip không hiện");

  const buttons = await collectShadow(cdp, (n) => n.name === "BUTTON");
  console.log(`[dump] BUTTON count=${buttons.length}`);
  for (const b of buttons) {
    console.log(`  BUTTON aria=${JSON.stringify(b.attrs["aria-label"] ?? null)} text=${JSON.stringify((b.childText ?? "").slice(0, 60))} box=${JSON.stringify(b.box)} backend=${b.backend}`);
  }
  const chipNodes = await collectShadow(cdp, (n) => ["P", "DIV"].includes(n.name) && (n.childText ?? "").includes("Đơn giản hóa"));
  console.log(`[dump] nodes chứa text "Đơn giản hóa": ${chipNodes.map((n) => `${n.name}(${n.childText.length}ch,box=${n.box ? "yes" : "null"})`).join(", ") || "KHÔNG CÓ"}`);

  // thử click toạ độ nếu button có box
  const primary = buttons.find((b) => (b.childText ?? "").includes("Đơn giản hóa đoạn này"));
  if (primary?.box) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: primary.box.x + 30, y: primary.box.y + 8, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: primary.box.x + 30, y: primary.box.y + 8, button: "left", clickCount: 1 });
    await sleep(1500);
  } else if (primary) {
    console.log("[click] primary KHÔNG có box → thử DOM.focus + Enter");
    await cdp.send("DOM.focus", { backendNodeId: primary.backend }).catch((e) => console.log(`[click] DOM.focus err: ${String(e).slice(0, 80)}`));
    await sleep(300);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await sleep(1500);
  }
  const after = await collectShadow(cdp, CHIP_WANT);
  console.log(`[result] chip sau click=${after.length > 0 ? "VẪN ĐÓ" : "ĐÃ ẨN"}`);
} catch (e) {
  console.error("FATAL:", e);
} finally {
  await ctx?.close().catch(() => {});
}
