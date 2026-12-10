/**
 * Real-backend E2E round 2 — REAL extension surfaces on the live stack (zero mock).
 *
 * Drives the packed `dist-extension/` through onboarding (same A1 journey as
 * extension.spec.ts), then exercises the in-page + panel surfaces against the
 * REAL BE (:8000/:8001), REAL Gemini (BYOK) and REAL PostgreSQL:
 *
 *   C3  panel chat answers from the page's REAL extracted context (+ DB row)
 *   C5  quiz chip → generate → answer → grade → quiz_records row
 *   D1  bionic + OpenDyslexic re-render, revert restores pristine text
 *   D2  highlight `<mark data-highlight-id>` + SPA re-hydration from the BE
 *   D3  sensitive preflight (`sk-…`) blocks the AI request in-page
 *   D5  dwell → background POST /reading/history → real DB row
 *   D4  domain blacklist → zero DOM injection (unblock restores injection)
 *
 * The in-page surfaces live inside a CLOSED shadow root — every interaction
 * goes through raw CDP (`DOM.getDocument pierce:true`, re-walked per attempt:
 * nodeIds go stale between calls). No `route()` interception anywhere.
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts --project=extension`
 */
import { test, expect, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GEMINI_KEY, GEMINI_MODEL, USERID_BASE, psql } from "./helpers";
import { launchExtensionContext } from "../fixtures/harness";

// ---------------------------------------------------------------------------
// Real article server (:8901) — plain static page, no interception
// ---------------------------------------------------------------------------

const PORT = 8901;

const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Đọc sâu và trí nhớ dài hạn</title></head>
<body><article>
<h1>Đọc sâu và trí nhớ dài hạn</h1>
<p id="p1">Đọc sâu là quá trình đọc chú trọng hiểu và ghi nhớ nội dung thay vì chỉ lướt qua chữ. Nghiên cứu chỉ ra rằng đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng vật lý qua các trang, và bàn tay tạo ra một bản đồ không gian của bài viết trong trí nhớ. Kỹ thuật bionic reading làm đậm các ký tự đầu của từ để hướng dẫn mắt di chuyển nhanh hơn, trong khi phông chữ OpenDyslexic giúp người đọc khó chữ tách biệt từng dòng nhìn rõ ràng hơn.</p>
<p id="p2">Khoảng cách giữa đọc lướt và đọc sâu chính là khoảng cách giữa ghi nhớ ngắn hạn và tri thức lâu dài. Khi người đọc dừng lại, đọc lại một đoạn, hoặc tự đặt câu hỏi về nội dung, não bộ đang mã hóa thông tin vào trí nhớ dài hạn. Trợ lý đọc thông minh chỉ nên xuất hiện khi người đọc chậm lại, đọc lại một đoạn, hoặc chủ động yêu cầu giúp đỡ — không bao giờ làm gián đoạn dòng chảy tập trung của việc đọc.</p>
</article></body></html>`;

/** D3 rig — the sensitive key lives on its OWN page: the panel-side preflight
 * scans ALL outbound text including page context, so a shared page would
 * legitimately block every C3/C5 request (real behavior, verified 2026-12-10). */
const SENSITIVE_ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Ví dụ dữ liệu nhạy cảm</title></head>
<body><article>
<h1>Ví dụ dữ liệu nhạy cảm</h1>
<p id="p3">Một ví dụ về dữ liệu nhạy cảm: khóa của tôi là sk-ABCDEF1234567890ABCDEF và không bao giờ được gửi tới bất kỳ dịch vụ AI nào.</p>
</article></body></html>`;

// ---------------------------------------------------------------------------
// Worker-scoped state (serial describe — set up by the C0 journey)
// ---------------------------------------------------------------------------

test.describe.configure({ mode: "serial" });

let context!: BrowserContext;
let panel!: Page;
let article!: Page;
let cdp!: CDPSession;
let recoveryId = "";
let server!: http.Server;

// ---------------------------------------------------------------------------
// CDP pierce helpers — closed shadow DOM (re-walk every attempt: stale nodeIds)
// ---------------------------------------------------------------------------

interface CdpNode {
  nodeId: number;
  nodeName?: string;
  nodeValue?: string;
  attributes?: string[];
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
  contentDocument?: CdpNode;
}

async function docRoot(session: CDPSession): Promise<CdpNode> {
  return (await session.send("DOM.getDocument", { pierce: true, depth: -1 })).root as CdpNode;
}

