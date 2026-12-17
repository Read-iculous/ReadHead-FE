/**
 * HighlightManager (FE-19) — in-page `<mark>` engine.
 *
 * The host DOM is mutated ONLY by inserting/removing `<mark>` elements —
 * text content is never altered (extractContents/insertNode round-trips
 * the exact characters, and unwrap restores the pristine text node).
 *
 * Overlap semantics: a new highlight over an existing one uses
 * `Range.extractContents()`, which natively splits partially-contained
 * ancestor `<mark>`s; adjacent same-id marks are then merged back together,
 * so the tree never malforms and text never duplicates.
 *
 * Anchors: each highlight stores the highlighted text plus surrounding
 * context (≤32 chars on each side, whitespace-normalized + hashed at
 * match time). Re-hydration searches the live text for the snippet and
 * disambiguates repeated passages by the prefix/suffix context — late
 * ads / lazy loading that shift coordinates never break re-attachment.
 * A highlight whose text no longer exists is NOT force-applied: it is
 * reported via `getMissingIds()` ("highlight no longer on page" state —
 * edit/delete stay available, no marker is injected).
 */
import type { HighlightColor, HighlightItem } from "@/shared/types/highlights";

export const MARK_CLASS = "readhead-highlight";

/** Stored anchor: context strings for disambiguation (≤32 chars each side). */
export interface HighlightAnchor {
  id: string;
  prefix: string;
  suffix: string;
}

const CONTEXT_CHARS = 32;

/** Color → mark background (inline styles — shadow-safe, no host CSS). */
export const HIGHLIGHT_MARK_STYLES: Record<HighlightColor, string> = {
  yellow: "rgba(250, 204, 21, 0.4)",
  green: "rgba(74, 222, 128, 0.35)",
  blue: "rgba(96, 165, 250, 0.35)",
  pink: "rgba(244, 114, 182, 0.35)",
};

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function contextWords(text: string): string[] {
  return normalizeWhitespace(text).split(" ").filter((word) => word.length > 0);
}

/** Do the last (≤3) words of `anchor` equal the last words of `computed`? */
function wordsEndWith(anchor: string, computed: string): boolean {
  const a = contextWords(anchor);
  const c = contextWords(computed);
  const k = Math.min(3, a.length);
  return k > 0 && a.slice(-k).join(" ") === c.slice(-k).join(" ");
}

/** Do the first (≤3) words of `anchor` equal the first words of `computed`? */
function wordsStartWith(anchor: string, computed: string): boolean {
  const a = contextWords(anchor);
  const c = contextWords(computed);
  const k = Math.min(3, a.length);
  return k > 0 && a.slice(0, k).join(" ") === c.slice(0, k).join(" ");
}

function hashContext(text: string): string {
  // FNV-1a 32-bit on the normalized context — stable, dependency-free.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

export function contextHash(text: string): string {
  return hashContext(normalizeWhitespace(text));
}

/** Is this node inside ReadHead's own overlay (never mark our own UI)? */
function isInOwnOverlay(node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current instanceof Element && current.tagName === "READHEAD-OVERLAY-ROOT") return true;
    current = current.parentNode;
  }
  return false;
}

function isSkippableNode(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  const tag = node.tagName;
  return tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA";
}

export class HighlightManager {
  private readonly root: Document | ShadowRoot["ownerDocument"];
  private missingIds = new Set<string>();

  constructor(doc: Document = document) {
    this.root = doc;
  }

  // -------------------------------------------------------------------------
  // Creation / removal
  // -------------------------------------------------------------------------

