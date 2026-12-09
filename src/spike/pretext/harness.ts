/**
 * FE-40 spike harness — runs INSIDE a real Chromium page (no canvas exists in
 * jsdom, so vitest cannot execute this; see scripts/spike-pretext.mjs).
 *
 * It measures the three ADR-20 go/no-go criteria plus the demo requirements:
 *  1. Line-break parity: for every paragraph of the 5 test articles, the
 *     pretext-computed block height (lineCount × lineHeight) must match the
 *     browser's own rendering within 1px — any real wrap difference shows up
 *     as ±26px, so "≤1px" is exactly "same line breaks".
 *  2. CPU: prepare + layout for ALL articles < 50ms per 1000 words.
 *  3. Font-load sync: preparing with OpenDyslexic BEFORE `document.fonts.load`
 *     produces fallback-font widths (the flash is demonstrated), while
 *     preparing AFTER load + `clearCache()` matches the browser exactly.
 *  4. DPR change (zoom scenario): `clearCache()` + re-prepare restores parity.
 *  5. Reader-overlay demo (go-case): closed Shadow DOM (ADR-03) over a host
 *     page with aggressive host CSS — OpenDyslexic + bionic bolding via the
 *     rich-inline path, host layout byte-identical while attached, instant
 *     detach (<50ms) restoring the page untouched.
 *  6. `lang` caveat (README): the harness always calls `setLocale()` per
 *     article before preparing — never relying on `<html lang>`.
 */
import {
  clearCache,
  layout,
  prepareWithSegments,
  setLocale,
  type PreparedTextWithSegments,
} from "@chenglou/pretext";
import {
  layoutNextRichInlineLineRange,
  materializeRichInlineLineRange,
  prepareRichInline,
  type PreparedRichInline,
  type RichInlineCursor,
} from "@chenglou/pretext/rich-inline";
import {
  SPIKE_ARTICLES,
  SPIKE_LINE_HEIGHT,
  SPIKE_WIDTH,
  articleWordCount,
  wordCount,
  type SpikeArticle,
} from "./articles";
import { bionicItems } from "./bionic";

const LINE_HEIGHT = SPIKE_LINE_HEIGHT;
const WIDTH = SPIKE_WIDTH;
const OD_FAMILY = '"OpenDyslexic", Arial';

export interface ParityRow {
  article: string;
  paragraph: number;
  words: number;
  pretextLines: number;
  domLines: number;
  pretextHeightPx: number;
  domHeightPx: number;
  deltaPx: number;
  pass: boolean;
}

export interface Criterion1 {
  checked: number;
  maxDeltaPx: number;
  lineCountMismatches: number;
  perParagraph: ParityRow[];
  pass: boolean;
}

export interface Criterion2 {
  words: number;
  prepareMs: number;
  layoutMs: number;
  totalMs: number;
  msPer1000Words: number;
  pass: boolean;
}

export interface Criterion3 {
  paragraphs: number;
  flashDemonstrated: boolean;
  preLoadParityFailures: number;
  postLoadParityFailures: number;
  pass: boolean;
}

export interface DprCheck {
  deviceScaleFactor: number;
  parityFailures: number;
  pass: boolean;
}

export interface OverlayResult {
  attachMs: number;
  instantOffMs: number;
  hostLayoutUnchanged: boolean;
  bionicLinesPainted: number;
  bionicSpansParity: { checked: number; mismatches: number; note: string };
  pass: boolean;
}

export interface SpikeVerdict {
  go: boolean;
  reasons: string[];
}

export interface SpikeResults {
  environment: { userAgent: string; devicePixelRatio: number; timestamp: string };
  articles: Array<{ id: string; label: string; locale: string; paragraphs: number; words: number }>;
  criterion1: Criterion1;
  criterion2: Criterion2;
  criterion3: Criterion3;
  overlay: OverlayResult;
  dprChange: DprCheck | null;
  verdict: SpikeVerdict | null;
}

// ---------------------------------------------------------------------------
// DOM measurement helpers
// ---------------------------------------------------------------------------

interface DomMetrics {
  heightPx: number;
  lines: number;
}

