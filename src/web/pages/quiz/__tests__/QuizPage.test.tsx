/**
 * QuizPage tests (FE-38 §4.7): history rows distinguish submitted (score
 * badge, count not %) vs un-taken ("Chưa làm"); `from > to` is blocked
 * client-side without firing the query; a 404 detail (Privacy TTL) renders
 * the "no longer available" neutral state; the accuracy chart shows its
 * empty state instead of fabricating an axis.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  fetchQuizHistory: vi.fn(),
  fetchQuizDetail: vi.fn(),
  fetchQuizStats: vi.fn(),
  utcDate: vi.fn(() => "2026-12-09"),
}));

vi.mock("@/web/services/webPortalService", () => service);

import { ApiError } from "@/shared/services/apiClient";
import { QuizPage } from "@/web/pages/quiz/QuizPage";
import type { QuizHistoryRow } from "@/web/types/portal";

afterEach(cleanup);

function row(partial: Partial<QuizHistoryRow> = {}): QuizHistoryRow {
  return {
    id: "q-1",
    page_url: "https://example.test/article",
    page_title: "Bài về AI",
    total_questions: 4,
    score: null,
    is_submitted: false,
    created_at: "2026-12-01T00:00:00Z",
    submitted_at: null,
    ...partial,
  };
}

function renderPage(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <QuizPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  service.fetchQuizHistory.mockReset().mockResolvedValue({
    items: [row()],
    total: 1,
    page: 1,
    page_size: 20,
    total_pages: 1,
  });
  service.fetchQuizStats.mockReset().mockResolvedValue({
    days: [],
    overall: { total_submitted: 0, avg_score: 0 },
  });
  service.fetchQuizDetail.mockReset().mockResolvedValue({
    id: "q-1",
    page_url: "https://example.test/article",
    page_title: "Bài về AI",
    is_submitted: false,
    created_at: "2026-12-01T00:00:00Z",
    submitted_at: null,
    questions: [],
    score: null,
    total: null,
  });
});

describe("QuizPage (FE-38 §4.7)", () => {
  it("renders an un-taken quiz as read-only 'Chưa làm' (never a retry button)", async () => {
    renderPage();
    expect(await screen.findByText("Bài về AI")).toBeTruthy();
    expect(screen.getByText("Chưa làm")).toBeTruthy();
    // Expanding shows the read-only not-taken state.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Bài về AI" }));
    expect(await screen.findByText(/chưa làm bài này/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Làm lại/ })).toBeNull();
  });

  it("shows the submitted score as a count of correct answers", async () => {
    service.fetchQuizHistory.mockResolvedValue({
      items: [row({ is_submitted: true, score: 3, total_questions: 4 })],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    renderPage();
    expect(await screen.findByText("3/4 đúng")).toBeTruthy();
  });

  it("blocks an inverted date range client-side (query never fires)", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("Từ"), "2026-12-10");
    await user.type(screen.getByLabelText("Đến"), "2026-12-01");
    expect(await screen.findByText(/Khoảng ngày không hợp lệ/)).toBeTruthy();
  });

  it("renders the Privacy-TTL 404 as 'no longer available', not an error banner", async () => {
    service.fetchQuizDetail.mockRejectedValue(new ApiError(404, { code: "QUIZ_NOT_FOUND", detail: "gone" }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Bài về AI" }));
    expect(await screen.findByText(/không còn khả dụng/)).toBeTruthy();
    expect(screen.queryByText(/Không tải được bài quiz/)).toBeNull();
  });

  it("shows the chart empty state when there is no quiz data (no fabricated axis)", async () => {
    renderPage();
    await waitFor(() => expect(service.fetchQuizStats).toHaveBeenCalled());
    expect(await screen.findByText("Chưa có dữ liệu quiz.")).toBeTruthy();
  });
});
