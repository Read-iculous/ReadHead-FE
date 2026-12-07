/**
 * Accessibility renderer (FE-09) — Non-destructive in-page typography.
 *
 * A pure presentation adapter over the host DOM (Architecture lens): no
 * extension business logic lives here. Everything it does is reversible
 * through TWO independent mechanisms (known-issues §10.2):
 *
 *   1. WeakMap<Text, {text}> — in-memory original snapshots, O(N) restore
 *      (< 15 ms), lives only in this content-script context.
 *   2. `data-rh-*` markers   — survive extension updates: a new injection
 *      context has an empty WeakMap, so `selfHeal()` merges orphaned
 *      `<span data-rh-bionic-rest>` wrappers back into plain text at boot.
 *
 * VDOM safety (React/Vue): bionic bolding NEVER removes or replaces host
 * nodes. The original Text node stays in the tree at its exact position
 * (emptied — zero visual footprint, React's stored references remain
 * valid) and one wrapper span is INSERTED after it. SPA reconciliation
 * never throws `removeChild` errors on top of this.
 *
 * Dark-mode safety: only font-family / font-size / letter-spacing /
 * line-height are injected — never color or background (spec L438), so
 * dark-themed hosts keep their native contrast.
 *
 * Line-height uses ONLY the design-system presets (ui/design-system.md
 * §3.2): BE contract `line_spacing` 1..3 → 1.5 / 1.75 / 2.0. No ad-hoc
 * values like 1.6, ever.
 */
import type { AccessibilityProfile } from "@/shared/types/settings";
import { clampLineSpacing } from "@/shared/services/accessibilityPrefs";

export const STYLE_ELEMENT_ID = "readhead-accessibility-style";
export const A11Y_ATTR = "data-rh-a11y";
export const BIONIC_REST_ATTR = "data-rh-bionic-rest";
export const BIONIC_SKIP_ATTR = "data-rh-bionic-skip";

/** Design-system §3.2 presets, keyed by the BE `line_spacing` 1..3 scale. */
export const LINE_HEIGHT_PRESETS: Record<1 | 2 | 3, 1.5 | 1.75 | 2.0> = {
  1: 1.5,
  2: 1.75,
  3: 2.0,
};

/** Bionic fixation ratio — user-confirmed 40% (spec allows 30–50%). */
export const FIXATION_RATIO = 0.4;
/** Words shorter than this are never fixated (old-build readability parity). */
const MIN_FIXATION_WORD_LENGTH = 3;

/** Full-document traversal above this word count switches to incremental. */
export const INCREMENTAL_WORD_THRESHOLD = 10_000;

const SKIP_SELECTOR =
  "a, button, input, textarea, select, code, pre, script, style, noscript, " +
  "mark, svg, math, [contenteditable='true'], [contenteditable=''], " +
  "readhead-overlay-root";

export type BionicFragment = { text: string; bold: boolean };

/** Fixation length for one word (0 = never bold). Pure, unicode-aware. */
export function fixationLength(word: string): number {
  if (word.length < MIN_FIXATION_WORD_LENGTH) return 0;
  if (!/\p{L}/u.test(word)) return 0;
  return Math.max(1, Math.ceil(word.length * FIXATION_RATIO));
}

/**
 * Split raw text into bold/plain fragments. Returns null when nothing
 * would change (no eligible words) so the caller skips DOM work entirely.
 */
export function buildBionicFragments(text: string): BionicFragment[] | null {
  if (!text.trim()) return null;
  let changed = false;
  const fragments: BionicFragment[] = [];
  for (const part of text.split(/(\s+)/)) {
    if (part === "") continue;
    if (!/\s/.test(part)) {
      const fixation = fixationLength(part);
      if (fixation > 0 && fixation < part.length) {
        changed = true;
        fragments.push({ text: part.slice(0, fixation), bold: true });
        fragments.push({ text: part.slice(fixation), bold: false });
        continue;
      }
    }
    fragments.push({ text: part, bold: false });
  }
  return changed ? fragments : null;
}

/**
 * Paragraph targets: <p> inside <article>/<main>; standalone <p> when the
 * page has neither. Nested sources are deduplicated.
 */