function measureDomParagraph(text: string, fontCss: string, direction?: "rtl"): DomMetrics {
  const div = document.createElement("div");
  div.textContent = text;
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.left = "0";
  div.style.top = "0";
  div.style.width = `${WIDTH}px`;
  div.style.font = fontCss;
  div.style.lineHeight = `${LINE_HEIGHT}px`;
  div.style.overflowWrap = "break-word";
  if (direction) div.style.direction = direction;
  document.body.appendChild(div);
  const heightPx = div.offsetHeight;
  div.remove();
  return { heightPx, lines: Math.max(1, Math.round(heightPx / LINE_HEIGHT)) };
}

/** Static browser wrap of concatenated rich-inline spans (informational). */
function measureDomRichInlineSpans(items: Array<{ text: string; font: string }>): DomMetrics {
  const div = document.createElement("div");
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.width = `${WIDTH}px`;
  div.style.lineHeight = `${LINE_HEIGHT}px`;
  div.style.overflowWrap = "break-word";
  for (const item of items) {
    const span = document.createElement("span");
    span.textContent = item.text;
    span.style.font = item.font;
    div.appendChild(span);
  }
  document.body.appendChild(div);
  const heightPx = div.offsetHeight;
  div.remove();
  return { heightPx, lines: Math.max(1, Math.round(heightPx / LINE_HEIGHT)) };
}

/** Pretext rich-inline block height = lineCount × lineHeight (painted per line). */
function richInlineHeight(prepared: PreparedRichInline): { lines: number; heightPx: number } {
  let lines = 0;
  let cursor: RichInlineCursor | undefined = undefined;
  for (;;) {
    const range = layoutNextRichInlineLineRange(prepared, WIDTH, cursor);
    if (range === null) break;
    cursor = range.end;
    lines += 1;
  }
  return { lines, heightPx: lines * LINE_HEIGHT };
}

// ---------------------------------------------------------------------------
// Criterion 1 — line-break parity over the 5 articles
// ---------------------------------------------------------------------------

function checkParity(): Criterion1 {
  const rows: ParityRow[] = [];
  const grouped = new Map<string, SpikeArticle[]>();
  for (const article of SPIKE_ARTICLES) {
    const list = grouped.get(article.locale) ?? [];
    list.push(article);
    grouped.set(article.locale, list);
  }
  for (const [locale, articles] of grouped) {
    // README caveat: never rely on <html lang> — set the locale explicitly.
    setLocale(locale);
    for (const article of articles) {
      for (let i = 0; i < article.paragraphs.length; i++) {
        const text = article.paragraphs[i];
        if (article.direction === "rtl") {
          // Pretext gives no bidi order by design (README) — the overlay would
          // paint RTL paragraphs as one browser-wrapped element, so criterion
          // parity here is height/lineCount via use-case-1 `layout()`.
          const prepared = prepareWithSegments(text, article.font);
          const { lineCount } = layout(prepared, WIDTH, LINE_HEIGHT);
          const dom = measureDomParagraph(text, article.font, "rtl");
          const pretextHeightPx = lineCount * LINE_HEIGHT;
          rows.push({
            article: article.id,
            paragraph: i,
            words: wordCount(text),
            pretextLines: lineCount,
            domLines: dom.lines,
            pretextHeightPx,
            domHeightPx: dom.heightPx,
            deltaPx: Math.abs(pretextHeightPx - dom.heightPx),
            pass: lineCount === dom.lines && Math.abs(pretextHeightPx - dom.heightPx) <= 1,
          });
        } else {
          const prepared = prepareWithSegments(text, article.font);
          const { lineCount } = layout(prepared, WIDTH, LINE_HEIGHT);
          const dom = measureDomParagraph(text, article.font);
          const pretextHeightPx = lineCount * LINE_HEIGHT;
          rows.push({
            article: article.id,
            paragraph: i,
            words: wordCount(text),
            pretextLines: lineCount,
            domLines: dom.lines,
            pretextHeightPx,
            domHeightPx: dom.heightPx,
            deltaPx: Math.abs(pretextHeightPx - dom.heightPx),
            pass: lineCount === dom.lines && Math.abs(pretextHeightPx - dom.heightPx) <= 1,
          });
        }
      }
    }
  }
  const lineCountMismatches = rows.filter((r) => r.pretextLines !== r.domLines).length;
  const maxDeltaPx = rows.reduce((max, r) => Math.max(max, r.deltaPx), 0);
  return {
    checked: rows.length,
    maxDeltaPx,
    lineCountMismatches,
    perParagraph: rows,
    pass: lineCountMismatches === 0 && maxDeltaPx <= 1,
  };
}

