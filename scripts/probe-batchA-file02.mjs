/**
 * Probe BATCH-A — file 02 (Extension In-Page) · F01 Domain gate & blacklist.
 * 11 case còn lại: C1, C2, C3, C4, C5, C7, C8, C9, C11, C12, C13.
 * (C6, C10 đã PASS live 14/12 — probe batch1.)
 *
 * Real stack: Playwright Chromium + dist-extension (f603fe7) + BE :8000 + portal :5174.
 *
 * Kỹ thuật chính:
 *  - Fake hosts qua context route-fulfill (*.test) — gate test được mọi biến thể
 *    hostname (wildcard, port, IDN punycode, uppercase) không cần DNS thật.
 *  - Propagation settings: PATCH BE → panel-as-tab reload → hydrate GET →
 *    chrome.storage `readhead_settings` → storage.onChanged → re-eval live
 *    (page KHÔNG reload — marker `window.__rhNoReload` + navigation type).
 *  - REAL side panel: Playwright KHÔNG expose side panel thành Page (diag
 *    14/12: target tồn tại trong Target.getTargets nhưng ctx.pages() thiếu)
 *    → driver qua raw CDP WebSocket (--remote-debugging-port) +
 *    Target.attachToTarget {flatten} → Runtime.evaluate cho composer/banner.
 *  - Teardown live (C3/C8): applyActiveState KHÔNG xoá host overlay (container
 *    ẩn) — observable đúng = launcher bubble + bubble iframe + data-rh-a11y.
 *  - C9 SYNC: máy B = persistent context thứ hai, handoff riêng, pull lần đầu.
 *
 * Run: node scripts/probe-batchA-file02.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const CDP_PORT = 9333;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const SETTINGS_KEY = "readhead_settings";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

const ARTICLE_HTML =
  "<!doctype html><html><body><article>" +
  Array.from({ length: 12 }, (_, i) =>
    `<p data-par="${i}">Đoạn ${i + 1}: ReadHead validation file 02 kiểm tra domain gate theo từng frame. ` +
    "Nội dung bài báo đủ dài để content script boot đầy đủ surface khi domain được phép. ".repeat(3) +
    `Câu chốt số ${i + 1} chứa kim chỉ cần thiết cho việc bôi đen trong probe.</p>`,
  ).join("") +
  "</article></body></html>";

const PARENT_HTML =
  "<!doctype html><html><body><article>" +
  "<p>Trang cha chứa hai iframe khác origin để kiểm tra gate theo từng frame. " +
  "Kim chỉ của trang cha nằm ở câu này cho thao tác bôi đen.</p>".repeat(4) +
  '<iframe src="http://child-blocked.test/frame" width="320" height="220"></iframe>' +
  '<iframe src="http://child-ok.test/frame" width="320" height="220"></iframe>' +
  "<p>Đoạn phụ sau iframe để vùng iframe chiếm ít hơn 60% diện tích article.</p>".repeat(10) +
  "</article></body></html>";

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
  return { status: res.status, ok: res.ok, body: body.data ?? body, full: body };
}
async function beLogin() {
  const { ok, body } = await be("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  token = body?.access_token;
  if (!ok || !token) throw new Error("BE login failed");
}

/** PATCH settings version-aware (409 → adopt server_record.version → retry 1 lần). */
async function patchSettings(patch) {
  let { body: current } = await be("/users/me/settings");
  const attempt = async (version) =>
    be("/users/me/settings", {
      method: "PATCH",
      body: JSON.stringify({ ...patch, version }),
    });
  let res = await attempt(current.version);
  if (res.status === 409) {
    const v2 = res.full?.server_record?.version ?? res.body?.version;
    if (v2 !== undefined) res = await attempt(v2);
  }
  if (!res.ok) throw new Error(`PATCH settings ${res.status}: ${JSON.stringify(res.full).slice(0, 200)}`);
  return res.body;
}
const setBlacklist = async (list) => patchSettings({ blacklisted_domains: list });

// ------------------------------------------------------- CDP shadow helpers --
async function shadowSearchCount(cdp, selector) {
  await cdp.send("DOM.enable");
  await cdp.send("DOM.getDocument", { pierce: true, depth: -1 }).catch(() => {});
  const { searchId, resultCount } = await cdp
    .send("DOM.performSearch", { query: selector })
    .catch(() => ({ searchId: "", resultCount: 0 }));
  if (searchId) await cdp.send("DOM.discardSearchResults", { searchId }).catch(() => {});
  return resultCount;
}
async function selectText(frame, needle) {
  return frame.evaluate((text) => {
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
  }, needle);
}
const overlayCount = (frame) =>
  frame.evaluate(() => document.querySelectorAll("readhead-overlay-root").length);

