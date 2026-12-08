/**
 * Citation scroll (FE-12) — locates the host-page paragraph a citation
 * points at and scrolls to it with a temporary highlight glow.
 *
 * Matching is TEXT-BASED, never index-based: BE citations carry
 * `source_id: "p-N"` (BE's own numbering of the extracted page_content)
 * plus `text_snippet`. Paragraph indices are not stable across re-extracts
 * and the FE never sent indexed content, so the snippet (whitespace-
 * normalized, case-insensitive) is matched against candidate paragraph
 * elements. A miss resolves `{ found: false }` — the pill then renders its
 * disabled "Source no longer on page" state and NEVER scrolls to a wrong
 * element (FE-12 citation-fallback AC).
 */
const GLOW_MS = 2200;

export interface CitationScrollResult {
  found: boolean;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Pure matcher — returns the first element whose normalized text contains
 * the normalized snippet. `candidates` order = document order.
 */
export function matchCitationTarget(
  candidates: Array<{ textContent: string | null; element: HTMLElement }>,
  snippet: string,
): HTMLElement | null {
  const needle = normalize(snippet);
  if (!needle) return null;
  for (const candidate of candidates) {
    const haystack = normalize(candidate.textContent ?? "");
    if (haystack && haystack.includes(needle)) return candidate.element;
  }
  return null;
}

/** Smooth-scroll + temporary glow; style fully restored afterwards. */
export function scrollToCitation(
  _sourceId: string,
  snippet: string,
  doc: Document = document,
): CitationScrollResult {
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>("article p, main p, p, li, blockquote"),
  ).map((element) => ({ textContent: element.textContent, element }));

  const target = matchCitationTarget(candidates, snippet);
  if (!target) return { found: false };

  target.scrollIntoView({ behavior: "smooth", block: "center" });

  // Temporary glow — inline styles only, host CSS never touched; the
  // original inline values are captured and restored verbatim.
  const previous = {
    outline: target.style.outline,
    outlineOffset: target.style.outlineOffset,
    borderRadius: target.style.borderRadius,
    transition: target.style.transition,
    backgroundColor: target.style.backgroundColor,
  };
  target.style.transition = "background-color 400ms ease";
  target.style.outline = "2px solid hsl(45 90% 55%)";
  target.style.outlineOffset = "2px";
  target.style.borderRadius = "4px";
  target.style.backgroundColor = "hsl(45 90% 60% / 0.25)";
  setTimeout(() => {
    target.style.outline = previous.outline;
    target.style.outlineOffset = previous.outlineOffset;
    target.style.borderRadius = previous.borderRadius;
    target.style.transition = previous.transition;
    target.style.backgroundColor = previous.backgroundColor;
  }, GLOW_MS);

  return { found: true };
}