  /**
   * Wrap the range's text in `<mark class="readhead-highlight"
   * data-highlight-id>`. `extractContents` splits partially-contained
   * ancestor marks (overlap split), the fragment is re-inserted wrapped,
   * and adjacent same-id marks merge. Returns the created mark.
   */
  applyMark(id: string, range: Range, color: HighlightColor): HTMLElement | null {
    if (range.collapsed) return null;
    // Never mark inside our own overlay UI.
    if (isInOwnOverlay(range.startContainer) || isInOwnOverlay(range.endContainer)) return null;
    const doc = this.root;
    const mark = doc.createElement("mark");
    mark.className = MARK_CLASS;
    mark.dataset.highlightId = id;
    mark.dataset.rhColor = color;
    mark.style.backgroundColor = HIGHLIGHT_MARK_STYLES[color];
    mark.style.color = "inherit";
    try {
      const fragment = range.extractContents();
      mark.appendChild(fragment);
      range.insertNode(mark);
    } catch {
      return null; // detached/invalid range — never malform the tree
    }
    this.mergeAdjacent(mark);
    this.flattenNestedMarks(mark);
    this.missingIds.delete(id);
    return mark;
  }

  /**
   * Merge adjacent sibling marks carrying the SAME highlight id; empty text
   * nodes left behind by extractContents/insertNode are stripped first so
   * adjacency is real.
   */
  /**
   * Merge adjacent sibling marks carrying the SAME highlight id; empty text
   * nodes left behind by extractContents/insertNode (jsdom splits the host
   * text node at the insert boundary) are stripped first so adjacency is
   * real. Guards against `mark` itself being reached through stripped
   * empty siblings — a self-merge would loop forever.
   */
  private mergeAdjacent(mark: HTMLElement): void {
    const id = mark.dataset.highlightId;
    if (!id) return;
    const firstRealSibling = (start: Node | null, goNext: boolean): Node | null => {
      let current = start;
      while (
        current &&
        current !== mark &&
        current instanceof Text &&
        current.textContent === ""
      ) {
        const neighbor = goNext ? current.nextSibling : current.previousSibling;
        current.remove();
        current = neighbor;
      }
      return current === mark ? null : current;
    };
    const prev = firstRealSibling(mark.previousSibling, false);
    if (prev instanceof HTMLElement && prev.dataset.highlightId === id) {
      while (prev.firstChild) mark.insertBefore(prev.firstChild, mark.firstChild);
      prev.remove();
    }
    const next = firstRealSibling(mark.nextSibling, true);
    if (next instanceof HTMLElement && next.dataset.highlightId === id) {
      while (next.firstChild) mark.appendChild(next.firstChild);
      next.remove();
    }
  }

  /**
   * Unwrap EVERY mark nested inside the new mark (overlap artifacts).
   * `extractContents` splits partially-contained ancestors, so anything
   * nested in the extracted fragment was fully covered by the new range —
   * the new highlight takes over that text and the old boundary marks must
   * not survive as nested duplicates (text is preserved verbatim).
   */
  private flattenNestedMarks(mark: HTMLElement): void {
    const nested = Array.from(mark.querySelectorAll("mark"));
    for (const inner of nested) {
      while (inner.firstChild) inner.parentNode?.insertBefore(inner.firstChild, inner);
      inner.remove();
    }
  }

  /** All live marks for a highlight id (in document order). */
  getMarks(id: string): HTMLElement[] {
    return Array.from(
      this.root.querySelectorAll<HTMLElement>(`mark[data-highlight-id="${id}"]`),
    );
  }

  /** Repaint an existing highlight's color (optimistic PATCH path). */
  setColor(id: string, color: HighlightColor): void {
    for (const mark of this.getMarks(id)) {
      mark.dataset.rhColor = color;
      mark.style.backgroundColor = HIGHLIGHT_MARK_STYLES[color];
    }
  }

  /**
   * Unwrap every mark of this highlight — the text nodes return to
   * pristine state, content untouched (visual de-highlight + tombstone).
   */
  removeHighlight(id: string): void {
    for (const mark of this.getMarks(id)) this.unwrap(mark);
    this.missingIds.delete(id);
  }

