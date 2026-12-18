/**
 * Pretext Reader overlay (BE-38 / ADR-20) — on-demand page re-render.
 *
 * The extension OWNS text rendering inside closed Shadow DOM hosts (ADR-03):
 * every eligible paragraph gets an overlay positioned over its exact rect,
 * and text is painted ONE LINE AT A TIME from pretext's canvas-measured
 * layout. Per the FE-40 spike finding, the browser must NEVER re-wrap our
 * spans (kerning mismatch 4/4) — each painted line is a `white-space: pre`
 * block sized by pretext.
 *
 * The HOST DOM is never structurally touched: the only mutation is
 * `visibility: hidden` on overlaid paragraphs (one style property, snapshotted
 * and restored on detach — the same reversibility discipline as ADR-10, minus
 * the span soup). Detach is therefore instant and always restores the page.
 *
 * Mandatory disciplines (spike-verified, `npm run spike:pretext`):
 *  - `document.fonts.load(font, sampleText)` BEFORE `prepare()`, then
 *    `clearCache()` (preparing before the web font loads = fallback metrics);
 *  - `setLocale()` per page — never rely on `<html lang>` alone;
 *  - DPR/zoom change → `clearCache()` + full re-run;
 *  - RTL paragraphs are SKIPPED (pretext gives no bidi order — those
 *    paragraphs keep their native browser rendering).
 *
 * Canvas does not exist in jsdom, so unit tests cover the pure-logic parts
 * (segmentation, font shorthand, eligibility); the painting path runs only
 * in real Chromium.
 */
import {
  clearCache,
  layoutWithLines,
  prepareWithSegments,
  setLocale,
} from "@chenglou/pretext";
import {
  layoutNextRichInlineLineRange,
  materializeRichInlineLineRange,
  prepareRichInline,
} from "@chenglou/pretext/rich-inline";
import { resolveRerenderConfig } from "@/shared/services/rerenderConfig";
import type { RerenderConfig, Settings } from "@/shared/types/settings";

// ---------------------------------------------------------------------------
// Pure logic (unit-testable — no canvas)
// ---------------------------------------------------------------------------

export interface BionicItem {
  text: string;
  font: string;
}

export interface BionicFonts {
  regular: string;
  bold: string;
}

/** Bold prefix ratio — 0.4 is the commonly-cited bionic-reading sweet spot. */
export const BIONIC_DEFAULT_RATIO = 0.4;

/**
 * Bionic-bold segmentation for the rich-inline path (FE-40): the leading
 * `ratio` of every word gets the bold font, the rest (and whitespace runs)
 * the regular font.
 */
export function bionicItems(text: string, fonts: BionicFonts, ratio = BIONIC_DEFAULT_RATIO): BionicItem[] {
  const items: BionicItem[] = [];
  const parts = text.split(/(\s+)/);
  for (const part of parts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      items.push({ text: part, font: fonts.regular });
      continue;
    }
    const cut = Math.max(1, Math.ceil(part.length * ratio));
    if (cut >= part.length) {
      items.push({ text: part, font: fonts.bold });
    } else {
      items.push({ text: part.slice(0, cut), font: fonts.bold });
      items.push({ text: part.slice(cut), font: fonts.regular });
    }
  }
  return items;
}

/** Canvas font shorthand (CSS `font`) for the configured family at a weight. */
export function fontShorthand(config: RerenderConfig, weight: 400 | 700): string {
  const family =
    config.font_family === "OpenDyslexic"
      ? '"OpenDyslexic", Verdana, Arial, sans-serif'
      : config.font_family === "system_serif"
        ? "Georgia, 'Times New Roman', serif"
        : "system-ui, 'Segoe UI', Arial, sans-serif";
  return `${weight} ${config.font_size}px ${family}`;
}

/** Overlay measure width — the config column, capped by the host's own box. */
export function effectiveWidth(config: RerenderConfig, hostWidth: number): number {
  return Math.max(80, Math.min(Math.round(config.column_width), Math.round(hostWidth)));
}

/** Overlay line height in px — config multiplier × configured font size. */
export function lineHeightPx(config: RerenderConfig): number {
  return Math.round(config.font_size * config.line_height);
}

