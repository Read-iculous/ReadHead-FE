/**
 * Real-backend E2E round 2 — Web Portal on REAL data (zero mock).
 *
 * E4  quiz history (real AI-generated quiz graded through the API),
 * E6  Privacy Center delete-all-history (real rows wiped from PostgreSQL),
 * E7  permission checkboxes persisted through the real settings API,
 * F4  admin Feedback review fed by a real SSE chat turn.
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts --project=portal -g "round2"`
 */
import { test, expect, type Page } from "@playwright/test";
import { ADMIN, JWT_BASE, PORTAL_URL, READER, authHeader, login, psql, sseEvents, streamAI, type Session } from "./helpers";

async function portalLogin(page: Page, email: string, password: string): Promise<void> {
  await page.goto(`${PORTAL_URL}/login`);
  await page.fill("#login-email", email);
  await page.fill("#login-password", password);
  await page.click("button[type=submit]");
  // admins land on /admin/telemetry, users on / — anything but /login means success
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

test.describe("round2 — portal on real data", () => {
  let reader: Session;

  test.beforeAll(async () => {
    reader = await login(READER.email, READER.password);
  });

  test("E4: real AI-generated quiz lands in the portal quiz history", async ({ page }) => {
    const gen = await fetch(`${JWT_BASE}/api/v1/quiz/generate`, {
      method: "POST",
      headers: authHeader(reader),
      body: JSON.stringify({
        page_url: "https://example.com/e2e-quiz",
        page_title: "E2E Quiz source",
        page_text:
          "Đọc sâu là quá trình đọc chú trọng hiểu và ghi nhớ. Nghiên cứu chỉ ra rằng " +
          "đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình vì mắt cần điều hướng " +
          "vật lý qua các trang. Kỹ thuật bionic reading làm đậm các ký tự đầu của từ. " +
          "OpenDyslexic là phông chữ giúp người đọc khó chữ tách biệt dòng nhìn.",
      }),
    });
    expect([200, 201]).toContain(gen.status);
    const quiz = (await gen.json()).data;
    const quizId = quiz.quiz_id as string;
    const questions = quiz.questions as Array<{ question_id: number; options: string[] }>;
    expect(questions.length).toBeGreaterThanOrEqual(1);

    // submit a real attempt (first option everywhere)
    const answers: Record<string, number> = {};
    for (const q of questions) answers[String(q.question_id)] = 0;
    const submit = await fetch(`${JWT_BASE}/api/v1/quiz/${quizId}/submit`, {
      method: "POST",
      headers: authHeader(reader),
      body: JSON.stringify({ answers }),
    });
    expect(submit.status).toBe(200);
    const graded = (await submit.json()).data;
    expect(graded.score).toBeGreaterThanOrEqual(0);

    // REAL evidence: the row exists in PostgreSQL for the reader
    const rows = psql(
      `SELECT count(*) FROM quiz_records WHERE user_id='${psql(`SELECT id FROM users WHERE email='${READER.email}'`)}'`,
    );
    expect(Number(rows)).toBeGreaterThanOrEqual(1);

    // portal UI: /quiz shows the history with the real source title
    await portalLogin(page, READER.email, READER.password);
    await page.goto(`${PORTAL_URL}/quiz`);
    await expect(page.locator('[aria-label="Lịch sử quiz"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("body")).toContainText("E2E Quiz source");
  });

  test("E6: Privacy Center wipes REAL reading history from the database", async ({ page }) => {
    const readerId = psql(`SELECT id FROM users WHERE email='${READER.email}'`);
    for (const url of ["https://example.com/e2e-wipe-1", "https://example.com/e2e-wipe-2"]) {
      const post = await fetch(`${JWT_BASE}/api/v1/reading/history`, {
        method: "POST",
        headers: authHeader(reader),
        body: JSON.stringify({ page_url: url, page_title: "E2E wipe", reading_time_seconds: 42 }),
      });
      expect(post.status).toBe(201);
    }
    const before = psql(`SELECT count(*) FROM reading_history WHERE user_id='${readerId}'`);
    expect(Number(before)).toBeGreaterThanOrEqual(2);

    await portalLogin(page, READER.email, READER.password);
    await page.goto(`${PORTAL_URL}/settings`);
    const center = page.locator("[data-rh-privacy-center]");
    await expect(center).toBeVisible({ timeout: 15_000 });
    await center.getByRole("button", { name: /Xóa lịch sử/ }).click();
    const dialog = page.locator("[role=dialog]");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Xóa lịch sử/ }).click();
    await expect(page.locator("body")).toContainText(/Đã xóa toàn bộ lịch sử/i, { timeout: 15_000 });

    // REAL evidence: the rows are gone from PostgreSQL AND the API agrees
    const after = psql(`SELECT count(*) FROM reading_history WHERE user_id='${readerId}'`);
    expect(Number(after)).toBe(0);
    const api = await fetch(`${JWT_BASE}/api/v1/reading/history`, { headers: authHeader(reader) });
    expect(api.status).toBe(200);
    const items = (await api.json()).data?.items ?? [];
    expect(items.length).toBe(0);
  });

  test("E7: permission checkboxes persist through the real settings API", async ({ page }) => {
    await portalLogin(page, READER.email, READER.password);
    await page.goto(`${PORTAL_URL}/settings`);
    // the mandatory "read page content" box is disabled by design — use the dwell toggle
    const box = page.locator("[data-rh-permission-dwell]");
    await expect(box).toBeVisible({ timeout: 15_000 });
    const initial = await box.isChecked();

    await box.click();
    await expect
      .poll(
        async () => {
          const r = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, { headers: authHeader(reader) });
          return ((await r.json()).data as Record<string, unknown>).dwell_tracking_enabled;
        },
        { timeout: 15_000, intervals: [1_000] },
      )
      .toBe(!initial);

    // UI and API agree after a real reload
    await page.reload();
    await expect(page.locator("[data-rh-permission-dwell]")).toBeVisible();
    expect(await page.locator("[data-rh-permission-dwell]").isChecked()).toBe(!initial);

    // restore
    await page.locator("[data-rh-permission-dwell]").click();
    await expect
      .poll(
        async () => {
          const r = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, { headers: authHeader(reader) });
          return ((await r.json()).data as Record<string, unknown>).dwell_tracking_enabled;
        },
        { timeout: 15_000, intervals: [1_000] },
      )
      .toBe(initial);
  });

  test("F4: real chat feedback surfaces in the admin Feedback review", async ({ page }) => {
    // a REAL chat turn → its assistant message id
    const { body } = await streamAI(reader, {
      task: "chat",
      provider: "gemini",
      page_url: "https://example.com/e2e-feedback",
      page_content: "Đọc sâu giúp ghi nhớ lâu hơn đọc lướt.",
      user_prompt: "Tóm tắt một câu.",
    });
    const start = sseEvents(body).find((e) => e.event === "start");
    expect(start, "SSE stream must emit a start event").toBeTruthy();
    const messageId = JSON.parse(start!.data).message_id as string;

    const fb = await fetch(`${JWT_BASE}/api/v1/ai/feedback`, {
      method: "POST",
      headers: authHeader(reader),
      body: JSON.stringify({
        message_id: messageId,
        rating: "unhelpful",
        report_reason: "inaccurate",
        comment: "E2E real feedback marker 2026",
      }),
    });
    expect(fb.status).toBe(201);

    // admin sees it in the REAL portal (API first)
    const admin = await login(ADMIN.email, ADMIN.password);
    const list = await fetch(`${JWT_BASE}/api/v1/admin/feedback?page=1&page_size=50`, {
      headers: authHeader(admin),
    });
    expect(list.status).toBe(200);
    const items = ((await list.json()).data?.items ?? []) as Array<Record<string, unknown>>;
    expect(JSON.stringify(items)).toContain("E2E real feedback marker 2026");

    // then the real admin UI
    await portalLogin(page, ADMIN.email, ADMIN.password);
    await page.goto(`${PORTAL_URL}/admin/feedback`);
    await expect(page.locator('[aria-label="Xem xét phản hồi"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("body")).toContainText("E2E real feedback marker 2026");
  });
});