// ---------------------------------------------------------------------------
// Criterion 2 — CPU per 1000 words (COLD cache, measured first)
// ---------------------------------------------------------------------------

function measurePerformance(): Criterion2 {
  // Group by locale so setLocale() (which clears pretext caches) runs once per
  // language — matching how the real overlay would prepare per-page language.
  const locales = [...new Set(SPIKE_ARTICLES.map((a) => a.locale))];
  const words = SPIKE_ARTICLES.reduce((sum, a) => sum + articleWordCount(a), 0);

  const t0 = performance.now();
  const prepared: PreparedTextWithSegments[] = [];
  for (const locale of locales) {
    setLocale(locale);
    for (const article of SPIKE_ARTICLES.filter((a) => a.locale === locale)) {
      for (const paragraph of article.paragraphs) {
        prepared.push(prepareWithSegments(paragraph, article.font));
      }
    }
  }
  const t1 = performance.now();
  let laidOut = 0;
  for (const p of prepared) {
    layout(p, WIDTH, LINE_HEIGHT);
    laidOut += 1;
  }
  const t2 = performance.now();
  void laidOut;
  const prepareMs = t1 - t0;
  const layoutMs = t2 - t1;
  const totalMs = prepareMs + layoutMs;
  const msPer1000Words = (totalMs / words) * 1000;
  return { words, prepareMs, layoutMs, totalMs, msPer1000Words, pass: msPer1000Words < 50 };
}

// ---------------------------------------------------------------------------
// Criterion 3 — web-font load sync (OpenDyslexic, the FE-bundled font)
// ---------------------------------------------------------------------------

async function checkFontSync(fontUrl: string): Promise<Criterion3> {
  const article = SPIKE_ARTICLES.find((a) => a.id === "medium")!;
  const fontCss = `16px ${OD_FAMILY}`;
  const face = new FontFace("OpenDyslexic", `url(${fontUrl})`, { weight: "400" });
  document.fonts.add(face);

  setLocale("en");
  // (a) Prepare BEFORE the font actually loads — fallback-font widths.
  const beforeHeights = article.paragraphs.map((text) => layout(prepareWithSegments(text, fontCss), WIDTH, LINE_HEIGHT).height);

  // The required discipline: load WITH the sample text (unicode-range split),
  // then clearCache() + re-prepare.
  await document.fonts.load(`16px "OpenDyslexic"`, article.paragraphs.join(" "));
  await face.loaded;
  clearCache();
  const afterHeights = article.paragraphs.map((text) => layout(prepareWithSegments(text, fontCss), WIDTH, LINE_HEIGHT).height);
  const domAfter = article.paragraphs.map((text) => measureDomParagraph(text, fontCss));

  const preLoadParityFailures = beforeHeights.filter((h, i) => Math.abs(h - domAfter[i].heightPx) > 1).length;
  const postLoadParityFailures = afterHeights.filter((h, i) => Math.abs(h - domAfter[i].heightPx) > 1).length;
  const flashDemonstrated = beforeHeights.some((h, i) => Math.abs(h - afterHeights[i]) > 1);
  return {
    paragraphs: article.paragraphs.length,
    flashDemonstrated,
    preLoadParityFailures,
    postLoadParityFailures,
    pass: postLoadParityFailures === 0 && flashDemonstrated,
  };
}

// ---------------------------------------------------------------------------
// Criterion 4 (run AFTER the runner changes deviceScaleFactor via CDP)
// ---------------------------------------------------------------------------

let stored: SpikeResults | null = null;