// ------------------------------------------------- raw CDP (side panel drv) --
let rawWs = null;
let rawId = 0;
const rawPending = new Map();
async function rawConnect() {
  if (rawWs && rawWs.readyState === 1) return;
  const ver = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
  rawWs = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    rawWs.onopen = resolve;
    rawWs.onerror = () => reject(new Error("raw CDP ws error"));
  });
  rawWs.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && rawPending.has(msg.id)) {
      const { resolve, reject } = rawPending.get(msg.id);
      rawPending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error).slice(0, 160)));
      else resolve(msg.result);
    }
  };
}
function rawSend(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++rawId;
    rawPending.set(id, { resolve, reject });
    rawWs.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => {
      if (rawPending.has(id)) {
        rawPending.delete(id);
        reject(new Error(`raw CDP timeout: ${method}`));
      }
    }, 25000);
  });
}
/** Runtime.evaluate trên 1 flat session; trả value (exception → throw). */
async function rawEval(sessionId, expression) {
  const r = await rawSend(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: false },
    sessionId,
  );
  if (r.exceptionDetails) {
    throw new Error(
      `panel eval: ${r.exceptionDetails.text} ${String(
        r.exceptionDetails.exception?.description ?? "",
      ).slice(0, 120)}`,
    );
  }
  return r.result?.value;
}

// ------------------------------------------------------------ shared pages --
let ctx = null;
let panelTab = null; // panel-as-tab — propagation trigger (reload → hydrate → storage)
let activePanelSession = null; // flat session của REAL side panel đang mở
let activePanelTargetId = null; // targetId tương ứng (để closeTarget)
const knownPanelTargetIds = new Set(); // targetId của các panel đã dùng
const launchedAt = Date.now();

/**
 * Mở REAL side panel neo vào tab khớp `urlPattern`. Click góc trống của
 * panel-as-tab cấp transient activation cho chrome.sidePanel.open. Trả về
 * flat sessionId để thao tác DOM panel qua rawEval.
 */
async function openRealSidePanel(urlPattern) {
  const tabId = await panelTab.evaluate(async (pattern) => {
    const [tab] = await chrome.tabs.query({ url: pattern });
    return tab?.id ?? null;
  }, urlPattern);
  if (tabId === null) throw new Error(`không tìm thấy tab ${urlPattern}`);
  await rawConnect();
  const before = await rawSend("Target.getTargets");
  for (const t of before.targetInfos) {
    if (t.url.includes("sidepanel/index.html")) knownPanelTargetIds.add(t.targetId);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    await panelTab.mouse.click(8, 8); // transient activation (góc trống panel)
    const openErr = await panelTab
      .evaluate((id) => chrome.sidePanel.open({ tabId: id }), tabId)
      .then(() => null)
      .catch((e) => String(e));
    console.log(`[diag] sidePanel.open attempt ${attempt + 1}: ${openErr ?? "resolved"}`);
    for (let i = 0; i < 20; i++) {
      const { targetInfos } = await rawSend("Target.getTargets");
      const spT = targetInfos.find(
        (t) =>
          t.type === "page" &&
          t.url.includes("sidepanel/index.html") &&
          !knownPanelTargetIds.has(t.targetId),
      );
      if (spT) {
        knownPanelTargetIds.add(spT.targetId);
        const { sessionId } = await rawSend("Target.attachToTarget", {
          targetId: spT.targetId,
          flatten: true,
        });
        activePanelSession = sessionId;
        activePanelTargetId = spT.targetId;
        await rawEvalWait(sessionId, "Boolean(document.querySelector('[data-rh-composer-input]'))", 20000);
        return sessionId;
      }
      await sleep(400);
    }
  }
  throw new Error("real side panel không mở được sau 3 lần thử");
}

async function rawEvalWait(sessionId, expression, timeout) {
  for (let i = 0; i < Math.ceil(timeout / 400); i++) {
    try {
      if (await rawEval(sessionId, expression)) return;
    } catch {
      /* context chưa sẵn sàng */
    }
    await sleep(400);
  }
}
function currentPanelSession() {
  return rawWs && rawWs.readyState === 1 ? activePanelSession : null;
}

/**
 * Gửi 1 turn từ side panel (session) + chờ banner domain-blocked.
 * React controlled textarea → native setter + input event.
 * Contrast tính TRONG PAGE: bg hiệu dụng = composite mọi layer (banner
 * bg-amber-500/10 là semi-transparent → phải blend qua ancestor đến surface
 * gốc; so text trên raw rgba(…,0.1) sẽ cho số liệu sai).
 */