function findNodes(root: CdpNode, pred: (n: CdpNode) => boolean): CdpNode[] {
  const out: CdpNode[] = [];
  const walk = (n: CdpNode): void => {
    if (pred(n)) out.push(n);
    for (const c of n.children ?? []) walk(c);
    for (const c of n.shadowRoots ?? []) walk(c);
    if (n.contentDocument) walk(n.contentDocument);
  };
  walk(root);
  return out;
}

function attrOf(n: CdpNode, name: string): string | null {
  const a = n.attributes ?? [];
  const i = a.indexOf(name);
  return i >= 0 ? a[i + 1] : null;
}

async function clickNode(page: Page, session: CDPSession, node: CdpNode): Promise<void> {
  // Options below the toast's scroll fold sit in clipped coordinates — bring
  // the node into view first or the mouse click lands on the clipping box.
  await session.send("DOM.scrollIntoViewIfNeeded", { nodeId: node.nodeId }).catch(() => undefined);
  const { model } = await session.send("DOM.getBoxModel", { nodeId: node.nodeId });
  const q = model.content;
  await page.mouse.click((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
}

/** Click a button inside the closed shadow by attribute — retried: the menu re-renders. */
async function pierceClick(
  page: Page,
  session: CDPSession,
  attrName: string,
  attrValue: string,
): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const root = await docRoot(session);
      const hit = findNodes(
        root,
        (n) => n.nodeName === "BUTTON" && attrOf(n, attrName) === attrValue,
      )[0];
      if (!hit) throw new Error(`${attrName}=${attrValue} not found`);
      await clickNode(page, session, hit);
      return;
    } catch {
      await page.waitForTimeout(500);
    }
  }
  throw new Error(`pierceClick failed: ${attrName}=${attrValue}`);
}

/** Full dump of the in-page overlay's closed-shadow contents (elements +
 *  text). NOTE: DOM.getOuterHTML on the host does NOT pierce the closed
 *  shadow root — it serializes only the (empty) light DOM — so the pierced
 *  tree is flattened into a synthetic dump instead. */
async function overlayHtml(session: CDPSession): Promise<string> {
  const root = await docRoot(session);
  const hosts = findNodes(root, (n) => n.nodeName === "READHEAD-OVERLAY-ROOT");
  if (hosts.length === 0) return "";
  const parts: string[] = [];
  const walk = (n: CdpNode, inStyle: boolean): void => {
    if (n.nodeName === "#text" && n.nodeValue && !inStyle) parts.push(n.nodeValue);
    else if (n.nodeName && !n.nodeName.startsWith("#")) {
      const isStyle = n.nodeName === "STYLE";
      const attrs = (n.attributes ?? [])
        .filter((a) => !isStyle || a.length < 60)
        .join(" ");
      parts.push(`<${n.nodeName} ${attrs}>`);
      for (const c of n.children ?? []) walk(c, inStyle || isStyle);
      for (const c of n.shadowRoots ?? []) walk(c, inStyle || isStyle);
      if (n.contentDocument) walk(n.contentDocument, inStyle || isStyle);
      return;
    }
    for (const c of n.children ?? []) walk(c, inStyle);
    for (const c of n.shadowRoots ?? []) walk(c, inStyle);
    if (n.contentDocument) walk(n.contentDocument, inStyle);
  };
  for (const host of hosts) {
    for (const c of host.children ?? []) walk(c, false);
    for (const c of host.shadowRoots ?? []) walk(c, false);
  }
  return parts.join("\n");
}

async function expectOverlay(pattern: RegExp, timeout = 20_000): Promise<string> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const html = await overlayHtml(cdp);
    if (pattern.test(html)) return html;
    if (Date.now() > deadline) {
      throw new Error(`overlay did not match ${pattern}; last html: ${html.slice(0, 600)}`);
    }
    await article.waitForTimeout(500);
  }
}

/** Drag-select one paragraph (real mouse events — the SelectionWatcher path). */
async function selectParagraph(page: Page, selector: string): Promise<void> {
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 30, box.y + box.height - 5, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(1_000);
}

/** Read one settings field straight from the REAL BE (fresh version each call). */
async function beSettings(): Promise<{ version: number } & Record<string, unknown>> {
  const r = await fetch(`${USERID_BASE}/api/v1/users/me/settings`, {
    headers: { "X-User-ID": recoveryId },
  });
  expect(r.status).toBe(200);
  return (await r.json()).data;
}

