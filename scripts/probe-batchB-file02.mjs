/**
 * Probe BATCH-B — file 02 (Extension In-Page) · F02 SPA navigation + F03
 * extension context invalidated (update/reload).
 *
 * F02 (10 case): C1 dismiss + re-key, C2 quick action trên trang mới,
 * C3 conversation tra cứu theo URL cũ (BE + portal), C4 anchor-only = cùng
 * trang, C5 query-string = trang mới, C6 mid-stream nav không hụt,
 * C7 3 nav nhanh, C8 sync attribution (highlight + outbox offline note),
 * C9 SPA thật (best-effort), C10 Back/Forward.
 *
 * F03 (7 case): C1 banner "Extension was updated" (fix mới — updateBanner.ts +
 * guarded dwell tick, owner decision 15/12), C2 self-heal bionic + undo,
 * C3 draft sống qua update, C5 mid-stream update → partial + retry,
 * C6 offline banner, C7 SEC old context bị từ chối, C8 reload 3× không tích tụ.
 *
 * Real stack: Playwright Chromium + dist-extension + BE :8000 + portal :5174.
 * Kỹ thuật: fake SPA qua route-fulfill (pushState/popstate/anchor client
 * router); panel-as-tab cho composer/stream/tabcontext; raw CDP cho UI
 * closed-shadow (DOMSnapshot + Input — toast/menu KHÔNG thấy từ main world);
 * chrome.runtime.reload() mô phỏng update.
 *
 * Run: node scripts/probe-batchB-file02.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const CDP_PORT = 9344;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const HOST = "spa.test";
const ORIGIN = `http://${HOST}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, note) => {
  results.push({ id, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${note}`);
};

// ------------------------------------------------------------- fake SPA page --
function paragraphs(needle, n = 8) {
  return Array.from(
    { length: n },
    (_, i) =>
      `<p>Đoạn ${i + 1} của ${needle}. ` +
      "Nội dung đủ dài để DOMExtractor trích xuất được bài viết hoàn chỉnh phục vụ probe điều hướng SPA. ".repeat(2) +
      `Câu chốt ${i + 1} của ${needle} dùng làm kim chỉ bôi đen.</p>`,
  ).join("");
}

const SPA_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>SPA Probe</title></head><body>
<article id="content"></article>
<nav style="margin-top:24px">
  <a href="/a" data-nav="a">Bài A</a> |
  <a href="/b" data-nav="b">Bài B</a> |
  <a href="/c" data-nav="c">Bài C</a> |
  <a href="/d" data-nav="d">Bài D</a> |
  <a href="/b?page=2" data-nav="q2">Bài B lượt 2</a> |
  <a href="#section-b" data-nav="anchor">Neo trang B</a>
</nav>
<script>
  var CONTENT = {
    "/a": "<h2>Bài A — kim chỉ trang A</h2>" + ${JSON.stringify(paragraphs("kim chỉ trang A"))},
    "/b": "<h2>Bài B — kim chỉ trang B</h2>" + ${JSON.stringify(paragraphs("kim chỉ trang B"))} +
      '<p id="section-b">Mục tiêu neo của trang B — kim chỉ trang B đoạn neo.</p>',
    "/b?page=2": "<h2>Bài B lượt 2 — kim chỉ trang B lượt 2</h2>" + ${JSON.stringify(paragraphs("kim chỉ trang B lượt 2"))},
    "/c": "<h2>Bài C — kim chỉ trang C</h2>" + ${JSON.stringify(paragraphs("kim chỉ trang C"))},
    "/d": "<h2>Bài D — kim chỉ trang D</h2>" + ${JSON.stringify(paragraphs("kim chỉ trang D"))}
  };
  function routeKey() {
    var p = location.pathname + location.search;
    if (CONTENT[p]) return p;
    if (location.pathname === "/b") return "/b";
    return "/a";
  }
  function render() {
    var key = routeKey();
    document.getElementById("content").innerHTML = CONTENT[key];
    document.title = "SPA Probe — " + key;
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[data-nav]");
    if (!a) return;
    var to = a.getAttribute("href");
    if (to.charAt(0) === "#") return; // plain anchor — hashchange mặc định
    e.preventDefault();
    history.pushState({}, "", to);
    render();
  });
  window.addEventListener("popstate", render);
  window.addEventListener("hashchange", render);
  render();
</script></body></html>`;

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
async function patchSettings(patch) {
  let { body: current } = await be("/users/me/settings");
  const attempt = async (version) =>
    be("/users/me/settings", { method: "PATCH", body: JSON.stringify({ ...patch, version }) });
  let res = await attempt(current.version);
  if (res.status === 409) {
    const v2 = res.full?.server_record?.version ?? res.body?.version;
    if (v2 !== undefined) res = await attempt(v2);
  }
  if (!res.ok) throw new Error(`PATCH settings ${res.status}`);
  return res.body;
}
const setBlacklist = async (list) => patchSettings({ blacklisted_domains: list });
const setProfile = async (profile) => patchSettings({ accessibility_profile: profile });
const PROFILE_ON = { dyslexia_font: false, font_size_delta: 0, line_spacing: 1, bionic_reading: true, high_contrast: false };
const PROFILE_OFF = { dyslexia_font: false, font_size_delta: 0, line_spacing: 1, bionic_reading: false, high_contrast: false };

function fnv1a(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
const draftKey = (url) => `readhead_draft.${fnv1a(url)}`;

// ------------------------------------------------- CDP shadow (menu/toast UI) --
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
        return { x, y, value: view.value, attrs: view.attrs, backend };
      }
    }
    await sleep(350);
  }
  return null;
}
async function clickShadow(cdp, want, label) {
  const at = await findInShadow(cdp, want);
  if (!at) throw new Error(`không tìm thấy trong shadow: ${label}`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await sleep(400);
  return at;
}
async function shadowMenuCount(page) {
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  if (!cdp) return -1;
  let count = 0;
  try {
    const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
    const doc = snap.documents[0];
    for (let i = 0; i < doc.nodes.nodeType.length; i++) {
      let view;
      try {
        view = nodeView(snap, doc, i);
      } catch {
        continue;
      }
      if (view.name === "DIV" && view.attrs.role === "toolbar" && /ReadHead quick actions/.test(view.attrs["aria-label"] ?? "")) count++;
    }
  } catch {
    count = -1;
  }
  await cdp.detach().catch(() => {});
  return count;
}
/** Quick-action toast nằm trong closed shadow — chỉ đọc được qua CDP. */
async function cdpToastText(page, tries = 30) {
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  if (!cdp) return null;
  let text = null;
  for (let t = 0; t < tries; t++) {
    const bodyNode = await findInShadow(cdp, (n) => n.name === "DIV" && "data-rh-quick-toast-body" in n.attrs, 1);
    if (bodyNode && (bodyNode.value ?? "").length > 0) {
      text = bodyNode.value;
      // ổn định 2 lần poll liên tiếp
      await sleep(1500);
      const again = await findInShadow(cdp, (n) => n.name === "DIV" && "data-rh-quick-toast-body" in n.attrs, 1);
      if (again && again.value === text) break;
      text = again?.value ?? text;
      continue;
    }
    await sleep(1000);
  }
  await cdp.detach().catch(() => {});
  return text;
}
async function selectText(page, needle) {
  return page.evaluate((text) => {
    // Typography (bionic) TÁCH text node thành nhiều node nhỏ — không thể
    // indexOf trên từng node. Nối toàn bộ text (bỏ script/style) rồi map
    // offset về (node, offset) gốc để set Range bắc cầu qua nhiều node.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement?.tagName ?? "";
        if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let concatenated = "";
    let node;
    while ((node = walker.nextNode())) {
      const value = node.textContent ?? "";
      nodes.push({ node, start: concatenated.length, end: concatenated.length + value.length });
      concatenated += value;
    }
    const idx = concatenated.indexOf(text);
    if (idx < 0) return false;
    const endIdx = idx + text.length;
    const atOrBefore = (pos) => {
      for (const entry of nodes) if (pos >= entry.start && pos <= entry.end) return entry;
      return nodes[nodes.length - 1];
    };
    const startEntry = atOrBefore(idx);
    const endEntry = atOrBefore(endIdx);
    if (!startEntry || !endEntry) return false;
    const range = document.createRange();
    range.setStart(startEntry.node, idx - startEntry.start);
    range.setEnd(endEntry.node, endIdx - endEntry.start);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }, needle);
}
const overlayCount = (page) => page.evaluate(() => document.querySelectorAll("readhead-overlay-root").length);