export function runDprRecheck(factor: number): SpikeResults {
  if (!stored) throw new Error("run() must execute before runDprRecheck()");
  setLocale("en");
  clearCache();
  const article = SPIKE_ARTICLES.find((a) => a.id === "medium")!;
  let failures = 0;
  for (let i = 0; i < article.paragraphs.length; i++) {
    const text = article.paragraphs[i];
    const { lineCount } = layout(prepareWithSegments(text, article.font), WIDTH, LINE_HEIGHT);
    const dom = measureDomParagraph(text, article.font);
    if (lineCount !== dom.lines || Math.abs(lineCount * LINE_HEIGHT - dom.heightPx) > 1) failures += 1;
  }
  const dprChange: DprCheck = { deviceScaleFactor: factor, parityFailures: failures, pass: failures === 0 };
  stored.dprChange = dprChange;
  stored.verdict = computeVerdict(stored);
  return stored;
}

// ---------------------------------------------------------------------------
// Overlay demo (go-case evidence): closed Shadow DOM + bionic + instant off
// ---------------------------------------------------------------------------

function snapshotLayout(marker: HTMLElement): { scrollW: number; scrollH: number; markerTop: number; markerLeft: number } {
  return {
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    markerTop: Math.round(marker.getBoundingClientRect().top * 100) / 100,
    markerLeft: Math.round(marker.getBoundingClientRect().left * 100) / 100,
  };
}

function layoutDelta(a: ReturnType<typeof snapshotLayout>, b: ReturnType<typeof snapshotLayout>): number {
  return Math.max(Math.abs(a.scrollW - b.scrollW), Math.abs(a.scrollH - b.scrollH), Math.abs(a.markerTop - b.markerTop), Math.abs(a.markerLeft - b.markerLeft));
}

function runOverlayDemo(): OverlayResult {
  // Host page with aggressive CSS: floated sidebar, serif font, letter-spacing.
  const host = document.createElement("div");
  host.style.cssText = "position:relative;width:760px;margin:8px auto;font-family:Georgia,serif;";
  const sidebar = document.createElement("aside");
  sidebar.style.cssText = "float:right;width:220px;padding:8px;background:#eee;";
  sidebar.textContent = "Floated host sidebar — the overlay must never push this around.";
  const marker = document.createElement("h2");
  marker.textContent = "Marker heading — layout probe";
  const article = document.createElement("article");
  article.style.cssText = "margin-right:240px;";
  for (const p of SPIKE_ARTICLES[0].paragraphs) {
    const el = document.createElement("p");
    el.style.cssText = `margin:0 0 12px;font-size:16px;line-height:${LINE_HEIGHT}px;letter-spacing:0.2px;`;
    el.textContent = p;
    article.appendChild(el);
  }
  host.append(sidebar, marker, article);
  document.body.appendChild(host);

  const before = snapshotLayout(marker);
  const t0 = performance.now();
  const overlayHost = document.createElement("div");
  const rect = article.getBoundingClientRect();
  overlayHost.style.cssText = `position:absolute;left:${rect.left + window.scrollX}px;top:${rect.top + window.scrollY}px;width:${rect.width}px;height:${rect.height}px;z-index:2147483000;background:#fff;`;
  const shadow = overlayHost.attachShadow({ mode: "closed" }); // ADR-03
  const inner = document.createElement("div");
  inner.style.cssText = `font:16px ${OD_FAMILY};line-height:${LINE_HEIGHT}px;overflow-wrap:break-word;color:#111;`;

  const fonts = { regular: `400 16px ${OD_FAMILY}`, bold: `700 16px ${OD_FAMILY}` };
  let bionicLinesPainted = 0;
  for (const text of SPIKE_ARTICLES[0].paragraphs) {
    const items = bionicItems(text, fonts);
    const prepared = prepareRichInline(items);
    let cursor: RichInlineCursor | undefined = undefined;
    for (;;) {
      const range = layoutNextRichInlineLineRange(prepared, WIDTH, cursor);
      if (range === null) break;
      const line = materializeRichInlineLineRange(prepared, range);
      const lineDiv = document.createElement("div");
      lineDiv.style.height = `${LINE_HEIGHT}px`;
      lineDiv.style.whiteSpace = "pre";
      for (const frag of line.fragments) {
        const span = document.createElement("span");
        span.textContent = frag.text;
        span.style.font = items[frag.itemIndex].font;
        if (frag.gapBefore > 0) span.style.marginLeft = `${frag.gapBefore}px`;
        lineDiv.appendChild(span);
      }
      inner.appendChild(lineDiv);
      bionicLinesPainted += 1;
      cursor = line.end;
    }
  }
  shadow.appendChild(inner);
  document.body.appendChild(overlayHost);
  const attachMs = performance.now() - t0;

  const during = snapshotLayout(marker);
  const t1 = performance.now();
  overlayHost.remove(); // instant off — the "TẮT" path
  const instantOffMs = performance.now() - t1;
  const after = snapshotLayout(marker);
  host.remove();

  // Informational: static browser wrap of the same rich-inline spans (the
  // README kerning caveat) — the shipped overlay paints pretext lines, so this
  // does NOT gate the verdict; it documents the risk.
  const bionicFonts = { regular: `400 16px Georgia`, bold: `700 16px Georgia` }; // real 400/700 faces
  setLocale("en");
  let bionicChecked = 0;
  let bionicMismatches = 0;
  for (const text of SPIKE_ARTICLES[0].paragraphs.slice(0, 4)) {
    const items = bionicItems(text, bionicFonts);
    const prepared = prepareRichInline(items);
    const pretext = richInlineHeight(prepared);
    const dom = measureDomRichInlineSpans(items);
    bionicChecked += 1;
    if (pretext.lines !== dom.lines || Math.abs(pretext.heightPx - dom.heightPx) > 1) bionicMismatches += 1;
  }

  const hostLayoutUnchanged = layoutDelta(before, during) <= 1 && layoutDelta(before, after) <= 1;
  return {
    attachMs,
    instantOffMs,
    hostLayoutUnchanged,
    bionicLinesPainted,
    bionicSpansParity: {
      checked: bionicChecked,
      mismatches: bionicMismatches,
      note:
        "Static browser wrap of rich-inline spans (kerning caveat, README) — informational only; the shipped overlay paints pretext lines one-by-one, so span re-wrap never happens there.",
    },
    pass: hostLayoutUnchanged && instantOffMs < 50 && bionicLinesPainted > 0,
  };
}

