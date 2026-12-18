/**
 * Highlight popover (FE-19) — attached to a `<mark data-highlight-id>` inside
 * the closed shadow overlay: color picker (4 canonical colors), attached
 * note, delete. Edits PATCH optimistically (instant visual change, reconciled
 * with the server response — BE bumps `version` + emits a sync update event);
 * a queued offline edit stands optimistically until the outbox flush.
 *
 * Note auto-save: the note PATCHes debounced (~700 ms) while typing AND
 * flushes on unmount. Saving only on blur silently LOST typed notes when the
 * popover closed via Escape — Chrome fires no blur/focusout when a focused
 * element is removed from the DOM (bug F-NOTE-1, real-stack probe 2026-12-13).
 * No explicit save button: the popover applies edits immediately per spec.
 *
 * States (spec edge cases):
 *  - remaining-count warning as the page approaches the 200-highlight cap
 *  - "Privacy Mode" tag while Privacy Mode is ON (explicit highlights still
 *    persist — only automatic history logging is suppressed)
 *  - muted "highlight no longer on page" state (no marker is injected;
 *    edit/delete remain available)
 *
 * WCAG 2.1 AA: real buttons, visible focus, Escape closes and restores the
 * previously focused element.
 */
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Trash2 } from "lucide-react";
import {
  HIGHLIGHT_COLORS,
  MAX_HIGHLIGHTS_PER_PAGE,
  type HighlightColor,
  type HighlightItem,
} from "@/shared/types/highlights";
import { HIGHLIGHT_MARK_STYLES } from "./HighlightManager";
import { translate } from "@/shared/i18n";

const colorLabel = (color: HighlightColor): string => translate(`extension.highlight.color.${color}`);

const REMAINING_WARN_THRESHOLD = 20;
/** Debounce window for the note auto-save while typing (spec F06-C2 "áp dụng ngay"). */
const NOTE_SAVE_DEBOUNCE_MS = 700;

export interface HighlightPopoverProps {
  item: HighlightItem;
  /** Highlights left before the 200-per-page cap (null = unknown). */
  remaining: number | null;
  privacyMode: boolean;
  /** True when the anchor text no longer exists on the page. */
  missing: boolean;
  /** Live bounding rect of the anchor `<mark>` (captured at attach time). */
  anchorRect: DOMRect | null;
  onColorChange: (color: HighlightColor) => void;
  /** May return a promise — the delete button awaits a pending save first. */
  onNoteSave: (note: string) => void | Promise<void>;
  onDelete: () => void;
  onDismiss: () => void;
}