export function collectTargets(doc: Document): HTMLElement[] {
  const sections = Array.from(doc.querySelectorAll<HTMLElement>("article, main"));
  const sources: HTMLElement[] =
    sections.length > 0 ? sections : Array.from(doc.querySelectorAll<HTMLElement>("p"));
  const targets: HTMLElement[] = [];
  const seen = new Set<Element>();
  for (const source of sources) {
    const paragraphs =
      source.tagName === "P"
        ? [source]
        : Array.from(source.querySelectorAll<HTMLElement>("p"));
    for (const paragraph of paragraphs) {
      if (seen.has(paragraph)) continue;
      seen.add(paragraph);
      targets.push(paragraph);
    }
  }
  return targets;
}

/** Word-count estimate for the incremental threshold guard. */
export function estimateWords(doc: Document): number {
  const text = doc.body?.textContent ?? "";
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

/**
 * Canvas/iframe-first pages (Google Docs, web IDEs): the readable surface
 * is not an addressable DOM text tree — typography injection is skipped
 * entirely. Heuristic: canvas/iframe area ≥ 60% of the main region.
 */
export function isCanvasOrIframeFirst(doc: Document): boolean {
  const region = doc.querySelector<HTMLElement>("main, article") ?? doc.body;
  if (!region) return true;
  let overlayArea = 0;
  for (const surface of region.querySelectorAll("canvas, iframe")) {
    const box = surface.getBoundingClientRect();
    overlayArea += box.width * box.height;
  }
  if (overlayArea === 0) return false;
  const regionBox = region.getBoundingClientRect();
  const regionArea = regionBox.width * regionBox.height;
  if (regionArea <= 0) return false; // no layout yet (jsdom / pre-paint)
  return overlayArea / regionArea >= 0.6;
}

/** Domain-gate helper — hostname match against the settings blacklist. */
export function isBlacklistedHost(hostname: string, patterns: string[]): boolean {
  const host = hostname.toLowerCase();
  return patterns.some((pattern) => {
    const normalized = pattern.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!normalized) return false;
    if (normalized.startsWith("*.")) return host.endsWith(normalized.slice(1));
    return host === normalized;
  });
}

export interface RendererOptions {
  doc?: Document;
  /** Resolves the bundled OpenDyslexic URL (chrome.runtime.getURL). */
  getFontUrl?: () => string;
  /**
   * Overflow probe for the bionic guard (defaults to real scrollWidth).
   * Injectable so tests can simulate tight layouts.
   */
  measureOverflow?: (element: HTMLElement) => number;
  /** Idle scheduler for incremental chunks (defaults to ric/setTimeout). */
  scheduleIdle?: (task: () => void) => void;
}

interface BionicRecord {
  wrapper: HTMLElement;
  text: string;
}

export class AccessibilityRenderer {
  private readonly doc: Document;
  private readonly getFontUrl: () => string;
  private readonly measureOverflow: (element: HTMLElement) => number;
  private readonly scheduleIdle: (task: () => void) => void;
  /** Original text per processed node — the 1-click-undo backbone. */
  private originals = new WeakMap<Text, BionicRecord>();
  private styleElement: HTMLStyleElement | null = null;
  private profile: AccessibilityProfile | null = null;

  constructor(options: RendererOptions = {}) {
    this.doc = options.doc ?? document;
    this.getFontUrl =
      options.getFontUrl ??
      (() =>
        typeof chrome !== "undefined" && chrome.runtime?.getURL
          ? chrome.runtime.getURL("fonts/OpenDyslexic-Regular.woff2")
          : "");
    this.measureOverflow = options.measureOverflow ?? ((element) => element.scrollWidth);
    this.scheduleIdle =
      options.scheduleIdle ??
      ((task) => {
        if (typeof requestIdleCallback === "function") requestIdleCallback(() => task());
        else setTimeout(task, 0);
      });
  }

  get appliedProfile(): AccessibilityProfile | null {
    return this.profile;
  }

  // -------------------------------------------------------------------------
  // Boot: orphan cleanup from a previous extension generation
  // -------------------------------------------------------------------------

  /**
   * Extension updates create a fresh JS context — the WeakMap is gone but
   * `data-rh-*` markers persist. Merge every orphaned bionic wrapper back
   * into a plain text node (in place, order preserved) and strip stale
   * style/attribute state. 1-click undo keeps working across updates.
   */
  selfHeal(): void {
    for (const wrapper of Array.from(
      this.doc.querySelectorAll<HTMLElement>(`[${BIONIC_REST_ATTR}]`),
    )) {
      wrapper.replaceWith(this.doc.createTextNode(wrapper.textContent ?? ""));
    }
    this.doc.documentElement?.removeAttribute(A11Y_ATTR);
    this.doc.getElementById(STYLE_ELEMENT_ID)?.remove();
  }