// ---------------------------------------------------------------------------

function computeVerdict(results: SpikeResults): SpikeVerdict {
  const reasons: string[] = [];
  if (!results.criterion1.pass) {
    reasons.push(
      `criterion1 FAIL: ${results.criterion1.lineCountMismatches}/${results.criterion1.checked} paragraphs wrap differently (max delta ${results.criterion1.maxDeltaPx}px)`,
    );
  }
  if (!results.criterion2.pass) {
    reasons.push(`criterion2 FAIL: ${results.criterion2.msPer1000Words.toFixed(2)}ms per 1000 words (gate < 50ms)`);
  }
  if (!results.criterion3.pass) {
    reasons.push(
      `criterion3 FAIL: post-load parity failures ${results.criterion3.postLoadParityFailures}, flash handled=${results.criterion3.flashDemonstrated}`,
    );
  }
  if (!results.overlay.pass) {
    reasons.push(
      `overlay FAIL: hostLayoutUnchanged=${results.overlay.hostLayoutUnchanged}, off=${results.overlay.instantOffMs.toFixed(1)}ms, lines=${results.overlay.bionicLinesPainted}`,
    );
  }
  if (results.dprChange && !results.dprChange.pass) {
    reasons.push(`dprChange FAIL: ${results.dprChange.parityFailures} parity failures at DSF ${results.dprChange.deviceScaleFactor}`);
  }
  if (reasons.length === 0) reasons.push("all ADR-20 gates met: parity, CPU, font sync, DPR resilience, overlay demo");
  return { go: reasons.length === 1, reasons };
}

export async function runSpike(fontUrl: string): Promise<SpikeResults> {
  const criterion2 = measurePerformance(); // COLD cache — must run first
  const criterion1 = checkParity();
  const criterion3 = await checkFontSync(fontUrl);
  const overlay = runOverlayDemo();
  stored = {
    environment: {
      userAgent: navigator.userAgent,
      devicePixelRatio: window.devicePixelRatio,
      timestamp: new Date().toISOString(),
    },
    articles: SPIKE_ARTICLES.map((a) => ({
      id: a.id,
      label: a.label,
      locale: a.locale,
      paragraphs: a.paragraphs.length,
      words: articleWordCount(a),
    })),
    criterion1,
    criterion2,
    criterion3,
    overlay,
    dprChange: null,
    verdict: null,
  };
  return stored;
}