// ---------------------------------------------------------------------------
// C0 — onboarding + seeding + article rig (everything below depends on it)
// ---------------------------------------------------------------------------

test("C0: onboarding → profile → BYOK seed → article rig", async () => {
  test.setTimeout(180_000);
  context = await launchExtensionContext(mkdtempSync(join(tmpdir(), "rh-ext-r2-")));
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  const extensionId = new URL(sw!.url()).host;

  // ---- real onboarding (wizard → portal login → handoff → profile) ----
  panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/extension/sidepanel/index.html`);
  await expect(panel.locator("[data-rh-onboarding-auth]")).toBeVisible({ timeout: 15_000 });
  const portalTab = context.waitForEvent("page", { timeout: 15_000 }).catch(() => null);
  await panel.click("[data-rh-onboarding-auth-open]");
  const portal = await portalTab;
  await portal!.waitForURL(/localhost:5174\/login/, { timeout: 15_000 });
  await portal!.fill("#login-email", "reader@readhead.test");
  await portal!.fill("#login-password", "User#2026Test");
  await portal!.click("button[type=submit]");
  await panel
    .waitForFunction(
      () =>
        new Promise<boolean>((resolve) => {
          void chrome.storage.local.get("readhead_ext_refresh", (items) =>
            resolve(Boolean(items["readhead_ext_refresh"])),
          );
        }),
      { timeout: 30_000, polling: 500 },
    )
    .catch(() => false);
  await panel.reload();
  await expect(
    panel.locator(
      "[data-rh-onboarding-auth-next], [data-rh-onboarding-auth-connected], [data-rh-onboarding-profile]",
    ),
  ).toBeVisible({ timeout: 20_000 });
  if ((await panel.locator("[data-rh-onboarding-profile]").count()) === 0) {
    await panel.click("[data-rh-onboarding-auth-next]");
  }
  await expect(panel.locator("[data-rh-onboarding-profile]")).toBeVisible();
  await panel.fill('input[placeholder*="Ví dụ"]', "E2E Round2 User");
  await panel.fill(
    '[data-rh-onboarding-profile] input[placeholder*="localhost"]',
    "http://localhost:8001",
  );
  await panel.click('[data-rh-onboarding-profile] button[type="submit"]');
  await expect(panel.locator("[data-rh-onboarding-recovery-id]")).toBeVisible({ timeout: 15_000 });
  recoveryId = ((await panel.locator("[data-rh-onboarding-recovery-id]").textContent()) ?? "").trim();
  expect(recoveryId).toMatch(/^[0-9a-f-]{36}$/);
  const confirm = panel.locator('[data-rh-onboarding-recovery] input[type="checkbox"]');
  if (await confirm.count()) await confirm.check();
  await panel
    .locator(
      '[data-rh-onboarding-recovery] button:has-text("Tiếp tục"), [data-rh-onboarding-recovery] button[type="submit"]',
    )
    .first()
    .click();
  await expect(panel.locator("[data-rh-onboarding-done]")).toBeVisible({ timeout: 15_000 });
  await panel
    .locator(
      '[data-rh-onboarding-done] button:has-text("Bắt đầu"), [data-rh-onboarding-done] button[type="submit"]',
    )
    .first()
    .click();
  await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });

  // ---- seed the fresh profile's BYOK Gemini key (real vault + settings) ----
  if (!GEMINI_KEY) throw new Error("E2E_GEMINI_KEY missing (.env.e2e.local)");
  const headers = { "Content-Type": "application/json", "X-User-ID": recoveryId };
  const seed = await fetch(`${USERID_BASE}/api/v1/api-keys`, {
    method: "POST",
    headers,
    body: JSON.stringify({ provider: "gemini", api_key: GEMINI_KEY, model: GEMINI_MODEL }),
  });
  expect([200, 201, 409]).toContain(seed.status); // 409 = already seeded (rerun)
  const settings = await beSettings();
  const patch = await fetch(`${USERID_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      version: settings.version,
      default_provider: "gemini",
      default_model: GEMINI_MODEL,
    }),
  });
  expect(patch.status).toBe(200);

  // ---- article rig: real server + focused tab + panel re-bind ----
  server = http.createServer((_req, res) => {
    const sensitive = new URL(_req.url ?? "/", "http://x").pathname === "/sensitive";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(sensitive ? SENSITIVE_ARTICLE : ARTICLE);
  });
  await new Promise<void>((r) => server.listen(PORT, r));
  article = await context.newPage();
  await article.goto(`http://localhost:${PORT}/`);
  // The panel binds its reading tab at boot via chrome.tabs.query(active) —
  // focus the article tab, THEN reload the panel so it boots bound to it.
  await article.bringToFront();
  await panel.reload();
  await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });
  await article.bringToFront();
  await article.waitForTimeout(1_500);
  await expect(article.locator("readhead-overlay-root")).toHaveCount(1, { timeout: 10_000 });
  cdp = await context.newCDPSession(article);
});

