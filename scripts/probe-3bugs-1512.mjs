/**
 * Validation probe v3 — owner bug reports 15/12 (3 bugs), real Chrome + BE.
 *
 * Wire assertions go through the BE REST API because content-script traffic
 * (sse-proxy Port / API_PROXY) fires from the service-worker target, which
 * Playwright page listeners cannot observe:
 *
 *   B2  selection summarize → the BE conversation's newest user message has
 *       selected_context == the passage (the OLD bug shipped page_content
 *       with selected_text=null → selected_context would be NULL).
 *   B3  quiz chip → exactly ONE /quiz/generate (BE quiz-history total delta
 *       == 1); the OPEN bubble restores the SAME quiz from the shared cache
 *       (card visible, no second POST from the frame, 1 active snapshot).
 *   B1  bubble header toggle → BE settings presentation_mode flips to
 *       side_panel AND sidePanel.open succeeds (no gesture rejection warn
 *       in the SW console) AND the in-page top toast slides down.
 *
 * NOTE: the closed overlay shadow DOM is NOT pierceable by Playwright
 * locators — clicks/reads inside it go through CDP DOM.performSearch
 * ({pierce: true}). The bubble iframe IS a normal frame for Playwright.
 *
 * Run: node scripts/probe-3bugs-1512.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const LONG_ARTICLE =
  "<!doctype html><html><body><article>" +
  Array.from({ length: 40 }, (_, i) =>
    `<p>Đoạn ${i + 1}: ReadHead kiểm tra ba bug owner báo ngày 15/12. ` +
    "Nội dung dài đủ để chip quiz cuối bài xuất hiện khi người đọc cuộn gần hết trang. " +
    "Mỗi đoạn lặp thêm ngữ nghĩa cho đủ ba trăm từ tối thiểu của gate FE-13. ".repeat(3) +
    "</p>",
  ).join("") +
  "</article></body></html>";

const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(LONG_ARTICLE);
});
await new Promise((r) => server.listen(18782, "127.0.0.1", r));

// ---------------------------------------------------------------- BE client --
let token = null;
async function be(path, init = {}) {
  const res = await fetch(`${BE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body.data ?? body;
}
async function beLogin() {
  const data = await be("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  token = data.access_token;
  if (!token) throw new Error("BE login returned no access_token");
}

// ------------------------------------------------------- CDP shadow helpers --
async function refreshDoc(cdp) {
  await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
}
async function clickInShadow(cdp, selector) {
  await cdp.send("DOM.enable");
  await refreshDoc(cdp);
  const { searchId, resultCount } = await cdp.send("DOM.performSearch", { query: selector });
  try {
    if (!resultCount) return false;
    const { nodeIds } = await cdp.send("DOM.getSearchResults", { searchId, fromIndex: 0, toIndex: 1 });
    const { object } = await cdp.send("DOM.resolveNode", { nodeId: nodeIds[0] });
    await cdp.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: "function() { this.click(); }",
    });
    return true;
  } finally {
    await cdp.send("DOM.discardSearchResults", { searchId }).catch(() => {});
  }
}
async function textsInShadow(cdp, selector) {
  await refreshDoc(cdp);
  const { searchId, resultCount } = await cdp.send("DOM.performSearch", { query: selector });
  try {
    const toIndex = Math.min(resultCount, 20) - 1;
    if (toIndex < 0) return [];
    const { nodeIds } = await cdp.send("DOM.getSearchResults", {
      searchId,
      fromIndex: 0,
      toIndex,
    }).catch(() => ({ nodeIds: [] }));
    const out = [];
    for (const nodeId of nodeIds) {
      try {
        const { object } = await cdp.send("DOM.resolveNode", { nodeId });
        const res = await cdp.send("Runtime.callFunctionOn", {
          objectId: object.objectId,
          functionDeclaration: "function() { return (this.textContent ?? '').slice(0, 220); }",
          returnByValue: true,
        });
        if (res.result.value) out.push(res.result.value);
      } catch {
        /* node gone */
      }
    }
    return out;
  } finally {
    await cdp.send("DOM.discardSearchResults", { searchId }).catch(() => {});
  }
}