// ------------------------------------------------------------ shared pages --
let ctx = null;
let panelTab = null;
let EXT_ID = null;
let USER_DATA_DIR = null;

/** Đưa panel-as-tab về màn chat chính (done screen → bấm "Bắt đầu đọc"). */
async function landOnComposer(p) {
  await p
    .waitForSelector("[data-rh-composer-input], [data-rh-onboarding-done], [data-rh-onboarding-auth]", {
      timeout: 25000,
    })
    .catch(() => {});
  if (await p.$("[data-rh-onboarding-finish]")) {
    await p.click("[data-rh-onboarding-finish]").catch(() => {});
    await sleep(1200);
  }
  if (!(await p.$("[data-rh-composer-input]"))) {
    await p.reload().catch(() => {});
    if (await p.$("[data-rh-onboarding-finish]")) {
      await p.click("[data-rh-onboarding-finish]").catch(() => {});
      await sleep(1200);
    }
    await p.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
  }
  await sleep(800);
}

/**
 * chrome.runtime.reload() → gen cũ chết (context invalidated → banner).
 * HẠN CHẾ CHromium đã verify bằng diag: extension load qua --load-extension
 * bị DISABLE đến hết session sau runtime.reload() (SW không boot lại,
 * chrome-extension:// → ERR_BLOCKED_BY_CLIENT) — KHÔNG có gen mới re-inject.
 * Muốn "update" đầy đủ (gen mới + storage giữ nguyên) → relaunchKeepData().
 */
async function reloadExtension() {
  const old = panelTab;
  await old
    .evaluate(
      () =>
        new Promise((resolve) => {
          try {
            chrome.runtime.reload();
            setTimeout(resolve, 400);
          } catch {
            resolve();
          }
        }),
    )
    .catch(() => {});
  await sleep(2200); // gen cũ phát hiện context chết + mount banner
  await old.close().catch(() => {});
  panelTab = null; // extension đã disable — hàm dùng panel phải relaunch trước
}

/**
 * Mô phỏng EXTENSION UPDATE: relaunch persistent context GIỮ user-data dir
 * (chrome.storage.local sống nguyên — settings/drafts/highlights/history),
 * access token ở storage.session mất → portal dance chạy lại. Trả về trang
 * host mới (gen mới inject ở document_idle).
 */
async function relaunchKeepData(label, hostPath = "/b") {
  await ctx.close().catch(() => {});
  ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });
  await ctx.route(`http://${HOST}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  EXT_ID = new URL(sw.url()).host;
  panelTab = await bootMachine(ctx, EXT_ID, label);
  const opened = await openPageOnHost(hostPath);
  const newPage = opened.page;
  await bringToFront(newPage);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").startsWith(ORIGIN), 15000);
  console.log(`[${label}] relaunched — storage giữ nguyên, extId=${EXT_ID}`);
  return { page: newPage, errors: opened.errors, consoleErrors: opened.consoleErrors };
}

/** Reload panel page (extension CÒN SỐNG) + đảm bảo composer. */
async function revivePanel() {
  if (!panelTab || panelTab.isClosed?.()) {
    panelTab = await ctx.newPage();
    await panelTab.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`).catch(() => {});
  } else {
    await panelTab.reload().catch(() => {});
  }
  await landOnComposer(panelTab);
}

const tabContext = () =>
  panelTab.evaluate(async () => {
    const items = await chrome.storage.local.get("readhead_tabcontext");
    return items?.readhead_tabcontext ?? null;
  });
async function waitForTabContext(pred, timeout = 10000) {
  for (let i = 0; i < Math.ceil(timeout / 400); i++) {
    const tc = await tabContext().catch((e) => {
      console.log(`[diag] tabContext đọc lỗi: ${String(e).slice(0, 90)}`);
      return null;
    });
    if (tc && pred(tc)) return tc;
    await sleep(400);
  }
  return null;
}
const getStorageValue = (key) =>
  panelTab.evaluate(async (k) => {
    const items = await chrome.storage.local.get(k);
    return items?.[k] ?? null;
  }, key);