// ---------------------------------------------------------------------------
// C3 — panel chat with REAL page context
// ---------------------------------------------------------------------------

test("C3: panel chat answers from the page's real content", async () => {
  test.setTimeout(150_000);
  await panel.fill(
    "[data-rh-composer-input]",
    "Theo bài viết trên trang đang mở, kỹ thuật bionic reading có tác dụng gì? Trả lời ngắn gọn.",
  );
  await panel.click("[data-rh-composer-send]");
  // The assistant reply must reference the page (real extraction → real AI):
  // p1 states bionic reading bolds the leading characters of words.
  await expect(panel.locator("[data-rh-panel]")).toContainText(/làm đậm|ký tự đầu/, {
    timeout: 90_000,
  });
  // REAL evidence: the conversation persisted server-side for this profile.
  const rows = psql(`SELECT count(*) FROM conversations WHERE user_id='${recoveryId}'`);
  expect(Number(rows)).toBeGreaterThanOrEqual(1);
});

// ---------------------------------------------------------------------------
// C5 — quiz generate + grade on a real selection
// ---------------------------------------------------------------------------

test("C5: quiz chip → real generation → answers → graded → quiz_records", async () => {
  test.setTimeout(150_000);
  await selectParagraph(article, "#p1");
  const selText = await article.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selText.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(
    20, // MIN_QUIZ_SOURCE_WORDS — the chip is disabled under this
  );

  await pierceClick(article, cdp, "data-rh-quiz-chip", "");
  await expectOverlay(/data-rh-quiz-toast/, 30_000);

  // Answer: click the first option of every question. Re-walk before EVERY
  // click — a selection re-renders the list and stale CDP nodeIds no-op.
  // Verify each answer via aria-checked before moving on.
  const answerDeadline = Date.now() + 30_000;
  for (;;) {
    const root = await docRoot(cdp);
    const groups = findNodes(root, (n) => attrOf(n, "role") === "radiogroup");
    expect(groups.length).toBeGreaterThanOrEqual(3); // BE returns a full quiz
    const submit = findNodes(root, (n) => attrOf(n, "data-rh-quiz-toast-submit") !== null)[0];
    if (!submit) throw new Error("submit button vanished");
    const answered = (g: CdpNode): boolean =>
      findNodes(g, (n) => attrOf(n, "data-rh-quiz-toast-option") !== null).some(
        (o) => attrOf(o, "aria-checked") === "true",
      );
    const submitEnabled = attrOf(submit, "disabled") === null;
    if (submitEnabled && groups.every(answered)) break;
    if (Date.now() > answerDeadline) {
      const states = groups.map((g) =>
        findNodes(g, (n) => attrOf(n, "data-rh-quiz-toast-option") !== null)
          .map((o) => attrOf(o, "aria-checked"))
          .join(","),
      );
      throw new Error(
        `could not answer all quiz questions; submitEnabled=${submitEnabled}; states=${states.join(" | ")}`,
      );
    }
    const pending = groups.find((g) => !answered(g));
    if (!pending) {
      await article.waitForTimeout(500);
      continue;
    }
    const option = findNodes(
      pending,
      (n) => attrOf(n, "data-rh-quiz-toast-option") !== null,
    )[0];
    if (option) {
      await clickNode(article, cdp, option);
      await article.waitForTimeout(500);
      // Registration is verified by the next iteration's aria-checked walk;
      // a failed click keeps `pending` on the same group until the deadline.
    } else {
      await article.waitForTimeout(500);
    }
  }
  await pierceClick(article, cdp, "data-rh-quiz-toast-submit", "");
  for (const wait of [2_000, 4_000, 8_000, 15_000]) {
    await article.waitForTimeout(wait);
    const dump = await overlayHtml(cdp);
    const hostCount = await article.evaluate(
      () => document.querySelectorAll("readhead-overlay-root").length,
    );
    console.log(
      `[C5] +${wait}ms hosts=${hostCount} len=${dump.length} quiz=${dump.includes("data-rh-quiz-toast")} review=${dump.includes("data-rh-quiz-toast-review")}`,
    );
    console.log("[C5] tail:", dump.slice(-600).replace(/\s+/g, " "));
    if (dump.includes("data-rh-quiz-toast-review")) break;
  }
  await expectOverlay(/data-rh-quiz-toast-review/, 20_000);

  // REAL evidence: a GRADED record (submitted_at + score) in PostgreSQL —
  // rows are already written at generation time, only submission fills them.
  const rows = psql(
    `SELECT count(*) FROM quiz_records WHERE user_id='${recoveryId}' AND submitted_at IS NOT NULL`,
  );
  expect(Number(rows)).toBeGreaterThanOrEqual(1);
});