async function sendAndCaptureBanner(sessionId) {
  const sent = await rawEval(
    sessionId,
    `(() => {
      const el = document.querySelector("[data-rh-composer-input]");
      const btn = document.querySelector("[data-rh-composer-send]");
      if (!el || !btn) return "missing:" + (el ? "send" : "composer");
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(el, "Thử chat trên trang bị chặn");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      btn.click();
      return "sent";
    })()`,
  );
  if (sent !== "sent") return { error: sent };
  for (let i = 0; i < 24; i++) {
    const banner = await rawEval(
      sessionId,
      `(() => {
        const el = document.querySelector("[data-rh-domain-blocked]");
        if (!el) return null;
        const parseRgba = (v) => {
          const m = /rgba?\\(([^)]+)\\)/.exec(v ?? "");
          if (!m) return null;
          const p = m[1].split(",").map((x) => parseFloat(x));
          return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
        };
        const lin = (c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        const luminance = ({ r, g, b }) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        // bg hiệu dụng: đi từ el lên ancestor, composite alpha từng layer
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        let acc = dark ? { r: 28, g: 25, b: 23 } : { r: 255, g: 255, b: 255 };
        const layers = [];
        let node = el;
        while (node && node.nodeType === 1 && layers.length < 8) {
          const bg = parseRgba(getComputedStyle(node).backgroundColor);
          if (bg) {
            layers.push(bg);
            if (bg.a >= 1) break;
          }
          node = node.parentElement;
        }
        for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i];
          acc = {
            r: l.r * l.a + acc.r * (1 - l.a),
            g: l.g * l.a + acc.g * (1 - l.a),
            b: l.b * l.a + acc.b * (1 - l.a),
          };
        }
        const fg = parseRgba(getComputedStyle(el).color);
        const l1 = luminance(fg);
        const l2 = luminance(acc);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        return {
          text: (el.textContent ?? "").replace(/\\s+/g, " ").trim(),
          color: getComputedStyle(el).color,
          bgEff: "rgb(" + [acc.r, acc.g, acc.b].map((x) => Math.round(x)).join(",") + ")",
          theme: dark ? "dark" : "light",
          contrast: Math.round(ratio * 100) / 100,
        };
      })()`,
    ).catch((e) => ({ error: String(e).slice(0, 100) }));
    if (banner) return banner;
    await sleep(500);
  }
  return null;
}

/** Đóng mọi trang đang mở trên fake host (giữ panelTab + portal + side panel). */
async function closeFakePages() {
  for (const p of ctx.pages()) {
    try {
      if (/^http:\/\/[a-z0-9.-]*\.test/.test(p.url())) await p.close().catch(() => {});
    } catch {
      /* url parse */
    }
  }
}

async function bootMachine(context, extId, label) {
  // handoff login → onboarding done → panel-as-tab giữ lại làm propagation tab
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 20000 });
  const portalTabPromise = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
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
            resolve(Boolean((items ?? {})["readhead_ext_refresh"])),
          );
        }),
      undefined,
      { timeout: 30000, polling: 500 },
    )
    .catch(() => {});
  await panel.evaluate(() =>
    chrome.storage.local.set({ readhead_onboarding: { step: "done", onboarding_completed: true, draft: {} } }),
  );
  await panel.reload().catch(() => {});
  await sleep(1500);
  await portal.close().catch(() => {});
  console.log(`[${label}] handoff done`);
  return panel;
}

/**
 * Chờ cache settings trong chrome.storage đạt điều kiện (sau panel reload —
 * propagation BE → hydrate → storage → onChanged).
 */
async function waitStorage(pred, timeout = 15000) {
  await panelTab
    .waitForFunction(
      ([key, p]) =>
        new Promise((resolve) => {
          void chrome.storage.local.get(key, (items) => {
            const s = (items ?? {})[key] ?? {};
            let ok = false;
            if (p.mode === "includes") ok = (s[p.field] ?? []).includes(p.value);
            else if (p.mode === "empty") ok = (s[p.field] ?? []).length === 0;
            else if (p.mode === "equals") ok = (s[p.field] ?? null) === p.value;
            else if (p.mode === "and") ok = p.conds.every((c) => (s[c.field] ?? null) === c.value);
            resolve(ok);
          });
        }),
      [SETTINGS_KEY, pred],
      { timeout, polling: 300 },
    )
    .catch(() => {});
  await sleep(700);
}
const waitBlacklist = (mode, value) =>
  waitStorage({ field: "blacklisted_domains", mode, ...(value !== undefined ? { value } : {}) });

async function openPageOnHost(host, path = "/") {
  const page = await ctx.newPage();
  await page.goto(`http://${host}${path}`, { waitUntil: "domcontentloaded" });
  await sleep(1100); // document_idle + gate resolve
  return page;
}

// ------------------------------------------------------------------- routes --
const FAKE_HOSTS = new Set([
  "blocked-gate.test",
  "blocked-ui.test",
  "master-gate.test",
  "parent-frame.test",
  "child-blocked.test",
  "child-ok.test",
  "live-a.test",
  "bank.test",
  "a.bank.test",
  "x.y.bank.test",
  "www.a.bank.test",
  "evil.bank.test.evil.io",
  "exact.test",
  "www.exact.test",
  "sub.exact.test",
  "xn--bnk-0ed.test",
  "cap-000.test",
  "sync-b.test",
]);

async function installRoutes(context) {
  await context.route("**/*", (route) => {
    let url;
    try {
      url = new URL(route.request().url());
    } catch {
      return route.continue().catch(() => {});
    }
    const host = url.hostname.toLowerCase();
    if (!FAKE_HOSTS.has(host)) return route.continue().catch(() => {});
    const html = host === "parent-frame.test" ? PARENT_HTML : ARTICLE_HTML;
    return route
      .fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html })
      .catch(() => {});
  });
}

