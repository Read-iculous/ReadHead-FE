/**
 * Reading-pace measurement (FE-36, owner decision 18/12, revised).
 *
 * Auto-quiz fires EARLY: once the reader has covered roughly the first
 * 200-300 words of the article at a plausible reading pace, the quiz is
 * generated on exactly that portion. This module provides the two local
 * measurements behind that trigger:
 *
 *  1. `measurePageTypography` — taken ONCE at load from the first prose
 *     paragraph of the main container: words per rendered line, rendered
 *     line height, and the article's top offset. Together with the current
 *     scroll position this turns "how far have I scrolled" into "how many
 *     words have passed through the viewport".
 *  2. `ReadingSpanTracker` — seconds since the first real scroll (the
 *     reading window). A reader who reaches 200 words in 3 seconds is
 *     speed-scrolling, not reading; the pace gate rejects that.
 *
 * ADR-06 discipline: everything is client-local; nothing here emits data.
 */

import { countWords } from "@/shared/types/quiz";

/** Fallback when the live DOM cannot be measured (hidden frames, SSR gaps). */
export const DEFAULT_WORDS_PER_LINE = 10;
/** Fallback line height (px) when measurement fails — typical web body text. */
export const DEFAULT_LINE_HEIGHT_PX = 28;
/** Sanity band for the measured words/line — outside means mis-measured. */
const MIN_PLAUSIBLE_WORDS_PER_LINE = 3;
const MAX_PLAUSIBLE_WORDS_PER_LINE = 40;
/** Two rects whose tops differ ≤ 2px belong to the same rendered line. */
const LINE_MERGE_PX = 2;
/** Paragraph must be long enough for line counting to mean anything. */
const MIN_PARAGRAPH_WORDS = 25;

export interface PageTypography {
  /** Average words per rendered line (measured). */
  wordsPerLine: number;
  /** Rendered line height in px (measured). */
  lineHeightPx: number;
  /** Document-space Y of the article's first prose paragraph (px). */
  articleTopPx: number;
}

/**
 * Distinct rendered line boxes of an element (inline elements can emit
 * several rects per visual line — merge by top edge).
 */
function countLineBoxes(element: HTMLElement, doc: Document): number[] {
  const range = doc.createRange();
  range.selectNodeContents(element);
  const tops = [...range.getClientRects()]
    .filter((rect) => rect.width > 2 && rect.height > 1)
    .map((rect) => Math.round(rect.top))
    .sort((a, b) => a - b);
  const lines: number[] = [];
  let lastTop = Number.NEGATIVE_INFINITY;
  for (const top of tops) {
    if (top - lastTop > LINE_MERGE_PX) {
      lines.push(top);
      lastTop = top;
    }
  }
  return lines;
}

function firstProseParagraph(root: HTMLElement): HTMLElement | null {
  const paragraphs = [...root.querySelectorAll<HTMLElement>("p")].filter((p) => {
    if (p.offsetParent === null && p.getClientRects().length === 0) return false; // hidden
    return countWords(p.textContent ?? "") >= MIN_PARAGRAPH_WORDS;
  });
  return paragraphs[0] ?? null;
}

/**
 * Measure the page's reading typography from the article's first prose
 * paragraph. Returns null when nothing measurable is found (caller falls
 * back to the DEFAULT_* constants).
 */
export function measurePageTypography(doc: Document = document): PageTypography | null {
  const roots = [
    doc.querySelector<HTMLElement>("article"),
    doc.querySelector<HTMLElement>("main"),
    doc.querySelector<HTMLElement>("[role=main]"),
    doc.body,
  ].filter((el): el is HTMLElement => el !== null);
  for (const root of roots) {
    const paragraph = firstProseParagraph(root);
    if (!paragraph) continue;
    const words = countWords(paragraph.textContent ?? "");
    const lineTops = countLineBoxes(paragraph, doc);
    if (lineTops.length < 2) return null; // measured but not laid out
    const wordsPerLine = words / lineTops.length;
    if (
      wordsPerLine < MIN_PLAUSIBLE_WORDS_PER_LINE ||
      wordsPerLine > MAX_PLAUSIBLE_WORDS_PER_LINE
    ) {
      return null; // implausible — trust the fallbacks instead
    }
    const rects = paragraph.getClientRects();
    const lineHeightPx = rects.length > 0 ? rects[0].height : DEFAULT_LINE_HEIGHT_PX;
    const scrollY = doc.defaultView?.scrollY ?? 0;
    const top = paragraph.getBoundingClientRect().top;
    return {
      wordsPerLine,
      lineHeightPx: Math.max(lineHeightPx, 8),
      articleTopPx: Math.max(0, top + scrollY),
    };
  }
  return null;
}

/**
 * Words whose text has passed through the viewport MIDDLE so far, derived
 * from the scroll position and the measured typography (0 when unknown).
 *
 * Owner refinement 18/12: the counting line is the viewport's vertical
 * center (roughly a reader's eye line), NOT the bottom edge — text that has
 * only just scrolled into view at the bottom of the screen has not actually
 * been read yet, so it must not count toward the trigger.
 */
export function wordsCovered(
  typography: PageTypography | null,
  scrollY: number,
  viewportHeight: number,
): number {
  if (!typography) return 0;
  // How far the viewport's mid-line has reached into the article, in px…
  const reachedPx = scrollY + viewportHeight / 2 - typography.articleTopPx;
  if (reachedPx <= 0) return 0;
  // …converted to lines, then to words.
  return (reachedPx / typography.lineHeightPx) * typography.wordsPerLine;
}

/**
 * Scroll-span tracker: seconds since the first real scroll — the reading
 * window. Idling does not disqualify (a slow reader pauses), but the pace
 * gate below uses it to reject speed-scrolling.
 */
export class ReadingSpanTracker {
  private readonly now: () => number;
  private firstScrollAt = 0;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Feed every throttled scroll tick with the current progress 0..1. */
  noteScroll(): void {
    if (this.firstScrollAt === 0) {
      this.firstScrollAt = this.now();
    }
  }

  /** Seconds since the first scroll (0 = never scrolled). */
  spanSeconds(): number {
    if (this.firstScrollAt === 0) return 0;
    return Math.max(0, (this.now() - this.firstScrollAt) / 1000);
  }

  /** SPA navigation: new article, fresh evidence. */
  reset(): void {
    this.firstScrollAt = 0;
  }
}