  /** Remove EVERYTHING (master switch OFF, domain block, purge). */
  removeAll(): void {
    for (const mark of Array.from(
      this.root.querySelectorAll<HTMLElement>(`mark.${MARK_CLASS}`),
    )) {
      this.unwrap(mark);
    }
    this.missingIds.clear();
  }

  /** Replace a mark with its children (pristine text restoration). */
  private unwrap(mark: HTMLElement): void {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.normalize(); // merge the split text nodes back together
    mark.remove();
  }

  // -------------------------------------------------------------------------
  // Anchors + re-hydration
  // -------------------------------------------------------------------------

  /**
   * Capture the context anchor for a live range: the highlighted text plus
   * ≤32 normalized characters before/after (document-order text walk).
   */
  captureAnchor(id: string, range: Range): HighlightAnchor {
    const walker = this.root.createTreeWalker
      ? this.root.createTreeWalker(this.root.body ?? (this.root as Document), NodeFilter.SHOW_TEXT)
      : null;
    let before = "";
    let after = "";
    if (walker) {
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (isSkippableNode(node.parentElement ?? node)) continue;
        const text = node.textContent ?? "";
        if (node === range.startContainer) {
          before = text.slice(0, range.startOffset);
          after = text.slice(range.endOffset);
          continue;
        }
        if (range.intersectsNode?.(node)) {
          continue; // inside the highlight itself
        }
        // Compare document positions to collect the nearest contexts.
        const pos = range.startContainer.compareDocumentPosition(node);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
          before = text.slice(-CONTEXT_CHARS); // keep the LAST context seen
        } else if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
          after = text.slice(0, CONTEXT_CHARS);
          break; // first text after the range ends the walk
        }
      }
    }
    return { id, prefix: normalizeWhitespace(before).slice(-CONTEXT_CHARS), suffix: normalizeWhitespace(after).slice(0, CONTEXT_CHARS) };
  }

  /**
   * Find the live range for a highlight: scan the document text for the
   * snippet, score occurrences by prefix/suffix context match, pick the
   * best not-yet-highlighted occurrence. Returns null when the anchor
   * text no longer exists ("highlight no longer on page").
   */
  findRange(
    highlightedText: string,
    anchor: HighlightAnchor | null,
  ): { range: Range; score: number } | null {
    const snippet = normalizeWhitespace(highlightedText);
    if (!snippet) return null;
    const doc = this.root;
    const body = doc.body ?? (doc as Document);
    if (!body) return null;

    // Build a flat text map (node → [start, end)) over visible text nodes.
    const segments: Array<{ node: Text; start: number }> = [];
    let fullText = "";
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (isSkippableNode(node.parentElement ?? node)) continue;
      if (isInOwnOverlay(node)) continue;
      const text = node.textContent ?? "";
      if (text.length === 0) continue;
      segments.push({ node: node as Text, start: fullText.length });
      fullText += text;
    }

    // Normalize whitespace WITH position mapping so snippets match across
    // reformatted HTML (context-hash discipline, FE-19 edge case).
    const norm = normalizeWhitespace(fullText);
    // Map normalized index → raw index. The mapping array MUST stay aligned
    // with `norm`: normalizeWhitespace() TRIMS leading/trailing runs and
    // collapses interior runs to ONE space, so a whitespace run only gets an
    // entry when it sits BETWEEN two pushed characters (F-HYD-1: a leading
    // run — e.g. "<body>\n<div" — used to push an entry and shifted every
    // hydrated range one character left on real pages).
    const normToRaw: number[] = [];
    for (let i = 0; i < fullText.length; ) {
      if (/\s/.test(fullText[i])) {
        const runStart = i;
        while (i < fullText.length && /\s/.test(fullText[i])) i += 1;
        if (normToRaw.length > 0 && i < fullText.length) normToRaw.push(runStart);
      } else {
        normToRaw.push(i);
        i += 1;
      }
    }
    // normToRaw[k] = raw index of the k-th normalized character.
    const rawOfNorm = (normIndex: number): number => normToRaw[Math.min(normIndex, normToRaw.length - 1)] ?? 0;

    let best: { range: Range; score: number } | null = null;
    let searchFrom = 0;
    while (true) {
      const at = norm.indexOf(snippet, searchFrom);
      if (at === -1) break;
      searchFrom = at + 1;
      const rawStart = rawOfNorm(at);
      const rawEnd = rawOfNorm(at + snippet.length - 1) + 1;
      const prefix = normalizeWhitespace(fullText.slice(Math.max(0, rawStart - CONTEXT_CHARS), rawStart));
      const suffix = normalizeWhitespace(fullText.slice(rawEnd, rawEnd + CONTEXT_CHARS));
      let score = 1;
      if (anchor) {
        // Word-level context matching: the anchor was captured at the exact
        // highlight boundaries, while computed contexts slice at the snippet
        // match — comparing the last/first WORDS tolerates boundary drift
        // (whitespace reformat, mid-word capture) without false positives.
        if (anchor.prefix && wordsEndWith(anchor.prefix, prefix)) score += 2;
        if (anchor.suffix && wordsStartWith(anchor.suffix, suffix)) score += 2;
      }
      const range = doc.createRange();
      const located = this.locate(segments, rawStart, rawEnd);
      if (!located) continue;
      range.setStart(located.startNode, located.startOffset);
      range.setEnd(located.endNode, located.endOffset);
      if (!best || score > best.score) best = { range, score };
    }
    return best;
  }

  /** Map flat-text offsets onto (node, offset) pairs. */
  private locate(
    segments: Array<{ node: Text; start: number }>,
    rawStart: number,
    rawEnd: number,
  ): { startNode: Node; startOffset: number; endNode: Node; endOffset: number } | null {
    let startNode: Node | null = null;
    let startOffset = 0;
    let endNode: Node | null = null;
    let endOffset = 0;
    for (const segment of segments) {
      const text = segment.node.textContent ?? "";
      const end = segment.start + text.length;
      if (startNode === null && rawStart < end) {
        startNode = segment.node;
        startOffset = rawStart - segment.start;
      }
      if (rawEnd <= end) {
        endNode = segment.node;
        endOffset = rawEnd - segment.start;
        break;
      }
    }
    if (startNode === null || endNode === null) return null;
    return { startNode, startOffset, endNode, endOffset };
  }

  /**
   * Apply a server highlight to the live DOM (re-hydration path). When the
   * anchor text cannot be found the highlight is recorded as MISSING —
   * never force-applied (muted "highlight no longer on page" state).
   */
  applyHighlight(item: HighlightItem, anchor: HighlightAnchor | null): boolean {
    if (this.getMarks(item.id).length > 0) {
      this.setColor(item.id, item.color);
      this.missingIds.delete(item.id);
      return true;
    }
    const found = this.findRange(item.highlighted_text, anchor);
    if (!found) {
      this.missingIds.add(item.id); // stale anchor — stays unapplied
      return false;
    }
    return this.applyMark(item.id, found.range, item.color) !== null;
  }

  /** Ids whose anchor text no longer exists on the page (muted list state). */
  getMissingIds(): string[] {
    return [...this.missingIds];
  }

  isMissing(id: string): boolean {
    return this.missingIds.has(id);
  }

  // -------------------------------------------------------------------------
  // Dynamic re-hydration observer (300ms debounce)
  // -------------------------------------------------------------------------

  /**
   * Observe host DOM mutations; after a 300ms quiet period, run `resolve`
  * once — SPA re-renders / late-loading content re-inject highlight
   * markers without a reload.
   */
  startRehydrationObserver(resolve: () => void, debounceMs = 300): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(resolve, debounceMs);
    });
    observer.observe(this.root.body ?? (this.root as Document), {
      childList: true,
      subtree: true,
    });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }
}
