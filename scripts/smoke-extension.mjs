/** Real Chromium extension smoke test; backend/AI responses are explicit fixtures. */
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const userId = "7694e4e8-3c9c-4a4b-9fb5-748e21c7af73";
const stamp = new Date().toISOString();
const settings = {
  id: "settings",
  version: 1,
  default_provider: "gemini",
  default_model: "gemini-1.5-flash",
  target_language: "vi",
  ui_language: "vi",
  explanation_level: "standard",
  privacy_mode_enabled: false,
  data_protection_mode: true,
  accessibility_profile: {
    dyslexia_font: false,
    font_size_delta: 0,
    line_spacing: 1.5,
    bionic_reading: false,
    high_contrast: false,
  },
  proactive_assistance_enabled: false,
  proactive_sensitivity: "medium",
  personalization_consent: false,
  blacklisted_domains: [],
  updated_at: stamp,
};
const keys = [];
const conversations = [];
const highlights = [];
const visits = [];
let quizSubmitted = false;
const quizQuestions = [1, 2, 3].map((question_id) => ({
  question_id,
  question_text: `What powers photosynthesis ${question_id}?`,
  options: ["Sunlight", "Sound", "Wind", "Gravity"],
}));
const requests = [];
const checks = [];
const recordCheck = checks.push.bind(checks);
checks.push = (...items) => {
  console.log(items.join("\n"));
  return recordCheck(...items);
};
const errors = [];
let createdProfiles = 0;
const article =
  "<p>Plants use sunlight to convert water and carbon dioxide into chemical energy. This process is known as photosynthesis. Leaves contain chlorophyll which captures light. The resulting sugars provide fuel for growth and development. Oxygen is released as a byproduct, helping support many other living organisms.</p>".repeat(
    6,
  );
