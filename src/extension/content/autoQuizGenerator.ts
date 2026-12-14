/**
 * Auto-gen quiz theo dwell (FE-36, Spec v2 §4.4).
 *
 * Khi setting `auto_quiz_enabled` BẬT (BE-35; mặc định TẮT — opt-in) và hệ
 * thống thấy user ĐỌC XONG bài dài (dwell ≥ AUTO_QUIZ_MIN_DWELL_SECONDS +
 * tiến độ cuộn ≥ 92% + ≥ AUTO_QUIZ_MIN_WORDS từ — cùng ngưỡng "bài dài"
 * FE-13), extension TỰ gen quiz MỘT LẦN cho bài đó (`POST /quiz/generate`
 * với ngữ cảnh trang) → quiz toast + client-side card trong session chat.
 *
 * Discipline:
 *  - Setting TẮT (mặc định) → KHÔNG BAO GIỜ tự gen (acceptance). Setting
 *    được đọc lại MỖI lần evaluate (live: tắt giữa phiên → không gen thêm
 *    bài mới; bài đã gen vẫn dừng được trên toast).
 *  - ONE generation per article URL per BROWSER SESSION: the marker lives
 *    in `chrome.storage.session` (`readhead.autoquiz` — page reloads keep
 *    the dedupe, a browser restart starts fresh, "1 lần/bài/phiên").
 *  - Non-intrusive: reuses the FE-13 completion-prompt eligibility signal
 *    (the same `evaluate()` cadence from content/index.ts), never a timer
 *    of its own.
 */
import {
  AUTO_QUIZ_MIN_DWELL_SECONDS,
  AUTO_QUIZ_MIN_WORDS,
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

/** Bottom-detection threshold — shares the FE-13 completion prompt gate. */
const BOTTOM_PROGRESS = 0.92;

export interface AutoQuizDeps {
  /** Article word count for the current page (0 = unknown/protected). */
  getWordCount: () => number;
  /** Current page URL (exact identity — dedupe + generate input). */
  getUrl: () => string;
  /** Page title for the generate payload. */
  getTitle: () => string | null;
  /** Full article text for `page_text` (null = cannot generate). */
  getPageText: () => string | null;
  /** Scroll progress 0..1 for the current page (0 when unknown). */
  getScrollProgress: () => number;
  /** Accumulated dwell seconds on this page (DwellTracker, FE-10). */
  getDwellSeconds: () => number;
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
      // Long-article gates: word count + scroll-to-end + dwell.
      if (deps.getWordCount() < AUTO_QUIZ_MIN_WORDS) return;
      if (deps.getScrollProgress() < BOTTOM_PROGRESS) return;
      if (deps.getDwellSeconds() < AUTO_QUIZ_MIN_DWELL_SECONDS) return;
      const pageText = deps.getPageText();
      if (!pageText) return;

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
        pageText,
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
