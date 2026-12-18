/**
 * Floating action bubble (FE-07) — 5 quick-action chips rendered inside the
 * CLOSED shadow overlay (`<readhead-overlay-root>`): Explain, Summarize,
 * Translate, Ask AI dispatch `READHEAD_ACTION` to the Side Panel (unauth and
 * offline taps dispatch all the same — the panel owns the login view and
 * offline toast); Highlight is handled in-page by HighlightManager (FE-19).
 *
 * Accessibility (WCAG 2.1 AA): chips are real <button>s with visible labels,
 * Tab cycles inside the bubble (focus trap), Escape dismisses and RESTORES
 * the focus that was active before the bubble opened.
 */
import { StrictMode, useCallback, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BookOpen, Languages, Lightbulb, List, ListChecks, MessageCircleQuestion } from "lucide-react";
import type { ReadHeadAction } from "@/shared/types/messages";
import { countWords, MIN_QUIZ_SOURCE_WORDS } from "@/shared/types/quiz";
import { translate } from "@/shared/i18n";

export interface FloatingMenuProps {
  selection: { text: string; truncated: boolean; rect: DOMRect };
  onAction: (action: ReadHeadAction, text: string) => void;
  onHighlight: (text: string) => void;
  onDismiss: () => void;
}

export interface BubblePosition {
  top: number;
  left: number;
  placement: "above" | "below";
}

const MARGIN = 8;

/**
 * Position 8px above the selection, clamped in the viewport; flips below
 * when there is no room above (screen-edge collision, FE-07 edge case).
 */
export function computeBubblePosition(
  selectionRect: { top: number; bottom: number; left: number; right: number },
  bubbleSize: { width: number; height: number },
  viewport: { width: number; height: number },
): BubblePosition {
  const rawLeft = selectionRect.left + (selectionRect.right - selectionRect.left) / 2 - bubbleSize.width / 2;
  const left = Math.min(
    Math.max(rawLeft, MARGIN),
    Math.max(MARGIN, viewport.width - bubbleSize.width - MARGIN),
  );

  const aboveTop = selectionRect.top - bubbleSize.height - MARGIN;
  if (aboveTop >= 0) {
    return { top: aboveTop, left, placement: "above" };
  }
  const belowTop = Math.min(
    selectionRect.bottom + MARGIN,
    Math.max(MARGIN, viewport.height - bubbleSize.height - MARGIN),
  );
  return { top: belowTop, left, placement: "below" };
}

