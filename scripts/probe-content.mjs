/**
 * Real-stack probe C2: onboarding → article page → selection bubble →
 * Explain quick action → REAL SSE through the SW port proxy → recorded turn.
 * Zero mocks — real BE :8000/:8001, real dist-extension, real Gemini key.
 */
import { chromium } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";

const DIST = "C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/dist-extension";
const PORT = 8899;

const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Đọc sâu E2E</title></head>
<body><article>
<h1>Đọc sâu và trí nhớ dài hạn</h1>
<p id="p1">Đọc sâu là quá trình đọc chú trọng hiểu và ghi nhớ nội dung thay vì chỉ lướt qua chữ. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang, và bàn tay tạo ra một bản đồ không gian của bài viết trong trí nhớ. Kỹ thuật bionic reading làm đậm các ký tự đầu của từ để hướng dẫn mắt di chuyển nhanh hơn, trong khi phông chữ OpenDyslexic giúp người đọc khó chữ tách biệt từng dòng nhìn rõ ràng hơn.</p>
<p id="p2">Khoảng cách giữa đọc lướt và đọc sâu chính là khoảng cách giữa ghi nhớ ngắn hạn và tri thức lâu dài. Khi người đọc dừng lại, đọc lại một đoạn, hoặc tự đặt câu hỏi về nội dung, não bộ đang mã hóa thông tin vào trí nhớ dài hạn. Trợ lý đọc thông minh chỉ nên xuất hiện khi người đọc chậm lại, đọc lại một đoạn, hoặc chủ động yêu cầu giúp đỡ — không bao giờ làm gián đoạn dòng chảy tập trung của việc đọc.</p>
</article></body></html>`;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(ARTICLE);
});
await new Promise((r) => server.listen(PORT, r));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-probe-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  sw.on("console", (m) => console.log("[sw]", m.text().slice(0, 250)));
  const extId = new URL(sw.url()).host;

  // ---- real onboarding (A1 flow) ----
  const panel = await context.newPage();
  panel.on("pageerror", (e) => console.log("[panel-error]", (e.stack ?? String(e)).slice(0, 600)));
  panel.on("console", (m) => {
    if (m.type() === "error") console.log("[panel-console]", m.text().slice(0, 300));
  });
  await panel.goto(`chrome-extension://${extId}/src/extension/sidepanel/index.html`);
  await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 15000 });
  const portalTabPromise = context.waitForEvent("page", { timeout: 15000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTabPromise;
  await portal.waitForURL(/localhost:5174\/login/, { timeout: 15000 });
  await portal.fill("#login-email", "reader@readhead.test");
  await portal.fill("#login-password", "User#2026Test");
  await portal.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean(items.readhead_ext_refresh)),
          );
        }),
      { timeout: 30000, polling: 500 },
    )
    .catch(() => false)
    .then(() => console.log("[probe] refresh token stored"));
  // The wizard auto-advances on the AUTH_HANDOFF_COMPLETED broadcast (working
  // SW) — the portal tab may or may not self-close; give it a moment only.
  for (let i = 0; i < 20 && !portal.isClosed(); i++) await panel.waitForTimeout(500);
  console.log("[probe] handoff tab closed:", portal.isClosed());
  await panel.reload();
  try {
    await panel.waitForSelector(
      "[data-rh-onboarding-auth-next], [data-rh-onboarding-auth-connected], [data-rh-onboarding-profile]",
      { timeout: 15000 },
    );
  } catch {
    console.log("[probe] resume step FAILED — panel snapshot:");
    console.log("url:", panel.url());
    const rootInfo = await panel
      .evaluate(() => ({
        ready: document.readyState,
        rootHtml: document.getElementById("root")?.innerHTML?.length ?? -1,
        bodyText: document.body?.innerText?.slice(0, 200) ?? "",
      }))
      .catch((e) => ({ evalError: String(e).slice(0, 120) }));
    console.log("[probe] root:", JSON.stringify(rootInfo).slice(0, 400));
    const st = await panel.evaluate(async () => {
      const items = await chrome.storage.local.get(null);
      return {
        keys: Object.keys(items),
        refresh: Boolean(items.readhead_ext_refresh),
        auth: items.readhead_auth ?? null,
      };
    });
    console.log("[probe] panel storage:", JSON.stringify(st).slice(0, 400));
    await panel.screenshot({ path: ".test-reports/probe-resume-fail.png" });
    throw new Error("resume failed");
  }
  // If the wizard already advanced past auth (auto-advance broadcast), skip.
  const atProfile = (await panel.locator("[data-rh-onboarding-profile]").count()) > 0;
  if (!atProfile) {
    await panel.click("[data-rh-onboarding-auth-next]");
  }
  await panel.waitForSelector("[data-rh-onboarding-profile]");
  await panel.fill('input[placeholder*="Ví dụ"]', "E2E Probe User");
  await panel.fill('[data-rh-onboarding-profile] input[placeholder*="localhost"]', "http://localhost:8001");
  await panel.click('[data-rh-onboarding-profile] button[type="submit"]');
  await panel.waitForSelector("[data-rh-onboarding-recovery-id]", { timeout: 15000 });
  const recoveryId = (await panel.locator("[data-rh-onboarding-recovery-id]").textContent()).trim();
  console.log("[probe] profile id:", recoveryId);
  const confirm = panel.locator('[data-rh-onboarding-recovery] input[type="checkbox"]');
  if (await confirm.count()) await confirm.check();
  await panel.locator('[data-rh-onboarding-recovery] button:has-text("Tiếp tục"), [data-rh-onboarding-recovery] button[type="submit"]').first().click();
  await panel.waitForSelector("[data-rh-onboarding-done]", { timeout: 15000 });
  await panel.locator('[data-rh-onboarding-done] button:has-text("Bắt đầu"), [data-rh-onboarding-done] button[type="submit"]').first().click();
  await panel.waitForSelector("[data-rh-panel]", { timeout: 15000 });
  console.log("[probe] onboarding complete → workspace");

  // ---- seed the fresh user's BYOK Gemini key (same flow as api.spec B5 re-seed) ----
  const GEMINI_KEY =
    process.env.E2E_GEMINI_KEY ??
    readFileSync(new URL("../.env.e2e.local", import.meta.url), "utf8").match(/E2E_GEMINI_KEY=(.+)/)?.[1]?.trim() ??
    "";
  if (!GEMINI_KEY) throw new Error("E2E_GEMINI_KEY missing");
  const GEMINI_MODEL = "gemini-3.1-flash-lite-preview";
  const apiHeaders = { "Content-Type": "application/json", "X-User-ID": recoveryId };
  const seed = await fetch("http://localhost:8001/api/v1/api-keys", {
    method: "POST",
    headers: apiHeaders,
    body: JSON.stringify({ provider: "gemini", api_key: GEMINI_KEY, model: GEMINI_MODEL }),
  });
  const setRes = await fetch("http://localhost:8001/api/v1/users/me/settings", { headers: apiHeaders });
  const version = (await setRes.json()).data.version;
  const patch = await fetch("http://localhost:8001/api/v1/users/me/settings", {
    method: "PATCH",
    headers: apiHeaders,
    body: JSON.stringify({ version, default_provider: "gemini", default_model: GEMINI_MODEL }),
  });
  console.log("[probe] BYOK seed:", seed.status, "settings patch:", patch.status);

  // ---- article page + selection + Explain ----
  const page = await context.newPage();
  page.on("console", (m) => console.log(`[page ${m.type()}]`, m.text().slice(0, 250)));
  page.on("pageerror", (e) => console.log("[page-error]", (e.stack ?? String(e)).slice(0, 400)));
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForTimeout(2500);
  console.log("[probe] overlay injected:", await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root"))));

  const p1 = page.locator("#p1");
  const box = await p1.boundingBox();
  await page.mouse.move(box.x + 5, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 30, box.y + box.height - 5, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  console.log("[probe] selection:", JSON.stringify((await page.evaluate(() => window.getSelection()?.toString() ?? "")).slice(0, 60)));

  // click the Explain chip through the closed shadow (CDP pierce); the menu
  // can re-render between CDP calls, so retry with a fresh walk + drag
  const cdp = await context.newCDPSession(page);
  await cdp.send("DOM.enable");
  let clicked = false;
  for (let attempt = 0; attempt < 6 && !clicked; attempt++) {
    if (attempt > 0) {
      const b = await p1.boundingBox();
      await page.mouse.move(b.x + 5, b.y + 8);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width - 30, b.y + b.height - 5, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(1200);
    }
    try {
      // enumerate ALL pierced buttons and match the aria-label ourselves
      const { root } = await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
      const target = { nodeId: 0 };
      const walk = (node) => {
        if (!node || target.nodeId) return;
        if (node.nodeName === "BUTTON" && Array.isArray(node.attributes)) {
          const i = node.attributes.indexOf("aria-label");
          if (i >= 0 && node.attributes[i + 1] === "Giải thích") {
            target.nodeId = node.nodeId;
            return;
          }
        }
        for (const c of node.children ?? []) walk(c);
        for (const c of node.shadowRoots ?? []) walk(c);
        if (node.contentDocument) walk(node.contentDocument);
      };
      walk(root);
      if (!target.nodeId) throw new Error("chip not found");
      const q = (await cdp.send("DOM.getBoxModel", { nodeId: target.nodeId })).model.content;
      await page.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
      clicked = true;
    } catch (e) {
      console.log("[probe] attempt", attempt, "failed:", String(e).slice(0, 100));
      await page.waitForTimeout(600);
    }
  }
  if (!clicked) {
    console.log("[probe] FAIL: Explain chip not clickable");
  } else {
    console.log("[probe] Explain clicked — waiting for the real SSE stream…");
    await page.waitForTimeout(15000);

    const storage = await panel.evaluate(async () => {
      const items = await chrome.storage.local.get(null);
      const chatKeys = Object.keys(items).filter((k) => k.includes("chat"));
      return { chatKeys, sample: chatKeys[0] ? items[chatKeys[0]] : null };
    });
    console.log("[probe] recorded chat keys:", JSON.stringify(storage.chatKeys));
    const text = JSON.stringify(storage.sample ?? "");
    console.log("[probe] turn recorded with AI content:", text.length > 200);
    console.log("[probe] turn snippet:", text.slice(0, 400));
    await page.screenshot({ path: ".test-reports/probe-explain.png" });
    console.log("[probe] explain screenshot saved (.test-reports/probe-explain.png)");
  }
} finally {
  await context.close();
  server.close();
}
