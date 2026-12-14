/**
 * Real-stack probe C2b: the quick-action surfaces the standard suite never
 * touches — Tóm tắt (whole-page SSE), Dịch (selection SSE), Highlight
 * (mark + BE row + popover delete) and Hỏi AI (chat surface + staged draft).
 * Zero mocks — real BE :8000/:8001, real dist-extension, real Gemini key.
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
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

const pageErrors = [];

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-probe2-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  const extId = new URL(sw.url()).host;

  // ---- real onboarding (same as probe-content) ----
  const panel = await context.newPage();
  panel.on("pageerror", (e) => pageErrors.push(String(e)));
  panel.on("console", (m) => {
    if (m.type() === "error") console.log("[panel-console]", m.text().slice(0, 250));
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
  for (let i = 0; i < 20 && !portal.isClosed(); i++) await panel.waitForTimeout(500);
  await panel.reload();
  await panel.waitForSelector(
    "[data-rh-onboarding-auth-next], [data-rh-onboarding-auth-connected], [data-rh-onboarding-profile]",
    { timeout: 15000 },
  );
  const atProfile = (await panel.locator("[data-rh-onboarding-profile]").count()) > 0;
  if (!atProfile) await panel.click("[data-rh-onboarding-auth-next]");
  await panel.waitForSelector("[data-rh-onboarding-profile]");
  await panel.fill('input[placeholder*="Ví dụ"]', "E2E QuickActions Probe");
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

  // ---- seed BYOK ----
  const GEMINI_KEY =
    process.env.E2E_GEMINI_KEY ??
    readFileSync(new URL("../.env.e2e.local", import.meta.url), "utf8").match(/E2E_GEMINI_KEY=(.+)/)?.[1]?.trim() ??
    "";
  if (!GEMINI_KEY) throw new Error("E2E_GEMINI_KEY missing");
  const GEMINI_MODEL = "gemini-3.5-flash-lite";
  const apiHeaders = { "Content-Type": "application/json", "X-User-ID": recoveryId };
  const seed = await fetch("http://localhost:8001/api/v1/api-keys", {
    method: "POST",
    headers: apiHeaders,
    body: JSON.stringify({ provider: "gemini", api_key: GEMINI_KEY, model: GEMINI_MODEL }),
  });
  const setRes = await fetch("http://localhost:8001/api/v1/users/me/settings", { headers: apiHeaders });
  const version = (await setRes.json()).data.version;
  await fetch("http://localhost:8001/api/v1/users/me/settings", {
    method: "PATCH",
    headers: apiHeaders,
    body: JSON.stringify({ version, default_provider: "gemini", default_model: GEMINI_MODEL }),
  });
  console.log("[probe] BYOK seed:", seed.status);

  // ---- article page ----
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`[page-error-console]`, m.text().slice(0, 250));
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForTimeout(2500);
  console.log("[probe] overlay injected:", await page.evaluate(() => Boolean(document.querySelector("readhead-overlay-root"))));

  const p1 = page.locator("#p1");
  const drag = async () => {
    const b = await p1.boundingBox();
    await page.mouse.move(b.x + 5, b.y + 8);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 30, b.y + b.height - 5, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
  };
  await drag();

  const cdp = await context.newCDPSession(page);
  await cdp.send("DOM.enable");

  /** Walk the pierced tree; return {nodeId, text} for the first node whose
   * attribute `attr` equals `value`. Re-walk every call (stale nodeIds). */
  const findShadow = async (attr, value) => {
    const { root } = await cdp.send("DOM.getDocument", { pierce: true, depth: -1 });
    let hit = null;
    const walk = (node) => {
      if (hit || !node) return;
      if (Array.isArray(node.attributes)) {
        const i = node.attributes.indexOf(attr);
        if (i >= 0 && node.attributes[i + 1] === value) {
          hit = node;
          return;
        }
      }
      for (const c of node.children ?? []) walk(c);
      for (const c of node.shadowRoots ?? []) walk(c);
      if (node.contentDocument) walk(node.contentDocument);
    };
    walk(root);
    if (!hit) return null;
    // collect the subtree's text content
    let text = "";
    const collect = (n) => {
      if (n.nodeType === 3 && n.nodeValue) text += n.nodeValue;
      for (const c of n.children ?? []) collect(c);
      for (const c of n.shadowRoots ?? []) collect(c);
      if (n.contentDocument) collect(n.contentDocument);
    };
    collect(hit);
    return { nodeId: hit.nodeId, text: text.trim() };
  };

  const collapse = async () => {
    // Real-user flow before re-selecting: a plain click collapses the live
    // selection. Dragging INSIDE the still-selected text would trigger the
    // browser's native text-drag, whose mousemove/mouseup never reach the
    // document (bug #13c) — the menu then cannot re-show.
    await page.mouse.click(8, 8);
    await page.waitForTimeout(400);
  };

  const clickChip = async (label) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt > 0) {
        await collapse();
        await drag();
      }
      try {
        const found = await findShadow("aria-label", label);
        if (!found) throw new Error(`${label} chip not found`);
        const q = (await cdp.send("DOM.getBoxModel", { nodeId: found.nodeId })).model.content;
        await page.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
        return true;
      } catch (e) {
        console.log(`[probe] ${label} attempt`, attempt, "failed:", String(e).slice(0, 90));
        await page.waitForTimeout(600);
      }
    }
    return false;
  };

  /** Poll the quick-toast body until it carries real streamed content. */
  const waitToastText = async (label, timeoutMs = 25000, prevText = "") => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const body = await findShadow("data-rh-quick-toast-body", "");
      // Bug #14 probe lesson: the toast is a single-slot surface — the body
      // still holds the PREVIOUS action's content until the new stream
      // starts writing. Wait for genuinely new text.
      if (body && body.text.length > 80 && body.text !== prevText) return body.text;
      await page.waitForTimeout(700);
    }
    return null;
  };

  // ---- 1) Tóm tắt: whole-page SSE ----
  let summarizeText = "";
  if (await clickChip("Tóm tắt")) {
    console.log("[probe] Tóm tắt clicked — waiting for real SSE…");
    const text = await waitToastText("summarize");
    summarizeText = text ?? "";
    console.log("[probe] summarize toast text length:", text?.length ?? 0);
    console.log("[probe] summarize snippet:", JSON.stringify(text?.slice(0, 160)));
    await page.screenshot({ path: ".test-reports/probe-summarize.png" });
  } else console.log("[probe] FAIL: Tóm tắt chip not clickable");

  // ---- 2) Dịch: selection SSE ----
  await collapse();
  await drag();
  if (await clickChip("Dịch")) {
    console.log("[probe] Dịch clicked — waiting for real SSE…");
    const text = await waitToastText("translate", 25000, summarizeText ?? "");
    console.log("[probe] translate toast text length:", text?.length ?? 0);
    console.log("[probe] translate snippet:", JSON.stringify(text?.slice(0, 160)));
    await page.screenshot({ path: ".test-reports/probe-translate.png" });
  } else console.log("[probe] FAIL: Dịch chip not clickable");

  // ---- 3) Highlight: mark + BE row + popover delete ----
  const t0 = new Date().toISOString();
  await collapse();
  await drag();
  if (await clickChip("Highlight")) {
    await page.waitForTimeout(1500);
    const marks = await page.evaluate(
      () => document.querySelectorAll("mark.readhead-highlight").length,
    );
    console.log("[probe] highlight marks in DOM:", marks);
    await page.screenshot({ path: ".test-reports/probe-highlight.png" });
    // click the mark → popover
    const mark = page.locator("mark.readhead-highlight").first();
    await mark.click();
    await page.waitForTimeout(800);
    const pop = await findShadow("data-rh-highlight-popover", "");
    console.log("[probe] highlight popover shown:", Boolean(pop));
    let rows = "-1";
    try {
      rows = execSync(
        `docker exec readhead_postgres psql -U readhead_user -d readhead_db -tAc "SELECT COUNT(*) FROM highlights WHERE user_id = '${recoveryId}'"`,
      ).toString().trim();
    } catch (e) {
      rows = `psql error: ${String(e).slice(0, 80)}`;
    }
    console.log("[probe] highlights rows in DB for user:", rows);
    if (pop) {
      const del = await findShadow("data-rh-highlight-delete", "");
      if (del) {
        const q = (await cdp.send("DOM.getBoxModel", { nodeId: del.nodeId })).model.content;
        await page.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
        await page.waitForTimeout(1200);
        const marksAfter = await page.evaluate(
          () => document.querySelectorAll("mark.readhead-highlight").length,
        );
        let rowsAfter = "-1";
        try {
          rowsAfter = execSync(
            `docker exec readhead_postgres psql -U readhead_user -d readhead_db -tAc "SELECT COUNT(*) FROM highlights WHERE user_id = '${recoveryId}'"`,
          ).toString().trim();
        } catch { rowsAfter = "?"; }
        console.log("[probe] after delete — marks:", marksAfter, "rows:", rowsAfter);
      } else console.log("[probe] FAIL: delete button not found in popover");
    }
  } else console.log("[probe] FAIL: Highlight chip not clickable");

  // ---- 4) Hỏi AI: chat surface + staged draft ----
  await collapse();
  await drag();
  if (await clickChip("Hỏi AI")) {
    await page.waitForTimeout(2000);
    const iframe = await findShadow("data-rh-chat-iframe", "");
    // The chat iframe is OOPIF (extension origin) — CDP DOM.getDocument on
    // the page target cannot pierce it; use the Playwright Frame instead.
    const surfaceFrame = page.frames().find((f) => f.url().includes("chatsurface"));
    let composerInFrame = false;
    if (surfaceFrame) {
      await surfaceFrame
        .waitForSelector("[data-rh-composer]", { timeout: 10000 })
        .catch(() => null);
      composerInFrame = (await surfaceFrame.locator("[data-rh-composer]").count()) > 0;
    }
    console.log(
      "[probe] Hỏi AI — chat iframe:", Boolean(iframe),
      "| frame found:", Boolean(surfaceFrame),
      "| composer in frame:", composerInFrame,
    );
    await page.screenshot({ path: ".test-reports/probe-askai.png" });
  } else console.log("[probe] FAIL: Hỏi AI chip not clickable");

  console.log("[probe] page errors collected:", pageErrors.length ? JSON.stringify(pageErrors).slice(0, 600) : "none");
} finally {
  await context.close();
  server.close();
}