// ---------------------------------------------------------------------------
// D1 — bionic + OpenDyslexic re-render, revert restores pristine text
// ---------------------------------------------------------------------------

test("D1: accessibility profile re-renders the page, revert restores it", async () => {
  const before = await article.locator("#p1").textContent();
  const fontBefore = await article.evaluate(
    () => getComputedStyle(document.querySelector<HTMLElement>("#p1")!).fontFamily,
  );
  expect(fontBefore).not.toContain("OpenDyslexic");

  // The popup toggle writes this exact local-first store (FE-41). The bionic
  // wrappers carry `data-rh-bionic-rest`; `data-rh-bionic-skip` marks the
  // EXCLUDED containers (nav etc.) and does not exist on a plain article.
  await panel.evaluate(() =>
    chrome.storage.local.set({
      readhead_accessibility: {
        dyslexia_font: true,
        bionic_reading: true,
        font_size_delta: 0,
        line_spacing: 1,
        high_contrast: false,
      },
    }),
  );
  await expect(article.locator("[data-rh-bionic-rest]").first()).toBeVisible({ timeout: 10_000 });
  await expect(article.locator("html[data-rh-a11y]")).toHaveCount(1);
  await expect
    .poll(() =>
      article.evaluate(
        () => getComputedStyle(document.querySelector<HTMLElement>("#p1")!).fontFamily,
      ),
    )
    .toContain("OpenDyslexic");
  // No text is ever lost — bionic wrapping preserves every character.
  expect(await article.locator("#p1").textContent()).toBe(before);

  await panel.evaluate(() =>
    chrome.storage.local.set({
      readhead_accessibility: {
        dyslexia_font: false,
        bionic_reading: false,
        font_size_delta: 0,
        line_spacing: 1,
        high_contrast: false,
      },
    }),
  );
  await expect(article.locator("[data-rh-bionic-rest]")).toHaveCount(0, { timeout: 10_000 });
  await expect(article.locator("html[data-rh-a11y]")).toHaveCount(0);
  await expect
    .poll(() =>
      article.evaluate(
        () => getComputedStyle(document.querySelector<HTMLElement>("#p1")!).fontFamily,
      ),
    )
    .not.toContain("OpenDyslexic");
  expect(await article.locator("#p1").textContent()).toBe(before);
});

// ---------------------------------------------------------------------------
// D2 — highlight `<mark data-highlight-id>` + SPA re-hydration from the BE
// ---------------------------------------------------------------------------

test("D2: highlight creates a real mark + record, SPA round-trip re-hydrates", async () => {
  test.setTimeout(120_000);
  await selectParagraph(article, "#p2");
  await pierceClick(article, cdp, "aria-label", "Highlight");
  await expect(article.locator("mark.readhead-highlight").first()).toBeVisible({
    timeout: 20_000,
  });
  const markCount = await article.locator("mark.readhead-highlight").count();
  expect(markCount).toBeGreaterThanOrEqual(1);
  const id = await article
    .locator("mark.readhead-highlight")
    .first()
    .getAttribute("data-highlight-id");
  expect(id).toBeTruthy();
  // REAL evidence: the highlight lives in PostgreSQL for this profile.
  const rows = psql(`SELECT count(*) FROM highlights WHERE user_id='${recoveryId}'`);
  expect(Number(rows)).toBeGreaterThanOrEqual(1);

  // SPA away: marks drop (they belong to the old URL), then re-hydrate from
  // the REAL backend when the reader navigates back.
  await article.evaluate(() => history.pushState({}, "", "/spa-away"));
  await expect(article.locator("mark.readhead-highlight")).toHaveCount(0, { timeout: 15_000 });
  await article.evaluate(() => history.pushState({}, "", "/"));
  await expect(article.locator("mark.readhead-highlight")).toHaveCount(markCount, {
    timeout: 20_000,
  });
  expect(await article.locator("mark.readhead-highlight").first().getAttribute("data-highlight-id")).toBe(id);
});

