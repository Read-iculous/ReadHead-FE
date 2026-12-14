/**
 * FE-36 — QuizToast: the interactive in-page quiz (answer on the toast,
 * submit-once, explicit terminal states, "Xem trong hội thoại").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountQuizToast,
  type QuizToastController,
  type QuizToastState,
} from "@/extension/content/QuizToast";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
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

const base: QuizToastState = {
  quizId: "qz-1",
  sourceLabel: "Quiz",
  questions: [
    { question_id: 1, question_text: "Thủ đô của Việt Nam?", options: ["Hà Nội", "Huế"] },
    { question_id: 2, question_text: "2 + 2 = ?", options: ["3", "4"] },
  ],
};

let shadow: ShadowRoot;
let viewInConversation: () => void;
let controller: QuizToastController;

function mount(): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  shadow = container.attachShadow({ mode: "open" });
  viewInConversation = vi.fn() as unknown as () => void;
  const raw = mountQuizToast({ shadow, onViewInConversation: viewInConversation });
  controller = {
    show: (state) => act(() => raw.show(state)),
    dismiss: () => act(() => raw.dismiss()),
    isOpen: () => raw.isOpen(),
  };
}

/** Answer every question by selecting the FIRST option of each. */
function answerAll(): void {
  const groups = shadow.querySelectorAll<HTMLElement>("[role='radiogroup']");
  groups.forEach((group) => {
    fireEvent.click(group.querySelector("button")!);
  });
}

beforeEach(() => {
  document.body.innerHTML = "";
  apiMock.mockReset();
  mount();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("render + answering", () => {
  it("renders all questions; submit disabled until every question is answered", () => {
    controller.show(base);

    expect(shadow.querySelectorAll("[data-rh-quiz-toast]")).toHaveLength(1);
    expect(shadow.querySelectorAll("[data-rh-quiz-toast-option]")).toHaveLength(4);
    const submit = shadow.querySelector("[data-rh-quiz-toast-submit]") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    answerAll();
    expect(submit.disabled).toBe(false);
  });

  it("submit → POST with string-keyed answers + review with score", async () => {
    apiMock.mockResolvedValue({
      score: 2,
      total: 2,
      review: [
        { question_id: 1, selected_option: 0, correct_option: 0, is_correct: true, explanation: "Đúng" },
        { question_id: 2, selected_option: 0, correct_option: 1, is_correct: false, explanation: "Sai rồi" },
      ],
    });
    controller.show(base);

    answerAll();
    fireEvent.click(shadow.querySelector("[data-rh-quiz-toast-submit]") as HTMLButtonElement);

    await waitFor(() => {
      expect(shadow.querySelector("[data-rh-quiz-toast-review]")).toBeTruthy();
    });
    expect(apiMock).toHaveBeenCalledWith("/quiz/qz-1/submit", {
      method: "POST",
      json: { answers: { "1": 0, "2": 0 } },
    });
    expect(shadow.querySelector("[data-rh-quiz-toast]")!.textContent).toContain("2/2");
  });
});

describe("terminal states (grade once / Privacy TTL)", () => {
  it("400 QUIZ_ALREADY_SUBMITTED → already-submitted notice (no crash)", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock.mockRejectedValue(new ApiError(400, { code: "QUIZ_ALREADY_SUBMITTED", detail: "dup" }));
    controller.show(base);

    answerAll();
    fireEvent.click(shadow.querySelector("[data-rh-quiz-toast-submit]") as HTMLButtonElement);

    await waitFor(() => {
      expect(shadow.querySelector("[data-rh-quiz-toast-already]")).toBeTruthy();
    });
  });

  it("404 QUIZ_NOT_FOUND (Privacy TTL hết) → 'no longer available'", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock.mockRejectedValue(new ApiError(404, { code: "QUIZ_NOT_FOUND", detail: "expired" }));
    controller.show(base);

    answerAll();
    fireEvent.click(shadow.querySelector("[data-rh-quiz-toast-submit]") as HTMLButtonElement);

    await waitFor(() => {
      expect(shadow.querySelector("[data-rh-quiz-toast-unavailable]")).toBeTruthy();
    });
  });
});

describe("single slot + open-in-conversation", () => {
  it("a NEW quiz replaces the previous one (single slot)", () => {
    controller.show(base);
    controller.show({ ...base, quizId: "qz-2", sourceLabel: "Tự động" });
    expect(controller.isOpen()).toBe(true);
    expect(shadow.querySelectorAll("[data-rh-quiz-toast]")).toHaveLength(1);
  });

  it("'Xem trong hội thoại' → closes the toast + opens the chat surface", () => {
    controller.show(base);
    fireEvent.click(shadow.querySelector("[data-rh-quiz-toast-open]") as HTMLButtonElement);
    expect(viewInConversation).toHaveBeenCalledTimes(1);
    expect(controller.isOpen()).toBe(false);
  });

  it("close button dismisses without calling view-in-conversation", () => {
    controller.show(base);
    fireEvent.click(shadow.querySelector("[data-rh-quiz-toast-close]") as HTMLButtonElement);
    expect(controller.isOpen()).toBe(false);
    expect(viewInConversation).not.toHaveBeenCalled();
  });
});
