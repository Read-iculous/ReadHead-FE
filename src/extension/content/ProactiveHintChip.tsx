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
 * The optional `insight` line (only while personalization_consent is ON)
 * renders with its own Dismiss control; dismissing it fires
 * POST /ai/proactive/dismiss ONCE, fire-and-forget — failures are silently
 * ignored (contract §7). FE only renders and dismisses; the 2/day/domain
 * cap is BE-owned.
 *
 * Every error path is SILENT (no toast, no banner, only console.warn):
 * backend failures just make the chip disappear.
 */
import { StrictMode, useCallback, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Lightbulb, X } from "lucide-react";
import { translate } from "@/shared/i18n";

export interface ProactiveHintData {
  /** The backend's 1-sentence plain-language cue. */
  hint: string;
  /** The paragraph that triggered it (for the simplify dispatch). */
  paragraph: string;
  insight: { domain_difficulty: string; suggested_action: string } | null;
}

export interface ProactiveHintChipProps {
  data: ProactiveHintData;
  onSimplify: (paragraph: string) => void;
  /** Chip-level dismiss (starts the 5-min cooldown in the tracker). */
  onDismiss: () => void;
  /** Insight-only dismiss (also fires the /ai/proactive/dismiss POST). */
  onDismissInsight: () => void;
}

export function ProactiveHintChip({
  data,
  onSimplify,
  onDismiss,
  onDismissInsight,
}: ProactiveHintChipProps) {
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
        <Lightbulb size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
        <p style={{ margin: 0, flex: 1 }}>{data.hint}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={translate("extension.hint.dismiss")}
          style={closeButtonStyle}
        >
          <X size={14} aria-hidden />
        </button>
      </div>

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
        {translate("extension.hint.simplify")}
      </button>

      {data.insight && (
        <div
          data-rh-insight=""
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 10px",
            borderRadius: "8px",
            backgroundColor: "hsl(var(--rh-muted))",
            fontSize: "12px",
            color: "hsl(var(--rh-muted-foreground))",
          }}
        >
          <span style={{ flex: 1 }}>
            {data.insight.domain_difficulty === "high"
              ? translate("extension.hint.insightHigh")
              : translate("extension.hint.insightMedium")}
          </span>
          <button type="button" onClick={onDismissInsight} style={insightDismissStyle}>
            {translate("extension.hint.hide")}
          </button>
        </div>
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

const insightDismissStyle: React.CSSProperties = {
  padding: "2px 8px",
  borderRadius: "6px",
  border: "1px solid hsl(var(--rh-border))",
  backgroundColor: "transparent",
  color: "hsl(var(--rh-foreground))",
  fontSize: "11px",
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
  /** Insight dismissed → fire POST /ai/proactive/dismiss (silent). */
  onDismissInsight: () => void;
}): ProactiveChipController {
  const { shadow, onSimplify, onDismiss, onDismissInsight } = options;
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
            onDismissInsight={() => {
              render(null);
              onDismissInsight();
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
