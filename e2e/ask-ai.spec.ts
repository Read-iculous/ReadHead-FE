/**
 * FE-32 journey 2 (VAL-02) — Ask AI on a page: SSE stream to completion
 * (FE-11/FE-12), plus the VAL-03/04/05 error-path journeys.
 */
import { expect, test } from "@playwright/test";
import path from "node:path";
import {
  defaultAuthedSeeds,
  launchExtensionContext,
  openPanelIn,
  type PanelRig,
} from "./fixtures/harness";
import {
  installMockBackend,
  shouldUseMockBackend,
  type MockBackend,
} from "./fixtures/mock-backend";

test.skip(!shouldUseMockBackend(), "mock-only journey (staging mode drives the real BE)");

const STREAM_KEY = "POST /api/v1/ai/stream";

const rigs: PanelRig[] = [];
test.afterEach(async () => {
  await Promise.allSettled(rigs.splice(0).map((rig) => rig.close()));
});

async function launch(backendOptions: Parameters<typeof installMockBackend>[1] = {}): Promise<{
  rig: PanelRig;
  backend: MockBackend;
}> {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `ask-ai-${Date.now()}-${Math.random().toString(36).slice(2)}`),
  );
  const backend = installMockBackend(context, backendOptions);
  const rig = await openPanelIn(context, defaultAuthedSeeds());
  rigs.push(rig);
  return { rig, backend };
}

async function ask(page: PanelRig["page"], question: string): Promise<void> {
  await page.locator("[data-rh-composer-input]").fill(question);
  await page.locator("[data-rh-composer-send]").click();
}

test("happy path: streamed tokens render, citation pill appears, done metadata renders", async () => {
  const { rig, backend } = await launch();
  const { page } = rig;

  await ask(page, "Tóm tắt chương này giúp tôi");

  // The turn streams to completion; assertions poll on rendered text.
  const answer = page.locator("[data-rh-message]").last();
  await expect(answer).toContainText("Chương này giải thích kiến trúc");
  await expect(page.locator("[data-rh-citation]").first()).toHaveAttribute(
    "aria-label",
    /p-1/,
  );
  await expect(page.locator("[data-rh-token-chip]")).toContainText("42");
  expect(backend.count(STREAM_KEY)).toBe(1);

  // The request went out as a real AIStreamRequest for the fixture page.
  const body = backend.lastBody(STREAM_KEY) as { user_prompt?: string; page_url?: string };
  expect(body.user_prompt).toContain("Tóm tắt chương này");
  expect(body.page_url).toBe("https://example.com/articles/deep-reading");
});

test("VAL-05: UPSTREAM_KEY_INVALID → banner, partial text preserved, never auto-retried", async () => {
  const { rig, backend } = await launch({
    stream: {
      kind: "error",
      code: "UPSTREAM_KEY_INVALID",
      detail: "Key bị từ chối",
      partialText: "Phần đầu của câu trả lờ",
    },
  });
  const { page } = rig;

  await ask(page, "Kiểm tra banner lỗi key");

  // Red banner (key-invalid → provider-switch hint) renders as an alert.
  await expect(page.getByRole("alert").first()).toBeVisible();

  // Already-streamed text is NEVER discarded on error paths (contract §8).
  await expect(page.locator("[data-rh-message]").last()).toContainText(
    "Phần đầu của câu trả lờ",
  );

  // No auto-retry: exactly one stream request, even after the policy settles.
  await expect
    .poll(() => backend.count(STREAM_KEY), { timeout: 3_000 })
    .toBe(1);
  await page.waitForTimeout(500); // settle window — count must stay at 1
  expect(backend.count(STREAM_KEY)).toBe(1);
});

test("VAL-04: pasted credential → block modal, nothing streams until explicit override", async () => {
  const { rig, backend } = await launch();
  const { page } = rig;

  // sk- + ≥20 body chars → local inspector hit (no request leaves the device).
  await ask(page, "key của tôi là sk-abcdefghijklmnopqrstuvwx");

  await expect(page.locator("[data-rh-sensitive-modal]")).toBeVisible();
  await expect(page.locator("[data-rh-sensitive-matches]")).toBeVisible();
  expect(backend.count(STREAM_KEY)).toBe(0);

  // "Override & Send Anyway" is an EXPLICIT user action — one request, once.
  await page.locator("[data-rh-sensitive-override]").click();
  await expect
    .poll(() => backend.count(STREAM_KEY), { timeout: 5_000 })
    .toBe(1);
  await page.waitForTimeout(400);
  expect(backend.count(STREAM_KEY)).toBe(1);
});

test("fail-closed pre-flight: check-sensitive 500 blocks the send and nothing streams", async () => {
  const { rig, backend } = await launch({ sensitive: "unavailable" });
  const { page } = rig;

  await ask(page, "Câu hỏi bình thường khi scan hỏng");

  await expect(page.locator("[data-rh-preflight-unavailable]")).toBeVisible();
  expect(backend.count(STREAM_KEY)).toBe(0);
  await page.waitForTimeout(400);
  expect(backend.count(STREAM_KEY)).toBe(0);
});

test("VAL-03: no article snapshot → the quiz card never fabricates a generation, nothing streams", async () => {
  const context = await launchExtensionContext(
    path.join(".test-reports", "e2e-profiles", `val03-${Date.now()}`),
  );
  const backend = installMockBackend(context);
  // No tabContext/article seed: the panel boots WITHOUT an article snapshot
  // (the extraction message bus is not wired into the panel yet — FE-08
  // follow-up), which is exactly the VAL-03 "page not readable" state.
  const rig = await openPanelIn(context, defaultAuthedSeeds());
  rigs.push(rig);

  // Open the quiz card for the fixture tab (explicit toggle, never auto).
  await rig.page.locator("[data-rh-quiz-trigger]").click();
  await expect(rig.page.locator("[data-rh-quiz-card]")).toBeVisible();

  // Generation is impossible without page text: NO AI request pretends the
  // page was read (SYS-FUN-016, OpsCon Scenario 7).
  await rig.page.waitForTimeout(600);
  expect(backend.count("POST /api/v1/ai/stream")).toBe(0);
  expect(backend.count("POST /api/v1/quiz/generate")).toBe(0);
});
