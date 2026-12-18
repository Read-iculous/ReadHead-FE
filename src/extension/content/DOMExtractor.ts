/**
 * In-page article extractor (FE-08) — 100% local (DevOps lens), built on
 * `@mozilla/readability` with a tiered fallback engine:
 *
 *   0. Readability parses `<article>` / `<main>` (clean text, no nav/ads).
 *   1. High-density text-node container scan (`article`, `main`, `div`,
 *      `section`) for obfuscated/paywalled layouts Readability can't score.
 *   2. Under 150 characters → protected page: the caller shows the guidance
 *      banner ("Protected page — highlight specific text to ask questions")
 *      and the user selects text manually with the FE-07 bubble.
 *
 * The DOM is CLONED before parsing — Readability mutates its input, and the
 * host live tree must never be touched (TechLead lens). The extracted text is
 * capped at the `AIStreamRequest.page_content` byte budget (102,400 UTF-8
 * bytes) so no extraction can ever produce an oversized stream payload.
 */
import { Readability, isProbablyReaderable } from "@mozilla/readability";
import { limitUtf8Bytes, utf8ByteLength } from "@/shared/utils/utf8";
import { translate } from "@/shared/i18n";

export const PAGE_CONTENT_BYTE_CAP = 102_400;
export const PROTECTED_THRESHOLD_CHARS = 150;

export interface ExtractedArticle {
  url: string;
  title: string;
  byline: string | null;
  /** Whitespace-normalized plain text, ≤ 102,400 UTF-8 bytes. */
  textContent: string;
  excerpt: string;
  /** 0 = readability, 1 = density fallback, 2 = protected (degraded). */
  fallbackLevel: 0 | 1 | 2;
  truncated: boolean;
}

export type ExtractionOutcome =
  | { ok: true; article: ExtractedArticle }
  | { ok: false; reason: "protected"; message: string };

const protectedMessage = (): string => translate("extension.extract.protected");

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * True when this frame's `window.top` is cross-origin (inaccessible) —
 * sandboxed frames are bypassed with selective guidance instead of crashing.
 */
export function isCrossOriginFrame(win: Window = window): boolean {
  if (win === win.top) return false;
  try {
    void (win.top as Window).document;
    return false;
  } catch {
    return true;
  }
}

/** Fallback 1: score containers by their own direct text-node density. */
export function findDensestContainer(doc: Document): string | null {
  const candidates = doc.querySelectorAll<HTMLElement>("article, main, [role=main], div, section");
  let bestText: string | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    // Direct text nodes only — container nesting must not double-count.
    let directText = "";
    for (const node of candidate.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) directText += node.textContent ?? "";
    }
    directText = normalizeWhitespace(directText);
    if (directText.length < PROTECTED_THRESHOLD_CHARS) continue;
    const descendants = candidate.querySelectorAll("*").length;
    const score = directText.length / (1 + descendants * 0.05);
    if (score > bestScore) {
      bestScore = score;
      bestText = directText;
    }
  }
  return bestText;
}

function articleFrom(
  url: string,
  title: string,
  byline: string | null,
  text: string,
  fallbackLevel: ExtractedArticle["fallbackLevel"],
): ExtractionOutcome {
  const textContent = normalizeWhitespace(text);
  if (textContent.length < PROTECTED_THRESHOLD_CHARS) {
    return { ok: false, reason: "protected", message: protectedMessage() };
  }
  const truncated = utf8ByteLength(textContent) > PAGE_CONTENT_BYTE_CAP;
  const capped = truncated ? limitUtf8Bytes(textContent, PAGE_CONTENT_BYTE_CAP) : textContent;
  return {
    ok: true,
    article: {
      url,
      title: title || url,
      byline,
      textContent: capped,
      excerpt: capped.slice(0, 200),
      fallbackLevel,
      truncated,
    },
  };
}

/**
 * Extract the readable article from a live document. Never mutates the
 * input document (works on a deep clone).
 */
export function extractArticle(sourceDoc: Document, url?: string): ExtractionOutcome {
  const pageUrl = url ?? sourceDoc.location?.href ?? "";
  const clone = sourceDoc.cloneNode(true) as Document;

  if (isProbablyReaderable(clone)) {
    const parsed = new Readability(clone).parse();
    if (parsed?.textContent) {
      return articleFrom(
        pageUrl,
        parsed.title ?? "",
        parsed.byline ?? null,
        parsed.textContent,
        0,
      );
    }
  }

  // Fallback 1: densest container scan on a fresh clone of the live tree.
  const denseText = findDensestContainer(sourceDoc);
  if (denseText) {
    return articleFrom(pageUrl, sourceDoc.title ?? "", null, denseText, 1);
  }

  // Fallback 2: protected / paywalled — explicit guidance, never a crash.
  return { ok: false, reason: "protected", message: protectedMessage() };
}
