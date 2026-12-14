/**
 * Mini-diag — F03-C5 mid-stream update: turn state trong storage TRƯỚC và
 * SAU relaunch + interrupted notice sau crash-recovery hydrate.
 * Chạy: node scripts/probe-diag-b-c5.mjs
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const ORIGIN = "http://spa.test";
const SPA_HTML = `<!doctype html><html><head><title>SPA Probe</title></head><body>
<article><h1>Kim chỉ trang C5</h1>
<p>Đoạn 1 của kim chỉ trang C5 — nội dung đủ dài để extract tạo article context cho hội thoại.</p>
<p>Đoạn 2 của kim chỉ trang C5 — thêm chi tiết để stream có ngữ cảnh phong phú hơn nữa.</p>
</article></body></html>`;
const EMAIL = process.env.FB_EMAIL ?? "fb2-073124@readhead.test";
const PASSWORD = process.env.FB_PASSWORD ?? "FB2#Probe2026a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const userDataDir = mkdtempSync(join(tmpdir(), "rh-diag-c5-"));
const args = [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`];
let ctx = await chromium.launchPersistentContext(userDataDir, {
  channel: "chromium", headless: false, viewport: { width: 1440, height: 900 }, args,
});

async function dumpChat(panel, label) {
  const info = await panel
    .evaluate(async () => {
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
            err: t.error?.code ?? null,
            errDetail: (t.error?.detail ?? "").slice(0, 90),
            notSaved: t.notSaved === true,
          })),
        }));
    })
    .catch((e) => [{ err: String(e).slice(0, 80) }]);
  console.log(`[${label}] ${JSON.stringify(info)}`);
  return info;
}

try {
  await ctx.route(`http://spa.test/**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
  );
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  // ---- panel + portal dance (auth) ----
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 25000 });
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
  await sleep(2500);
  await portal.close().catch(() => {});
  const finish = await panel.$("[data-rh-onboarding-finish]");
  if (finish) {
    await finish.click().catch(() => {});
    await sleep(1500);
  }
  const composer = await panel.$("[data-rh-composer-input]");
  if (!composer) {
    console.log("[diag] KHÔNG tới composer sau auth — dump màn hình");
    console.log((await panel.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 200));
    process.exit(1);
  }

  // ---- host page /b ----
  const host = await ctx.newPage();
  await host.goto(`${ORIGIN}/b`).catch(() => {});
  await host.bringToFront();
  // Panel phải re-key xong (badge page_title "SPA Probe — /b") rồi mới send —
  // send khi tab context trống → BE VALIDATION_ERROR (page_url rỗng).
  let keyed = false;
  for (let i = 0; i < 30 && !keyed; i++) {
    keyed = await panel
      .evaluate(() => /SPA Probe/.test(document.body.innerText ?? ""))
      .catch(() => false);
    if (!keyed) await sleep(700);
  }
  console.log(`[diag] panel keyed: ${keyed}`);
  if (!keyed) {
    const ptxt = await panel.evaluate(() => (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 220)).catch(() => "?");
    const tabs = await panel
      .evaluate(async () => {
        const all = await chrome.storage.local.get(null);
        return Object.entries(all)
          .filter(([k]) => /tab|session|context/i.test(k))
          .map(([k, v]) => [k, JSON.stringify(v).slice(0, 120)]);
      })
      .catch(() => []);
    console.log(`[diag] panel text: ${ptxt}`);
    console.log(`[diag] tab storage: ${JSON.stringify(tabs)}`);
  }

  // ---- send DÀI → stream kéo dài ----
  await panel.bringToFront();
  await panel.fill("[data-rh-composer-input]", "Giải thích cực kỳ chi tiết nội dung trang này theo 25 điểm, mỗi điểm đầy đủ 3 câu ví dụ minh họa");
  await panel.click("[data-rh-composer-send]");

  // poll storage: assistant turn streaming + text dài (mid-stream chắc chắn)
  let mid = null;
  for (let i = 0; i < 40; i++) {
    const info = await dumpChat(panel, `poll${i}`).catch(() => []);
    const last = info?.[0]?.turns?.[info[0].turns.length - 1];
    if (last && last.role === "assistant" && last.streaming && last.len > 200) { mid = last; break; }
    await sleep(700);
  }
  if (!mid) {
    console.log("[diag] KHÔNG bắt được mid-stream trong 28s — stream quá nhanh hoặc lỗi");
  } else {
    console.log(`[diag] MID-STREAM bắt được: streaming=${mid.streaming}, len=${mid.len}`);
    // ---- relaunch (mô phỏng update) ----
    await ctx.close();
    ctx = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium", headless: false, viewport: { width: 1440, height: 900 }, args,
    });
    await ctx.route(`http://spa.test/**`, (route) =>
      route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SPA_HTML }).catch(() => {}),
    );
    [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
    const panel2 = await ctx.newPage();
    await panel2.goto(`chrome-extension://${new URL(sw.url()).host}/src/extension/sidepanel/index.html`);
    await panel2.waitForSelector("[data-rh-composer-input], [data-rh-onboarding-auth]", { timeout: 25000 }).catch(() => {});
    await sleep(2500); // hydrate + render
    await dumpChat(panel2, "sau-relaunch");
    const dom = await panel2.evaluate(() => ({
      composer: Boolean(document.querySelector("[data-rh-composer-input]")),
      interrupted: Boolean(document.querySelector('[data-rh-notice="interrupted"]')),
      retry: Array.from(document.querySelectorAll("button")).some((b) => /thử lại/i.test(b.textContent ?? "")),
      lastLen: (document.querySelectorAll("[data-rh-message]")[document.querySelectorAll("[data-rh-message]").length - 1]?.textContent ?? "").length,
    })).catch((e) => ({ err: String(e).slice(0, 80) }));
    console.log(`[diag] DOM sau relaunch: ${JSON.stringify(dom)}`);
  }
} finally {
  await ctx.close().catch(() => {});
}
