/**
 * Selection watcher (FE-07) — detects usable text selections and reports
 * them to the floating menu. All listeners attach in the CAPTURE phase so
 * host pages that call stopPropagation() in bubble handlers (Google Docs,
 * Medium, Substack) cannot suppress detection (ADR-03 companion).
 *
 * Filters (per FE-07 edge cases):
 *  - micro-selections (< 3 chars after trim) and whitespace-only → ignored
 *  - editable fields (input/textarea/contenteditable) → never trigger
 *  - double-click single word → ignored (hotkey still works)
 *  - > 10,000 UTF-8 bytes → truncated to the byte budget, flagged
 */

import { limitUtf8Bytes, utf8ByteLength } from "@/shared/utils/utf8";

export const SELECTION_BYTE_CAP = 10_000;
const MIN_CHARS = 3;

export interface SelectionInfo {
  text: string;
  truncated: boolean;
  rect: DOMRect;
}

export type SelectionCallback = (selection: SelectionInfo | null) => void;

/** Does the selection start inside an editable field the user is composing in? */
export function isInEditableField(node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (current instanceof HTMLElement) {
      const tag = current.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      const editable = current.getAttribute("contenteditable");
      if (current.isContentEditable || editable === "true" || editable === "plaintext-only") {
        return true;
      }
    }
    current = current.parentNode;
  }
  return false;
}

/** Double-click (detail ≥ 2) selecting exactly one word → suppressed. */
export function shouldSuppressDoubleClick(detail: number, text: string): boolean {
  return detail >= 2 && !/\s/.test(text.trim());
}

function selectionText(selection: Selection): { text: string; truncated: boolean } | null {
  const raw = selection.toString();
  const trimmed = raw.trim();
  if (trimmed.length < MIN_CHARS) return null;
  if (utf8ByteLength(raw) > SELECTION_BYTE_CAP) {
    return { text: limitUtf8Bytes(raw, SELECTION_BYTE_CAP), truncated: true };
  }
  return { text: raw, truncated: false };
}

/**
 * Extract the current usable selection, or null when filtered out.
 * Pure over `document` — unit-testable without simulating real clicks.
 * `ignoreDoubleClick` lets the hotkey path bypass the double-click
 * suppression (a single word IS selectable via Alt+R by design).
 */
export function extractSelection(
  doc: Document = document,
  options: { ignoreDoubleClick?: boolean } = {},
): SelectionInfo | null {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  if (isInEditableField(selection.anchorNode)) return null;

  const extracted = selectionText(selection);
  if (!extracted) return null;
  if (!options.ignoreDoubleClick && shouldSuppressDoubleClick(lastClickDetail, extracted.text)) {
    return null;
  }

  const range = selection.getRangeAt(0);
  return {
    text: extracted.text,
    truncated: extracted.truncated,
    rect: range.getBoundingClientRect(),
  };
}

/** Updated by a capture-phase mouseup so double-clicks are recognizable. */
let lastClickDetail = 1;

export class SelectionWatcher {
  private readonly onSelection: SelectionCallback;
  private readonly doc: Document;
  private disposed = false;
  private lastReportedText: string | null = null;
  /**
   * A mouse drag is in progress. Chrome fires `selectionchange` on EVERY
   * mousemove during a drag — reporting mid-drag mounts the floating menu,
   * whose focus-steal on mount KILLS the native drag-select (the selection
   * freezes after the first few characters; real-user bug caught by the
   * 2026-12-10 real-stack E2E: users could never drag-select long passages).
   * The menu shows once, on mouseup, when the gesture is complete.
   */
  private pointerDown = false;

  constructor(onSelection: SelectionCallback, doc: Document = document) {
    this.onSelection = onSelection;
    this.doc = doc;

    // Capture phase everywhere (host stopPropagation blockers, ADR-03).
    doc.addEventListener("selectionchange", this.handleSelectionChange, true);
    doc.addEventListener("mousedown", this.handleMouseDown, true);
    doc.addEventListener("mouseup", this.handleMouseUp, true);
    doc.addEventListener("keyup", this.handleKeyUp, true);
    // A drag ending outside the window never sees mouseup — reset the gate.
    doc.defaultView?.addEventListener("blur", this.handleBlur);
  }

  private handleMouseDown = (event: MouseEvent): void => {
    this.pointerDown = true;
    // Bug #13 (2026-12-11 real probe): the dedupe guard below swallowed a
    // repeated selection of the SAME text — select → act (menu dismissed) →
    // select the same passage again left the menu dead until the selection
    // changed. A gesture that starts OUTSIDE the overlay host is a fresh
    // user intent and re-arms the report. Clicks on our own chips, toasts
    // and popovers keep the page selection alive; clearing the guard for
    // them would re-mount the menu on every toast/popover interaction.
    const target = event.target;
    const inOverlay =
      target instanceof Element && target.closest("readhead-overlay-root") !== null;
    if (!inOverlay) this.lastReportedText = null;
  };

  private handleMouseUp = (event: MouseEvent): void => {
    lastClickDetail = event.detail || 1;
    this.pointerDown = false;
    this.evaluate();
  };

  private handleBlur = (): void => {
    this.pointerDown = false;
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    // Keyboard selection (Shift+Arrows) — ignore modifier-only presses.
    if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    this.evaluate();
  };

  private handleSelectionChange = (): void => {
    if (this.pointerDown) return; // mid-drag: the mouseup report shows the menu
    this.evaluate();
  };

  private evaluate(): void {
    if (this.disposed) return;
    const selection = extractSelection(this.doc);
    if (!selection) {
      this.lastReportedText = null;
      // Bug #13c (2026-12-11 real probe): a COLLAPSED selection (plain click,
      // chip click) must tear the menu down — a floating menu for a selection
      // that no longer exists is a stale artifact. The host's dismiss() is a
      // no-op when the menu is already hidden, so frequent null reports are
      // free.
      this.onSelection(null);
      return;
    }
    if (selection.text === this.lastReportedText) return; // no re-open spam
    this.lastReportedText = selection.text;
    this.onSelection(selection);
  }

  /** Full teardown — no zombie handlers on window blur/unload (TechLead lens). */
  dispose(): void {
    this.disposed = true;
    this.doc.removeEventListener("selectionchange", this.handleSelectionChange, true);
    this.doc.removeEventListener("mousedown", this.handleMouseDown, true);
    this.doc.removeEventListener("mouseup", this.handleMouseUp, true);
    this.doc.removeEventListener("keyup", this.handleKeyUp, true);
    this.doc.defaultView?.removeEventListener("blur", this.handleBlur);
  }
}