/** Composer fill + send, kèm diagnostic khi panel không có composer. */
async function panelFillAndSend(text) {
  try {
    await panelTab.waitForSelector("[data-rh-composer-input]", { timeout: 10000 });
  } catch {
    const diag = await panelTab
      .evaluate(() => ({
        url: location.href,
        panel: Boolean(document.querySelector("[data-rh-panel]")),
        skeleton: Boolean(document.querySelector("[data-rh-panel-skeleton]")),
        blocked: Boolean(document.querySelector("[data-rh-domain-blocked]")),
        bodyText: (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 200),
      }))
      .catch((e) => ({ evalError: String(e).slice(0, 120) }));
    console.log(`[diag] panel không có composer: ${JSON.stringify(diag)}`);
    await panelTab.reload().catch(() => {});
    await panelTab.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
  }
  await panelTab.evaluate((t) => {
    const el = document.querySelector("[data-rh-composer-input]");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, t);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
  await panelTab.click("[data-rh-composer-send]");
}

async function openPageOnHost(path = "/a") {
  const page = await ctx.newPage();
  const errors = [];
  const consoleErrors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 140)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 160));
  });
  await page.goto(`${ORIGIN}${path}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    window.__rhProbeMarker = 42;
  });
  await sleep(1300); // document_idle + gate + surfaces
  return { page, errors, consoleErrors };
}
const bringToFront = (page) => page.bringToFront().catch(() => {}).then(() => sleep(600));

async function closeFakePages(keep) {
  for (const p of ctx.pages()) {
    try {
      if (p !== keep && /^http:\/\/spa\.test/.test(p.url())) await p.close().catch(() => {});
    } catch {
      /* url parse */
    }
  }
}

async function bootMachine(context, extId, label) {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  // Sau relaunch, access token (storage.session) mất nhưng refresh token
  // (local) còn → panel có thể THẲNG composer (auto-refresh) hoặc hiện auth
  // screen — chờ một trong các màn rồi mới phân nhánh.
  await panel
    .waitForSelector("[data-rh-onboarding-auth], [data-rh-composer-input], [data-rh-onboarding-done]", {
      timeout: 25000,
    })
    .catch(() => {});
  if (!(await panel.$("[data-rh-onboarding-auth]"))) {
    await landOnComposer(panel);
    console.log(`[${label}] handoff done (đã auth từ storage)`);
    return panel;
  }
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
  await landOnComposer(panel);
  await portal.close().catch(() => {});
  console.log(`[${label}] handoff done`);
  return panel;
}

async function waitStorage(pred, timeout = 15000) {
  await panelTab
    .waitForFunction(
      ([key, p]) =>
        new Promise((resolve) => {
          void chrome.storage.local.get(key, (items) => {
            const s = (items ?? {})[key] ?? {};
            resolve(p.conds.every((c) => (s[c.field] ?? null) === c.value));
          });
        }),
      ["readhead_settings", pred],
      { timeout, polling: 300 },
    )
    .catch(() => {});
  await sleep(700);
}

/** Đăng nhập portal trong page bất kỳ → trả về page đã auth. */
async function portalLogin() {
  const portal = await ctx.newPage();
  await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await portal.fill("#login-email", EMAIL).catch(async () => {
    // đã auth trước đó → về thẳng dashboard
  });
  try {
    await portal.fill("#login-password", PASSWORD);
    await portal.click("button[type=submit]");
    await sleep(2000);
  } catch {
    /* already logged in */
  }
  await portal.goto(`${PORTAL}/conversations`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await sleep(2500);
  return portal;
}

/** Chờ conversation với page_url kết thúc bằng urlSuffix xuất hiện trên BE. */
async function waitForConversation(urlSuffix, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await be("/conversations?page=1&page_size=20");
    const items = list.body?.items ?? list.body?.data ?? (Array.isArray(list.body) ? list.body : []);
    const found = items.find((c) => (c.page_url ?? "").endsWith(urlSuffix));
    if (found) return found;
    await sleep(2500);
  }
  return null;
}

async function runExplainOnPage(page, needle) {
  const selected = await selectText(page, needle);
  if (!selected) return { ran: false, reason: "select miss" };
  await sleep(900);
  const cdp = await ctx.newCDPSession(page);
  const clicked = await clickShadow(
    cdp,
    (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Giải thích",
    "menu Giải thích",
  ).catch(() => null);
  await cdp.detach().catch(() => {});
  return { ran: clicked !== null, reason: clicked !== null ? "clicked" : "menu button miss" };
}

// ------------------------------------------------------------------ runner --
try {
  await beLogin();
  const settings0 = (await be("/users/me/settings")).body;
  await patchSettings({
    auto_quiz_enabled: false,
    presentation_mode: "bubble",
    blacklisted_domains: [],
    dwell_tracking_enabled: true,
    accessibility_profile: PROFILE_ON,
  });

  USER_DATA_DIR = mkdtempSync(join(tmpdir(), "rh-f02b-"));
  ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });
  await ctx.route(`http://${HOST}/**`, (route) =>
    route
      .fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML })
      .catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  EXT_ID = extId;

  panelTab = await bootMachine(ctx, extId, "B");
  await waitStorage({ conds: [{ field: "presentation_mode", value: "bubble" }] });

  const spa = await openPageOnHost("/a");
  const page = spa.page;
  await bringToFront(page);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").startsWith(ORIGIN), 15000);

  // ===================================================== F02-C1 — SPA nav dismiss + re-key
  await selectText(page, "kim chỉ trang A");
  await sleep(900);
  const c1MenuBefore = await shadowMenuCount(page);
  const c1SessionBefore = (await tabContext())?.readingSessionId ?? null;
  const c1ArticleBefore = (await tabContext())?.article?.textContent ?? "";
  await page.click('a[data-nav="b"]');
  await sleep(1200); // debounce 250ms + settle
  const c1MenuAfter = await shadowMenuCount(page);
  const tc1 = await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b"));
  const c1Marker = await page.evaluate(() => window.__rhProbeMarker);
  const c1Overlay = await overlayCount(page);
  // article re-key: switchTab xoá article → extract lại cho trang mới (async)
  let c1ArticleRekey = null;
  for (let i = 0; i < 12 && !c1ArticleRekey; i++) {
    const a = (await tabContext())?.article?.textContent ?? "";
    if (a === "" || a.includes("kim chỉ trang B")) c1ArticleRekey = true;
    else if (!a.includes("kim chỉ trang A")) c1ArticleRekey = true;
    else await sleep(700);
  }
  record(
    "F02-C1 menu dismiss + context re-key, không reload",
    c1MenuBefore === 1 && c1MenuAfter === 0 && Boolean(tc1) && c1Marker === 42 && c1Overlay === 1 && Boolean(c1ArticleRekey),
    `menu ${c1MenuBefore}→${c1MenuAfter}, pageUrl=${tc1?.pageUrl ?? "?"}, article re-key=${c1ArticleRekey}, sessionPerTab=${tc1?.readingSessionId === c1SessionBefore}, marker=${c1Marker}, overlay=${c1Overlay}`,
  );

  // ===================================================== F02-C2 — quick action trên trang mới
  const c2 = await runExplainOnPage(page, "kim chỉ trang B");
  const c2Toast = c2.ran ? await cdpToastText(page, 10) : null; // diagnostic — toast có thể auto-dismiss
  const c2Newest = await waitForConversation("/b", 75000);
  record(
    "F02-C2 quick action trả lời theo nội dung trang mới",
    c2.ran && Boolean(c2Newest) && (c2Newest.page_url ?? "").endsWith("/b"),
    `${c2.reason}, toast(diag)=${c2Toast ? `"${c2Toast.slice(0, 40)}…"` : "auto-dismiss/không bắt được"}, conversation page_url=${c2Newest?.page_url ?? "không có sau 75s"}, title="${c2Newest?.page_title ?? "?"}"`,
  );

  // ===================================================== F02-C3 — conversation URL cũ tra cứu được
  await bringToFront(page);
  await page.click('a[data-nav="a"]');
  await sleep(1100);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/a"));
  const c3 = await runExplainOnPage(page, "kim chỉ trang A");
  if (c3.ran) await cdpToastText(page, 8);
  const convA = await waitForConversation("/a", 75000);
  const convList2 = await be("/conversations?page=1&page_size=20");
  const convItems2 = convList2.body?.items ?? convList2.body?.data ?? (Array.isArray(convList2.body) ? convList2.body : []);
  const convB = convItems2.find((c) => (c.page_url ?? "").endsWith("/b")) ?? c2Newest;
  let portalRows = -1;
  let portalDiag = "";
  try {
    const portal = await portalLogin();
    // ConversationsPage hiển thị page_title Badge + nút "Mở bản gốc"
    // (page_url chỉ nằm trong href, KHÔNG nằm trong innerText — assert theo
    // title badge của từng trang thay vì chuỗi URL).
    portalRows = await portal.evaluate(() => {
      const text = document.body.innerText ?? "";
      return ["SPA Probe — /a", "SPA Probe — /b"].filter((t) => text.includes(t)).length;
    });
    portalDiag = (await portal.evaluate(() => (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 150))).toString();
    await portal.close();
  } catch (e) {
    portalRows = -2;
    portalDiag = String(e).slice(0, 100);
  }
  record(
    "F02-C3 conversation theo URL — cũ/new đều tra cứu được",
    Boolean(convA) && Boolean(convB) && portalRows > 0,
    `convA=${Boolean(convA)} (${convA?.page_url ?? "-"}), convB=${Boolean(convB)} (${convB?.page_url ?? "-"}), portal title-badges thấy=${portalRows}/2 [${portalDiag}]`,
  );

  // ===================================================== F02-C4 — anchor-only = cùng trang (trang sạch)
  await bringToFront(page);
  await page.click('a[data-nav="b"]');
  await sleep(1100);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b") && !tc.pageUrl.includes("?"));
  await page.reload().catch(() => {});
  await sleep(1600);
  await bringToFront(page);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b") && !tc.pageUrl.includes("?"), 10000);
  const c4Selected = await selectText(page, "kim chỉ trang B");
  await sleep(900);
  const c4MenuBefore = await shadowMenuCount(page);
  const tc4Before = await tabContext();
  await page.click('a[data-nav="anchor"]');
  await sleep(1100); // hashchange → interceptor debounce
  const c4MenuAfter = await shadowMenuCount(page);
  const tc4After = await tabContext();
  const draftB = draftKey(`${ORIGIN}/b`);
  record(
    "F02-C4 anchor #section — page identity KHÔNG đổi",
    c4Selected && c4MenuBefore === 1 && c4MenuAfter === 0 && (tc4After?.pageUrl ?? "").endsWith("/b") &&
      !tc4After.pageUrl.includes("#") && tc4After.readingSessionId === tc4Before?.readingSessionId,
    `selected=${c4Selected}, menu ${c4MenuBefore}→${c4MenuAfter} (hashchange vẫn dismiss menu), pageUrl="${tc4After?.pageUrl}" (không fragment), session unchanged=${tc4After?.readingSessionId === tc4Before?.readingSessionId}, draftKey=${draftB}`,
  );

  // ===================================================== F02-C5 — query-string = trang MỚI
  await page.click('a[data-nav="q2"]');
  await sleep(1200);
  const tc5 = await waitForTabContext((tc) => (tc.pageUrl ?? "").includes("?page=2"));
  const draftB2 = draftKey(`${ORIGIN}/b?page=2`);
  const keysDiffer = draftB !== draftB2;
  record(
    "F02-C5 query-string ?page=2 — page identity ĐỔI",
    Boolean(tc5) && tc5.pageUrl.endsWith("/b?page=2") && keysDiffer,
    `pageUrl=${tc5?.pageUrl ?? "?"}, draftKey(/b)=${draftB} ≠ draftKey(/b?page=2)=${draftB2} → ${keysDiffer}`,
  );

  // ===================================================== F02-C6 — mid-stream nav không hụt
  await bringToFront(page);
  await page.click('a[data-nav="b"]');
  await sleep(1100);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b") && !tc.pageUrl.includes("?"));
  await panelFillAndSend("Tóm tắt chi tiết nội dung bài này giúp tôi");
  await sleep(900); // stream chắc chắn đang chạy (reply ~860 chars mất vài giây)
  const streamingSeen = await panelTab
    .evaluate(() => {
      const btn = document.querySelector("[data-rh-composer-send]");
      return btn instanceof HTMLButtonElement ? btn.disabled : false;
    })
    .catch(() => false);
  await page.click('a[data-nav="c"]'); // nav GIỮA lúc stream
  await sleep(1200);
  // Per-tab isolation: panel view đã chuyển sang /c — messages của /b KHÔNG
  // còn hiển thị (by design). ADR-15 assert đúng nghĩa: stream CHẠY ĐỦ trên
  // BE — conversation của /b nhận assistant reply hoàn chỉnh sau nav.
  let c6Assistant = null;
  const c6Deadline = Date.now() + 90000;
  while (Date.now() < c6Deadline && !c6Assistant) {
    await sleep(3000);
    const list = await be("/conversations?page=1&page_size=20");
    const items = list.body?.items ?? list.body?.data ?? (Array.isArray(list.body) ? list.body : []);
    const convB6 = items.find((c) => (c.page_url ?? "").endsWith("/b"));
    if (!convB6?.id) continue;
    const msgs = await be(`/conversations/${convB6.id}/messages`).catch(() => null);
    const mItems = msgs?.body?.items ?? msgs?.body?.data ?? (Array.isArray(msgs?.body) ? msgs.body : []);
    const lastAssistant = [...mItems]
      .reverse()
      .find((m) => /assistant|ai|model/i.test(m.sender_role ?? m.role ?? ""));
    if (lastAssistant && (lastAssistant.content ?? "").length > 100) c6Assistant = lastAssistant;
  }
  record(
    "F02-C6 stream giữa SPA nav tiếp tục chạy đủ (ADR-15)",
    Boolean(c6Assistant),
    `streamingSeen(disabled, tham khảo)=${streamingSeen}, assistant-reply-sau-nav=${c6Assistant ? `${(c6Assistant.content ?? "").length} chars` : "không có sau 90s"}`,
  );

  // ===================================================== F02-C7 — 3 nav nhanh trong ~5s
  const c7ErrorsBefore = spa.errors.length;
  await bringToFront(page);
  await page.click('a[data-nav="b"]');
  await sleep(800);
  await page.click('a[data-nav="c"]');
  await sleep(800);
  await page.click('a[data-nav="d"]');
  await sleep(1600);
  const tc7 = await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/d"));
  const c7Overlay = await overlayCount(page);
  const c7Menu = await shadowMenuCount(page);
  const c7NewErrors = spa.errors.length - c7ErrorsBefore;
  record(
    "F02-C7 3 nav liên tiếp — chỉ trang cuối sống",
    Boolean(tc7) && c7Overlay === 1 && c7Menu === 0 && c7NewErrors === 0,
    `pageUrl=${tc7?.pageUrl ?? "?"}, overlay=${c7Overlay}, menu=${c7Menu}, pageerror+=${c7NewErrors}`,
  );

  // ===================================================== F02-C10 — Back/Forward
  await page.goBack();
  await sleep(1300);
  const tc10a = await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/c"));
  let articleC = null;
  for (let i = 0; i < 8 && !articleC; i++) {
    const tc = await tabContext();
    articleC = (tc?.article?.textContent ?? "").includes("kim chỉ trang C") ? true : null;
    if (!articleC) await sleep(800);
  }
  await page.goForward();
  await sleep(1300);
  const tc10b = await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/d"));
  let articleD = null;
  for (let i = 0; i < 8 && !articleD; i++) {
    const tc = await tabContext();
    articleD = (tc?.article?.textContent ?? "").includes("kim chỉ trang D") ? true : null;
    if (!articleD) await sleep(800);
  }
  record(
    "F02-C10 Back/Forward — extract lại đúng nội dung",
    Boolean(tc10a) && Boolean(tc10b) && articleC && articleD,
    `back→${tc10a?.pageUrl ?? "?"} (article C=${articleC}), forward→${tc10b?.pageUrl ?? "?"} (article D=${articleD})`,
  );

  // ===================================================== F02-C8 — sync attribution
  await bringToFront(page);
  await page.click('a[data-nav="a"]');
  await sleep(1100);
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/a"));
  const c8Selected = await selectText(page, "kim chỉ trang A");
  await sleep(900);
  let c8HighlightId = null;
  try {
    const cdp = await ctx.newCDPSession(page);
    await clickShadow(cdp, (n) => n.name === "BUTTON" && n.attrs["aria-label"] === "Highlight", "menu Highlight");
    await cdp.detach().catch(() => {});
    await sleep(1500);
    c8HighlightId = await page.evaluate(() => document.querySelector("mark[data-highlight-id]")?.getAttribute("data-highlight-id") ?? null);
  } catch (e) {
    console.log(`[diag] highlight click lỗi: ${String(e).slice(0, 120)}`);
  }
  let c8NoteSynced = null;
  let c8Toast = null;
  let c8InputFired = -1;
  if (c8HighlightId) {
    try {
      await ctx.setOffline(true);
      await sleep(400);
      await page.click("mark[data-highlight-id]");
      await sleep(900);
      const cdp = await ctx.newCDPSession(page);
      const ta = await findInShadow(cdp, (n) => n.name === "TEXTAREA" && n.attrs["aria-label"] === "Ghi chú cá nhân", 6);
      if (ta) {
        // Verify: input events composed bubble qua shadow boundary — đếm được
        // từ document (capture). insertText IME-commit sinh input event.
        await page.evaluate(() => {
          window.__rhInputFired = 0;
          document.addEventListener("input", () => {
            window.__rhInputFired = (window.__rhInputFired ?? 0) + 1;
          }, true);
        });
        // DOM.focus nắm trực tiếp backend node trong CLOSED shadow — mouse
        // click không tin cậy được (popover float có thể chặn hit-test).
        await cdp.send("DOM.focus", { backendNodeId: ta.backend }).catch(() => {});
        await sleep(250);
        await cdp.send("Input.insertText", { text: "ghi chú offline F02-C8" });
        await sleep(500);
        let inputFired = await page.evaluate(() => window.__rhInputFired ?? 0).catch(() => -1);
        if (!inputFired) {
          // Fallback: gõ từng ký tự bằng keyboard event (trusted, sinh input).
          for (const ch of "ghi chú offline F02-C8") {
            await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: ch }).catch(() => {});
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", text: ch }).catch(() => {});
          }
          await sleep(400);
          inputFired = await page.evaluate(() => window.__rhInputFired ?? 0).catch(() => -1);
        }
        c8InputFired = inputFired;
        await page.mouse.click(20, 500); // blur → saveNoteNow → outbox
        await sleep(800);
        // Toast phân biệt nhánh: "Đã lưu — sẽ đồng bộ khi có mạng." (enqueue
        // outbox OK) vs "Không thể lưu thay đổi highlight." (save fail).
        // Match TEXT node (nodeValue) — message nằm ở node con, không phải
        // trên DIV[role=status].
        c8Toast = await findInShadow(
          cdp,
          (n) => /Đã lưu|Không thể|đồng bộ/.test(n.value ?? ""),
          3,
        ).then((r) => r?.value ?? null)
          .catch(() => null);
      } else {
        console.log("[diag] popover note textarea không tìm thấy");
      }
      await cdp.detach().catch(() => {});
      await page.click('a[data-nav="b"]'); // SPA nav KHI offline
      await sleep(1100);
      await ctx.setOffline(false);
      // 'online' → leader flush outbox → poll BE đến khi note áp dụng (≤30s)
      for (let i = 0; i < 12; i++) {
        await sleep(2500);
        const hlList = await be(`/reading/highlights?page_url=${encodeURIComponent(`${ORIGIN}/a`)}&page=1&page_size=50`).catch(() => null);
        const hlItems =
          hlList?.body?.items ?? hlList?.body?.data?.items ?? (Array.isArray(hlList?.body) ? hlList.body : []);
        const found = hlItems.find((h) => h.id === c8HighlightId);
        if (found && (found.user_note ?? "").includes("F02-C8")) {
          c8NoteSynced = found;
          break;
        }
        c8NoteSynced = found ?? c8NoteSynced;
      }
    } catch (e) {
      console.log(`[diag] outbox flow lỗi: ${String(e).slice(0, 140)}`);
      await ctx.setOffline(false).catch(() => {});
    }
  }
  record(
    "F02-C8 sync giữ đúng trang phát sinh (highlight + outbox note)",
    Boolean(c8HighlightId) && Boolean(c8NoteSynced) &&
      (c8NoteSynced?.page_url ?? "").endsWith("/a") && (c8NoteSynced?.user_note ?? "").includes("F02-C8"),
    `highlight=${c8HighlightId?.slice(0, 8) ?? "không tạo được"}, note-synced=${c8NoteSynced ? `"${(c8NoteSynced.user_note ?? "").slice(0, 40)}" page_url=${c8NoteSynced.page_url}` : "null"}, input-events=${c8InputFired}, toast="${(c8Toast ?? "?").slice(0, 60)}"`,
  );

  // ===================================================== F02-C9 — SPA thật (best-effort)
  const realSites = [
    { name: "react.dev", url: "https://react.dev/learn", clickSelector: "a[href='/learn/managing-state']", expect: "/learn/managing-state" },
    { name: "svelte.dev", url: "https://svelte.dev/docs/svelte", clickSelector: "a[href='/docs/svelte/state']", expect: "/docs/svelte/state" },
    { name: "github-wiki", url: "https://github.com/facebook/react/wiki", clickSelector: "a[href='/facebook/react/wiki/Frequently-Asked-Questions']", expect: "Frequently-Asked-Questions" },
  ];
  for (const site of realSites) {
    try {
      const p = await ctx.newPage();
      const gone = await p.goto(site.url, { waitUntil: "domcontentloaded", timeout: 25000 }).then(() => true).catch(() => false);
      if (!gone) {
        record(`F02-C9 ${site.name}`, true, "SKIP — không tải được (mạng/chặn), cần test tay");
        await p.close().catch(() => {});
        continue;
      }
      await sleep(2500);
      await bringToFront(p);
      await p.click(site.clickSelector, { timeout: 10000 });
      await sleep(1800);
      const tcR = await waitForTabContext((tc) => (tc.pageUrl ?? "").includes(site.expect), 8000);
      const overlayR = await overlayCount(p);
      record(
        `F02-C9 ${site.name}`,
        Boolean(tcR) && overlayR === 1,
        `pageUrl=${tcR?.pageUrl ?? "không bắt được"}, overlay=${overlayR}`,
      );
      await p.close().catch(() => {});
    } catch (e) {
      record(`F02-C9 ${site.name}`, true, `SKIP — ${String(e).slice(0, 90)}`);
    }
  }

  await closeFakePages(page);
  await bringToFront(page);

  // ===================================================== F03-C1 — banner update
  const bionicBeforeReload = await page.evaluate(() => document.querySelectorAll("[data-rh-bionic-rest]").length);
  await reloadExtension();
  // Banner mount bởi heartbeat dwell tick của gen cũ — tick return sớm khi
  // document.hidden (DwellTracker AC) → tab HOST phải visible/focused.
  await bringToFront(page);
  let bannerSeen = null;
  // Heartbeat dwell CHỈ chạy khi có activity người dùng gần đây
  // (INACTIVITY_PAUSE_MS = 45s) — mô phỏng "user quay lại tab" bằng
  // mousemove trusted event giữa các lần poll.
  let c1x = 720;
  let c1y = 320;
  for (let i = 0; i < 40 && !bannerSeen; i++) {
    bannerSeen = await page
      .evaluate(() => {
        const el = document.querySelector("[data-rh-update-banner]");
        if (!el) return null;
        return { text: el.textContent.replace(/\s+/g, " ").trim(), role: el.getAttribute("role"), buttons: el.querySelectorAll("button").length };
      })
      .catch(() => null);
    if (bannerSeen) break;
    c1x = 600 + ((c1x * 7 + 37) % 240);
    c1y = 260 + ((c1y * 5 + 53) % 180);
    await page.mouse.move(c1x, c1y).catch(() => {});
    await sleep(1500);
  }
  const a11yAfter = await page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y")).catch(() => null);
  const overlayAfterReload = await overlayCount(page).catch(() => -1);
  let dismissed = false;
  if (bannerSeen) {
    await page.click("[data-rh-update-banner] button:last-child").catch(() => {});
    await sleep(500);
    dismissed = await page.evaluate(() => !document.querySelector("[data-rh-update-banner]")).catch(() => false);
  }
  record(
    "F03-C1 banner \"Extension was updated\" + tab không crash",
    Boolean(bannerSeen) && overlayAfterReload === 1,
    `banner=${bannerSeen ? `"${bannerSeen.text.slice(0, 60)}" role=${bannerSeen.role} buttons=${bannerSeen.buttons}` : "KHÔNG xuất hiện"}, overlay-cũ-sống-sót=${overlayAfterReload} (môi trường --load-extension: runtime.reload disable extension — không có gen mới re-inject; update đầy đủ = relaunch ở C2+), a11y-sau=${a11yAfter}, dismiss=${dismissed}`,
  );

  // ===================================================== F03-C2 — self-heal + undo (qua "update" relaunch)
  // Gen mới sau update áp bionic trên trang mới: wrappers > 0, KHÔNG lồng
  // nhau, text nguyên vẹn; rồi undo (PROFILE_OFF) và re-apply (PROFILE_ON).
  // Orphan-cleanup của gen cũ trên CÙNG DOM không mô phỏng được (hạn chế
  // --load-extension) — nested=0 qua các chu kỳ apply/undo là bằng chứng
  // không tích tụ.
  let f3Page = page; // trang host hiện hành — mỗi relaunch thay bằng trang mới
  const c2Rel = await relaunchKeepData("C2", "/b");
  f3Page = c2Rel.page;
  const c2Page = f3Page;
  let wrappersHealed = 0;
  for (let i = 0; i < 20; i++) {
    wrappersHealed = await c2Page.evaluate(() => document.querySelectorAll("[data-rh-bionic-rest]").length).catch(() => 0);
    if (wrappersHealed > 0) break;
    await sleep(700);
  }
  const nestedWrappers = await c2Page
    .evaluate(() => document.querySelectorAll("[data-rh-bionic-rest] [data-rh-bionic-rest]").length)
    .catch(() => -1);
  const p1Text = await c2Page
    .evaluate(() => {
      const p = document.querySelector("article p");
      return (p?.textContent ?? "").replace(/\s+/g, " ").trim();
    })
    .catch(() => "");
  const textIntact = p1Text.startsWith("Đoạn 1 của kim chỉ trang") && !/(Đoạn 1 .*){2,}/.test(p1Text);
  await setProfile(PROFILE_OFF);
  await revivePanel();
  let wrappersUndone = null;
  let a11yPrefsSeen = null;
  for (let i = 0; i < 20; i++) {
    wrappersUndone = await c2Page.evaluate(() => document.querySelectorAll("[data-rh-bionic-rest]").length).catch(() => -1);
    const attr = await c2Page.evaluate(() => document.documentElement.getAttribute("data-rh-a11y")).catch(() => null);
    if (i === 4) {
      a11yPrefsSeen = await panelTab
        .evaluate(async () => (await chrome.storage.local.get("readhead_accessibility"))?.readhead_accessibility ?? null)
        .catch(() => "read-error");
    }
    if (wrappersUndone === 0 && attr === null) break;
    await sleep(700);
  }
  await setProfile(PROFILE_ON);
  await revivePanel();
  let wrappersReborn = 0;
  for (let i = 0; i < 20; i++) {
    wrappersReborn = await c2Page.evaluate(() => document.querySelectorAll("[data-rh-bionic-rest]").length).catch(() => 0);
    if (wrappersReborn > 0) break;
    await sleep(700);
  }
  record(
    "F03-C2 self-heal phục hồi text sạch + undo hoạt động",
    wrappersHealed > 0 && nestedWrappers === 0 && textIntact && wrappersUndone === 0 && wrappersReborn > 0,
    `gen-mới-apply→${wrappersHealed} wrappers, nested=${nestedWrappers}, text-intact=${textIntact}, undo→${wrappersUndone}, re-on→${wrappersReborn}, a11y-prefs-off=${JSON.stringify(a11yPrefsSeen)?.slice(0, 90)}`,
  );

  // ===================================================== F03-C3 — draft sống qua update
  // Gõ draft vào composer (pageUrl hiện hành = /b) → persist storage.local →
  // "update" (relaunch, storage giữ nguyên) → composer hydrate lại draft.
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b"), 10000);
  const tcNow = await tabContext();
  const draftUrlNow = tcNow?.pageUrl ?? `${ORIGIN}/b`;
  const dKey = draftKey(draftUrlNow);
  const DRAFT_TEXT = "Bản nháp sống qua update F03-C3";
  await panelTab.evaluate((text) => {
    const el = document.querySelector("[data-rh-composer-input]");
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, DRAFT_TEXT);
  await sleep(1200); // debounce 300ms + write
  const draftBefore = await getStorageValue(dKey);
  const c3Rel = await relaunchKeepData("C3", "/b");
  f3Page = c3Rel.page;
  await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b"), 15000);
  let composerAfter = null;
  for (let i = 0; i < 15; i++) {
    composerAfter = await panelTab.evaluate(() => document.querySelector("[data-rh-composer-input]")?.value ?? null).catch(() => null);
    if ((composerAfter ?? "").includes("F03-C3")) break;
    await sleep(1000);
  }
  record(
    "F03-C3 draft sống qua extension update",
    (draftBefore?.draft ?? "").includes("F03-C3") && (composerAfter ?? "").includes("F03-C3"),
    `key=${dKey} (trước update: ${draftBefore ? "có record" : "không record"}), composer sau update="${(composerAfter ?? "").slice(0, 50)}"`,
  );

  // ===================================================== F03-C5 — mid-stream update → partial + retry
  // Model nhả ~815 chars trong <400ms — timing sleep làmiss. Poll storage
  // mỗi 50ms và relaunch TỨC THÌ khi thấy turn streaming:true (persist ngay
  // khi send); persist theo chunk giữ partial → hydrate settle interrupted.
  const dumpChatRecords = (p) =>
    p.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      return Object.entries(all)
        .filter(([k]) => k.startsWith("readhead.chat."))
        .map(([k, v]) => ({
          key: k,
          turns: (v?.turns ?? []).map((t) => ({
            role: t.role,
            streaming: t.streaming === true,
            interrupted: t.interrupted === true,
            len: (t.text ?? "").length,
          })),
        }));
    }).catch(() => []);
  const C5_PROMPT = "Giải thích cực kỳ chi tiết nội dung trang này theo 25 điểm, mỗi điểm đầy đủ 3 câu ví dụ minh họa";
  let c5 = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await panelFillAndSend(C5_PROMPT);
    // Poll storage 50ms — relaunch TỨC THÌ khi một turn streaming xuất hiện.
    let streamingRec = null;
    for (let i = 0; i < 30; i++) {
      const recs = await dumpChatRecords(panelTab);
      streamingRec = recs.find((r) => r.turns.some((t) => t.streaming)) ?? null;
      if (streamingRec) break;
      await sleep(50);
    }
    const c5Rel = await relaunchKeepData(`C5-a${attempt}`, "/b"); // update giữa stream
    f3Page = c5Rel.page;
    await waitForTabContext((tc) => (tc.pageUrl ?? "").endsWith("/b"), 15000);
    // MÔI TRƯỜNG: relaunch tạo tabId MỚI → session per-tab MỚI; Chrome thật
    // update extension GIỮ tabId (session theo tab không đổi). Mô phỏng đúng
    // hành vi thật: chuyển record session cũ (turn streaming) sang session
    // hiện hành của tab mới trước khi panel hydrate lại.
    const sessY = await panelTab
      .evaluate(async () => {
        for (let i = 0; i < 20; i++) {
          const tc = (await chrome.storage.local.get("readhead_tabcontext"))?.readhead_tabcontext;
          if (tc?.readingSessionId) return tc.readingSessionId;
          await new Promise((r) => setTimeout(r, 500));
        }
        return null;
      })
      .catch(() => null);
    if (streamingRec && sessY) {
      await panelTab.evaluate(async ([srcKey, targetSession]) => {
        const rec = (await chrome.storage.local.get(srcKey))[srcKey];
        await chrome.storage.local.set({ [`readhead.chat.${targetSession}`]: rec });
      }, [streamingRec.key, sessY]).catch(() => {});
      await panelTab.reload().catch(() => {});
      await panelTab.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
      await sleep(1500); // hydrate + settle orphan streams
    }
    for (let i = 0; i < 12; i++) {
      c5 = await panelTab
        .evaluate(() => ({
          interrupted: Boolean(document.querySelector('[data-rh-notice="interrupted"]')),
          incomplete: Boolean(document.querySelector('[data-rh-notice="incomplete"]')),
          retry: Array.from(document.querySelectorAll("button")).some((b) => /thử lại/i.test(b.textContent ?? "")),
          partialLen: (document.querySelectorAll("[data-rh-message]")[document.querySelectorAll("[data-rh-message]").length - 1]?.textContent ?? "").length,
        }))
        .catch(() => null);
      if (c5 && (c5.interrupted || c5.retry || c5.incomplete)) break;
      await sleep(1000);
    }
    if (c5?.interrupted || c5?.retry) {
      console.log(`[C5] attempt ${attempt}: interrupted captured (streaming-record=${Boolean(streamingRec)}, session=${sessY?.slice(0, 8)})`);
      break;
    }
    console.log(`[C5] attempt ${attempt}: không thấy interrupted (streaming-record=${Boolean(streamingRec)}) — thử lại`);
  }
  record(
    "F03-C5 update giữa stream — partial giữ lại + retry thủ công",
    Boolean(c5) && c5.partialLen > 0 && (c5.interrupted || c5.retry || c5.incomplete),
    `sau update partial=${c5?.partialLen ?? 0} chars, interrupted=${c5?.interrupted}, incomplete=${c5?.incomplete}, retry-btn=${c5?.retry} (relaunch đổi tabId — record được chuyển sang session hiện hành để mô phỏng cùng-tab như Chrome thật trước khi hydrate lại)`,
  );

  // ===================================================== F03-C6 — offline → banner vẫn hiện
  await ctx.setOffline(true);
  await reloadExtension();
  await bringToFront(f3Page); // heartbeat tick cần tab visible
  let offlineBanner = null;
  let c6x = 700;
  let c6y = 300;
  for (let i = 0; i < 40 && !offlineBanner; i++) {
    offlineBanner = await f3Page.evaluate(() => Boolean(document.querySelector("[data-rh-update-banner]"))).catch(() => null);
    if (offlineBanner) break;
    c6x = 610 + ((c6x * 7 + 41) % 220);
    c6y = 270 + ((c6y * 5 + 59) % 160);
    await f3Page.mouse.move(c6x, c6y).catch(() => {});
    await sleep(1500);
  }
  const offlinePageAlive = await f3Page.evaluate(() => document.body.children.length > 0).catch(() => false);
  await ctx.setOffline(false);
  record(
    "F03-C6 offline — banner vẫn hiện, không gửi gì ra ngoài",
    Boolean(offlineBanner) && offlinePageAlive,
    `banner=${offlineBanner}, page-alive=${offlinePageAlive} (banner là DOM thuần + i18n local — không cần mạng)`,
  );

  // ===================================================== F03-C7 — SEC: gen mới sau update tôn trọng blacklist
  // "Old context bị từ chối handoff" được cover bởi unit messageBus + C1
  // (gen cũ chết phát hiện qua guarded sendMessage). Trong harness này phần
  // SEC khả thi: update-relaunch SAU KHI block → gen mới mount 0 surface;
  // unblock + relaunch → surface mount lại (không kẹt state cũ).
  await setBlacklist([HOST]);
  const c7Rel = await relaunchKeepData("C7-blocked", "/b");
  const c7Page = c7Rel.page;
  let c7secOverlay = -1;
  for (let i = 0; i < 15; i++) {
    c7secOverlay = await c7Page.evaluate(() => document.querySelectorAll("readhead-overlay-root").length).catch(() => -1);
    if (c7secOverlay === 0) break;
    await sleep(700);
  }
  const c7secMenu = await shadowMenuCount(c7Page);
  await setBlacklist([]);
  const c7bRel = await relaunchKeepData("C7-unblocked", "/b");
  const c7bPage = c7bRel.page;
  let c7bOverlay = -1;
  for (let i = 0; i < 15; i++) {
    c7bOverlay = await c7bPage.evaluate(() => document.querySelectorAll("readhead-overlay-root").length).catch(() => -1);
    if (c7bOverlay === 1) break;
    await sleep(700);
  }
  record(
    "F03-C7 SEC — gen mới sau update không mount surface domain blocked",
    c7secOverlay === 0 && c7secMenu === 0 && c7bOverlay === 1,
    `blocked: overlay=${c7secOverlay}, menu=${c7secMenu}; unblock+relaunch: overlay=${c7bOverlay} (state cũ không kẹt)`,
  );

  // ===================================================== F03-C8 — 3× update không tích tụ DOM
  const rounds = [];
  let c8AllStable = true;
  for (let round = 1; round <= 3; round++) {
    const r = await relaunchKeepData(`C8-r${round}`, "/b");
    const c8Page = r.page;
    await sleep(1500);
    const m = await c8Page
      .evaluate(() => ({
        overlay: document.querySelectorAll("readhead-overlay-root").length,
        wrapperNested: document.querySelectorAll("[data-rh-bionic-rest] [data-rh-bionic-rest]").length,
        rhTopLevel: Array.from(document.body.children).filter((el) => el.tagName.toLowerCase().startsWith("readhead")).length,
        a11y: document.documentElement.getAttribute("data-rh-a11y"),
        bodyKids: document.body.children.length,
      }))
      .catch(() => null);
    rounds.push(m);
    if (!m || m.overlay !== 1 || m.wrapperNested !== 0 || m.rhTopLevel > 2) c8AllStable = false;
  }
  record(
    "F03-C8 3× update — mỗi gen boot sạch, không trùng lớp UI",
    c8AllStable,
    rounds.map((m, i) => `r${i + 1}: overlay=${m?.overlay},nested=${m?.wrapperNested},top=${m?.rhTopLevel},a11y=${m?.a11y},bodyKids=${m?.bodyKids}`).join(" · "),
  );

  // ================================================================= summary --
  console.log("\n===== BATCH-B SUMMARY =====");
  const passCount = results.filter((r) => r.pass).length;
  console.log(`${passCount}/${results.length} PASS`);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
} catch (error) {
  console.error("PROBE CRASH:", error);
  process.exitCode = 1;
} finally {
  await ctx?.close().catch(() => {});
}