  // -------------------------------------------------------------------------
  // Apply / revert
  // -------------------------------------------------------------------------

  /**
   * Apply a full profile: stylesheet injection (OpenDyslexic + spacing)
   * and bionic fixation. Idempotent — call as often as settings change.
   */
  apply(profile: AccessibilityProfile): void {
    this.revertTextNodes(); // never stack runs on top of each other
    this.profile = profile;
    this.injectStyles(profile);
    this.doc.documentElement?.setAttribute(A11Y_ATTR, "1");

    if (profile.bionic_reading) {
      const targets = collectTargets(this.doc).filter((target) => this.isEligible(target));
      if (estimateWords(this.doc) > INCREMENTAL_WORD_THRESHOLD) {
        this.applyIncremental(targets);
      } else {
        this.applyBionicWithGuard(targets);
      }
    }
  }

  /** Restore every mutated text node and strip all injected state. */
  revert(): void {
    this.revertTextNodes();
    this.styleElement?.remove();
    this.styleElement = null;
    this.doc.documentElement?.removeAttribute(A11Y_ATTR);
    this.profile = null;
  }

  // -------------------------------------------------------------------------
  // Stylesheet injection
  // -------------------------------------------------------------------------

  private injectStyles(profile: AccessibilityProfile): void {
    if (!this.styleElement) {
      this.styleElement = this.doc.createElement("style");
      this.styleElement.id = STYLE_ELEMENT_ID;
      this.doc.documentElement?.appendChild(this.styleElement);
    }
    this.styleElement.textContent = buildAccessibilityStyles(profile, this.getFontUrl());
  }

  // -------------------------------------------------------------------------
  // Bionic engine
  // -------------------------------------------------------------------------

  private isEligible(target: HTMLElement): boolean {
    if (target.closest(SKIP_SELECTOR)) return false;
    // Previously overflow-guarded containers stay skipped.
    if (target.closest(`[${BIONIC_SKIP_ATTR}]`)) return false;
    return true;
  }

  private applyBionicToTargets(targets: HTMLElement[]): number {
    let processed = 0;
    for (const target of targets) {
      const walker = this.doc.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let current = walker.nextNode();
      while (current) {
        const textNode = current as Text;
        current = walker.nextNode();
        if (this.originals.has(textNode)) continue; // idempotence
        const content = textNode.textContent ?? "";
        if (!content.trim()) continue;
        if (buildBionicFragments(content) === null) continue;
        if (textNode.parentElement?.closest(SKIP_SELECTOR)) continue;
        nodes.push(textNode);
      }
      for (const textNode of nodes) this.fixateTextNode(textNode);
      processed += nodes.length;
    }
    return processed;
  }

  /**
   * The VDOM-safe mutation: the ORIGINAL Text node stays in the tree
   * (emptied — zero visual footprint, React references stay valid) and a
   * wrapper span holding all fragments is INSERTED after it.
   */
  private fixateTextNode(textNode: Text): void {
    const original = textNode.textContent ?? "";
    const fragments = buildBionicFragments(original);
    if (!fragments) return;

    const wrapper = this.doc.createElement("span");
    wrapper.setAttribute(BIONIC_REST_ATTR, "");
    for (const fragment of fragments) {
      if (fragment.bold) {
        const bold = this.doc.createElement("b");
        bold.textContent = fragment.text;
        wrapper.appendChild(bold);
      } else {
        wrapper.appendChild(this.doc.createTextNode(fragment.text));
      }
    }
    textNode.textContent = "";
    textNode.parentElement?.insertBefore(wrapper, textNode.nextSibling);
    this.originals.set(textNode, { wrapper, text: original });
  }

  /** WeakMap restore — O(N), no page reload, zero artifacts. */
  private revertTextNodes(): void {
    for (const wrapper of Array.from(
      this.doc.querySelectorAll<HTMLElement>(`[${BIONIC_REST_ATTR}]`),
    )) {
      const anchor = wrapper.previousSibling;
      if (anchor && anchor.nodeType === Node.TEXT_NODE && this.originals.has(anchor as Text)) {
        (anchor as Text).textContent = this.originals.get(anchor as Text)!.text;
      } else {
        // Defensive (host moved things around): merge in place, order kept.
        wrapper.replaceWith(this.doc.createTextNode(wrapper.textContent ?? ""));
        continue;
      }
      wrapper.remove();
    }
    this.originals = new WeakMap();
  }

