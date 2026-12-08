/**
 * FE-36 — autoQuizGenerator: the dwell + scroll-to-end auto quiz trigger.
 * Every gate is explicit; the acceptance "auto-gen không chạy khi setting
 * tắt (mặc định)" is the FIRST test.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountAutoQuizGenerator,
  type AutoQuizDeps,
} from "@/extension/content/autoQuizGenerator";
import {
  getStorageAdapter,
  setStorageAdapter,
  STORAGE_KEYS,
  type KvStorage,
} from "@/shared/services/storageAdapter";

function mapAdapter(): KvStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async remove(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

vi.mock("@/shared/services/quizGeneration", () => ({
  generateQuiz: vi.fn(),
}));

import { generateQuiz } from "@/shared/services/quizGeneration";

const generateMock = vi.mocked(generateQuiz);

/** A DEPENDENCY SET whose gates all pass (eligible long article). */
function makeDeps(over: Partial<AutoQuizDeps> = {}): AutoQuizDeps & {
  generated: Array<{ quizId: string; questions: unknown[]; url: string }>;
} {
  const generated: Array<{ quizId: string; questions: unknown[]; url: string }> = [];
  const base: AutoQuizDeps = {
    getWordCount: () => 800,
    getUrl: () => "https://example.com/article",
    getTitle: () => "Bài viết dài",
    getPageText: () => "nội dung ".repeat(400),
    getScrollProgress: () => 0.95,
    getDwellSeconds: () => 90,
    isEnabled: () => true,
    onGenerated: (result) => {
      generated.push(result);
    },
  };
  return Object.assign(base, over, { generated });
}

function enableAutoQuiz(): void {
  void getStorageAdapter().set(STORAGE_KEYS.settings, { auto_quiz_enabled: true });
}

beforeEach(() => {
  setStorageAdapter(mapAdapter());
  // The session adapter (web fallback) wraps jsdom's sessionStorage —
  // clearing it resets the one-shot markers between tests.
  window.sessionStorage.clear();
  generateMock.mockReset();
  generateMock.mockResolvedValue({
    ok: true,
    quizId: "qz-1",
    questions: [
      { question_id: 1, question_text: "Q1", options: ["a", "b"] },
      { question_id: 2, question_text: "Q2", options: ["a", "b"] },
    ],
  });
});

describe("gates", () => {
  it("ACCEPTANCE: setting auto_quiz_enabled tắt (mặc định) → không bao giờ gen", async () => {
    // No settings record at all (default OFF) → no generation.
    const deps = makeDeps();
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
    expect(deps.generated).toHaveLength(0);
  });

  it("setting auto_quiz_enabled: true → gen khi đủ mọi gate", async () => {
    await enableAutoQuiz();
    const deps = makeDeps();
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(deps.generated[0]).toMatchObject({
        quizId: "qz-1",
        url: "https://example.com/article",
      });
    });
    expect(generateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pageUrl: "https://example.com/article",
        pageTitle: "Bài viết dài",
        minWords: 300,
      }),
    );
  });

  it("bài ngắn (<300 từ) → không gen (bài dài only)", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getWordCount: () => 120 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("chưa cuộn tới cuối (92%) → không gen", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getScrollProgress: () => 0.7 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("dwell chưa đủ (45s) → không gen", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getDwellSeconds: () => 10 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("master switch OFF → không gen", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ isEnabled: () => false });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("không trích xuất được trang (pageText null) → không gen", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getPageText: () => null });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });
});

describe("one-shot per article per browser session", () => {
  it("đánh dấu bài đã gen trong session storage → evaluate lại không gen lần 2", async () => {
    await enableAutoQuiz();
    const deps = makeDeps();
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(deps.generated).toHaveLength(1);
    });

    controller.evaluate();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(generateMock).toHaveBeenCalledTimes(1);
    expect(deps.generated).toHaveLength(1);
    // The marker NEVER lands in the LOCAL adapter (session-scoped only).
    expect(await getStorageAdapter().keys()).not.toContain("readhead.autoquiz");
  });

  it("generation FAILED → reservation released (a later evaluate can retry)", async () => {
    await enableAutoQuiz();
    generateMock.mockResolvedValue({ ok: false, kind: "generic", detail: "boom" });
    const deps = makeDeps();
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).toHaveBeenCalledTimes(1);
    });
    // Next evaluate retries (no marker kept for failures).
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).toHaveBeenCalledTimes(2);
    });
    expect(deps.generated).toHaveLength(0);
  });

  it("dispose → evaluate trở thành no-op", async () => {
    await enableAutoQuiz();
    const deps = makeDeps();
    const controller = mountAutoQuizGenerator(deps);
    controller.dispose();
    controller.evaluate();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(generateMock).not.toHaveBeenCalled();
  });
});
