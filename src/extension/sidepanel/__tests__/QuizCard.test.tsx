/**
 * QuizCard tests (FE-13) — trigger/submit/review rendering, error banners,
 * read-only preview and per-tab cache restore on mount. `api` is mocked —
 * no BE involved; the store + session cache are the REAL implementations
 * (jsdom sessionStorage backend).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly body: { detail: string; code: string };
    constructor(status: number, body: { detail: string; code: string }) {
      super(body.detail);
      this.status = status;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { api } from "@/shared/services/apiClient";
import { useQuizStore } from "@/shared/stores/useQuizStore";
import { QuizCard } from "@/extension/sidepanel/components/QuizCard";import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const apiMock = vi.mocked(api);

const QUESTIONS = [
  { question_id: 1, question_text: "Thủ đô của Việt Nam?", options: ["Huế", "Hà Nội", "Đà Nẵng", "TP.HCM"] },
  { question_id: 2, question_text: "2 + 2 = ?", options: ["3", "4", "5", "6"] },
];

const LONG_TEXT = "nội dung ".repeat(400);

/** Act-wrapped microtask flush (zustand updates must land inside act). */
async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function mount(overrides: Partial<Parameters<typeof QuizCard>[0]> = {}): void {
  render(
    <QuizCard
      tabId={1}
      readingSessionId="sess-1"
      pageUrl="https://x.test/a"
      pageTitle="Article A"
      pageText={LONG_TEXT}
      generateToken={0}
      onClose={() => undefined}
      {...overrides}
    />,
  );
}

beforeEach(async () => {
  apiMock.mockReset();
  useQuizStore.setState(useQuizStore.getInitialState());
  sessionStorage.clear();
  await useQuizStore.getState().loadFromCache(1, "sess-1");
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("idle surface", () => {
  it("renders the explainer and the generate button", () => {
    mount();
    expect(screen.getByRole("button", { name: /Tạo bài kiểm tra/ })).toBeTruthy();
    expect(screen.getByText(/3–5 câu hỏi/)).toBeTruthy();
  });

  it("disables generation without article text and explains why", () => {
    mount({ pageText: null });
    const button = screen.getByRole("button", { name: /Tạo bài kiểm tra/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/Chưa có nội dung bài viết/)).toBeTruthy();
  });

  it("clicking generate with a short article shows the too-short banner (no API)", async () => {
    mount({ pageText: "ngắn quá" });
    fireEvent.click(screen.getByRole("button", { name: /Tạo bài kiểm tra/ }));
    await flush();
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/quá ngắn/);
  });

  it("clicking generate creates the quiz and shows the progress indicator", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-1", questions: QUESTIONS });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Tạo bài kiểm tra/ }));
    await flush();
    expect(screen.getByText("Câu 0/2")).toBeTruthy();
    expect(screen.getByText(/Thủ đô của Việt Nam\?/)).toBeTruthy();
  });
});

