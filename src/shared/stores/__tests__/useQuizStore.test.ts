/**
 * useQuizStore tests (FE-13) — the quiz state machine, contract error
 * mapping, the per-tab session cache and the client-side history scoping.
 * `api` is mocked — no BE involved; the session cache runs on jsdom's
 * sessionStorage (non-extension environment, per storageAdapter).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly body: { detail: string; code: string; field?: string | null };
    constructor(status: number, body: { detail: string; code: string }) {
      super(body.detail);
      this.status = status;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { api, ApiError } from "@/shared/services/apiClient";
import {
  filterHistoryForPage,
  quizCacheKey,
  useQuizStore,
} from "@/shared/stores/useQuizStore";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import { countWords, MIN_QUIZ_WORDS } from "@/shared/types/quiz";

const apiMock = vi.mocked(api);

const QUESTIONS = [
  { question_id: 1, question_text: "Q1?", options: ["a", "b", "c", "d"] },
  { question_id: 2, question_text: "Q2?", options: ["a", "b", "c", "d"] },
];

const LONG_TEXT = "từ ".repeat(MIN_QUIZ_WORDS + 10);

/** Reset the singleton + its session cache slot between tests. */
async function resetStore(tabId = 1, sessionId = "sess-1"): Promise<void> {
  useQuizStore.setState(useQuizStore.getInitialState());
  sessionStorage.clear();
  await useQuizStore.getState().loadFromCache(tabId, sessionId);
}

beforeEach(async () => {
  apiMock.mockReset();
  usePreflightStore.setState({ block: null });
  await resetStore();
});
afterEach(() => {
  sessionStorage.clear();
});

describe("countWords / eligibility gate", () => {
  it("counts whitespace tokens and ignores blank strings", () => {
    expect(countWords("  a  b\tc\nd ")).toBe(4);
    expect(countWords("   ")).toBe(0);
    expect(MIN_QUIZ_WORDS).toBe(300);
  });
});

describe("generate", () => {
  it("gates < 300 words client-side with the too-short banner (no API call)", async () => {
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: "A",
      pageText: "quá ngắn",
    });
    expect(apiMock).not.toHaveBeenCalled();
    const state = useQuizStore.getState();
    expect(state.status).toBe("idle");
    expect(state.error?.kind).toBe("too-short");
  });

  it("generates: active state with questions + session-cache snapshot", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-1", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: "A",
      pageText: LONG_TEXT,
    });
    const state = useQuizStore.getState();
    expect(state.status).toBe("active");
    expect(state.quizId).toBe("quiz-1");
    expect(state.questions).toHaveLength(2);
    expect(apiMock).toHaveBeenCalledWith("/quiz/generate", expect.objectContaining({ method: "POST" }));

    const cached = sessionStorage.getItem(quizCacheKey(1, "sess-1"));
    expect(cached).not.toBeNull();
    expect(JSON.parse(cached!).status).toBe("active");
  });

  it("F-MODEL-2: modelSelection overrides the request; absent → no provider field", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-2", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: "A",
      pageText: LONG_TEXT,
      modelSelection: { provider: "custom", model: "GLM-5.3-Flash" },
    });
    const withPick = apiMock.mock.calls.find(([path]) => path === "/quiz/generate") as [
      string,
      { json: { provider?: string; model?: string } },
    ];
    expect(withPick[1].json.provider).toBe("custom");
    expect(withPick[1].json.model).toBe("GLM-5.3-Flash");

    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-3", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: "A",
      pageText: LONG_TEXT,
    });
    const withoutPick = apiMock.mock.calls.filter(([path]) => path === "/quiz/generate")[
      1
    ] as unknown as [string, { json: { provider?: string; model?: string } }];
    expect(withoutPick[1].json.provider).toBeUndefined();
    expect(withoutPick[1].json.model).toBeUndefined();
  });

  it("maps 422 UNREPRESENTATIVE_SOURCE → sticky error for the SAME page (no auto-retry)", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(422, { detail: "not representative", code: "UNREPRESENTATIVE_SOURCE" }),
    );
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    expect(useQuizStore.getState().error?.kind).toBe("unrepresentative");

    // Same page → blocked WITHOUT hitting the API again.
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    expect(apiMock).toHaveBeenCalledTimes(1);

    // A different page re-arms the trigger.
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-2", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/b",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    expect(useQuizStore.getState().status).toBe("active");
  });

  it("maps generic failures to an idle state with a banner (never a spinner)", async () => {
    apiMock.mockRejectedValueOnce(new Error("network down"));
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    const state = useQuizStore.getState();
    expect(state.status).toBe("idle");
    expect(state.error?.kind).toBe("generic");
  });
});

