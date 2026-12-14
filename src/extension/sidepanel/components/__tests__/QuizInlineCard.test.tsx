/**
 * FE-36 — QuizInlineCard: the CLIENT-SIDE quiz card rendered as a chat-flow
 * turn. Data is fetched live from `GET /quiz/{id}` (acceptance: correct
 * data after reload); grade once; explicit terminal states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QuizInlineCard } from "@/extension/sidepanel/components/QuizInlineCard";
import { api } from "@/shared/services/apiClient";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    readonly body: { detail: string; code: string; field?: string | null; [key: string]: unknown };
    constructor(
      status: number,
      body: { detail: string; code: string; field?: string | null; [key: string]: unknown },
    ) {
      super(body.detail);
      this.status = status;
      this.code = body.code;
      this.field = body.field ?? null;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

const apiMock = vi.mocked(api);

const UNSUBMITTED_DETAIL = {
  id: "qz-1",
  page_url: "https://example.com/a",
  page_title: "Bài viết",
  is_submitted: false,
  created_at: "2026-12-08T00:00:00Z",
  submitted_at: null,
  score: null,
  total: null,
  questions: [
    { question_id: 1, question_text: "Câu 1?", options: ["A", "B"] },
    { question_id: 2, question_text: "Câu 2?", options: ["X", "Y"] },
  ],
};

beforeEach(() => {
  apiMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("data loading (acceptance: card đúng dữ liệu sau reload)", () => {
  it("fetches GET /quiz/{id} on mount and renders the interactive questions", async () => {
    apiMock.mockResolvedValue(UNSUBMITTED_DETAIL);
    render(<QuizInlineCard quizId="qz-1" questionCount={2} />);

    await waitFor(() => {
      expect(screen.getByText(/Câu 1\?/)).toBeTruthy();
    });
    expect(apiMock).toHaveBeenCalledWith("/quiz/qz-1");
    expect(screen.getByText(/2 câu hỏi/)).toBeTruthy();
    const submit = screen.getByRole("button", { name: /Nộp bài/ }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("404 QUIZ_NOT_FOUND (Privacy TTL) → 'This quiz is no longer available'", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock.mockRejectedValue(new ApiError(404, { code: "QUIZ_NOT_FOUND", detail: "expired" }));
    render(<QuizInlineCard quizId="qz-gone" questionCount={3} />);

    await waitFor(() => {
      expect(screen.getByTestId("unavailable")).toBeTruthy();
    });
  });

  it("submitted detail (reloaded card) → score banner, NO answer options", async () => {
    apiMock.mockResolvedValue({
      ...UNSUBMITTED_DETAIL,
      is_submitted: true,
      score: 1,
      total: 2,
      submitted_at: "2026-12-08T01:00:00Z",
    });
    render(<QuizInlineCard quizId="qz-1" questionCount={2} />);

    await waitFor(() => {
      expect(screen.getByTestId("submitted")).toBeTruthy();
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.getByTestId("submitted").textContent).toContain("1/2");
  });
});

describe("submit-once flow", () => {
  it("answers all → submit → review from the submit response", async () => {
    apiMock
      .mockResolvedValueOnce(UNSUBMITTED_DETAIL)
      .mockResolvedValueOnce({
        score: 2,
        total: 2,
        review: [
          { question_id: 1, selected_option: 0, correct_option: 0, is_correct: true, explanation: "Chính xác" },
          { question_id: 2, selected_option: 1, correct_option: 1, is_correct: true, explanation: null },
        ],
      });
    render(<QuizInlineCard quizId="qz-1" questionCount={2} />);

    await waitFor(() => {
      expect(screen.getByText(/Câu 1\?/)).toBeTruthy();
    });
    const radios = screen.getAllByRole("radio");
    fireEvent.click(radios[0]); // Q1 → A
    fireEvent.click(radios[2]); // Q2 → X (index 2 = Q2's first option)
    fireEvent.click(screen.getByRole("button", { name: /Nộp bài/ }));

    await waitFor(() => {
      expect(screen.getByTestId("review")).toBeTruthy();
    });
    expect(apiMock).toHaveBeenLastCalledWith("/quiz/qz-1/submit", {
      method: "POST",
      json: { answers: { "1": 0, "2": 0 } },
    });
    expect(screen.getByTestId("review").textContent).toContain("2/2");
    expect(screen.getByTestId("review").textContent).toContain("Chính xác");
  });

  it("400 QUIZ_ALREADY_SUBMITTED → re-syncs to the submitted detail view", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock
      .mockResolvedValueOnce(UNSUBMITTED_DETAIL)
      .mockRejectedValueOnce(new ApiError(400, { code: "QUIZ_ALREADY_SUBMITTED", detail: "dup" }))
      .mockResolvedValueOnce({
        ...UNSUBMITTED_DETAIL,
        is_submitted: true,
        score: 0,
        total: 2,
      });
    render(<QuizInlineCard quizId="qz-1" questionCount={2} />);

    await waitFor(() => {
      expect(screen.getByText(/Câu 1\?/)).toBeTruthy();
    });
    const radios = screen.getAllByRole("radio");
    fireEvent.click(radios[0]);
    fireEvent.click(radios[2]);
    fireEvent.click(screen.getByRole("button", { name: /Nộp bài/ }));

    await waitFor(() => {
      expect(screen.getByTestId("submitted")).toBeTruthy();
    });
    // The duplicate-submit error re-fetched the authoritative detail.
    expect(apiMock).toHaveBeenCalledTimes(3);
    expect(apiMock).toHaveBeenLastCalledWith("/quiz/qz-1");
  });
});
