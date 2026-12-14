/**
 * Mini-diag — quick action "Giải thích" từ floating menu trên spa.test.
 * Chạy: node scripts/probe-diag-b-quickaction.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function nodeView(snap, doc, i) {
  const st = (k) => (k >= 0 ? snap.strings[k] : "");
  const attrs = {};
  const raw = doc.nodes.attributes?.[i];
  const flat = Array.isArray(raw) ? raw.flat(2) : [];
  for (let k = 0; k + 1 < flat.length; k += 2) attrs[st(flat[k])] = st(flat[k + 1]);
  return { name: st(doc.nodes.nodeName[i]).toUpperCase(), attrs, value: st(doc.nodes.nodeValue[i]) };
}
async function findInShadow(cdp, want, tries = 8) {
  for (let t = 0; t < tries; t++) {
    const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }).catch(() => null);
    if (snap) {
      const doc = snap.documents[0];
      for (let i = 0; i < doc.nodes.nodeType.length; i++) {
        let view;
        try { view = nodeView(snap, doc, i); } catch { continue; }
        let ok = false;
        try { ok = want(view); } catch { ok = false; }
        if (!ok) continue;
        const backend = doc.nodes.backendNodeId[i];
        const box = await cdp.send("DOM.getBoxModel", { backendNodeId: backend }).catch(() => null);
        if (!box) continue;
        const q = box.model.content;
        const xs = q.filter((_, k) => k % 2 === 0);
        const ys = q.filter((_, k) => k % 2 === 1);
        const x = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
        const y = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
        if (x <= 0 || x > 1280 || y <= 0 || y > 800) continue;
        return { x, y };
      }
    }
    await sleep(350);
  }
  return null;
}

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-diag-qa-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  await ctx.route("http://spa.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body><article><p>Bài diag — kim chỉ diag QA cho bôi đen. " + "Câu đủ dài để extractor trích xuất bài viết hoàn chỉnh phục vụ quick action probe. ".repeat(6) + "</p></article></body></html>",
    }),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalP = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalP;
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
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await panel.waitForSelector("[data-rh-composer-input], [data-rh-onboarding-done]", { timeout: 20000 }).catch(() => {});
  if (await panel.$("[data-rh-onboarding-finish]")) {
    await panel.click("[data-rh-onboarding-finish]").catch(() => {});
    await sleep(1200);
  }
  await portal.close().catch(() => {});

  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 160)}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${String(e).slice(0, 200)}`));
  await page.goto("http://spa.test/", { waitUntil: "domcontentloaded" });
  await sleep(1800);
  await page.bringToFront().catch(() => {});
  await sleep(1000);

  // bôi đen
  const sel = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        return /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement?.tagName ?? "") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    let walked = 0;
    while ((node = walker.nextNode())) {
      walked++;
      const idx = (node.textContent ?? "").indexOf("kim chỉ diag QA");
      if (idx >= 0) {
        const r = document.createRange();
        r.setStart(node, idx);
        r.setEnd(node, idx + 16);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        return { ok: true, walked, body: (document.body.innerText ?? "").slice(0, 80) };
      }
    }
    return { ok: false, walked, body: (document.body.innerText ?? "").slice(0, 80) };
  });
  const selected = sel.ok;
  console.log(`sel-introspect=${JSON.stringify(sel)}`);
  await sleep(900);
  const cdp = await ctx.newCDPSession(page);
  const menuAt = await findInShadow(cdp, (n) => n.name === "DIV" && n.attrs.role === "toolbar", 6);
  console.log(`selected=${selected}, menuAt=${JSON.stringify(menuAt)}`);
  const btnAt = await findInShadow(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích", 6);
  console.log(`btnAt=${JSON.stringify(btnAt)}`);
  if (btnAt) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: btnAt.x, y: btnAt.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: btnAt.x, y: btnAt.y, button: "left", clickCount: 1 });
  }
  // soi 25s: toast + logs
  for (let i = 0; i < 10; i++) {
    const toast = await findInShadow(cdp, (n) => "data-rh-quick-toast" in n.attrs, 1).catch(() => null);
    console.log(`t+${i * 2.5}s toast=${toast ? JSON.stringify(toast) : "null"} logs=${logs.length}`);
    if (logs.length) console.log("  logs: " + logs.slice(-4).join(" || "));
    await sleep(2500);
  }
  const res = await fetch(`${BE}/conversations?page=1&page_size=5`, {
    headers: { Authorization: `Bearer ${(await (await fetch(`${BE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).json()).data.access_token}` },
  }).then((r) => r.json()).catch(() => null);
  const items = res?.data?.items ?? res?.data ?? [];
  console.log(`BE conversations (5 mới nhất): ${JSON.stringify(items.slice(0, 3).map((c) => ({ page_url: c.page_url, title: c.page_title })))}`);
  await cdp.detach().catch(() => {});
} finally {
  await ctx.close().catch(() => {});
}
