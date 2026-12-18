/**
 * Proactive hint chip (FE-10) — the only proactive AI surface.
 *
 * Rendered INSIDE the closed shadow overlay (FE-07 `<readhead-overlay-root>`)
 * anchored bottom-right of the viewport (FE-10 AC) with a subtle fade/slide
 * entrance. Primary action **"Đơn giản hóa đoạn này"** (canonical copy:
 * "Simplify this passage", extension-surfaces.md §2.1) dispatches
 * READHEAD_ACTION `simplify` — the FE never auto-executes the backend's
 * `suggested_action`; rendering the toast is FE-33's job.
 *
 * Every error path is SILENT (no toast, no banner, only console.warn):
 * backend failures just make the chip disappear.
 */
import { StrictMode, useCallback, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AlertTriangle, Lightbulb, X } from "lucide-react";

export interface ProactiveHintData {
  /** The backend's 1-sentence plain-language cue. */
  hint: string;
  /** The paragraph that triggered it (for the simplify dispatch). */
  paragraph: string;
  /**
   * Provider/config failure surfacing (diag 2026-12-18): a dead default
   * provider used to swallow the whole dwell flow silently. An error chip
   * explains WHY nothing appeared — no action button, dismiss is free.
   */
  error?: boolean;
}

export interface ProactiveHintChipProps {
  data: ProactiveHintData;
  onSimplify: (paragraph: string) => void;
  /** Chip-level dismiss (starts the 5-min cooldown in the tracker). */
  onDismiss: () => void;
}

export function ProactiveHintChip({ data, onSimplify, onDismiss }: ProactiveHintChipProps) {
  const chipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chipRef.current?.focus();
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDismiss();
      }
    },
    [onDismiss],
  );

  return (
    <div
      ref={chipRef}
      role="status"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      data-rh-proactive-chip=""
      className="rh-proactive-chip"
      style={{
        position: "fixed",
        right: "16px",
        bottom: "16px",
        maxWidth: "340px",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "12px 14px",
        borderRadius: "12px",
        backgroundColor: "hsl(var(--rh-card))",
        border: "1px solid hsl(var(--rh-border))",
        boxShadow: "0 8px 24px hsl(var(--rh-foreground) / 0.16)",
        color: "hsl(var(--rh-foreground))",
        fontFamily: "system-ui, sans-serif",
        fontSize: "13px",
        lineHeight: 1.5,
        pointerEvents: "auto",
        zIndex: 1,
        animation: "rh-chip-in 220ms ease-out",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
        {data.error ? (
          <AlertTriangle size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
        ) : (
          <Lightbulb size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
        )}
        <p style={{ margin: 0, flex: 1 }}>{data.hint}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Ẩn gợi ý"
          style={closeButtonStyle}
        >
          <X size={14} aria-hidden />
        </button>
      </div>

      {data.error ? null : (
        <button
          type="button"
          onClick={() => onSimplify(data.paragraph)}
          style={{
            alignSelf: "flex-start",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "6px 10px",
            borderRadius: "8px",
            border: "none",
            backgroundColor: "hsl(var(--rh-primary))",
            color: "hsl(var(--rh-primary-foreground))",
            fontSize: "12px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Đơn giản hóa đoạn này
        </button>
      )}
    </div>
  );
}

const closeButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "4px",
  borderRadius: "6px",
  border: "none",
  backgroundColor: "transparent",
  color: "hsl(var(--rh-muted-foreground))",
  cursor: "pointer",
  flexShrink: 0,
};

// ---------------------------------------------------------------------------
// Imperative mount controller (content script owns the lifecycle; the chip
// mounts into the SAME closed shadow root as the floating menu)
// ---------------------------------------------------------------------------

export interface ProactiveChipController {
  show: (data: ProactiveHintData) => void;
  /**
   * Hides the chip AND starts the tracker cooldown (user rejected the
   * suggestion — 5-min domain cooldown + 3-paragraph fatigue).
   */
  dismiss: () => boolean;
  /**
   * Hides the chip WITHOUT the cooldown (chip consumed by its own action,
   * e.g. Simplify tapped, or stale after SPA navigation).
   */
  hide: () => boolean;
  isVisible: () => boolean;
}

export function mountProactiveHintChip(options: {
  shadow: ShadowRoot;
  onSimplify: ProactiveHintChipProps["onSimplify"];
  /** Chip dismissed → tracker cooldown (5-min + 3-paragraph fatigue). */
  onDismiss: () => void;
}): ProactiveChipController {
  const { shadow, onSimplify, onDismiss } = options;
  const container = shadow.ownerDocument.createElement("div");
  shadow.appendChild(container);
  const root: Root = createRoot(container);
  let visible = false;

  const render = (data: ProactiveHintData | null): void => {
    visible = data !== null;
    root.render(
      <StrictMode>
        {data && (
          <ProactiveHintChip
            data={data}
            onSimplify={onSimplify}
            onDismiss={() => {
              render(null);
              onDismiss();
            }}
          />
        )}
      </StrictMode>,
    );
  };

  return {
    show: (data) => render(data),
    dismiss: () => {
      if (!visible) return false;
      render(null);
      onDismiss();
      return true;
    },
    hide: () => {
      if (!visible) return false;
      render(null);
      return true;
    },
    isVisible: () => visible,
  };
}