describe("FE-16 pre-flight gate", () => {
  const SENSITIVE_TEXT = `${"từ ".repeat(MIN_QUIZ_WORDS + 10)} key sk-abc123def456ghi789jkl12`;

  it("client inspector hit → quiz idle + strong-warning block (no Edit, no generate call)", async () => {
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/sensitive",
      pageTitle: "S",
      pageText: SENSITIVE_TEXT,
    });
    // The /ai/check-sensitive PREVIEW call is allowed; the generate POST is not.
    expect(apiMock.mock.calls.some(([path]) => path === "/quiz/generate")).toBe(false);
    expect(useQuizStore.getState().status).toBe("idle");
    const block = usePreflightStore.getState().block;
    expect(block?.kind).toBe("sensitive");
    if (block?.kind === "sensitive") {
      expect(block.source).toBe("quiz");
      expect(block.editable).toBe(false); // page text is NOT user-editable
    }
  });

  it("override retry re-generates with bypass_protection: true", async () => {
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/sensitive",
      pageTitle: "S",
      pageText: SENSITIVE_TEXT,
    });
    const block = usePreflightStore.getState().block;
    if (block?.kind !== "sensitive") throw new Error("expected sensitive block");
    usePreflightStore.getState().clearBlock();
    apiMock.mockResolvedValueOnce({ quiz_id: "q1", questions: QUESTIONS });
    block.retry();
    await vi.waitFor(() => {
      expect(useQuizStore.getState().status).toBe("active");
    });
    const generateCall = apiMock.mock.calls.find(([path]) => path === "/quiz/generate") as [
      string,
      { json: { bypass_protection?: boolean } },
    ];
    expect(generateCall[1].json.bypass_protection).toBe(true);
  });

  it("400 SENSITIVE_DATA_DETECTED from BE → modal block with the BE preview", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(400, { detail: "blocked", code: "SENSITIVE_DATA_DETECTED" }),
    );
    apiMock.mockResolvedValueOnce({
      is_sensitive: true,
      detected_types: ["credential"],
      redacted_preview: "sk-****…12 found in text",
      blocked_by_policy: true,
    });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/late",
      pageTitle: "L",
      pageText: LONG_TEXT,
    });
    const block = usePreflightStore.getState().block;
    expect(block?.kind).toBe("sensitive");
    if (block?.kind === "sensitive") {
      expect(block.redactedPreview).toBe("sk-****…12 found in text");
      expect(block.source).toBe("quiz");
    }
    expect(useQuizStore.getState().status).toBe("idle");
  });

  it("400 DOMAIN_BLOCKED_BY_PRIVACY → neutral domain state (never an override)", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(400, { detail: "domain", code: "DOMAIN_BLOCKED_BY_PRIVACY" }),
    );
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/blocked",
      pageTitle: "B",
      pageText: LONG_TEXT,
    });
    expect(usePreflightStore.getState().block?.kind).toBe("domain");
    expect(useQuizStore.getState().status).toBe("idle");
  });
});