// ------------------------------------------------------------------ runner --
try {
  await beLogin();
  // Dọn state cho probe: blacklist rỗng + tắt auto-quiz (đề phòng regen ồn) +
  // presentation_mode=bubble (C3/C8 assert launcher bubble; BE có thể còn
  // `side_panel` từ probe cũ — watcher teardown launcher khi cache rewrite).
  await setBlacklist([]);
  const settings0 = (await be("/users/me/settings")).body;
  await patchSettings({
    auto_quiz_enabled: false,
    presentation_mode: "bubble",
    accessibility_profile: { ...settings0.accessibility_profile, dyslexia_font: true },
  });

  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-f02a-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });
  await installRoutes(ctx);
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  panelTab = await bootMachine(ctx, extId, "A");
  // presentation_mode=bubble phải vào cache TRƯỚC mọi assert launcher (C3/C8)
  await waitStorage({ mode: "equals", field: "presentation_mode", value: "bubble" });
  await closeFakePages();

  // =============================================== C1 + C4 — blocked, zero surface
  await setBlacklist(["blocked-gate.test"]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "blocked-gate.test");

  const c1Page = await openPageOnHost("blocked-gate.test");
  const c1Overlay = await overlayCount(c1Page);
  await selectText(c1Page, "kim chỉ");
  await sleep(800);
  const c1OverlayAfterSelect = await overlayCount(c1Page);
  const c1BubbleFrames = c1Page.frames().filter((f) => f.url().includes("chatsurface")).length;
  const c1Injected = await c1Page.evaluate(
    () =>
      document.querySelectorAll("readhead-overlay-root, mark[data-highlight-id]").length +
      Array.from(document.body.children).filter((el) => el.tagName.toLowerCase().startsWith("readhead")).length,
  );
  record(
    "F01-C1 zero-surface trên trang blocked",
    c1Overlay === 0 && c1OverlayAfterSelect === 0 && c1BubbleFrames === 0 && c1Injected === 0,
    `overlay=${c1Overlay} (sau bôi đen ${c1OverlayAfterSelect}), bubble-iframe=${c1BubbleFrames}, injected-els=${c1Injected}`,
  );

  // C1 banner: REAL side panel → send → preflight domain block
  let c1Banner = null;
  let c1SpError = null;
  try {
    const sid = await openRealSidePanel("http://blocked-gate.test/*");
    c1Banner = await sendAndCaptureBanner(sid);
  } catch (e) {
    c1SpError = String(e).slice(0, 160);
  }
  record(
    "F01-C1 chat surface trạng thái blocked (banner)",
    Boolean(c1Banner?.text) && /privacy blacklist|danh sách chặn riêng tư/i.test(c1Banner.text),
    c1Banner
      ? `banner visible, text="${c1Banner.text.slice(0, 90)}"`
      : `banner KHÔNG xuất hiện (side panel: ${c1SpError ?? JSON.stringify(c1Banner)})`,
  );

  // C4 — không có override nào khi blocked (cùng panel state)
  let c4PanelButtons = [];
  if (currentPanelSession()) {
    c4PanelButtons = await rawEval(
      currentPanelSession(),
      `Array.from(document.querySelectorAll("button")).map((b) => (b.textContent ?? "").trim()).filter(Boolean)`,
    ).catch(() => ["(eval lỗi)"]);
  }
  const c4PageOverride = await c1Page.evaluate(() =>
    Array.from(document.querySelectorAll("button, [role=button], a"))
      .map((el) => (el.textContent ?? "").trim())
      .filter((t) => /override|vẫn dùng|dùng lại|tiếp tục dùng/i.test(t)).length,
  );
  const c4HasOverrideUi = c4PanelButtons.some((t) => /override|vẫn gửi|gửi bất chấp/i.test(t));
  record(
    "F01-C4 không có nút override khi domain blocked",
    !c4HasOverrideUi && c4PageOverride === 0,
    `panel buttons=[${c4PanelButtons.join(" | ").slice(0, 90)}], override-trên-trang=${c4PageOverride}`,
  );
  // đóng side panel (Target.closeTarget) cho phase sau
  if (currentPanelSession() && activePanelTargetId) {
    await rawSend("Target.closeTarget", { targetId: activePanelTargetId }).catch(() => {});
  }
  activePanelSession = null;
  activePanelTargetId = null;
  await closeFakePages();

  // =============================================== C2 — gate theo từng frame
  await setBlacklist(["child-blocked.test"]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "child-blocked.test");

  const c2Page = await openPageOnHost("parent-frame.test");
  const parentOverlay = await overlayCount(c2Page);
  const fBlocked = c2Page.frames().find((f) => f.url().includes("child-blocked.test"));
  const fOk = c2Page.frames().find((f) => f.url().includes("child-ok.test"));
  const blockedOverlay = fBlocked ? await overlayCount(fBlocked) : -1;
  const okOverlay = fOk ? await overlayCount(fOk) : -1;
  // bôi đen trong iframe blocked → không surface nào
  let blockedMenu = -1;
  if (fBlocked) {
    await selectText(fBlocked, "kim chỉ");
    await sleep(900);
    const cdpB = await ctx.newCDPSession(fBlocked).catch(() => null);
    blockedMenu = cdpB ? await shadowSearchCount(cdpB, '[role="toolbar"], readhead-overlay-root') : -1;
    await cdpB?.detach().catch(() => {});
  }
  // bôi đen trong iframe allowed → menu xuất hiện trong frame đó
  let okMenu = -1;
  if (fOk) {
    await selectText(fOk, "kim chỉ");
    await sleep(900);
    const cdpO = await ctx.newCDPSession(fOk).catch(() => null);
    okMenu = cdpO ? await shadowSearchCount(cdpO, '[role="toolbar"]') : -1;
    await cdpO?.detach().catch(() => {});
  }
  // typography per-frame: parent có data-rh-a11y (profile dyslexia), iframe blocked KHÔNG
  let parentA11y = null;
  for (let i = 0; i < 10 && parentA11y !== "1"; i++) {
    await sleep(400);
    parentA11y = await c2Page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y"));
  }
  const blockedA11y = fBlocked
    ? await fBlocked.evaluate(() => document.documentElement.getAttribute("data-rh-a11y")).catch(() => "ERR")
    : "ERR";
  record(
    "F01-C2 gate per-frame (iframe không vay origin mẹ)",
    parentOverlay === 1 && blockedOverlay === 0 && blockedMenu === 0 && okOverlay >= 1 && okMenu >= 1 && parentA11y === "1" && blockedA11y === null,
    `parent overlay=${parentOverlay} a11y=${parentA11y}; iframe-blocked overlay=${blockedOverlay} menu/overlay(CDP)=${blockedMenu} a11y=${blockedA11y}; iframe-allowed overlay=${okOverlay} menu(CDP)=${okMenu}`,
  );
  await closeFakePages();

  // =============================================== C3 — thêm domain → surface biến mất LIVE
  // LƯU Ý (grounded): applyActiveState() teardown KHÔNG xoá host
  // `<readhead-overlay-root>` (nó là container ẩn, pointer-events:none) —
  // teardown đúng = launcher bubble biến mất + bubble iframe removed +
  // typography revert (data-rh-a11y removed).
  await setBlacklist([]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("empty");
  // hydrate rewrite có thể kéo presentation_mode từ BE — đảm bảo vẫn bubble
  await waitStorage({ mode: "equals", field: "presentation_mode", value: "bubble" });

  const c3Page = await openPageOnHost("live-a.test");
  const c3Cdp = await ctx.newCDPSession(c3Page);
  const launcherCount = async () => shadowSearchCount(c3Cdp, '[aria-label="Mở ReadHead Chat"]');
  const bubbleIframeCount = async () => shadowSearchCount(c3Cdp, 'iframe[src*="chatsurface"]');
  let c3LauncherBefore = await launcherCount();
  for (let i = 0; i < 10 && c3LauncherBefore === 0; i++) {
    await sleep(500);
    c3LauncherBefore = await launcherCount();
  }
  const c3A11yBefore = await c3Page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y"));
  await c3Page.evaluate(() => {
    window.__rhNoReload = 42;
  });
  const c3NavTypeBefore = await c3Page.evaluate(
    () => performance.getEntriesByType("navigation")[0]?.type ?? "?",
  );
  await setBlacklist(["live-a.test"]);
  await panelTab.reload().catch(() => {}); // propagation: hydrate → chrome.storage → onChanged
  await waitBlacklist("includes", "live-a.test");
  let c3LauncherAfter = -1;
  let c3A11yAfter = null;
  for (let i = 0; i < 14; i++) {
    await sleep(500);
    c3LauncherAfter = await launcherCount();
    c3A11yAfter = await c3Page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y"));
    if (c3LauncherAfter === 0 && (c3A11yAfter === null || c3A11yAfter === undefined)) break;
  }
  const c3BubbleAfter = await bubbleIframeCount();
  const c3Marker = await c3Page.evaluate(() => window.__rhNoReload).catch(() => null);
  const c3NavTypeAfter = await c3Page.evaluate(
    () => performance.getEntriesByType("navigation")[0]?.type ?? "?",
  );
  record(
    "F01-C3 thêm domain → surface biến mất ngay, không reload",
    c3LauncherBefore >= 1 && c3LauncherAfter === 0 && c3BubbleAfter === 0 && c3A11yBefore === "1" && (c3A11yAfter === null || c3A11yAfter === undefined) && c3Marker === 42 && c3NavTypeAfter === c3NavTypeBefore,
    `launcher ${c3LauncherBefore} → ${c3LauncherAfter}; bubble-iframe=${c3BubbleAfter}; a11y "${c3A11yBefore}" → ${c3A11yAfter}; marker=${c3Marker} (42 = không reload); nav ${c3NavTypeBefore}→${c3NavTypeAfter}`,
  );

  // =============================================== C8 — xoá domain → surface quay lại LIVE
  await setBlacklist([]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("empty");
  await waitStorage({ mode: "equals", field: "presentation_mode", value: "bubble" });
  let c8Launcher = -1;
  let c8A11y = null;
  for (let i = 0; i < 14; i++) {
    await sleep(500);
    c8Launcher = await launcherCount();
    c8A11y = await c3Page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y"));
    if (c8Launcher >= 1 && c8A11y === "1") break;
  }
  const c8Marker = await c3Page.evaluate(() => window.__rhNoReload).catch(() => null);
  record(
    "F01-C8 xoá domain → surface quay lại ngay, không reload",
    c8Launcher >= 1 && c8A11y === "1" && c8Marker === 42,
    `launcher sau xoá=${c8Launcher}; a11y=${c8A11y}; marker=${c8Marker} (42 = cùng tab, không reload)`,
  );
  await c3Cdp.detach().catch(() => {});
  await c3Page.close().catch(() => {});

  // =============================================== C5 + C12 — wildcard, exact, biến thể lách gate
  await setBlacklist(["*.bank.test", "EXACT.TEST", "xn--bnk-0ed.test"]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "*.bank.test");
  await waitBlacklist("includes", "exact.test");
  await waitBlacklist("includes", "xn--bnk-0ed.test");

  const hostVerdicts = {};
  const hostChecks = [
    ["a.bank.test", true], // wildcard subdomain
    ["x.y.bank.test", true], // wildcard sâu
    ["www.a.bank.test", true], // wildcard + www
    ["bank.test", false], // apex — DNS semantics (unit-pinned), wildcard KHÔNG match apex
    ["exact.test", true], // exact (entry viết hoa vẫn match — normalize lowercase)
    ["sub.exact.test", false], // exact KHÔNG lây sang subdomain
    ["www.exact.test", true], // exact + www (stripHostVariants)
    ["evil.bank.test.evil.io", false], // hậu tố trá hình — KHÔNG được chặn nhầm
    ["xn--bnk-0ed.test", true], // IDN punycode đã blacklist → chặn
  ];
  for (const [host, wantBlocked] of hostChecks) {
    const p = await openPageOnHost(host);
    const count = await overlayCount(p);
    hostVerdicts[host] = { count, wantBlocked, ok: wantBlocked ? count === 0 : count >= 1 };
    await p.close().catch(() => {});
  }
  // port variant: a.bank.test:8443 phải blocked (so hostname thuần)
  const portPage = await ctx.newPage();
  await portPage.goto("http://a.bank.test:8443/", { waitUntil: "domcontentloaded" });
  await sleep(1100);
  const portCount = await overlayCount(portPage);
  hostVerdicts["a.bank.test:8443"] = { count: portCount, wantBlocked: true, ok: portCount === 0 };
  await portPage.close().catch(() => {});

  const c5Checks = ["a.bank.test", "x.y.bank.test", "exact.test", "sub.exact.test", "www.exact.test"];
  const c12Checks = ["evil.bank.test.evil.io", "xn--bnk-0ed.test", "a.bank.test:8443"];
  const detail = Object.entries(hostVerdicts)
    .map(([h, v]) => `${h}:${v.ok ? "ok" : "SAI"}(${v.count})`)
    .join(", ");
  record(
    "F01-C5 wildcard chặn sub-domain; exact chỉ match exact",
    c5Checks.every((h) => hostVerdicts[h]?.ok),
    detail,
  );
  record(
    "F01-C12 biến thể lách gate đều không lọt (evil/IDN/port/uppercase)",
    c12Checks.every((h) => hostVerdicts[h]?.ok) && hostVerdicts["exact.test"]?.ok,
    `uppercase-entry: EXACT.TEST chặn exact.test ok=${hostVerdicts["exact.test"]?.ok}; ${c12Checks.map((h) => `${h}:${hostVerdicts[h]?.ok ? "ok" : "SAI"}`).join(", ")}`,
  );

  // =============================================== C7 — cap 100 mục
  const cap100 = Array.from({ length: 100 }, (_, i) => `cap-${String(i).padStart(3, "0")}.test`);
  const capOk = await setBlacklist(cap100);
  const capLen = (capOk.blacklisted_domains ?? []).length;
  const cap101 = await be("/users/me/settings", {
    method: "PATCH",
    body: JSON.stringify({
      blacklisted_domains: [...cap100, "cap-overflow.test"],
      version: (await be("/users/me/settings")).body.version,
    }),
  });
  record(
    "F01-C7 BE chặn mục thứ 101 (schema max 100)",
    capLen === 100 && cap101.status === 422,
    `PATCH 100 mục → list=${capLen}; PATCH 101 mục → HTTP ${cap101.status}${cap101.status === 422 ? ` ${JSON.stringify(cap101.full?.detail ?? cap101.full).slice(0, 80)}` : ""}`,
  );

  // Portal UI: thêm mục 101 → thông báo rõ ràng, list không đổi
  let portalErr = null;
  let portalAlert = "";
  let portalChipCount = -1;
  try {
    const portalPage = await ctx.newPage();
    await portalPage.goto(`${PORTAL}/settings`, { waitUntil: "domcontentloaded" });
    // nếu chưa đăng nhập (bị đẩy về /login) → đăng nhập rồi quay lại
    const needLogin = await portalPage
      .waitForSelector("#login-email", { timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    if (needLogin) {
      await portalPage.fill("#login-email", EMAIL);
      await portalPage.fill("#login-password", PASSWORD);
      await portalPage.click("button[type=submit]");
      await portalPage.waitForURL((u) => !String(u).includes("/login"), { timeout: 20000 });
      await portalPage.goto(`${PORTAL}/settings`, { waitUntil: "domcontentloaded" });
    }
    await portalPage.waitForSelector("[data-rh-blacklist]", { timeout: 20000 });
    await portalPage
      .waitForFunction(() => document.querySelectorAll("[data-rh-blacklist] ul li").length, undefined, {
        timeout: 15000,
        polling: 400,
      })
      .catch(() => {});
    portalChipCount = await portalPage.locator("[data-rh-blacklist] ul li").count();
    await portalPage.fill("[data-rh-blacklist] input", "cap-overflow.test");
    await portalPage.click("[data-rh-blacklist] button[type=submit]");
    const alert = await portalPage
      .waitForSelector("[data-rh-blacklist] [role=alert]", { timeout: 6000 })
      .catch(() => null);
    portalAlert = alert ? ((await alert.textContent()) ?? "").trim() : "(không hiện alert)";
    await portalPage.close().catch(() => {});
  } catch (e) {
    portalErr = String(e).slice(0, 140);
  }
  const beAfterPortal = (await be("/users/me/settings")).body;
  record(
    "F01-C7 portal từ chối thêm mục 101 với thông báo rõ ràng",
    portalChipCount === 100 && /100/.test(portalAlert) && (beAfterPortal.blacklisted_domains ?? []).length === 100,
    `chips=${portalChipCount}, alert="${portalAlert.slice(0, 70)}", BE-list=${(beAfterPortal.blacklisted_domains ?? []).length}${portalErr ? `, portal-error=${portalErr}` : ""}`,
  );
  // gate trên extension không đổi: reload panel cập nhật list-100 rồi test
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "cap-000.test");
  const capPage = await openPageOnHost("cap-000.test");
  const capOverlay = await overlayCount(capPage);
  record(
    "F01-C7 gate extension không đổi sau khi bị từ chối",
    capOverlay === 0,
    `cap-000.test (trong list 100) overlay=${capOverlay} (0 = vẫn blocked)`,
  );
  await capPage.close().catch(() => {});
  await setBlacklist([]);

  // =============================================== C11 — banner blocked theo ngôn ngữ + theme
  await setBlacklist(["blocked-ui.test"]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "blocked-ui.test");

  const bannerSamples = {};
  for (const [lang, theme] of [["en", "light"], ["en", "dark"], ["vi", "dark"]]) {
    await patchSettings({ ui_language: lang, ui_theme: theme });
    await panelTab.reload().catch(() => {});
    await waitStorage({
      mode: "and",
      field: "_",
      conds: [
        { field: "ui_language", value: lang },
        { field: "ui_theme", value: theme },
      ],
    });
    const c11Page = await openPageOnHost("blocked-ui.test");
    let sample = null;
    try {
      // panel FRESH mỗi sample: panel document chỉ đọc language/theme lúc
      // mount — tái sử dụng document cũ sẽ đo theme của phase trước
      if (activePanelTargetId) {
        await rawSend("Target.closeTarget", { targetId: activePanelTargetId }).catch(() => {});
        activePanelSession = null;
        activePanelTargetId = null;
        await sleep(400);
      }
      sample = await sendAndCaptureBanner(await openRealSidePanel("http://blocked-ui.test/*"));
    } catch (e) {
      sample = { error: String(e).slice(0, 120) };
    }
    bannerSamples[`${lang}/${theme}`] = sample;
    await c11Page.close().catch(() => {});
  }
  await patchSettings({ ui_language: "vi", ui_theme: "light" });

  // đóng panel C11 trước phase C13
  if (activePanelTargetId) {
    await rawSend("Target.closeTarget", { targetId: activePanelTargetId }).catch(() => {});
    activePanelSession = null;
    activePanelTargetId = null;
  }

  // contrast đã tính trong page (bg composite đúng qua ancestor) — sample
  // trả { text, color, bgEff, theme, contrast }
  const enLight = bannerSamples["en/light"];
  const enDark = bannerSamples["en/dark"];
  const viDark = bannerSamples["vi/dark"];
  const enLightRatio = enLight?.contrast ?? null;
  const enDarkRatio = enDark?.contrast ?? null;
  const enIsVietnamese = Boolean(enLight?.text && /đang tắt|miền này|bị tắt|tên miền/i.test(enLight.text));
  const viIsVietnamese = Boolean(viDark?.text && /đang tắt|miền này|bị tắt|tên miền/i.test(viDark.text));
  const enIsEnglish = Boolean(enLight?.text && /disabled on this domain/i.test(enLight.text));
  console.log(`[diag] banner en/light: ${JSON.stringify(enLight)}`);
  console.log(`[diag] banner en/dark: ${JSON.stringify(enDark)}; vi/dark vi-text=${viIsVietnamese}`);
  record(
    "F01-C11 banner đúng 2 ngôn ngữ (vi↔en)",
    enIsEnglish && viIsVietnamese,
    `en/light text="${(enLight?.text ?? enLight?.error ?? "không có banner").slice(0, 80)}" → ${enIsEnglish ? "EN" : enIsVietnamese ? "VẪN TIẾNG VI (i18n gap)" : "?"}; vi/dark tiếng Việt=${viIsVietnamese}`,
  );
  record(
    "F01-C11 banner đọc được ở cả light + dark mode (contrast ≥ 4.5)",
    enLightRatio !== null && enDarkRatio !== null && enLightRatio >= 4.5 && enDarkRatio >= 4.5,
    `contrast light=${enLightRatio ?? "?"} (${enLight?.color} trên ${enLight?.bgEff}), dark=${enDarkRatio ?? "?"} (${enDark?.color} trên ${enDark?.bgEff})`,
  );

  // =============================================== C13 — master OFF→ON từ popup vẫn blocked
  await setBlacklist(["master-gate.test"]);
  await panelTab.reload().catch(() => {});
  await waitBlacklist("includes", "master-gate.test");

  const c13Page = await openPageOnHost("master-gate.test");
  const c13Base = await overlayCount(c13Page);
  const popupPage = await ctx.newPage();
  await popupPage.goto(`chrome-extension://${extId}/src/extension/popup/index.html`, {
    waitUntil: "domcontentloaded",
  });
  await popupPage.waitForSelector("[data-rh-popup-master]", { timeout: 10000 });
  const popupInitiallyOn = (await popupPage.getAttribute("[data-rh-popup-master]", "aria-pressed")) === "true";
  await popupPage.click("[data-rh-popup-master]"); // OFF
  await sleep(600);
  const popupAfterOff = (await popupPage.getAttribute("[data-rh-popup-master]", "aria-pressed")) === "true";
  const c13DuringOff = await overlayCount(c13Page);
  await popupPage.click("[data-rh-popup-master]"); // ON
  // soi 3s: overlay KHÔNG được nhấp nháy hiện lên rồi ẩn
  let flicker = 0;
  for (let i = 0; i < 30; i++) {
    const c = await overlayCount(c13Page);
    if (c > 0) flicker += 1;
    await sleep(100);
  }
  const popupAfterOn = (await popupPage.getAttribute("[data-rh-popup-master]", "aria-pressed")) === "true";
  record(
    "F01-C13 master TẮT→BẬT từ popup — vẫn blocked, không nhấp nháy",
    c13Base === 0 && popupInitiallyOn && !popupAfterOff && popupAfterOn && c13DuringOff === 0 && flicker === 0,
    `base overlay=${c13Base}; popup ON→OFF→ON (${popupInitiallyOn}→${popupAfterOff}→${popupAfterOn}); overlay lúc OFF=${c13DuringOff}; frames overlay>0 trong 3s=${flicker}`,
  );
  await popupPage.close().catch(() => {});
  await c13Page.close().catch(() => {});

  // =============================================== C9 — SYNC máy A thêm → máy B gate ngay
  await setBlacklist(["sync-b.test"]);
  const ctxB = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-f02b-")), {
    channel: "chromium",
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let bOverlay = -1;
  try {
    let [swB] = ctxB.serviceWorkers();
    if (!swB) swB = await ctxB.waitForEvent("serviceworker", { timeout: 15000 });
    const extIdB = new URL(swB.url()).host;
    await installRoutes(ctxB);
    const panelB = await bootMachine(ctxB, extIdB, "B");
    // máy B sync lần đầu: cache settings có sync-b.test TRƯỚC khi mở trang
    await panelB
      .waitForFunction(
        ([key]) =>
          new Promise((resolve) => {
            void chrome.storage.local.get(key, (items) =>
              resolve((((items ?? {})[key] ?? {}).blacklisted_domains ?? []).includes("sync-b.test")),
            );
          }),
        [SETTINGS_KEY],
        { timeout: 20000, polling: 400 },
      )
      .catch(() => {});
    const pageB = await ctxB.newPage();
    await pageB.goto("http://sync-b.test/", { waitUntil: "domcontentloaded" });
    await sleep(1100);
    bOverlay = await overlayCount(pageB);
    await pageB.close().catch(() => {});
    await panelB.close().catch(() => {});
  } catch (e) {
    console.log(`[diag] máy B: ${String(e).slice(0, 140)}`);
  } finally {
    await ctxB.close().catch(() => {});
  }
  record(
    "F01-C9 máy B (cùng account) áp dụng gate ngay sau sync",
    bOverlay === 0,
    `máy B mở sync-b.test (blacklist từ máy A) → overlay=${bOverlay} (0 = gate áp dụng đúng)`,
  );

  // ---------------------------------------------------------------- cleanup --
  await setBlacklist([]);
  const s = settings0.accessibility_profile;
  await patchSettings({
    accessibility_profile: { ...s, dyslexia_font: false },
    ui_language: "vi",
    ui_theme: "light",
    presentation_mode: settings0.presentation_mode ?? "bubble",
  });
  await ctx.close().catch(() => {});
  ctx = null;
} finally {
  await ctx?.close().catch(() => {});
}

const failed = results.filter((r) => !r.pass);
console.log(`\n===== BATCH-A (F01): ${results.length - failed.length}/${results.length} PASS =====`);
for (const f of failed) console.log(`  FAIL ${f.id}: ${f.note}`);
console.log(`probe batch-A done in ${((Date.now() - launchedAt) / 1000).toFixed(0)}s`);
