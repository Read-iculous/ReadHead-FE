/**
 * FE-36 — quizGeneration: content-trigger quiz generation with explicit
 * outcome mapping (never throws), client pre-flight (fail-closed), and the
 * ≥N-word gate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/shared/services/sensitiveDataInspector", () => ({
  inspectSensitiveText: vi.fn().mockReturnValue({ is_sensitive: false, matches: [] }),
}));

const setBlockMock = vi.fn();
vi.mock("@/shared/stores/usePreflightStore", () => ({
  usePreflightStore: { getState: () => ({ setBlock: setBlockMock }) },
}));

vi.mock("@/shared/services/preflight", () => ({
  CHECK_SENSITIVE_MAX_CHARS: 150_000,
  redactedPreviewFor: vi.fn().mockResolvedValue("sk-****…"),
}));

import { generateQuiz } from "@/shared/services/quizGeneration";
import { api } from "@/shared/services/apiClient";
import { inspectSensitiveText } from "@/shared/services/sensitiveDataInspector";

const apiMock = vi.mocked(api);
const inspectMock = vi.mocked(inspectSensitiveText);

const BASE_INPUT = {
  pageUrl: "https://example.com/article",
  pageTitle: "Bài viết",
  minWords: 20,
};

beforeEach(() => {
  apiMock.mockReset();
  inspectMock.mockReturnValue({ is_sensitive: false, matches: [] });
  setBlockMock.mockClear();
});

describe("generateQuiz", () => {
  it("below the word gate → too-short WITHOUT any network call", async () => {
    const outcome = await generateQuiz({ ...BASE_INPUT, pageText: "quá ngắn" });
    expect(outcome).toEqual({ ok: false, kind: "too-short", minWords: 20 });
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("sends page_text (capped), page_url and page_title; returns quiz + questions", async () => {
    apiMock.mockResolvedValue({
      quiz_id: "qz-1",
      questions: [
        { question_id: 1, question_text: "Q1", options: ["a", "b"] },
        { question_id: 2, question_text: "Q2", options: ["a", "b", "c"] },
      ],
    });
    const long = "từ ".repeat(50);
    const outcome = await generateQuiz({ ...BASE_INPUT, pageText: long });

    expect(outcome).toEqual({ ok: true, quizId: "qz-1", questions: expect.any(Array) });
    expect(apiMock).toHaveBeenCalledWith("/quiz/generate", {
      method: "POST",
      json: {
        page_url: "https://example.com/article",
        page_text: long.slice(0, 102_400),
        page_title: "Bài viết",
        bypass_protection: undefined,
      },
    });
  });

  it("F-MODEL-2: no explicit pick → the persisted panel ModelSelector choice rides along", async () => {
    apiMock.mockResolvedValue({ quiz_id: "qz-2", questions: [] });
    // The side panel writes this key on every ModelSelector switch (FE-11);
    // content-script triggers (selection quiz, dwell auto-gen, FE-13 chip)
    // have no panel, so they adopt the SAME persisted pick.
    localStorage.setItem(
      "readhead_active_model",
      JSON.stringify({ provider: "gemini", model: "gemini-3.5-flash" }),
    );
    await generateQuiz({ ...BASE_INPUT, pageText: "từ ".repeat(50) });

    const call = apiMock.mock.calls.find(([path]) => path === "/quiz/generate") as unknown as [
      string,
      { json: { provider?: string; model?: string } },
    ];
    expect(call[1].json.provider).toBe("gemini");
    expect(call[1].json.model).toBe("gemini-3.5-flash");

    // No persisted pick → provider/model stay undefined (BE account default).
    localStorage.removeItem("readhead_active_model");
    apiMock.mockClear();
    apiMock.mockResolvedValue({ quiz_id: "qz-3", questions: [] });
    await generateQuiz({ ...BASE_INPUT, pageText: "từ ".repeat(50) });
    const fallback = apiMock.mock.calls.find(([path]) => path === "/quiz/generate") as unknown as [
      string,
      { json: { provider?: string; model?: string } },
    ];
    expect(fallback[1].json.provider).toBeUndefined();
    expect(fallback[1].json.model).toBeUndefined();
  });

  it("local sensitive hit → strong-warning modal + kind 'sensitive', NO network call", async () => {
    inspectMock.mockReturnValue({
      is_sensitive: true,
      matches: [{ type: "api-key", redacted: "sk-****", index: 0, snippet: "sk-abc123", length: 9 }],
    });
    const outcome = await generateQuiz({
      ...BASE_INPUT,
      pageText: "nội dung có sk-abc123 ẩn " + "từ ".repeat(40),
    });

    expect(outcome).toEqual({ ok: false, kind: "sensitive" });
    expect(apiMock).not.toHaveBeenCalled();
    expect(setBlockMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "sensitive", source: "quiz", editable: false }),
    );
  });

  it("BE SENSITIVE_DATA_DETECTED → the same modal (with the BE preview), retry bypasses", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock.mockRejectedValue(
      new ApiError(400, { code: "SENSITIVE_DATA_DETECTED", detail: "sk-**** found" }),
    );
    const outcome = await generateQuiz({ ...BASE_INPUT, pageText: "từ ".repeat(40) });

    expect(outcome).toEqual({ ok: false, kind: "sensitive" });
    expect(setBlockMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "sensitive", source: "quiz" }),
    );
  });

  it("maps DOMAIN_BLOCKED_BY_PRIVACY / UNREPRESENTATIVE_SOURCE / RATE_LIMIT / unknown", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    const err = (code: string, detail = "d") =>
      new ApiError(400, { code, detail });
    const input = { ...BASE_INPUT, pageText: "từ ".repeat(40) };

    apiMock.mockRejectedValueOnce(err("DOMAIN_BLOCKED_BY_PRIVACY", "blocked"));
    apiMock.mockRejectedValueOnce(err("UNREPRESENTATIVE_SOURCE", "too short source"));
    apiMock.mockRejectedValueOnce(new ApiError(429, { code: "RATE_LIMIT_EXCEEDED", detail: "slow down" }));
    apiMock.mockRejectedValueOnce(err("INTERNAL_ERROR", "boom"));
    apiMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(generateQuiz(input)).resolves.toEqual({ ok: false, kind: "domain", detail: "blocked" });
    await expect(generateQuiz(input)).resolves.toEqual({
      ok: false,
      kind: "unrepresentative",
      detail: "too short source",
    });
    await expect(generateQuiz(input)).resolves.toEqual({
      ok: false,
      kind: "rate-limited",
      retryAfterSeconds: null,
    });
    await expect(generateQuiz(input)).resolves.toEqual({ ok: false, kind: "generic", detail: "boom" });
    await expect(generateQuiz(input)).resolves.toEqual({ ok: false, kind: "offline" });
  });

  it("offline (navigator.onLine false) → kind 'offline' without a network call", async () => {
    const original = navigator.onLine;
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    try {
      const outcome = await generateQuiz({ ...BASE_INPUT, pageText: "từ ".repeat(40) });
      expect(outcome).toEqual({ ok: false, kind: "offline" });
      expect(apiMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window.navigator, "onLine", { value: original, configurable: true });
    }
  });
});
