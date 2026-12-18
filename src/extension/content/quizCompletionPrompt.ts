/**
 * In-page quiz completion prompt (FE-13) — one of the two quiz triggers.
 *
 * When the reader reaches the bottom of a LONG article (≥ 300 words, the
 * FE-13 client eligibility gate), a small non-intrusive chip appears
 * bottom-LEFT (the proactive dwell chip owns bottom-right, FE-10) offering
 * "Kiểm tra độ hiểu bài". Clicking it fires `onRequestQuiz` → OPEN_QUIZ_PANEL
 * → the Side Panel opens with the quiz card.
 *
 * Discipline:
 *  - ONE prompt per page URL: shown or manually dismissed → never again for
 *    the same article (SPA navigation resets it — a new article is eligible).
 *  - Non-intrusive: no layout shift (fixed positioning inside the closed
 *    shadow overlay), Escape dismisses, ≥0.92 scroll progress required.
 *  - Every DOM probe is defensive — scrollHeight 0 (hidden/iframe docs)
 *    never triggers a prompt.
 */
import { MIN_QUIZ_WORDS } from "@/shared/types/quiz";

export interface QuizCompletionPromptController {
  /** Re-evaluate eligibility + visibility (call on scroll/load). */
  evaluate: () => void;
  /** SPA navigation: new article → the prompt becomes eligible again. */
  resetForNavigation: (url: string) => void;
  /**
   * Transient hide — does NOT consume the one-shot. Used when the proactive
   * gate turns off (settings toggle / logout / blacklist): the chip must
   * vanish immediately, and may return for this article if the gate re-opens.
   */
  hide: () => void;
  dispose: () => void;
}

export interface QuizCompletionPromptOptions {
  /** Insertion point — the closed shadow overlay root (in-page isolation). */
  host: ShadowRoot;
  /** Article word count for the current page (0 when unknown). */
  getWordCount: () => number;
  /** User clicked the chip's primary action. */
  onRequestQuiz: () => void;
  /** Current page URL — dedupes the one-shot per article. */
  getUrl: () => string;
  /** FE-41: extra runtime gate (device master switch). Default: allow. */
  isEnabled?: () => boolean;
}
/** Bottom-detection threshold: 92% of the scrollable height scrolled. */
const BOTTOM_PROGRESS = 0.92;

export function mountQuizCompletionPrompt(
  options: QuizCompletionPromptOptions,
): QuizCompletionPromptController {
  const { host } = options;

  const chip = document.createElement("div");
  chip.setAttribute("data-rh-quiz-prompt", "");
  chip.style.cssText = [
    "position:fixed",
    "left:16px",
    "bottom:16px",
    "display:none",
    "align-items:center",
    "gap:8px",
    "max-width:320px",
    "padding:10px 12px",
    "border-radius:12px",
    "background-color:hsl(var(--rh-card))",
    "border:1px solid hsl(var(--rh-border))",
    "box-shadow:0 8px 24px hsl(var(--rh-foreground) / 0.16)",
    "color:hsl(var(--rh-foreground))",
    "font-family:system-ui, sans-serif",
    "font-size:12px",
    "line-height:1.45",
    "pointer-events:auto",
    "z-index:1",
    "animation:rh-chip-in 220ms ease-out",
  ].join(";");
  chip.setAttribute("role", "status");

  const label = document.createElement("span");
  label.textContent = "Bạn đã đọc gần hết bài — kiểm tra mức độ hiểu bài?";

  const action = document.createElement("button");
  action.type = "button";
  action.textContent = "Kiểm tra";
  action.setAttribute("data-rh-quiz-prompt-action", "");
  action.style.cssText = [
    "flex-shrink:0",
    "padding:6px 10px",
    "border-radius:8px",
    "border:none",
    "background-color:hsl(var(--rh-primary))",
    "color:hsl(var(--rh-primary-foreground))",
    "font-size:12px",
    "font-weight:600",
    "cursor:pointer",
  ].join(";");

  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", "Ẩn gợi ý kiểm tra");
  dismiss.setAttribute("data-rh-quiz-prompt-dismiss", "");
  dismiss.style.cssText = [
    "flex-shrink:0",
    "width:20px",
    "height:20px",
    "border-radius:999px",
    "border:none",
    "background-color:transparent",
    "color:hsl(var(--rh-muted-foreground))",
    "font-size:13px",
    "cursor:pointer",
  ].join(";");

  chip.append(label, action, dismiss);
  host.appendChild(chip);

  /** One-shot bookkeeping per page URL. */
  let currentUrl = options.getUrl();
  let shownForUrl: string | null = null;
  let dismissedForUrl: string | null = null;

  const hide = (): void => {
    chip.style.display = "none";
    // Transient hide does NOT consume the one-shot: forget that the chip
    // was shown so it may return for this article once the gate re-opens
    // (isEnabled=false still blocks every evaluate() while hidden).
    shownForUrl = null;
  };

  const evaluate = (): void => {
    const url = options.getUrl();
    if (url !== currentUrl) resetForNavigation(url);
    if (shownForUrl === url || dismissedForUrl === url) return;
    if (options.isEnabled && !options.isEnabled()) return; // FE-41 master gate
    if (options.getWordCount() < MIN_QUIZ_WORDS) return;
    if (!isNearBottom()) return;
    chip.style.display = "flex";
    shownForUrl = url;
  };

  const isNearBottom = (): boolean => {
    const doc = document.documentElement;
    const scrollable = doc.scrollHeight - window.innerHeight;
    if (scrollable <= 0) return false; // nothing to scroll → not "finished"
    return window.scrollY / scrollable >= BOTTOM_PROGRESS;
  };

  function resetForNavigation(url: string): void {
    currentUrl = url;
    shownForUrl = null;
    dismissedForUrl = null;
    hide();
  }

  const onScroll = (): void => evaluate();
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && chip.style.display !== "none") {
      dismissedForUrl = options.getUrl();
      hide();
    }
  };

  action.addEventListener("click", () => {
    // Consumed — one prompt per article regardless of the outcome. Marks
    // the URL directly (NOT via hide(), which is transient and forgets).
    shownForUrl = options.getUrl();
    chip.style.display = "none";
    options.onRequestQuiz();
  });
  dismiss.addEventListener("click", () => {
    dismissedForUrl = options.getUrl();
    hide();
  });
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);

  return {
    evaluate,
    resetForNavigation,
    hide,
    dispose: () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("keydown", onKeyDown, true);
      chip.remove();
    },
  };
}