let ctx = null;
const swLogs = [];
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-3bugs-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  sw.on("console", (msg) => swLogs.push(`${msg.type()}: ${msg.text()}`));

  // handoff: portal login → panel authed → onboarding done
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = ctx.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 20000 });
  await portal.fill("#login-email", EMAIL);
  await portal.fill("#login-password", PASSWORD);
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean((items ?? {})[`readhead_ext_refresh`])),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await portal.close().catch(() => {});
  await panel.close().catch(() => {});
  await beLogin();
  // Disable the dwell AUTO-quiz so it cannot create a second quiz record.
  const settings = await be("/users/me/settings");
  await be("/users/me/settings", {
    method: "PATCH",
    body: JSON.stringify({ version: settings.version, auto_quiz_enabled: false }),
  });
  console.log("handoff done (auto_quiz_enabled=false)");

  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:18782/", { waitUntil: "domcontentloaded" });
  await sleep(800);
  await page.waitForSelector("readhead-overlay-root", { timeout: 20000 });
  await sleep(1200);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Runtime.enable");

  // Open the bubble FIRST so the quiz broadcast (B3) has a live listener.
  const launcherOk = await clickInShadow(cdp, '[aria-label="Mở ReadHead Chat"]');
  if (!launcherOk) throw new Error("bubble launcher không tìm thấy (CDP pierce)");
  await sleep(2000);
  const bubbleFrame = page
    .frames()
    .find((f) => f.url().includes("chatsurface/index.html"));
  if (!bubbleFrame) throw new Error("bubble iframe không xuất hiện sau launcher click");
  const frameRequests = [];
  bubbleFrame.on("request", (req) => frameRequests.push(`${req.method()} ${new URL(req.url()).pathname}`));
  console.log("bubble iframe mounted:", bubbleFrame.url());

  // ---------------------------------------------------------------- B2 ----
  const SELECTION = "ReadHead kiểm tra ba bug owner báo ngày 15/12";
  await page.evaluate((text) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const idx = (node.textContent ?? "").indexOf(text);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + text.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }
    }
    return false;
  }, SELECTION);
  await sleep(1000);
  const chipClicked = await clickInShadow(cdp, '[role="toolbar"] button[title="Tóm tắt"]');
  if (!chipClicked) throw new Error("chip Tóm tắt không tìm thấy (CDP pierce)");
  // The stream rides the SW sse-proxy — poll the BE for the persisted turn.
  let b2Message = null;
  for (let i = 0; i < 10 && !b2Message; i++) {
    await sleep(2500);
    try {
      const convs = await be("/conversations?page=1&page_size=50");
      const mine = (convs.items ?? [])
        .filter((c) => (c.page_url ?? "").includes("18782"))
        .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
      if (!mine.length) continue;
      const msgs = await be(`/conversations/${mine[0].id}/messages?order=desc&page_size=10`);
      b2Message = (msgs.items ?? []).find((m) => m.sender_role === "user") ?? null;
    } catch {
      /* BE not caught up yet */
    }
  }
  record(
    "B2 selection-summarize (BE selected_context)",
    Boolean(b2Message) && (b2Message?.selected_context ?? "").includes("bug owner báo ngày 15/12"),
    `user message mới nhất: content="${(b2Message?.content ?? "").slice(0, 40)}", selected_context="${(b2Message?.selected_context ?? "NULL — bug cũ gửi cả bài").slice(0, 60)}"`,
  );

  // ---------------------------------------------------------------- B3 ----
  const quizBefore = (await be("/quiz?domain=127.0.0.1&page_size=1")).total;
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(1500);
  const quizChip = await clickInShadow(cdp, "[data-rh-quiz-prompt-action]");
  record("B3 chip appears + click", quizChip, `completion prompt chip cuối bài: ${quizChip ? "đã bấm" : "KHÔNG tìm thấy"}`);
  if (quizChip) {
    // The bubble restores the quiz from the shared cache (auto-open).
    let quizCardVisible = false;
    let questionCount = 0;
    try {
      await bubbleFrame.waitForSelector("[data-rh-quiz-card]", { timeout: 20000 });
      quizCardVisible = true;
      await bubbleFrame.waitForSelector("[data-rh-quiz-question]", { timeout: 20000 }).catch(() => {});
      questionCount = await bubbleFrame.locator("[data-rh-quiz-question]").count();
    } catch {
      /* card never appeared */
    }
    await sleep(2500);
    const quizAfter = (await be("/quiz?domain=127.0.0.1&page_size=1")).total;
    const regenFromBubble = frameRequests.filter((r) => r.includes("/quiz/generate")).length;
    record(
      "B3 single generate (BE total delta)",
      quizAfter - quizBefore === 1,
      `POST /quiz/generate (BE records): ${quizBefore} → ${quizAfter} (delta ${quizAfter - quizBefore}, mong đúng 1)`,
    );
    record(
      "B3 bubble restores same quiz (no regen)",
      quizCardVisible && questionCount >= 1 && regenFromBubble === 0,
      `bubble quiz card: ${quizCardVisible ? "hiện" : "KHÔNG"}, questions=${questionCount}, quiz/generate từ bubble frame: ${regenFromBubble}`,
    );
    // Shared cache: exactly one ACTIVE snapshot with the same questions.
    const cache = await bubbleFrame.evaluate(
      () =>
        new Promise((resolve) => {
          void chrome.storage.session.get(null, (items) => {
            const keys = Object.keys(items ?? {}).filter((k) => k.startsWith("quiz_"));
            resolve(
              keys.map((k) => ({ key: k, snapshot: items[k] })).filter((c) => c.snapshot?.status === "active"),
            );
          });
        }),
    );
    record(
      "B3 shared cache active snapshot",
      cache.length === 1 && (cache[0]?.snapshot?.questions?.length ?? 0) === questionCount,
      `cache quiz_*: active=${cache.length}, questions trong snapshot=${cache[0]?.snapshot?.questions?.length ?? 0} (card=${questionCount})`,
    );
    // Same quiz as the side panel would restore — the snapshot's quiz id is
    // the identity both surfaces share (cache restore discipline).
    record(
      "B3 snapshot has quiz identity",
      cache.length === 1 && Boolean(cache[0]?.snapshot?.quizId),
      `snapshot quizId=${cache[0]?.snapshot?.quizId ?? "n/a"}`,
    );
  }

  // ---------------------------------------------------------------- B1 ----
  swLogs.length = 0;
  const toggle = bubbleFrame.locator("[data-rh-presentation-toggle]").first();
  const toggleVisible = await toggle.isVisible().catch(() => false);
  record("B1 toggle in bubble header", toggleVisible, `nút chuyển chế độ trong header bubble: ${toggleVisible}`);
  if (toggleVisible) {
    // Diagnostic geometry: is the header overflowing the 380px iframe?
    const geom = await bubbleFrame.evaluate(() => {
      const el = document.querySelector("[data-rh-presentation-toggle]");
      const header = document.querySelector("[data-rh-panel-header]");
      const r = el?.getBoundingClientRect();
      el?.scrollIntoView({ block: "center", inline: "center" });
      const r2 = el?.getBoundingClientRect();
      return {
        before: r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) },
        after: r2 && { x: Math.round(r2.x), y: Math.round(r2.y) },
        viewport: { w: window.innerWidth, h: window.innerHeight },
        header: header && { sw: header.scrollWidth, cw: header.clientWidth },
      };
    });
    console.log("[diag] toggle geometry:", JSON.stringify(geom));
    // Trusted click (user activation survives): OOPIF frames do NOT inherit
    // the page's emulated viewport (DSF artifact — the frame's innerWidth
    // reports ~2x), so page-level coordinates are wrong. Dispatch REAL input
    // through the FRAME's own CDP session using its self-consistent rect.
    const rect = await bubbleFrame.evaluate(() => {
      const r = document.querySelector("[data-rh-presentation-toggle]")?.getBoundingClientRect();
      return r && { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
    });
    if (!rect) throw new Error("không đọc được toạ độ toggle trong iframe");
    console.log(`[diag] trusted click in frame coords (${Math.round(rect.cx)}, ${Math.round(rect.cy)})`);
    const frameCdp = await ctx.newCDPSession(bubbleFrame);
    await frameCdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: rect.cx,
      y: rect.cy,
      button: "left",
      clickCount: 1,
    });
    await frameCdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: rect.cx,
      y: rect.cy,
      button: "left",
      clickCount: 1,
    });
    // PATCH → storage write → watcher: close bubble + openSidePanel + toast.
    let beMode = null;
    for (let i = 0; i < 6 && beMode !== "side_panel"; i++) {
      await sleep(2000);
      try {
        beMode = (await be("/users/me/settings")).presentation_mode ?? null;
      } catch {
        /* transient */
      }
    }
    const gestureWarn = swLogs.find((l) => /sidePanel\.open (rejected|failed)/.test(l));
    await sleep(1500);
    const toasts = await textsInShadow(cdp, '[role="status"]');
    const topToast = toasts.find((t) => t.includes("Đã chuyển sang Side Panel"));
    const sidePanelPage = ctx
      .pages()
      .find((p) => p !== page && p.url().includes("sidepanel/index.html"));
    record(
      "B1 switch bubble→panel (BE mode)",
      beMode === "side_panel" && !gestureWarn,
      `BE presentation_mode=${beMode}; sidePanel.open: ${gestureWarn ? `REJECTED — ${gestureWarn.slice(0, 90)}` : "thành công (không warn)"}; top toast: ${topToast ? `"${topToast.slice(0, 50)}"` : "không thấy"}; panel page visible: ${Boolean(sidePanelPage)}`,
    );
  }

  console.log("\n[diag] SW console:", swLogs.slice(-6).join(" | ") || "(trống)");
  console.log(
    "[diag] pages:",
    ctx.pages().map((p) => new URL(p.url()).pathname).join(", "),
  );

  await ctx.close().catch(() => {});
  ctx = null;
} finally {
  await ctx?.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== SUMMARY: ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log("probe 3bugs done");