const CHIPS: Array<{ action: ReadHeadAction; label: string; Icon: typeof Lightbulb }> = [
  { action: "explain", label: "Giải thích", Icon: Lightbulb },
  { action: "summarize", label: "Tóm tắt", Icon: List },
  { action: "translate", label: "Dịch", Icon: Languages },
  { action: "chat", label: "Hỏi AI", Icon: MessageCircleQuestion },
];
export function FloatingMenu({ selection, onAction, onHighlight, onDismiss }: FloatingMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  // Restore original focus on unmount (Escape AC) — capture BEFORE the
  // bubble steals focus.
  useEffect(() => {
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    containerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      previouslyFocused.current?.focus?.();
    };
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDismiss();
        return;
      }
      if (event.key !== "Tab") return;
      // Focus trap: cycle within the bubble (WCAG 2.1 AA).
      const focusable = Array.from(
        containerRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
      );
      if (focusable.length === 0) return;
      const index = focusable.indexOf(document.activeElement as HTMLButtonElement);
      const nextIndex = event.shiftKey
        ? (index - 1 + focusable.length) % focusable.length
        : (index + 1) % focusable.length;
      event.preventDefault();
      focusable[nextIndex]?.focus();
    },
    [onDismiss],
  );

  const position = computeBubblePosition(
    selection.rect,
    // Measured size is unavailable pre-layout; the bubble is a single chip
    // row (~360×44). computeBubblePosition clamps, so drift is safe.
    { width: 360, height: 44 },
    { width: window.innerWidth, height: window.innerHeight },
  );

  return (
    <div
      ref={containerRef}
      role="toolbar"
      aria-label="ReadHead quick actions"
      onKeyDown={handleKeyDown}
      style={{
        position: "fixed",
        top: position.top,
        left: position.left,
        display: "flex",
        alignItems: "center",
        gap: "2px",
        padding: "4px",
        borderRadius: "10px",
        backgroundColor: "hsl(var(--rh-card))",
        border: "1px solid hsl(var(--rh-border))",
        boxShadow: "0 8px 24px hsl(var(--rh-foreground) / 0.18)",
        pointerEvents: "auto",
        zIndex: 1,
      }}
    >
      {CHIPS.map(({ action, label, Icon }) => (
        <button
          key={action}
          type="button"
          onClick={() => onAction(action, selection.text)}
          title={label}
          aria-label={label}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            padding: "6px 8px",
            borderRadius: "8px",
            border: "none",
            backgroundColor: "transparent",
            color: "hsl(var(--rh-foreground))",
            fontSize: "12px",
            lineHeight: 1,
            cursor: "pointer",
          }}
        >
          <Icon size={14} aria-hidden />
          <span>{translate(`extension.bubble.${action}`, { defaultValue: label })}</span>
        </button>
      ))}
      {(() => {
        // FE-36: "Gen quiz từ bài chọn" (Spec v2 §4.4) — BE requires ≥20
        // whitespace words; a shorter selection renders the chip DISABLED
        // with a hint (acceptance: "ngắn hơn → disable + hint").
        const eligible = countWords(selection.text) >= MIN_QUIZ_SOURCE_WORDS;
        const label = translate("extension.bubble.quiz", { defaultValue: "Quiz" });
        const hint = translate("extension.bubble.quizTooShort", {
          minWords: MIN_QUIZ_SOURCE_WORDS,
          defaultValue: "Cần tối thiểu {{minWords}} từ để tạo quiz",
        });
        return (
          <button
            type="button"
            data-rh-quiz-chip=""
            disabled={!eligible}
            onClick={() => onAction("quiz", selection.text)}
            title={eligible ? label : hint}
            aria-label={label}
            aria-disabled={!eligible}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "6px 8px",
              borderRadius: "8px",
              border: "none",
              backgroundColor: "transparent",
              color: eligible ? "hsl(var(--rh-foreground))" : "hsl(var(--rh-muted-foreground))",
              fontSize: "12px",
              lineHeight: 1,
              cursor: eligible ? "pointer" : "not-allowed",
            }}
          >
            <ListChecks size={14} aria-hidden />
            <span>{label}</span>
          </button>
        );
      })()}
      <button
        type="button"
        onClick={() => onHighlight(selection.text)}
        title={translate("extension.bubble.highlightTitle")}
        aria-label={translate("extension.bubble.highlightButton")}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "4px",
          padding: "6px 8px",
          borderRadius: "8px",
          border: "none",
          backgroundColor: "hsl(var(--rh-primary) / 0.12)",
          color: "hsl(var(--rh-primary))",
          fontSize: "12px",
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        <BookOpen size={14} aria-hidden />
        <span>{translate("extension.bubble.highlightButton")}</span>
      </button>
      {selection.truncated && (
        <span
          role="status"
          style={{
            padding: "2px 6px",
            borderRadius: "6px",
            backgroundColor: "hsl(var(--rh-muted))",
            color: "hsl(var(--rh-muted-foreground))",
            fontSize: "10px",
          }}
        >
          {translate("extension.bubble.truncatedShort")}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Imperative mount controller (content script owns the lifecycle)
// ---------------------------------------------------------------------------

export interface FloatingMenuController {
  show: (selection: FloatingMenuProps["selection"]) => void;
  dismiss: () => void;
  isVisible: () => boolean;
}

export function mountFloatingMenu(options: {
  shadow: ShadowRoot;
  /** Tests mount into an OPEN root to inspect DOM; production is closed. */
  onAction: FloatingMenuProps["onAction"];
  onHighlight: FloatingMenuProps["onHighlight"];
  onDismiss: FloatingMenuProps["onDismiss"];
}): FloatingMenuController {
  const { shadow, onAction, onHighlight, onDismiss } = options;
  const container = shadow.ownerDocument.createElement("div");
  shadow.appendChild(container);
  const root: Root = createRoot(container);

  let current: FloatingMenuProps["selection"] | null = null;

  const render = (): void => {
    root.render(
      <StrictMode>
        {current && (
          <FloatingMenu
            selection={current}
            onAction={onAction}
            onHighlight={onHighlight}
            onDismiss={() => onDismiss()}
          />
        )}
      </StrictMode>,
    );
  };

  return {
    show: (selection) => {
      current = selection;
      render();
    },
    dismiss: () => {
      if (!current) return;
      current = null;
      render();
      onDismiss();
    },
    isVisible: () => current !== null,
  };
}