describe("answer + submit", () => {
  async function startQuiz(): Promise<void> {
    apiMock.mockResolvedValue({ quiz_id: "quiz-1", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    apiMock.mockReset();
  }

  it("selectAnswer records answers and clears the invalid flag", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 2);
    expect(useQuizStore.getState().answers).toEqual({ "1": 2 });
    useQuizStore.setState({ invalidQuestions: [1] });
    useQuizStore.getState().selectAnswer(1, 0);
    expect(useQuizStore.getState().invalidQuestions).toEqual([]);
  });

  it("flags unanswered questions instead of submitting a partial set", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 0);
    await useQuizStore.getState().submit();
    expect(apiMock).not.toHaveBeenCalled();
    expect(useQuizStore.getState().status).toBe("active");
    expect(useQuizStore.getState().invalidQuestions).toEqual([2]);
  });

  it("submits with string keys and grades from the authoritative review", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 0);
    useQuizStore.getState().selectAnswer(2, 3);
    apiMock.mockResolvedValueOnce({
      score: 1,
      total: 2,
      review: [
        { question_id: 1, selected_option: 0, correct_option: 0, is_correct: true, explanation: "đúng" },
        { question_id: 2, selected_option: 3, correct_option: 1, is_correct: false, explanation: "sai" },
      ],
    });
    await useQuizStore.getState().submit();
    const state = useQuizStore.getState();
    expect(state.status).toBe("graded");
    expect(state.result?.score).toBe(1); // correct COUNT, not a percentage
    expect(apiMock).toHaveBeenCalledWith("/quiz/quiz-1/submit", {
      method: "POST",
      json: { answers: { "1": 0, "2": 3 } },
    });
  });

  it("INVALID_ANSWER_SET → reset to the canonical list, never invent ids", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 0);
    useQuizStore.getState().selectAnswer(2, 1);
    apiMock.mockRejectedValueOnce(
      new ApiError(422, { detail: "bad ids", code: "INVALID_ANSWER_SET" }),
    );
    await useQuizStore.getState().submit();
    const state = useQuizStore.getState();
    expect(state.status).toBe("active");
    expect(state.answers).toEqual({});
    expect(state.invalidQuestions).toEqual([1, 2]);
  });

  it("QUIZ_ALREADY_SUBMITTED keeps answers and shows the duplicate banner", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 0);
    useQuizStore.getState().selectAnswer(2, 1);
    apiMock.mockRejectedValueOnce(
      new ApiError(400, { detail: "already", code: "QUIZ_ALREADY_SUBMITTED" }),
    );
    await useQuizStore.getState().submit();
    const state = useQuizStore.getState();
    expect(state.status).toBe("active");
    expect(state.answers).toEqual({ "1": 0, "2": 1 });
    expect(state.error?.kind).toBe("generic");
  });

  it("QUIZ_NOT_FOUND (Privacy-Mode TTL expiry) → idle + not-found", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 0);
    useQuizStore.getState().selectAnswer(2, 1);
    apiMock.mockRejectedValueOnce(new ApiError(404, { detail: "gone", code: "QUIZ_NOT_FOUND" }));
    await useQuizStore.getState().submit();
    const state = useQuizStore.getState();
    expect(state.status).toBe("idle");
    expect(state.error?.kind).toBe("not-found");
  });

  it("temporary submit failure keeps local answers (contract: don't drop)", async () => {
    await startQuiz();
    useQuizStore.getState().selectAnswer(1, 1);
    useQuizStore.getState().selectAnswer(2, 2);
    apiMock.mockRejectedValueOnce(new Error("503"));
    await useQuizStore.getState().submit();
    const state = useQuizStore.getState();
    expect(state.status).toBe("active");
    expect(state.answers).toEqual({ "1": 1, "2": 2 });
  });
});

describe("per-tab session cache", () => {
  it("restores an active snapshot into the right tab slot", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-9", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    useQuizStore.getState().selectAnswer(1, 2);

    // Simulate the panel re-mounting on the same tab+session.
    useQuizStore.setState(useQuizStore.getInitialState());
    const restored = await useQuizStore.getState().loadFromCache(1, "sess-1");
    expect(restored).toBe(true);
    const state = useQuizStore.getState();
    expect(state.status).toBe("active");
    expect(state.quizId).toBe("quiz-9");
    expect(state.answers).toEqual({ "1": 2 });
    expect(state.cacheKey).toBe(quizCacheKey(1, "sess-1"));
  });

  it("a stuck 'submitting' snapshot resumes as active (never a dead spinner)", async () => {
    sessionStorage.setItem(
      quizCacheKey(2, "sess-2"),
      JSON.stringify({
        status: "submitting",
        quizId: "quiz-x",
        questions: QUESTIONS,
        answers: { "1": 0 },
        result: null,
        error: null,
        invalidQuestions: [],
      }),
    );
    const restored = await useQuizStore.getState().loadFromCache(2, "sess-2");
    expect(restored).toBe(true);
    expect(useQuizStore.getState().status).toBe("active");
  });

  it("empty/foreign slots initialize a fresh state bound to the new key", async () => {
    const restored = await useQuizStore.getState().loadFromCache(3, "sess-3");
    expect(restored).toBe(false);
    expect(useQuizStore.getState().status).toBe("idle");
    expect(useQuizStore.getState().cacheKey).toBe(quizCacheKey(3, "sess-3"));
  });

  it("reset clears quiz data but keeps the cache slot binding", async () => {
    apiMock.mockResolvedValueOnce({ quiz_id: "quiz-1", questions: QUESTIONS });
    await useQuizStore.getState().generate({
      pageUrl: "https://x.test/a",
      pageTitle: null,
      pageText: LONG_TEXT,
    });
    useQuizStore.getState().reset();
    const state = useQuizStore.getState();
    expect(state.status).toBe("idle");
    expect(state.questions).toEqual([]);
    expect(state.cacheKey).toBe(quizCacheKey(1, "sess-1"));
  });
});