/** Paragraph heuristic: block-level text with enough prose to be worth painting. */
export function isRenderableParagraph(el: Element): boolean {
  if (el.closest("readhead-overlay-root")) return false; // our own surfaces
  const text = (el.textContent ?? "").trim();
  if (text.length < 40) return false; // headings/buttons/captions stay native
  const rect = el.getBoundingClientRect();
  if (rect.width < 120 || rect.height < 14) return false; // hidden/collapsed
  return true;
}

/** RTL paragraphs keep native rendering (no bidi in pretext, by design). */
export function isRtlParagraph(el: Element): boolean {
  const dir = el.ownerDocument.defaultView?.getComputedStyle(el).direction;
  return dir === "rtl";
}

const OVERLAY_Z = "2147483645"; // below the UI overlay root (…646), above page chrome

// ---------------------------------------------------------------------------
// Overlay engine (needs real canvas — Chromium only)
// ---------------------------------------------------------------------------

interface HiddenHost {
  el: HTMLElement;
  prevVisibility: string;
}

export class PretextOverlay {
  private readonly getFontUrl: () => string;
  private hosts: HTMLElement[] = [];
  private hidden: HiddenHost[] = [];
  private active = false;
  private onRerun: (() => void) | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private dprQuery: MediaQueryList | null = null;
  private dprListener: (() => void) | null = null;

  constructor(options: { getFontUrl?: () => string } = {}) {
    this.getFontUrl =
      options.getFontUrl ??
      (() =>
        typeof chrome !== "undefined" && chrome.runtime?.getURL
          ? chrome.runtime.getURL("fonts/OpenDyslexic-Regular.woff2")
          : "");
  }

  isActive(): boolean {
    return this.active;
  }

  /**
   * Render the page with the given settings. Idempotent per config: a second
   * call while active re-runs (fresh rects, fresh layout) — the "re-render
   * again" behavior the on-page button promises.
   */
  async activate(settings: Pick<Settings, "rerender_config"> | null): Promise<void> {
    const config = resolveRerenderConfig(settings);
    this.deactivate();
    this.active = true;
    this.installGlobalListeners(() => {
      void this.activate(settings);
    });

    // Disciplines first: locale + web font BEFORE any prepare().
    this.applyLocale();
    await this.ensureFontLoaded(config);
    clearCache();

    const host = document.createElement("div");
    host.style.cssText = `position:absolute;left:0;top:0;width:0;height:0;z-index:${OVERLAY_Z};pointer-events:none;`;
    document.documentElement.appendChild(host);
    this.hosts.push(host);

    const paragraphs = Array.from(
      document.querySelectorAll<HTMLElement>("article p, main p, article li, main li, blockquote, p"),
    )
      .filter((el) => isRenderableParagraph(el) && !isRtlParagraph(el))
      .slice(0, 400); // perf bound — re-run picks up the rest on demand

    const fragment = document.createDocumentFragment();
    for (const el of paragraphs) {
      const text = (el.textContent ?? "").trim();
      const rect = el.getBoundingClientRect();
      const width = effectiveWidth(config, rect.width);
      // The overlay paints with the HOST's own text color — dark-mode pages
      // keep their native contrast (overlay background stays transparent).
      const color = window.getComputedStyle(el).color;
      const block = this.renderParagraph(config, text, width, color);
      if (block === null) continue;

      const overlay = document.createElement("div");
      overlay.style.cssText =
        `position:absolute;left:${Math.round(rect.left + window.scrollX)}px;` +
        `top:${Math.round(rect.top + window.scrollY)}px;pointer-events:none;`;
      overlay.appendChild(block);
      fragment.appendChild(overlay);

      // Hide the original ONLY after a successful layout — any failure keeps
      // the native text (fail visible, never blank).
      this.hidden.push({ el, prevVisibility: el.style.visibility });
      el.style.visibility = "hidden";
    }
    host.appendChild(fragment);
  }

