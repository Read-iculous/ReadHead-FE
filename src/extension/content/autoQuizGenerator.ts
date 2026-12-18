/**
 * Auto-gen quiz theo reading pace (FE-36, Spec v2 §4.4, revised 18/12).
 *
 * Khi setting `auto_quiz_enabled` BẬT (mặc định TẮT — opt-in) và người đọc
 * vừa đi qua khoảng 200-300 từ ĐẦU của bài (wordsCovered từ typography đo lúc
 * load — `readingPace.ts`) với tốc độ đọc hợp lý (span cuộn ≥ 30s-1p30s
 * tùy số từ), extension TỰ gen quiz MỘT LẦN trên 200-300 từ GẦN NHẤT vừa
 * đọc (cửa sổ trượt kết thúc ở vị trí hiện tại — `POST /quiz/generate`) → quiz toast + card trong session chat. Gate
 * cuộn-92% KHÔNG thuộc tính năng này — đó là FE-13 completion prompt ở
 * cuối bài.
 *
 * Discipline:
 *  - Setting TẮT (mặc định) → KHÔNG BAO GIỜ tự gen (acceptance). Setting
 *    được đọc lại MỖI lần evaluate (live: tắt giữa phiên → không gen thêm
 *    bài mới; bài đã gen vẫn dừng được trên toast).
 *  - ONE generation per article URL per BROWSER SESSION: the marker lives
 *    in `chrome.storage.session` (`readhead.autoquiz` — page reloads keep
 *    the dedupe, a browser restart starts fresh, "1 lần/bài/phiên").
 *  - Non-intrusive: reuses the FE-13 eligibility signal cadence (the same
 *    `evaluate()` from content/index.ts), never a timer of its own.
 */
import {
  AUTO_QUIZ_MAX_TRIGGER_WORDS,
  AUTO_QUIZ_MIN_WORDS,
  quizWordBudget,
  requiredReadingSpanSeconds,
  sliceRecentWords,
} from "@/shared/types/quiz";
import { generateQuiz } from "@/shared/services/quizGeneration";
import {
  getStorageAdapter,
  getSessionStorageAdapter,
  STORAGE_KEYS,
} from "@/shared/services/storageAdapter";
import type { Settings } from "@/shared/types/settings";
import type { QuizQuestion } from "@/shared/types/quiz";

export const AUTO_QUIZ_KEY = "readhead.autoquiz";

export interface AutoQuizDeps {
  /** Article word count for the current page (0 = unknown/protected). */
  getWordCount: () => number;
  /** Current page URL (exact identity — dedupe + generate input). */
  getUrl: () => string;
  /** Page title for the generate payload. */
  getTitle: () => string | null;
  /** Full article text for `page_text` (null = cannot generate). */
  getPageText: () => string | null;
  /**
   * Words that have passed through the viewport so far (from the measured
   * page typography + scroll position — `readingPace.ts`).
   */
  getWordsCovered: () => number;
  /** Seconds since the first real scroll (the reading window). */
  getReadingSpanSeconds: () => number;
  /** FE-41 master switch gate. */
  isEnabled?: () => boolean | Promise<boolean>;
  /** Called after a successful generation (toast + chat recording). */
  onGenerated: (result: {
    quizId: string;
    questions: QuizQuestion[];
    url: string;
  }) => void;
}

export interface AutoQuizController {
  /** Re-evaluate eligibility (call on scroll/dwell ticks). */
  evaluate: () => void;
  /** SPA navigation: the marker is per-URL, nothing to reset in memory. */
  resetForNavigation: (url: string) => void;
  dispose: () => void;
}

async function readGeneratedUrls(): Promise<Record<string, string>> {
  try {
    const record = await getSessionStorageAdapter().get<Record<string, string>>(AUTO_QUIZ_KEY);
    return record && typeof record === "object" ? record : {};
  } catch {
    return {};
  }
}

async function markGenerated(url: string, quizId: string): Promise<void> {
  try {
    const record = await readGeneratedUrls();
    record[url] = quizId;
    await getSessionStorageAdapter().set(AUTO_QUIZ_KEY, record);
  } catch {
    // A failed marker write costs at most one duplicate generation.
  }
}

export function mountAutoQuizGenerator(deps: AutoQuizDeps): AutoQuizController {
  let disposed = false;

  const evaluate = (): void => {
    if (disposed) return;
    void (async () => {
      // Acceptance: auto-gen KHÔNG chạy khi setting tắt (mặc định). Read
      // fresh every time — a mid-session switch-off stops NEW generations.
      let autoQuizEnabled: boolean;
      try {
        const settings = await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
        autoQuizEnabled = settings?.auto_quiz_enabled === true;
      } catch {
        autoQuizEnabled = false;
      }
      if (!autoQuizEnabled) return;
      if (deps.isEnabled && !(await deps.isEnabled())) return;

      const url = deps.getUrl();
      if (!url) return;
      // Article must be long enough for a quiz at all.
      if (deps.getWordCount() < AUTO_QUIZ_MIN_WORDS) return;
      // Early-article band (owner decision 18/12): fire once the reader has
      // covered the first 200-300 words (small upper margin absorbs the
      // throttled-evaluate jump). Past the band the moment is gone — the
      // FE-13 completion prompt takes over near the bottom instead.
      const covered = deps.getWordsCovered();
      if (covered < AUTO_QUIZ_MIN_WORDS) return;
      if (covered > AUTO_QUIZ_MAX_TRIGGER_WORDS) return;
      // Reading-pace gate: 200-300 words must take a plausible 30s-1m30s
      // (≥ words ÷ 400wpm). A 3-second speed-scroll to the same depth can
      // never qualify.
      const requiredSpan = requiredReadingSpanSeconds(covered);
      if (deps.getReadingSpanSeconds() < requiredSpan) return;
      const fullText = deps.getPageText();
      if (!fullText) return;

      // One generation per article per browser session.
      const generated = await readGeneratedUrls();
      if (generated[url]) return;
      // Reserve eagerly (evaluate can fire in bursts while scrolling).
      generated[url] = "pending";
      try {
        await getSessionStorageAdapter().set(AUTO_QUIZ_KEY, generated);
      } catch {
        // best-effort
      }

      const outcome = await generateQuiz({
        pageUrl: url,
        pageTitle: deps.getTitle(),
        // Quiz trên đúng 200-300 từ GẦN NHẤT người đọc vừa đi qua (cửa sổ
        // trượt kết thúc ở vị trí hiện tại — không phải từ đầu bài).
        pageText: sliceRecentWords(fullText, covered, quizWordBudget(covered)),
        minWords: AUTO_QUIZ_MIN_WORDS,
      });
      if (!outcome.ok) {
        // Nothing generated → release the reservation so a later, better
        // moment (or a manual trigger) can try again.
        const current = await readGeneratedUrls();
        if (current[url] === "pending") {
          delete current[url];
          try {
            await getSessionStorageAdapter().set(AUTO_QUIZ_KEY, current);
          } catch {
            // best-effort
          }
        }
        return;
      }
      await markGenerated(url, outcome.quizId);
      deps.onGenerated({ quizId: outcome.quizId, questions: outcome.questions, url });
    })();
  };

  return {
    evaluate,
    resetForNavigation: () => undefined,
    dispose: () => {
      disposed = true;
    },
  };
}