export function HighlightPopover({
  item,
  remaining,
  privacyMode,
  missing,
  anchorRect,
  onColorChange,
  onNoteSave,
  onDelete,
  onDismiss,
}: HighlightPopoverProps) {
  const [note, setNote] = useState(item.user_note ?? "");
  // Latest typed value + the last value dispatched to onNoteSave. The popover
  // can disappear WITHOUT a blur ever firing (Escape unmounts the focused
  // textarea — Chrome fires no focusout for removed elements), so saving only
  // on blur silently lost typed notes (bug F-NOTE-1). Notes now save debounced
  // while typing AND flush on unmount; savedRef also makes StrictMode's
  // mount→unmount→mount cycle a no-op.
  //
  // Delete (user report 2026-12-16): clicking Xóa while a typed note is still
  // in its 700ms debounce window PATCHes (version bump) and DELETEs with the
  // STALE base version — the DELETE 409s, the server record survives and the
  // highlight resurrects on the next page load. The delete flushes the pending
  // note FIRST and waits for it before calling onDelete.
  const noteRef = useRef(note);
  const savedRef = useRef(item.user_note ?? "");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onNoteSaveRef = useRef(onNoteSave);
  const onDeleteRef = useRef(onDelete);
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    // Latest-callback ref — assigned in an effect, never during render
    // (react-hooks/refs).
    onNoteSaveRef.current = onNoteSave;
    onDeleteRef.current = onDelete;
    onDismissRef.current = onDismiss;
  });

  /** Save immediately, cancelling any pending debounce. No-op when unchanged. */
  const saveNoteNow = (value: string): void => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (value === savedRef.current) return;
    savedRef.current = value;
    onNoteSaveRef.current(value);
  };

  /** Debounced auto-save while typing. */
  const handleNoteChange = (value: string): void => {
    noteRef.current = value;
    setNote(value);
    if (value === savedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const pending = noteRef.current;
      if (pending === savedRef.current) return;
      savedRef.current = pending;
      onNoteSaveRef.current(pending);
    }, NOTE_SAVE_DEBOUNCE_MS);
  };

  /** Flush a pending typed note, resolving when the save has been dispatched. */
  const flushPendingNote = (): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = noteRef.current;
    if (pending === savedRef.current) return Promise.resolve();
    const value = pending;
    return Promise.resolve(onNoteSaveRef.current(value)).then(() => {
      savedRef.current = value;
    });
  };

  /**
   * Xóa click — flush the pending note BEFORE deleting. The note PATCH bumps
   * the server `version`; a DELETE raced against it uses the stale base
   * version, 409s, and the server record survives (the highlight resurrects
   * on the next page load while the local mark is already gone).
   */
  const handleDeleteClick = (): void => {
    void flushPendingNote().then(() => onDeleteRef.current());
  };

  // Unmount flush (Escape / hide / delete): no blur fires when the focused
  // textarea is removed from the DOM — flush any unsaved note here instead.
  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const pending = noteRef.current;
      if (pending !== savedRef.current) {
        savedRef.current = pending;
        onNoteSaveRef.current(pending);
      }
    },
    [],
  );

  // Restore focus to the element focused before the popover opened — captured
  // once via lazy state initializer (idempotent under StrictMode re-renders).
  const [restoreFocusElement] = useState(() => document.activeElement);

  /**
   * Escape closes AND restores the element focused before the popover opened.
   * Listener lives on the DOCUMENT (capture): after an outside click the focus
   * is on the page body, so a keydown handler on the popover div never fires
   * and Escape appeared dead (user report 2026-12-16).
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onDismissRef.current();
      const previous = restoreFocusElement;
      if (previous instanceof HTMLElement) previous.focus?.();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [restoreFocusElement]);

  // Position near the mark, clamped to the viewport.
  const style: React.CSSProperties = anchorRect
    ? {
        left: Math.max(8, Math.min(anchorRect.left, window.innerWidth - 296)),
        top: anchorRect.bottom + 6 + window.scrollY > document.documentElement.scrollHeight
          ? Math.max(8, anchorRect.top - 170)
          : anchorRect.bottom + 6,
        position: "fixed",
      }
    : { left: 16, top: 16, position: "fixed" };

  return (
    <div
      role="dialog"
      aria-label={translate("extension.highlight.popoverLabel", { color: colorLabel(item.color) })}
      data-rh-highlight-popover=""
      style={{
        ...style,
        width: "280px",
        padding: "10px",
        // The overlay host is pointer-events:none — the popover's color/note
        // controls are interactive and must re-enable hit-testing.
        pointerEvents: "auto",
        borderRadius: "12px",
        backgroundColor: "hsl(var(--rh-card))",
        border: "1px solid hsl(var(--rh-border))",
        boxShadow: "0 8px 24px hsl(var(--rh-foreground) / 0.18)",
        zIndex: 1,
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        fontSize: "12px",
        color: "hsl(var(--rh-foreground))",
      }}
    >
      {missing && (
        <p style={{ margin: 0, color: "var(--rh-status-warning)" }}>
          {translate("extension.highlight.orphaned")}
        </p>
      )}

      {privacyMode && (
        <span
          data-rh-privacy-tag=""
          style={{
            alignSelf: "flex-start",
            padding: "2px 8px",
            borderRadius: "999px",
            fontSize: "10px",
            fontWeight: 600,
            backgroundColor: "hsl(var(--rh-secondary))",
            color: "hsl(var(--rh-secondary-foreground))",
          }}
        >
          {translate("extension.highlight.privacyNote")}
        </span>
      )}

      <div role="group" aria-label={translate("extension.highlight.colorGroup")} style={{ display: "flex", gap: "6px" }}>
        {HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={translate("extension.highlight.colorOption", { color: colorLabel(color) })}
            aria-pressed={item.color === color}
            onClick={() => onColorChange(color)}
            style={{
              width: "22px",
              height: "22px",
              borderRadius: "999px",
              border:
                item.color === color
                  ? "2px solid hsl(var(--rh-foreground))"
                  : "1px solid hsl(var(--rh-border))",
              backgroundColor: HIGHLIGHT_MARK_STYLES[color],
              cursor: "pointer",
              padding: 0,
            }}
          />
        ))}
      </div>

      <textarea
        aria-label={translate("extension.highlight.personalNote")}
        placeholder={translate("extension.highlight.notePlaceholderShort")}
        value={note}
        maxLength={10_000}
        onChange={(event) => handleNoteChange(event.target.value)}
        onBlur={() => saveNoteNow(noteRef.current)}
        style={{
          width: "100%",
          minHeight: "56px",
          resize: "vertical",
          padding: "6px 8px",
          borderRadius: "8px",
          border: "1px solid hsl(var(--rh-border))",
          backgroundColor: "hsl(var(--rh-background))",
          color: "hsl(var(--rh-foreground))",
          fontSize: "12px",
          boxSizing: "border-box",
        }}
      />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: "11px", opacity: 0.7 }}>
          {remaining === null
            ? ""
            : remaining <= REMAINING_WARN_THRESHOLD
              ? translate("extension.highlight.remaining", { remaining, max: MAX_HIGHLIGHTS_PER_PAGE })
              : ""}
        </span>
        <button
          type="button"
          data-rh-highlight-delete=""
          onClick={handleDeleteClick}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            padding: "5px 8px",
            borderRadius: "8px",
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "transparent",
            color: "var(--rh-status-error)",
            fontSize: "12px",
            cursor: "pointer",
          }}
        >
          <Trash2 size={12} aria-hidden /> {translate("extension.highlight.deleteShort")}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Imperative mount controller (content script owns the lifecycle)
// ---------------------------------------------------------------------------

export interface HighlightPopoverTarget {
  item: HighlightItem;
  remaining: number | null;
  privacyMode: boolean;
  missing: boolean;
  /** Live rect of the anchor mark, captured at attach time. */
  anchorRect: DOMRect | null;
}