  /**
   * Overflow guard (spec edge case): bolding widens words; on tight layouts
   * that wraps lines and breaks containers. Measure each container BEFORE
   * fixation and again after; growth beyond the container's own box reverts
   * every bionic node inside it (OpenDyslexic-only fallback) and marks the
   * container so future runs skip it.
   */
  private applyBionicWithGuard(targets: HTMLElement[]): void {
    const beforeByContainer = new Map<HTMLElement, number>();
    for (const target of targets) {
      const container = target.parentElement;
      if (container && !beforeByContainer.has(container)) {
        beforeByContainer.set(container, this.measureOverflow(container));
      }
    }

    this.applyBionicToTargets(targets);

    const checked = new Set<HTMLElement>();
    for (const target of targets) {
      const container = target.parentElement;
      if (!container || checked.has(container)) continue;
      checked.add(container);
      const before = beforeByContainer.get(container) ?? 0;
      if (before === 0) continue; // no layout (jsdom / display:none)
      const after = this.measureOverflow(container);
      if (after > container.clientWidth + 1 && after > before) {
        container.setAttribute(BIONIC_SKIP_ATTR, "");
        this.revertWithin(container);
      }
    }
  }

  /** Restore bionic nodes scoped to one container (overflow fallback). */
  private revertWithin(container: HTMLElement): void {
    for (const wrapper of Array.from(
      container.querySelectorAll<HTMLElement>(`[${BIONIC_REST_ATTR}]`),
    )) {
      const anchor = wrapper.previousSibling;
      if (anchor && anchor.nodeType === Node.TEXT_NODE && this.originals.has(anchor as Text)) {
        (anchor as Text).textContent = this.originals.get(anchor as Text)!.text;
      }
      wrapper.remove();
    }
  }

  /**
   * >10,000-word pages: first paint only fixes what is on screen
   * (IntersectionObserver); the remainder drains in requestIdleCallback
   * chunks so the main thread never blocks (first-paint injection < 50 ms).
   */
  private applyIncremental(targets: HTMLElement[]): void {
    if (typeof IntersectionObserver !== "undefined") {
      const observer = new IntersectionObserver(
        (entries, obs) => {
          const visible = entries
            .filter((entry) => entry.isIntersecting)
            .map((entry) => entry.target as HTMLElement);
          if (visible.length === 0) return;
          this.applyBionicWithGuard(visible);
          for (const entry of entries) obs.unobserve(entry.target);
        },
        { rootMargin: "100px" },
      );
      for (const target of targets) observer.observe(target);
    }
    // Idle drain guarantees completion even if the user never scrolls.
    const queue = [...targets];
    const drain = (): void => {
      const chunk = queue.splice(0, 150);
      if (chunk.length === 0) return;
      const fresh = chunk.filter((target) => this.isEligible(target));
      this.applyBionicToTargets(fresh);
      this.scheduleIdle(drain);
    };
    this.scheduleIdle(drain);
  }
}

/**
 * Build the injected stylesheet. Only typography properties — never
 * color/background (dark-mode hosts keep their native contrast).
 * `!important` is scoped to OUR style element, which we own and remove
 * wholesale on revert (non-destructive by construction).
 */
export function buildAccessibilityStyles(
  profile: AccessibilityProfile,
  fontUrl: string,
): string {
  const lineHeight = LINE_HEIGHT_PRESETS[clampLineSpacing(profile.line_spacing)];
  const targetSelector = `html[${A11Y_ATTR}] article p, html[${A11Y_ATTR}] main p, html[${A11Y_ATTR}] p`;

  const rules: string[] = [];
  if (fontUrl) {
    rules.push(
      "@font-face {" +
        ' font-family: "OpenDyslexic";' +
        ` src: url("${fontUrl}") format("woff2");` +
        " font-display: swap;" +
        " }",
    );
  }

  const declarations: string[] = [`line-height: ${lineHeight} !important;`];
  if (profile.dyslexia_font) {
    // Fallback stack keeps text readable during the swap (FOUT AC).
    declarations.push(
      'font-family: "OpenDyslexic", Verdana, Arial, sans-serif !important;',
      "letter-spacing: 0.05em !important;",
    );
  }
  if (profile.font_size_delta !== 0) {
    declarations.push(`font-size: calc(1em + ${profile.font_size_delta}px) !important;`);
  }
  rules.push(`${targetSelector} { ${declarations.join(" ")} }`);

  // NOTE: profile.high_contrast intentionally does NOT touch host content
  // (spec L438: injected typography must not fight host palettes). It is a
  // concern of the extension surfaces' own theme, not of this renderer.

  return rules.join("\n");
}