  /** Instant off — remove the overlay hosts, restore every snapshot. */
  deactivate(): void {
    this.active = false;
    for (const { el, prevVisibility } of this.hidden) el.style.visibility = prevVisibility;
    this.hidden = [];
    for (const host of this.hosts) host.remove();
    this.hosts = [];
    this.removeGlobalListeners();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * One paragraph block: pretext-computed lines, painted `white-space: pre`,
   * tinted with the host paragraph's own computed text color.
   */
  private renderParagraph(config: RerenderConfig, text: string, width: number, color: string): HTMLElement | null {
    const lineH = lineHeightPx(config);
    const block = document.createElement("div");
    block.style.cssText = `width:${width}px;color:${color};`;

    try {
      if (config.bionic) {
        const fonts = { regular: fontShorthand(config, 400), bold: fontShorthand(config, 700) };
        const items = bionicItems(text, fonts, config.bionic_ratio);
        const prepared = prepareRichInline(items, {
          wordBreak: config.word_break,
        });
        let cursor = undefined;
        for (;;) {
          const range = layoutNextRichInlineLineRange(prepared, width, cursor);
          if (range === null) break;
          const line = materializeRichInlineLineRange(prepared, range);
          const lineDiv = document.createElement("div");
          lineDiv.style.cssText = `height:${lineH}px;white-space:pre;`;
          for (const frag of line.fragments) {
            const span = document.createElement("span");
            span.textContent = frag.text;
            span.style.font = items[frag.itemIndex]?.font ?? fonts.regular;
            if (frag.gapBefore > 0) span.style.marginLeft = `${frag.gapBefore}px`;
            lineDiv.appendChild(span);
          }
          block.appendChild(lineDiv);
          cursor = line.end;
        }
      } else {
        const font = fontShorthand(config, 400);
        const prepared = prepareWithSegments(text, font, {
          wordBreak: config.word_break,
        });
        const { lines } = layoutWithLines(prepared, width, lineH);
        for (const line of lines) {
          const lineDiv = document.createElement("div");
          lineDiv.style.cssText = `height:${lineH}px;white-space:pre;font:${font};`;
          lineDiv.textContent = line.text;
          block.appendChild(lineDiv);
        }
      }
    } catch {
      return null; // layout failure → keep native text
    }
    if (block.childElementCount === 0) return null;
    return block;
  }

  private applyLocale(): void {
    // README caveat: never rely on <html lang> being correct/present — fall
    // back to the browser language, then the app default.
    const locale =
      document.documentElement.lang ||
      navigator.language ||
      "vi";
    try {
      setLocale(locale.split(",")[0]);
    } catch {
      /* unknown locale — pretext keeps its default rules */
    }
  }

  private fontFaceReady = false;

  /** Mandatory discipline: load the web font WITH sample text, then clearCache(). */
  private async ensureFontLoaded(config: RerenderConfig): Promise<void> {
    if (config.font_family !== "OpenDyslexic") return;
    const url = this.getFontUrl();
    if (!url || this.fontFaceReady) return;
    try {
      const face = new FontFace("OpenDyslexic", `url(${url})`, { weight: "400" });
      document.fonts.add(face);
      await document.fonts.load('16px "OpenDyslexic"', document.body.innerText.slice(0, 4096));
      await face.loaded;
      this.fontFaceReady = true;
    } catch {
      /* font unavailable → fallback metrics; overlay still renders */
    }
  }

  /** Re-run on reflow (resize) and DPR/zoom change (clearCache + fresh layout). */
  private installGlobalListeners(rerun: () => void): void {
    this.onRerun = rerun;
    window.addEventListener("resize", this.handleResize);
    // Match-media fires exactly when devicePixelRatio changes (zoom, monitor
    // switch) — the spike-verified trigger for clearCache + re-prepare.
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprListener = () => {
      clearCache();
      rerun();
    };
    this.dprQuery.addEventListener("change", this.dprListener);
  }

  private removeGlobalListeners(): void {
    window.removeEventListener("resize", this.handleResize);
    if (this.dprQuery && this.dprListener) {
      this.dprQuery.removeEventListener("change", this.dprListener);
    }
    this.dprQuery = null;
    this.dprListener = null;
    this.onRerun = null;
  }

  private handleResize = (): void => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.onRerun?.(), 250);
  };
}