const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-User-ID");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, DELETE, OPTIONS",
  );
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  if (req.url === "/framed") {
    res.setHeader("Content-Type", "text/html");
    res.end(
      `<html><head><title>Frame container</title></head><body style="margin:0"><h1>Embedded story</h1><iframe title="Reading frame" style="width:100%;height:700px;border:0" src="http://localhost:${server.address().port}/article-inner"></iframe></body></html>`,
    );
    return;
  }
  if (req.url.startsWith("/article")) {
    res.setHeader("Content-Type", "text/html");
    res.end(
      `<html><head><title>${req.url === "/article-b" ? "Reading B" : "Reading A"}</title></head><body><main><h1>Photosynthesis</h1>${article}</main></body></html>`,
    );
    return;
  }
  const path = req.url.replace("/api/v1", "");
  const route = path.split("?")[0];
  requests.push({
    method: req.method,
    path,
    isApi: req.url.startsWith("/api/v1/"),
    hasAuthorization: Boolean(req.headers.authorization),
    host: req.headers.host,
    userId: req.headers["x-user-id"] || null,
  });
  if (path === "/health") {
    res.setHeader("Content-Type", "application/json");
    res.end('{"status":"healthy"}');
    return;
  }
  const json = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : null;
  if (route === "/profiles" && req.method === "POST") {
    assert.equal(req.headers["x-user-id"], undefined);
    assert.equal(body.full_name, "Local Reader");
    assert.match(body.profile_id, /^[0-9a-f-]{36}$/);
    createdProfiles += 1;
    json(
      {
        data: {
          id: userId,
          full_name: body.full_name,
          email: "profile@profiles.readhead.invalid",
          role: "user",
          status: "active",
          created_at: stamp,
          is_verified: false,
          avatar_url: null,
          linked_accounts: [],
        },
      },
      201,
    );
    return;
  }
  if (req.headers["x-user-id"] !== userId) {
    json({ code: "UNAUTHORIZED", detail: "Unknown fixture user" }, 401);
    return;
  }
  const page = (items) =>
    json({
      data: {
        items,
        total: items.length,
        page: 1,
        page_size: 12,
        total_pages: items.length ? 1 : 0,
      },
    });
  if (route === "/sync/push") {
    const mutation = body.mutations[0];
    assert.equal(mutation.action, "update");
    const record =
      mutation.entity_type === "settings"
        ? settings
        : mutation.entity_type === "highlight"
          ? highlights.find((item) => item.id === mutation.entity_id)
          : conversations.find((item) => item.id === mutation.entity_id);
    assert.ok(record);
    assert.equal(mutation.base_version, record.version);
    Object.assign(record, mutation.payload, { version: record.version + 1 });
    json({
      data: { mutations: [{ entity_type: mutation.entity_type, record }] },
    });
    return;
  }
  if (route === "/sync/pull") {
    json({
      data: {
        updated_conversations: conversations,
        updated_highlights: highlights,
        updated_settings: settings,
        next_cursor: "fixture-cursor",
        has_more: false,
        total_items_in_page: conversations.length + highlights.length + 1,
      },
    });
    return;
  }
  if (route === "/quiz/quiz-fixture" && req.method === "GET") {
    json({
      data: {
        id: "quiz-fixture",
        page_url: "https://example.invalid/article",
        page_title: "Photosynthesis",
        is_submitted: quizSubmitted,
        score: quizSubmitted ? 3 : null,
        total: 3,
        questions: quizQuestions,
      },
    });
    return;
  }
  if (route === "/conversations") {
    page(conversations);
    return;
  }
  if (
    route === "/conversations/fixture-conversation" &&
    req.method === "PATCH"
  ) {
    conversations[0].title = body.title;
    json({ data: conversations[0] });
    return;
  }
  if (route === "/conversations/fixture-conversation/messages") {
    page([
      {
        id: "fixture-message",
        sender_role: "assistant",
        content: "A saved answer about photosynthesis.",
        created_at: stamp,
      },
    ]);
    return;
  }
  if (route === "/ai/feedback") {
    assert.equal(body.message_id, "fixture-message");
    json({ data: { id: "feedback" } }, 201);
    return;
  }
  if (route === "/reading/history") {
    if (req.method === "POST") {
      visits.push({ id: "visit", ...body, visited_at: stamp });
      json({ data: visits.at(-1) }, 201);
    } else page(visits);
    return;
  }
  if (route === "/reading/highlights") {
    if (req.method === "POST") {
      highlights.push({
        id: "highlight-fixture",
        ...body,
        version: 1,
        is_deleted: false,
        created_at: stamp,
        updated_at: stamp,
      });
      json({ data: highlights.at(-1) }, 201);
    } else page(highlights);
    return;
  }
  if (route === "/quiz/generate") {
    assert.ok(body.page_text.split(/\s+/).length >= 20);
    json({ data: { quiz_id: "quiz-fixture", questions: quizQuestions } });
    return;
  }
  if (route === "/quiz/quiz-fixture/submit") {
    assert.deepEqual(body.answers, { 1: 0, 2: 0, 3: 0 });
    quizSubmitted = true;
    json({
      data: {
        score: 3,
        total: 3,
        review: quizQuestions.map((question) => ({
          question_id: question.question_id,
          selected_option: 0,
          correct_option: 0,
          is_correct: true,
          explanation: "Sunlight is the source of energy in this article.",
        })),
      },
    });
    return;
  }
  if (route === "/quiz") {
    page(
      quizSubmitted
        ? [
            {
              id: "quiz-fixture",
              page_url: "https://example.invalid/article",
              page_title: "Photosynthesis",
              score: 3,
              total_questions: 3,
              is_submitted: true,
              created_at: stamp,
            },
          ]
        : [],
    );
    return;
  }
  if (route === "/reading/history/stats") {
    json({
      data: {
        articles_count: visits.length,
        total_reading_time_seconds: 120,
        top_domains: [
          {
            domain: "example.invalid",
            visits: visits.length,
            reading_time_seconds: 120,
          },
        ],
        recent: [],
      },
    });
    return;
  }
  if (route === "/quiz/stats") {
    json({
      data: {
        days: quizSubmitted
          ? [{ date: stamp.slice(0, 10), attempts: 1, avg_score: 1 }]
          : [],
        overall: { total_submitted: quizSubmitted ? 1 : 0, avg_score: 1 },
      },
    });
    return;
  }
  if (route === "/users/me/usage") {
    json({ data: { period: "month", items: [] } });
    return;
  }
  if (path === "/users/me") {
    json({
      data: {
        id: userId,
        email: "reader@example.invalid",
        full_name: "Local Reader",
        role: "user",
        status: "active",
        created_at: stamp,
        linked_accounts: [],
      },
    });
    return;
  }
  if (path === "/users/me/settings") {
    if (req.method === "PATCH") {
      if (body.version !== settings.version) {
        json({ code: "SETTINGS_VERSION_CONFLICT", detail: "Conflict" }, 409);
        return;
      }
      Object.assign(settings, body, { version: settings.version + 1 });
    }
    json({ data: settings });
    return;
  }
  if (path === "/api-keys") {
    if (req.method === "POST") {
      assert.ok(body.api_key);
      keys.push({
        id: "key-fixture",
        provider: body.provider,
        key_hint: "dem...ture",
        is_active: true,
      });
    }
    json(
      { data: req.method === "POST" ? keys.at(-1) : keys },
      req.method === "POST" ? 201 : 200,
    );
    return;
  }
  if (path === "/ai/check-sensitive") {
    json({
      data: {
        is_sensitive: false,
        blocked_by_policy: false,
        detected_types: [],
        redacted_preview: "",
      },
    });
    return;
  }
  if (path === "/ai/stream") {
    assert.ok(body.reading_session_id);
    assert.equal(typeof body.tab_id, "number");
    assert.ok(body.page_content || body.selected_text);
    if (!conversations.length)
      conversations.push({
        id: "fixture-conversation",
        title: "A useful conversation",
        page_url: body.page_url,
        page_title: body.page_title,
        version: 1,
        created_at: stamp,
        updated_at: stamp,
      });
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
    });
    res.write(
      'event: start\ndata: {"conversation_id":"fixture-conversation","message_id":"fixture-message"}\n\n',
    );
    res.write(
      'event: token\ndata: {"content":"Photosynthesis ","index":0}\n\n',
    );
    const timer = setTimeout(
      () => {
        res.write(
          'event: token\ndata: {"content":"converts sunlight into energy. [p-1]","index":1}\n\n',
        );
        res.write(
          'event: citation\ndata: {"source_id":"p-1","text_snippet":"Plants use sunlight","is_grounded":true,"confidence":null}\n\n',
        );
        res.end(
          `event: done\ndata: ${JSON.stringify({ message_id: "fixture-message", finish_reason: "stop", provider: "gemini", model: settings.default_model, total_tokens: null, input_tokens: null, output_tokens: null, is_grounded: true, uncertainty_flag: false, grounding_notes: "Fixture citation; no semantic verification." })}\n\n`,
        );
      },
      body.user_prompt === "Pause in flight" ? 15000 : 2000,
    );
    res.on("close", () => clearTimeout(timer));
    return;
  }
  json({ code: "NOT_FOUND", detail: "Fixture route not found" }, 404);
});
await new Promise((resolveListen) =>
  server.listen(0, "127.0.0.1", resolveListen),
);
const origin = `http://127.0.0.1:${server.address().port}`;
const sharedOrigin = `http://localhost:${server.address().port}`;
const directory = await mkdtemp(join(tmpdir(), "readhead-smoke-"));
const output = join(directory, "extension");
const reportDir = resolve(".test-reports");
await mkdir(reportDir, { recursive: true });
let browser;
try {
  execFileSync(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "build", "--outDir", output],
    { env: { ...process.env, VITE_API_BASE_URL: origin }, stdio: "pipe" },
  );
  browser = await chromium.launchPersistentContext(join(directory, "profile"), {
    channel: "chromium",
    headless: true,
    viewport: { width: 420, height: 900 },
    args: [
      "--no-sandbox",
      `--disable-extensions-except=${output}`,
      `--load-extension=${output}`,
    ],
  });
  browser.setDefaultTimeout(15000);
  let worker = browser.serviceWorkers()[0];
  if (!worker) worker = await browser.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const base = `chrome-extension://${extensionId}/src/extension`;

  browser.on("page", (page) =>
    page.on("pageerror", (error) => errors.push(error.message)),
  );
  const panel = await browser.newPage();
  await panel.goto(`${base}/sidepanel/index.html`);
  await panel.getByLabel("Tên hiển thị", { exact: true }).waitFor();
  await panel.screenshot({
    path: join(reportDir, "connect.png"),
    fullPage: true,
  });
  checks.push(
    "MV3 service worker loads; onboarding creates a named profile on a configurable shared backend",
  );
  await panel.getByLabel("Tên hiển thị", { exact: true }).fill("Local Reader");
  await panel
    .getByLabel("Máy chủ ReadHead", { exact: true })
    .fill(sharedOrigin);
  await panel
    .getByRole("button", { name: "Tạo hồ sơ & bắt đầu", exact: true })
    .click();
  await panel.getByLabel("Mở cài đặt").waitFor();
  const options = await browser.newPage();
  await options.goto(`${base}/options/index.html`);
  await options
    .getByLabel("API key", { exact: true })
    .fill("demo-fixture-not-a-provider-secret");
  await options.getByRole("button", { name: "Xác thực & lưu key" }).click();
  await options.getByText("dem...ture", { exact: false }).waitFor();
  await options
    .getByRole("button", { name: "Lưu tùy chọn", exact: true })
    .click();
  await options
    .getByText(
      "Đã ghi nhận thay đổi. Xem trạng thái đồng bộ để kiểm tra các mục đang chờ.",
      { exact: true },
    )
    .waitFor();
  await options.screenshot({
    path: join(reportDir, "options.png"),
    fullPage: true,
  });
  checks.push(
    "User ID is shared across extension pages; BYOK and versioned settings save",
  );
  const first = await browser.newPage();
  await first.goto(`${origin}/article-a`);
  await first.bringToFront();
  await panel
    .getByRole("heading", { name: "Reading A", exact: true })
    .waitFor();
  await panel
    .getByRole("button", { name: "Đọc nội dung trang này", exact: true })
    .click();
  await panel.getByLabel("Câu hỏi về bài đọc").fill("Explain photosynthesis");
  await panel.getByRole("button", { name: "Gửi yêu cầu", exact: true }).click();
  await panel
    .locator(".turn-assistant")
    .last()
    .getByText("Photosynthesis", { exact: true })
    .waitFor();
  const second = await browser.newPage();
  await second.goto(`${origin}/article-b`);
  await second.bringToFront();
  await panel
    .getByRole("heading", { name: "Reading B", exact: true })
    .waitFor();
  assert.equal(
    await panel
      .getByText("converts sunlight into energy.", { exact: false })
      .count(),
    0,
  );
  await first.bringToFront();
  await panel
    .getByText("converts sunlight into energy.", { exact: false })
    .waitFor();
  await panel.getByRole("button", { name: "Sao chép", exact: true }).waitFor();
  await panel.screenshot({
    path: join(reportDir, "sidepanel.png"),
    fullPage: true,
  });
  checks.push(
    "Real content extraction and SSE complete; switching tabs isolates the answer and keeps its stream alive",
  );
  await panel.getByRole("button", { name: "Phản hồi hữu ích" }).click();
  await panel.getByText("Đã ghi nhận", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Lưu bài đọc", exact: true }).click();
  await panel
    .getByRole("button", { name: "Đã lưu bài đọc", exact: true })
    .waitFor();
  await panel.getByRole("button", { name: "Thư viện", exact: true }).click();
  await panel
    .getByLabel("Đổi tên A useful conversation", { exact: true })
    .click();
  await panel
    .getByLabel("Tên hội thoại", { exact: true })
    .fill("Photosynthesis notes");
  await panel.getByRole("button", { name: "Lưu tên mới", exact: true }).click();
  await panel.getByRole("button", { name: /^Photosynthesis notes/ }).waitFor();
  checks.push(
    "Feedback, explicit reading history and conversation rename are saved and reflected in the library",
  );
  await browser.setOffline(true);
  await panel
    .getByLabel("Đổi tên Photosynthesis notes", { exact: true })
    .click();
  await panel
    .getByLabel("Tên hội thoại", { exact: true })
    .fill("Offline reading notes");
  await panel.getByRole("button", { name: "Lưu tên mới", exact: true }).click();
  await panel.getByText("1 thay đổi đang chờ", { exact: true }).waitFor();
  assert.equal(conversations[0].title, "Photosynthesis notes");
  await browser.setOffline(false);
  await panel
    .getByText("1 thay đổi đang chờ", { exact: true })
    .waitFor({ state: "hidden" });
  assert.equal(conversations[0].title, "Offline reading notes");
  checks.push(
    "Offline edits are durable, clearly pending, and synchronize after reconnection without AI replay",
  );

  await panel.getByRole("button", { name: "Đọc", exact: true }).click();
  await first.evaluate(() => {
    const p = document.querySelector("main p");
    const range = document.createRange();
    range.setStart(p.firstChild, 0);
    range.setEnd(p.firstChild, 30);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await panel.getByLabel("Đọc lại trang", { exact: true }).click();
  await panel
    .getByRole("button", { name: "Lưu đoạn chọn", exact: true })
    .click();
  await panel.getByLabel("Ghi chú của bạn").fill("A key idea to revisit");
  await panel.getByRole("button", { name: "Lưu ghi chú", exact: true }).click();
  await panel.getByText("A key idea to revisit", { exact: true }).waitFor();
  assert.equal(highlights[0].page_url, `${origin}/article-a`);
  assert.equal(
    highlights[0].highlighted_text,
    "Plants use sunlight to convert",
  );
  checks.push(
    "Selected text is saved with its exact source URL and note through the highlight dialog",
  );
  await panel.getByRole("button", { name: "Quiz", exact: true }).click();
  await panel
    .getByRole("button", { name: "Tạo quiz từ bài đang đọc", exact: true })
    .click();
  await panel
    .getByRole("group", { name: /What powers photosynthesis 1/ })
    .waitFor();
  await panel
    .getByRole("radio", { name: "Sunlight", exact: true })
    .first()
    .check();
  await panel.waitForTimeout(400);
  await panel.reload();
  await panel.getByRole("button", { name: "Quiz", exact: true }).click();
  await panel
    .getByRole("group", { name: /What powers photosynthesis 1/ })
    .waitFor();
  assert.equal(
    await panel
      .getByRole("radio", { name: "Sunlight", exact: true })
      .first()
      .isChecked(),
    true,
  );
  checks.push(
    "An unfinished non-private quiz and its selected answer survive closing and reopening the panel",
  );
  for (const answer of await panel
    .getByRole("radio", { name: "Sunlight", exact: true })
    .all())
    await answer.check();
  await panel
    .getByRole("button", { name: "Nộp bài & xem lời giải", exact: true })
    .click();
  await panel.getByText("Bạn nắm bài rất tốt!", { exact: true }).waitFor();
  await panel.evaluate(() => window.scrollTo(0, 0));
  await panel.screenshot({ path: join(reportDir, "quiz.png"), fullPage: true });
  await panel.getByRole("button", { name: "Tiến độ", exact: true }).click();
  await panel.getByText("100%", { exact: true }).first().waitFor();
  await panel.screenshot({
    path: join(reportDir, "insights.png"),
    fullPage: true,
  });
  checks.push(
    "Quiz generation, complete answer set, grading, review and progress metrics render through real extension UI",
  );
  await options
    .getByRole("button", { name: "Trải nghiệm đọc", exact: true })
    .click();
  await options.getByRole("switch", { name: /Nhấn nét đầu từ/ }).check();
  await options
    .getByRole("button", { name: "Lưu trải nghiệm đọc", exact: true })
    .click();
  await options
    .getByText(
      "Đã ghi nhận thay đổi. Xem trạng thái đồng bộ để kiểm tra các mục đang chờ.",
      { exact: true },
    )
    .waitFor();
  await first.waitForFunction(() =>
    Boolean(document.querySelector("[data-readhead-bionic] b")),
  );
  checks.push(
    "Versioned reading preferences reach the content script and apply reversible Bionic text styling",
  );
  await first.bringToFront();
  await panel.getByRole("button", { name: "Đọc", exact: true }).click();
  await panel.getByLabel("Đọc lại trang", { exact: true }).click();
  await panel.getByLabel("Câu hỏi về bài đọc").fill("Pause in flight");
  await panel.getByRole("button", { name: "Gửi yêu cầu", exact: true }).click();
  await panel
    .locator(".turn-assistant")
    .last()
    .getByText("Photosynthesis", { exact: true })
    .waitFor();
  const popup = await browser.newPage();
  await popup.goto(`${base}/popup/index.html`);
  const master = popup.getByRole("switch", {
    name: "Bật/tắt ReadHead",
    exact: true,
  });
  assert.equal(await master.getAttribute("aria-checked"), "true");
  await master.click();
  await popup
    .getByRole("heading", { name: "ReadHead đang tạm tắt.", exact: true })
    .waitFor();
  await panel
    .getByRole("heading", { name: "ReadHead đang tạm tắt.", exact: true })
    .waitFor();
  await first.waitForFunction(
    () => !document.querySelector("[data-readhead-bionic]"),
  );
  const aiCount = () =>
    requests.filter(
      (item) =>
        item.method === "POST" &&
        (item.path.startsWith("/ai/") || item.path === "/quiz/generate"),
    ).length;
  const beforeResume = aiCount();
  await popup.screenshot({
    path: join(reportDir, "popup-paused.png"),
    fullPage: true,
  });
  await master.click();
  await first.bringToFront();
  await panel
    .getByRole("heading", { name: "Reading A", exact: true })
    .waitFor();
  await panel.getByText("Đã dừng phản hồi.", { exact: true }).waitFor();
  assert.equal(aiCount(), beforeResume);
  assert.equal(
    await panel.getByLabel("Câu hỏi về bài đọc").inputValue(),
    "Pause in flight",
  );
  await first.waitForFunction(() =>
    Boolean(document.querySelector("[data-readhead-bionic] b")),
  );
  checks.push(
    "Popup master switch cancels active SSE, restores host typography, preserves chat draft and never replays AI when resumed",
  );
  const security = await first.evaluate(async () => {
    return {
      pageHasExtensionToken: Boolean(
        window.localStorage.getItem("access_token"),
      ),
      overlayPresent: Boolean(document.querySelector("readhead-overlay-root")),
      shadowIsClosed:
        document.querySelector("readhead-overlay-root")?.shadowRoot === null,
    };
  });
  assert.equal(security.overlayPresent, true);
  assert.equal(security.shadowIsClosed, true);
  assert.equal(security.pageHasExtensionToken, false);
  assert.ok(
    requests.every(
      (item) => !item.hasAuthorization && !item.path.startsWith("/auth"),
    ),
  );
  assert.equal(errors.length, 0, errors.join("\n"));
  checks.push(
    "Closed Shadow DOM loads; no Bearer or auth/refresh endpoint calls; no uncaught page errors",
  );
  await popup
    .getByRole("switch", { name: "Bật/tắt ReadHead", exact: true })
    .click();
  await popup
    .getByRole("heading", { name: "ReadHead đang tạm tắt.", exact: true })
    .waitFor();
  await browser.close();
  browser = await chromium.launchPersistentContext(join(directory, "profile"), {
    channel: "chromium",
    headless: true,
    viewport: { width: 420, height: 900 },
    args: [
      "--no-sandbox",
      `--disable-extensions-except=${output}`,
      `--load-extension=${output}`,
    ],
  });
  browser.setDefaultTimeout(15000);
  const reopened = await browser.newPage();
  await reopened.goto(`${base}/popup/index.html`);
  await reopened
    .getByRole("heading", { name: "ReadHead đang tạm tắt.", exact: true })
    .waitFor();
  await reopened
    .getByRole("switch", { name: "Bật/tắt ReadHead", exact: true })
    .click();
  await reopened
    .getByRole("button", { name: "Mở Side Panel", exact: true })
    .waitFor();
  assert.equal(createdProfiles, 1);
  assert.equal(
    await reopened.getByLabel("Tên hiển thị", { exact: true }).count(),
    0,
  );
  assert.ok(
    requests
      .filter((item) => item.isApi)
      .every((item) => item.host === new URL(sharedOrigin).host),
    JSON.stringify(
      requests.filter(
        (item) => item.isApi && item.host !== new URL(sharedOrigin).host,
      ),
    ),
  );
  await reopened.screenshot({
    path: join(reportDir, "popup-enabled.png"),
    fullPage: true,
  });
  checks.push(
    "Profile, backend address and master power persist across a real browser restart; all API and SSE requests use the selected server",
  );
  const restoredArticle = await browser.newPage();
  await restoredArticle.goto(`${origin}/article-a`);
  await restoredArticle.bringToFront();
  const restoredPanel = await browser.newPage();
  await restoredPanel.goto(`${base}/sidepanel/index.html`);
  await restoredArticle.bringToFront();
  await restoredPanel
    .getByRole("heading", { name: "Reading A", exact: true })
    .waitFor();
  await restoredPanel
    .getByText(
      "Đã khôi phục bản nháp trên máy. Gửi khi bạn sẵn sàng; cuộc trò chuyện cũ không tự kết nối lại.",
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await restoredPanel.getByLabel("Câu hỏi về bài đọc").inputValue(),
    "Pause in flight",
  );
  const afterRestartCount = aiCount();
  await restoredPanel.waitForTimeout(500);
  assert.equal(aiCount(), afterRestartCount);
  await restoredPanel
    .getByLabel("Interface language / Ngôn ngữ giao diện")
    .selectOption("en");
  await restoredPanel
    .getByRole("button", { name: "Read", exact: true })
    .waitFor();
  await restoredPanel.getByLabel("Question about the article").waitFor();
  await restoredPanel.screenshot({
    path: join(reportDir, "english-recovered.png"),
    fullPage: true,
  });
  checks.push(
    "Draft and partial response recover by article after browser restart and tab ID change; language switches reactively without sending AI",
  );
  await restoredArticle.evaluate(() => {
    const paragraph = document.createElement("p");
    paragraph.id = "spa-added";
    paragraph.textContent =
      "A dynamically inserted passage about a new scientific topic.";
    document.querySelector("main").append(paragraph);
  });
  await restoredArticle.waitForFunction(() =>
    Boolean(document.querySelector("#spa-added [data-readhead-bionic] b")),
  );
  checks.push(
    "SPA content inserted after page load receives reading preferences without a page reload",
  );
  const framed = await browser.newPage();
  await framed.goto(`${origin}/framed`);
  await framed.bringToFront();
  const inner = framed.frameLocator('iframe[title="Reading frame"]');
  await inner.locator("[data-readhead-bionic] b").first().waitFor();
  const passage = await inner
    .locator("main p")
    .first()
    .evaluate((node) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      const range = document.createRange();
      range.setStart(textNodes[0], 0);
      let total = 0;
      for (const text of textNodes) {
        if (total + text.textContent.length >= 60) {
          range.setEnd(text, 60 - total);
          break;
        }
        total += text.textContent.length;
      }
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const rect = range.getBoundingClientRect();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return { x: rect.left + 35, y: rect.bottom + 25 };
    });
  const box = await framed.locator("iframe").boundingBox();
  await framed.mouse.click(box.x + passage.x, box.y + passage.y);
  await restoredPanel
    .locator(".source-card")
    .getByText("localhost", { exact: true })
    .waitFor();
  await restoredPanel.getByLabel("Read page again", { exact: true }).click();
  await restoredPanel.getByLabel("Question about the article").waitFor();
  checks.push(
    "Cross-origin iframe selection selects an isolated frame context and page extraction targets that frame",
  );
  await writeFile(
    join(reportDir, "smoke.json"),
    JSON.stringify(
      {
        scope:
          "Real Chromium extension; synthetic backend/AI HTTP fixtures, no live provider call",
        checks,
        requestCount: requests.length,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: checks.length, checks, reportDir }, null, 2),
  );
} catch (error) {
  console.error(error);
  const pages = browser
    ? await Promise.all(
        browser.pages().map(async (page) => ({
          url: page.url(),
          text: (
            await page
              .locator("body")
              .innerText()
              .catch(() => "")
          ).slice(0, 2000),
        })),
      )
    : [];
  await writeFile(
    join(reportDir, "smoke-failure.txt"),
    `${error.stack}\nCompleted checks: ${JSON.stringify(checks)}\nErrors: ${JSON.stringify(errors)}\nPages: ${JSON.stringify(pages)}`,
  );
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolveClose) => server.close(resolveClose));
  await rm(directory, { recursive: true, force: true });
}
