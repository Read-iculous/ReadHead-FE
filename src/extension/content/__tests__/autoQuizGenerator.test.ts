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
    getWordsCovered: () => 250, // đã đọc qua ~250 từ đầu
    getReadingSpanSeconds: () => 60, // trong ~1 phút — pace hợp lý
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
        // Quiz trên đúng đoạn đã đọc (250 từ covered → budget 250 từ).
        pageText: expect.any(String),
        minWords: 200,
      }),
    );
    expect(generateMock.mock.calls[0][0].pageText.split(" ")).toHaveLength(250);
  });

  it("bài ngắn (<200 từ) → không gen (bài dài only)", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getWordCount: () => 120 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("ACCEPTANCE: đọc qua 200-300 từ đầu trong 30s-1p30s → gen quiz trên đúng đoạn đó", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getWordsCovered: () => 210, getReadingSpanSeconds: () => 45 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(deps.generated[0]).toMatchObject({ quizId: "qz-1" });
    });
    // 210 từ covered → quiz dùng đúng 210 từ đầu của bài.
    expect(generateMock.mock.calls[0][0].pageText.split(" ")).toHaveLength(210);
  });

  it("chưa đọc đủ 200 từ đầu → không gen (quá sớm)", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getWordsCovered: () => 120 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("đã cuộn vượt quá 350 từ đầu (bỏ lỡ cửa sổ) → không gen nữa", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getWordsCovered: () => 600, getReadingSpanSeconds: () => 300 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("cuộn quá nhanh tới 250 từ (span 3s < 30s) → không gen", async () => {
    await enableAutoQuiz();
    const deps = makeDeps({ getReadingSpanSeconds: () => 3 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(generateMock).not.toHaveBeenCalled();
    });
  });

  it("đúng band nhưng span 45s < yêu cầu 300 từ (45s) biên → chấp nhận đúng 45s", async () => {
    // 300 từ covered → required span = 300/400×60 = 45s → 45s là đủ (>=).
    await enableAutoQuiz();
    const deps = makeDeps({ getWordsCovered: () => 300, getReadingSpanSeconds: () => 45 });
    const controller = mountAutoQuizGenerator(deps);
    controller.evaluate();
    await vi.waitFor(() => {
      expect(deps.generated[0]).toMatchObject({ quizId: "qz-1" });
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