export interface HighlightPopoverController {
  show: (target: HighlightPopoverTarget, callbacks: Omit<HighlightPopoverProps, "item" | "remaining" | "privacyMode" | "missing" | "anchorRect">) => void;
  /** Re-render with a fresh item (optimistic update reconciliation). */
  updateItem: (item: HighlightItem) => void;
  hide: () => void;
  isVisible: () => boolean;
}

export function mountHighlightPopover(shadow: ShadowRoot): HighlightPopoverController {
  const container = shadow.ownerDocument.createElement("div");
  shadow.appendChild(container);
  const root: Root = createRoot(container);

  let currentCallbacks: Omit<HighlightPopoverProps, "item" | "remaining" | "privacyMode" | "missing" | "anchorRect"> | null = null;
  let currentTarget: HighlightPopoverTarget | null = null;
  let visible = false;

  const render = (): void => {
    if (!currentTarget || !currentCallbacks) {
      root.render(null);
      visible = false;
      return;
    }
    visible = true;
    root.render(
      <StrictMode>
        <HighlightPopover
          item={currentTarget.item}
          remaining={currentTarget.remaining}
          privacyMode={currentTarget.privacyMode}
          missing={currentTarget.missing}
          anchorRect={currentTarget.anchorRect}
          {...currentCallbacks}
        />
      </StrictMode>,
    );
  };

  return {
    show(target, callbacks) {
      currentTarget = target;
      currentCallbacks = callbacks;
      render();
    },
    updateItem(item) {
      if (!currentTarget) return;
      currentTarget = { ...currentTarget, item };
      render();
    },
    hide() {
      currentTarget = null;
      currentCallbacks = null;
      render();
    },
    isVisible: () => visible,
  };
}