describe("answer → submit → review", () => {
  async function startActive(): Promise<void> {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-1", questions: QUESTIONS });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Tạo bài kiểm tra/ }));
    await flush();
  }

  it("submitting with unanswered questions highlights them (no API call)", async () => {
    await startActive();
    fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
    await flush();
    expect(apiMock).toHaveBeenCalledTimes(1); // only the generate call
    expect(screen.getByRole("alert").textContent).toMatch(/chưa trả lời/);
  });

  it("full answers submit and render the graded review with score + explanations", async () => {
    await startActive();
    // Question text sits outside the <label> — pick radios per fieldset.
    const fieldsets = document.querySelectorAll("[data-rh-quiz-question]");
    fireEvent.click(fieldsets[0].querySelectorAll("input")[1]); // Hà Nội
    fireEvent.click(fieldsets[1].querySelectorAll("input")[1]); // 4
    apiMock.mockResolvedValueOnce({
      score: 2,
      total: 2,
      review: [
        { question_id: 1, selected_option: 1, correct_option: 1, is_correct: true, explanation: "Đúng rồi." },
        { question_id: 2, selected_option: 1, correct_option: 1, is_correct: true, explanation: "Đơn giản." },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
    await flush();
    expect(screen.getByText("2/2")).toBeTruthy();
    expect(document.querySelectorAll("[data-rh-quiz-explanation]").length).toBe(2);
    // Options lock after grading — radios are disabled.
    const radios = document.querySelectorAll('input[type="radio"]') as NodeListOf<HTMLInputElement>;
    expect(Array.from(radios).every((radio) => radio.disabled)).toBe(true);
  });
});

describe("read-only preview", () => {
  it("shows the not-taken banner with all options disabled", () => {
    useQuizStore.getState().openPreview(QUESTIONS);
    mount();
    expect(screen.getByText(/đã được tạo nhưng chưa được làm/)).toBeTruthy();
    const radios = document.querySelectorAll('input[type="radio"]') as NodeListOf<HTMLInputElement>;
    expect(radios.length).toBeGreaterThan(0);
    expect(Array.from(radios).every((radio) => radio.disabled)).toBe(true);
  });
});

describe("cache restore + completion-prompt token", () => {
  it("restores an active quiz from the tab slot instead of showing idle", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-7", questions: QUESTIONS });
    useQuizStore.getState().generate({ pageUrl: "https://x.test/a", pageTitle: null, pageText: LONG_TEXT });
    await flush();
    useQuizStore.setState(useQuizStore.getInitialState());

    mount(); // effect re-loads from sessionStorage
    await flush();
    expect(screen.getByText("Câu 0/2")).toBeTruthy();
    expect(useQuizStore.getState().quizId).toBe("quiz-7");
  });

  it("generateToken > 0 auto-generates once when no cache was restored", async () => {
    apiMock.mockResolvedValue({ quiz_id: "quiz-8", questions: QUESTIONS });
    mount({ generateToken: 1 });
    await flush();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(useQuizStore.getState().quizId).toBe("quiz-8");
  });

  it("generateToken does NOT overwrite a restored cached quiz", async () => {
    apiMock.mockResolvedValue({ quiz_id: "quiz-9", questions: QUESTIONS });
    useQuizStore.getState().generate({ pageUrl: "https://x.test/a", pageTitle: null, pageText: LONG_TEXT });
    await flush();
    useQuizStore.setState(useQuizStore.getInitialState());

    apiMock.mockClear(); // only the POST-submit mount effect is under test
    mount({ generateToken: 3 });
    await flush();
    expect(apiMock).not.toHaveBeenCalled(); // restored → no generation
    expect(useQuizStore.getState().quizId).toBe("quiz-9");
  });
});

describe("history toggle", () => {
  const HISTORY_PAGE = {
    items: [
      {
        id: "h-1",
        page_url: "https://x.test/a",
        page_title: "Article A",
        total_questions: 2,
        score: 1,
        is_submitted: true,
        created_at: "2026-12-08T00:00:00Z",
        submitted_at: "2026-12-08T00:01:00Z",
      },
      {
        id: "h-2",
        page_url: "https://other.test/b",
        page_title: "Other page",
        total_questions: 5,
        score: null,
        is_submitted: false,
        created_at: "2026-12-08T00:00:00Z",
        submitted_at: null,
      },
    ],
    total: 2,
    page: 1,
    page_size: 50,
    total_pages: 1,
  };

  /**
   * Owner decision 14/12 (supersedes the FE-13 page-only default): the list
   * opens on "Tất cả" so quizzes taken on OTHER pages stay reviewable.
   */
  it("defaults to the account-wide scope — other pages' quizzes are listed", async () => {
    apiMock.mockResolvedValue(HISTORY_PAGE);
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Xem lịch sử/ }));
    await flush();

    const rows = document.querySelectorAll("[data-rh-quiz-history-row]");
    expect(rows).toHaveLength(2);
    expect(screen.getByText("Other page")).toBeTruthy();
    expect(screen.getByText("Article A")).toBeTruthy();
  });

  it("'Trang này' restores the client-side page filter", async () => {
    apiMock.mockResolvedValue(HISTORY_PAGE);
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Xem lịch sử/ }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Trang này" }));
    await flush();

    const rows = document.querySelectorAll("[data-rh-quiz-history-row]");
    expect(rows).toHaveLength(1); // FE-13 scoping kept only THIS page
    expect(rows[0].textContent).toContain("1/2");
    expect(screen.queryByText("Other page")).toBeNull();
  });

  /**
   * Owner report 14/12: a SUBMITTED history row opens the full marked
   * review (BE detail carries per-answer review data — the outdated FE
   * comment claimed otherwise).
   */
  it("clicking a submitted row opens the marked review from the BE detail", async () => {
    apiMock
      .mockResolvedValueOnce(HISTORY_PAGE)
      .mockResolvedValueOnce({
        id: "h-1",
        page_url: "https://x.test/a",
        page_title: "Article A",
        is_submitted: true,
        created_at: "2026-12-08T00:00:00Z",
        submitted_at: "2026-12-08T00:01:00Z",
        score: 1,
        total: 2,
        questions: [
          {
            question_id: 1,
            question_text: "Q1?",
            options: ["a", "b"],
            selected_option: 0,
            correct_option: 1,
            is_correct: false,
            explanation: "Đáp án đúng là b.",
          },
          {
            question_id: 2,
            question_text: "Q2?",
            options: ["a", "b"],
            selected_option: 1,
            correct_option: 1,
            is_correct: true,
            explanation: "Chính xác.",
          },
        ],
      });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Xem lịch sử/ }));
    await flush();

    const submittedRow = document.querySelectorAll("[data-rh-quiz-history-row]")[0];
    fireEvent.click(submittedRow);
    await flush();

    expect(apiMock).toHaveBeenCalledWith("/quiz/h-1");
    const state = useQuizStore.getState();
    expect(state.status).toBe("graded");
    expect(state.result?.review).toHaveLength(2);
    // The marked review renders (score + per-question correctness markers).
    expect(document.querySelector("[data-rh-quiz-review]")).toBeTruthy();
    expect(document.querySelector("[data-rh-quiz-graded]")).toBeTruthy();
  });
});