// ---------------------------------------------------------------------------
// D3 — sensitive preflight blocks the AI request in-page
// ---------------------------------------------------------------------------

test("D3: preflight blocks an AI request containing an API key", async () => {
  test.setTimeout(90_000);
  // The sensitive key lives on its own page (the panel-side preflight scans
  // ALL outbound text incl. page context — a shared page blocks everything).
  await article.goto(`http://localhost:${PORT}/sensitive`);
  await article.waitForTimeout(1_500);
  await selectParagraph(article, "#p3");
  await pierceClick(article, cdp, "aria-label", "Giải thích");
  // The block notice quotes the sensitive-data warning — never a streamed answer.
  const html = await expectOverlay(/nhạy cảm/i, 30_000);
  expect(html).not.toContain("data-rh-quiz-toast-review");
  await article.goto(`http://localhost:${PORT}/`);
  await article.waitForTimeout(1_500);
});

// ---------------------------------------------------------------------------
// D5 — dwell → background POST /reading/history → real DB row
// ---------------------------------------------------------------------------

test("D5: visible dwell posts reading history to the real database", async () => {
  test.setTimeout(150_000);
  const dwellPage = await context.newPage();
  await dwellPage.goto(`http://localhost:${PORT}/?dwell=1`);
  await dwellPage.bringToFront();
  // Gentle reader activity keeps the FE-10 inactivity guard satisfied.
  for (let i = 0; i < 7; i++) {
    await dwellPage.mouse.wheel(0, 60);
    await dwellPage.waitForTimeout(2_000);
  }
  // The recorder fires ONE POST once ≥10s of visible dwell accumulate.
  const query = () =>
    psql(
      `SELECT reading_time_seconds FROM reading_history WHERE user_id='${recoveryId}' AND page_url LIKE '%dwell=1%'`,
    );
  let row = "";
  for (let i = 0; i < 15 && !row; i++) {
    await dwellPage.waitForTimeout(2_000);
    row = query().trim();
  }
  if (!row) {
    // Leave the page (pagehide → flush tick) and give the worker a beat.
    await dwellPage.close();
    for (let i = 0; i < 10 && !row; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      row = query().trim();
    }
  } else {
    await dwellPage.close();
  }
  expect(Number(row || 0)).toBeGreaterThanOrEqual(10);
});

// ---------------------------------------------------------------------------
// D4 — domain blacklist: zero DOM injection; unblocking restores it
// ---------------------------------------------------------------------------

test("D4: blacklisted domain injects nothing, unblocking restores injection", async () => {
  test.setTimeout(120_000);
  // REAL settings write on the BE (portal-side privacy edit).
  const before = await beSettings();
  const block = await fetch(`${USERID_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-User-ID": recoveryId },
    body: JSON.stringify({ version: before.version, blacklisted_domains: ["localhost"] }),
  });
  expect(block.status).toBe(200);
  // The panel boot hydrates BE settings into the shared storage cache the
  // content gate reads — reload, then verify ZERO injection on the domain.
  await panel.reload();
  await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });

  const blocked = await context.newPage();
  await blocked.goto(`http://localhost:${PORT}/?blocked`);
  await blocked.waitForTimeout(2_500);
  expect(await blocked.locator("readhead-overlay-root").count()).toBe(0);
  await expect(blocked.locator("[data-rh-bionic-skip]")).toHaveCount(0);
  await blocked.close();

  // Unblock (real PATCH), panel re-hydrates, injection returns.
  const after = await beSettings();
  const unblock = await fetch(`${USERID_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-User-ID": recoveryId },
    body: JSON.stringify({ version: after.version, blacklisted_domains: [] }),
  });
  expect(unblock.status).toBe(200);
  await panel.reload();
  await expect(panel.locator("[data-rh-panel]")).toBeVisible({ timeout: 15_000 });

  const restored = await context.newPage();
  await restored.goto(`http://localhost:${PORT}/?unblocked`);
  await expect(restored.locator("readhead-overlay-root")).toHaveCount(1, { timeout: 10_000 });
  await restored.close();
});

test.afterAll(async () => {
  await context?.close();
  server?.close();
});
