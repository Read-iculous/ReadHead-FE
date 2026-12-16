/**
 * Active-paragraph resolver for the FE-10 dwell tracker (bug L7).
 *
 * The first implementation collected `article p, main p` ONCE per frame, so
 * the proactive hint never appeared on pages without those landmarks, on
 * pages that render their prose late, or on any page after an SPA
 * navigation. This watcher:
 *  - falls back to prose-sized `<p>` elements outside page chrome (nav,
 *    header, footer, aside, forms) when the landmarks hold too little prose;
 *  - re-scans (debounced) when the DOM grows, observing only new elements;
 *  - resets on navigation so the new page's paragraphs are observed.
 *
 * Local-only and lightweight: one IntersectionObserver, one MutationObserver
 * whose callback only arms a timer, and a hard cap on observed elements.
 */

/** Paragraph text shorter than this is chrome (captions, bylines), not prose. */
export const MIN_PROSE_CHARS = 80;
/** Landmark prose below this count → also consider the fallback paragraphs. */
const MIN_LANDMARK_PROSE = 3;
/** Upper bound on observed paragraphs (keeps huge pages cheap). */
export const MAX_OBSERVED = 400;

const LANDMARK_SELECTOR = "article p, main p, [role='main'] p";
const CHROME_SELECTOR =
  "nav, header, footer, aside, form, [role='navigation'], [role='banner'], [role='contentinfo'], [aria-hidden='true']";

function proseLength(element: Element): number {
  return (element.textContent ?? "").trim().length;
}

/** Candidate paragraphs for dwell tracking, document order, capped. */
export function collectProseParagraphs(root: ParentNode): HTMLElement[] {
  const landmark = Array.from(root.querySelectorAll<HTMLElement>(LANDMARK_SELECTOR));
  const landmarkProse = landmark.filter((p) => proseLength(p) >= MIN_PROSE_CHARS).length;
  if (landmarkProse >= MIN_LANDMARK_PROSE) return landmark.slice(0, MAX_OBSERVED);

  const seen = new Set<HTMLElement>(landmark);
  const fallback = Array.from(root.querySelectorAll<HTMLElement>("p")).filter(
    (p) => !seen.has(p) && proseLength(p) >= MIN_PROSE_CHARS && !p.closest(CHROME_SELECTOR),
  );
  return [...landmark, ...fallback].slice(0, MAX_OBSERVED);
}

export interface ParagraphWatcherOptions {
  doc?: Document;
  onActive: (text: string, element: HTMLElement) => void;
  /** Debounce for DOM-growth re-scans. */
  rescanDelayMs?: number;
}

export class ParagraphWatcher {
  private readonly doc: Document;
  private readonly onActive: ParagraphWatcherOptions["onActive"];
  private readonly rescanDelayMs: number;
  private intersection: IntersectionObserver | null = null;
  private mutation: MutationObserver | null = null;
  private observed = new WeakSet<Element>();
  private observedCount = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ParagraphWatcherOptions) {
    this.doc = options.doc ?? document;
    this.onActive = options.onActive;
    this.rescanDelayMs = options.rescanDelayMs ?? 500;
  }

  get running(): boolean {
    return this.intersection !== null;
  }

  /** Idempotent: a running watcher keeps its observers. */
  start(): void {
    if (this.intersection || typeof IntersectionObserver === "undefined") return;
    this.intersection = new IntersectionObserver(
      (entries) => {
        let best: { ratio: number; element: HTMLElement } | null = null;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (best && entry.intersectionRatio <= best.ratio) continue;
          best = { ratio: entry.intersectionRatio, element: entry.target as HTMLElement };
        }
        if (best) this.onActive(best.element.textContent ?? "", best.element);
      },
      { threshold: [0.25, 0.5, 0.75] },
    );
    if (typeof MutationObserver !== "undefined" && this.doc.body) {
      this.mutation = new MutationObserver(() => this.scheduleRescan());
      this.mutation.observe(this.doc.body, { childList: true, subtree: true });
    }
    this.rescan();
  }

  /** Observe every candidate not observed yet. */
  rescan(): void {
    if (!this.intersection) return;
    for (const paragraph of collectProseParagraphs(this.doc)) {
      if (this.observedCount >= MAX_OBSERVED) break;
      if (this.observed.has(paragraph)) continue;
      this.observed.add(paragraph);
      this.observedCount += 1;
      this.intersection.observe(paragraph);
    }
  }

  /** New page (SPA navigation): forget the old paragraphs, scan again. */
  reset(): void {
    if (!this.intersection) return;
    this.intersection.disconnect();
    this.observed = new WeakSet<Element>();
    this.observedCount = 0;
    this.rescan();
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.mutation?.disconnect();
    this.mutation = null;
    this.intersection?.disconnect();
    this.intersection = null;
    this.observed = new WeakSet<Element>();
    this.observedCount = 0;
  }

  private scheduleRescan(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.rescan();
    }, this.rescanDelayMs);
  }
}
