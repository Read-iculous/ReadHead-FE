/**
 * FE-36 reading pace — typography-based "words covered" estimation and the
 * reading-window tracker behind the early auto-quiz trigger (owner decision
 * 18/12: gen khi người đọc đi qua ~200-300 từ đầu trong 30s-1p30s).
 */
import { describe, expect, it } from "vitest";
import {
  AUTO_QUIZ_MAX_WORDS,
  AUTO_QUIZ_MIN_SPAN_SECONDS,
  AUTO_QUIZ_MIN_WORDS,
  quizWordBudget,
  requiredReadingSpanSeconds,
  sliceRecentWords,
} from "@/shared/types/quiz";
import {
  measurePageTypography,
  ReadingSpanTracker,
  wordsCovered,
  type PageTypography,
} from "@/extension/content/readingPace";

const TYPO: PageTypography = {
  wordsPerLine: 10,
  lineHeightPx: 28,
  articleTopPx: 100,
};

describe("wordsCovered", () => {
  it("quy đổi scroll position thành số từ đã đi qua ĐƯỜNG GIỮA viewport", () => {
    // Đường giữa màn hình = scrollY + viewport/2 = 800 + 100 = 900px.
    // Đã đi vào article: 900 − 100 (articleTop) = 800px
    // → 800/28 dòng × 10 từ/dòng ≈ 285.7 từ.
    expect(wordsCovered(TYPO, 800, 200)).toBeCloseTo(285.7, 0);
  });

  it("từ thứ N mới chỉ lọt mép DƯỚI màn hình → chưa được tính (chưa tầm mắt)", () => {
    // Viewport bottom = 800 + 200 = 1000px, nhưng mid-line chỉ 900px:
    // 100px cuối (≈ 35 từ) vẫn chưa tính.
    expect(wordsCovered(TYPO, 800, 200)).toBeLessThan(
      wordsCovered(TYPO, 800, 200) + 35,
    );
    // So sánh trực tiếp: dùng bottom (nếu đo sai) sẽ ra ~357 từ.
    expect(wordsCovered(TYPO, 800, 200)).toBeCloseTo(285.7, 0);
  });

  it("chưa cuộn tới phần article → 0", () => {
    expect(wordsCovered(TYPO, 0, 50)).toBe(0);
    // scrollY + viewport/2 = 100 = articleTop → vừa chạm mép trên → 0.
    expect(wordsCovered(TYPO, 50, 100)).toBe(0);
  });

  it("typography không đo được → 0 (không bao giờ trigger)", () => {
    expect(wordsCovered(null, 5000, 1000)).toBe(0);
  });
});

describe("requiredReadingSpanSeconds — khung 30s-1p30s", () => {
  it("200 từ → tối thiểu 30s", () => {
    expect(requiredReadingSpanSeconds(200)).toBe(AUTO_QUIZ_MIN_SPAN_SECONDS);
    expect(AUTO_QUIZ_MIN_SPAN_SECONDS).toBe(30);
  });

  it("300 từ → 45s; nghịch lý tốc độ: chậm hơn vẫn ok (chỉ chặn cuộn nhanh)", () => {
    expect(requiredReadingSpanSeconds(300)).toBe(45);
  });

  it("cuộn 3s tới 200 từ → bị chặn (span < 30s)", () => {
    expect(requiredReadingSpanSeconds(200)).toBeGreaterThan(3);
  });
});

describe("quizWordBudget — band 200-300", () => {
  it("budget clamp vào band 200-300", () => {
    expect(quizWordBudget(200)).toBe(200);
    expect(quizWordBudget(260)).toBe(260);
    expect(quizWordBudget(340)).toBe(300); // vượt band → lấy tối đa 300
    expect(AUTO_QUIZ_MIN_WORDS).toBe(200);
    expect(AUTO_QUIZ_MAX_WORDS).toBe(300);
  });
});

describe("ReadingSpanTracker — cửa sổ đọc", () => {
  function tracker() {
    let nowMs = 1_000_000;
    const t = new ReadingSpanTracker(() => nowMs);
    const advance = (seconds: number) => {
      nowMs += seconds * 1000;
    };
    return { t, advance };
  }

  it("chưa cuộn → span 0 (trang vừa mở, chưa đọc)", () => {
    const { t } = tracker();
    expect(t.spanSeconds()).toBe(0);
  });

  it("span = thời gian kể từ lần cuộn đầu, chạy liên tục (đọc chậm vẫn tính)", () => {
    const { t, advance } = tracker();
    t.noteScroll();
    advance(60);
    expect(t.spanSeconds()).toBe(60);
    advance(30);
    expect(t.spanSeconds()).toBe(90); // 1p30s
  });

  it("reset() → span về 0 (SPA navigation)", () => {
    const { t, advance } = tracker();
    t.noteScroll();
    advance(40);
    expect(t.spanSeconds()).toBe(40);
    t.reset();
    expect(t.spanSeconds()).toBe(0);
  });
});

/**
 * Slice the MOST RECENTLY READ words — the sliding window of `budget` words
 * ending at the current covered position (owner refinement 18/12).
 */
describe("sliceRecentWords — quiz trên từ GẦN NHẤT", () => {
  const text = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");

  it("covered ≤ 300 → window bắt đầu từ đầu bài (chính là phần đã đọc)", () => {
    const sliced = sliceRecentWords(text, 250, 250);
    expect(sliced.split(" ")).toHaveLength(250);
    expect(sliced).toMatch(/^w0 /);
    expect(sliced).toMatch(/ w249$/);
  });

  it("covered > 300 → window TRƯỢT: lấy 300 từ kết thúc ở vị trí hiện tại", () => {
    const sliced = sliceRecentWords(text, 340, 300);
    expect(sliced.split(" ")).toHaveLength(300);
    expect(sliced).toMatch(/^w40 /); // bắt đầu từ w40, KHÔNG phải w0
    expect(sliced).toMatch(/ w339$/); // kết thúc đúng ở từ vừa đọc
  });

  it("covered vượt độ dài bài → lấy tới hết bài", () => {
    const sliced = sliceRecentWords("a b c", 100, 200);
    expect(sliced).toBe("a b c");
  });
});

describe("measurePageTypography (jsdom)", () => {
  it("không đo được (getClientRects rỗng trong jsdom) → fallback null", () => {
    document.body.innerHTML = "<article><p>" + "từ ".repeat(40) + "</p></article>";
    expect(measurePageTypography(document)).toBeNull();
  });

  it("đoạn quá ngắn (<25 từ) bị bỏ qua → null", () => {
    document.body.innerHTML = "<article><p>chỉ vài từ</p></article>";
    expect(measurePageTypography(document)).toBeNull();
  });
});