describe("openPreview (unsubmitted history — read-only)", () => {
  it("renders questions without result and marks previewMode", () => {
    useQuizStore.getState().openPreview(QUESTIONS);
    const state = useQuizStore.getState();
    expect(state.previewMode).toBe(true);
    expect(state.status).toBe("graded");
    expect(state.result).toBeNull();
    expect(state.questions).toEqual(QUESTIONS);
  });

  it("closePreview restores a renderable idle state (owner report 14/12)", () => {
    useQuizStore.getState().openPreview(QUESTIONS);
    useQuizStore.getState().closePreview();
    const state = useQuizStore.getState();
    expect(state.previewMode).toBe(false);
    // openPreview leaves status "graded" + result null — only clearing
    // previewMode used to render an EMPTY card. Exiting a preview must
    // land on idle (the history list's section), never a dead state.
    expect(state.status).toBe("idle");
    expect(state.questions).toEqual([]);
    expect(state.result).toBeNull();
  });
});

describe("filterHistoryForPage (client-side tab scoping)", () => {
  const items = [
    { id: "1", page_url: "https://x.test/a", page_title: "Article A", score: 3, total_questions: 5 },
    { id: "2", page_url: "https://x.test/b/", page_title: "Article B", score: null, total_questions: 4 },
    { id: "3", page_url: "https://y.test/a", page_title: null, score: 1, total_questions: 5 },
  ];

  it("matches by normalized page_url (trailing slash / other pages excluded)", () => {
    const filtered = filterHistoryForPage(items, "https://x.test/a/", "Article A");
    expect(filtered.map((item) => item.id)).toEqual(["1"]);
  });

  it("matches by title when URLs differ (title-only fallback)", () => {
    const filtered = filterHistoryForPage(
      [...items, { id: "4", page_url: "https://mirror.test/a", page_title: "article a" }],
      "https://other.test/zzz",
      "Article A",
    );
    // Item 1 matches via title fallback; item 4 via the mirrored URL title.
    expect(filtered.map((item) => item.id)).toEqual(["1", "4"]);
  });

  it("never matches on empty titles (no cross-page leak)", () => {
    const filtered = filterHistoryForPage(items, "https://z.test/none", null);
    expect(filtered).toEqual([]);
  });
});

/**
 * Owner report 14/12: history review for SUBMITTED quizzes. The BE detail
 * carries the marked review (selected/correct/is_correct/explanation) —
 * the store must rebuild the graded state from it WITHOUT touching the
 * active tab's cached in-progress quiz.
 */
describe("openReviewFromHistory (owner report 14/12)", () => {
  const DETAIL = {
    id: "q-history",
    page_url: "https://other.test/b",
    page_title: "Other Page",
    is_submitted: true,
    created_at: "2026-12-14T05:34:35Z",
    submitted_at: "2026-12-14T05:34:40Z",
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
        explanation: "Đáp án đúng là B.",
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
  };

  it("rebuilds the graded state from the marked-review detail", () => {
    useQuizStore.setState(useQuizStore.getInitialState());
    useQuizStore.getState().openReviewFromHistory(DETAIL);
    const state = useQuizStore.getState();
    expect(state.status).toBe("graded");
    expect(state.previewMode).toBe(false);
    expect(state.result?.score).toBe(1);
    expect(state.result?.total).toBe(2);
    expect(state.result?.review).toEqual([
      { question_id: 1, selected_option: 0, correct_option: 1, is_correct: false, explanation: "Đáp án đúng là B." },
      { question_id: 2, selected_option: 1, correct_option: 1, is_correct: true, explanation: "Chính xác." },
    ]);
    expect(state.questions).toHaveLength(2);
  });

  it("never writes the tab cache (in-progress slot stays untouched)", () => {
    useQuizStore.setState(useQuizStore.getInitialState());
    useQuizStore.setState({ cacheKey: quizCacheKey(1, "sess-1") });
    useQuizStore.getState().openReviewFromHistory(DETAIL);
    expect(sessionStorage.getItem(quizCacheKey(1, "sess-1"))).toBeNull();
  });
});
