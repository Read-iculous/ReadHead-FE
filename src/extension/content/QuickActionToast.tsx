/**
 * QuickActionToast (FE-33) — in-page quick-action result toast rendered
 * inside the CLOSED shadow overlay (`ui/extension-surfaces.md` §3.3).
 *
 * Behavioral contract:
 *  - **Single slot**: at most ONE toast at a time; a new action replaces the
 *    previous one (the replaced stream keeps running into the chat session
 *    — closing/replacing NEVER cancels a stream, "background-tab rule").
 *  - **Progress while streaming**, streamed text body, close button,
 *    "Xem trong hội thoại" (opens the chat surface for this tab) and
 *    feedback thumbs (FE-14 rules §4.4: optimistic, silent failures,
 *    offline → disabled, only for turns with a BE `message_id`).
 *  - **Scroll-away auto-hide**: scrolling the host page ~240px dismisses
 *    the toast; the stream keeps recording into the session chat.
 */
import { StrictMode, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { AlertCircle, CheckCircle2, Loader2, MessageSquareText, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { translate } from "@/shared/i18n";
import { portalUrl } from "@/shared/services/config";

export interface QuickActionToastState {
  /** Human label of the action ("Giải thích" / "Tóm tắt" / …). */
  actionLabel: string;
  status: "streaming" | "done" | "error";
  text: string;
  /** Terminal error detail (SSE `event: error` or handshake ApiError). */
  errorDetail: string | null;
  /** BE assistant message id from `done` — enables the feedback thumbs. */
  messageId: string | null;
  /**
   * G3: actionable error — "open-settings" renders a button to the portal
   * `/settings` key vault (no key / invalid key / quota), mirroring the
   * chat surface's banners. Absent/null = no extra action.
   */
  errorAction?: "open-settings" | null;
}

interface ToastProps {
  state: QuickActionToastState;
  onClose: () => void;
  onViewInConversation: () => void;
}

function Toast({ state, onClose, onViewInConversation }: ToastProps) {
  const [rating, setRating] = useState<"helpful" | "unhelpful" | null>(null);

  const submitRating = (value: "helpful" | "unhelpful"): void => {
    if (!state.messageId || rating === value) return; // upsert semantics: re-click = no-op
    setRating(value); // optimistic UI (FE-14); failures stay silent
    void api("/ai/feedback", {
      method: "POST",
      json: { message_id: state.messageId, rating: value },
    }).catch((error: unknown) => {
      console.warn("[ReadHead] toast feedback failed (silenced)", error);
    });
  };

  const streaming = state.status === "streaming";

  return (
    <div
      data-rh-quick-toast=""
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: 2_147_483_000,
        // The overlay host is pointer-events:none (click-through by design) —
        // interactive surfaces must re-enable it or every click lands on the
        // host PAGE instead (real-stack E2E 2026-12-10: quiz options and
        // submit were silently unclickable).
        pointerEvents: "auto",
        width: "min(360px, calc(100vw - 40px))",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "12px 14px",
        borderRadius: "12px",
        border: "1px solid hsl(var(--rh-border))",
        backgroundColor: "hsl(var(--rh-card))",
        color: "hsl(var(--rh-card-foreground))",
        boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        lineHeight: 1.5,
      }}
    >
      {/* Header: action label + status icon + close */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {streaming ? (
          <Loader2 size={15} aria-hidden style={{ animation: "rh-toast-spin 1.2s linear infinite", color: "hsl(var(--rh-primary))" }} />
        ) : state.status === "done" ? (
          <CheckCircle2 size={15} aria-hidden style={{ color: "var(--rh-status-success)" }} />
        ) : (
          <AlertCircle size={15} aria-hidden style={{ color: "var(--rh-status-error)" }} />
        )}
        <span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {state.actionLabel}
          {streaming ? ` — ${translate("extension.toast.streamingLabel", { defaultValue: "Đang trả lời…" })}` : ""}
        </span>
        <button
          type="button"
          data-rh-quick-toast-close=""
          onClick={onClose}
          aria-label={translate("extension.toast.close", { defaultValue: "Đóng" })}
          title={translate("extension.toast.close", { defaultValue: "Đóng" })}
          style={{
            display: "inline-flex",
            border: "none",
            background: "transparent",
            color: "hsl(var(--rh-muted-foreground))",
            cursor: "pointer",
            padding: "2px",
            borderRadius: "6px",
          }}
        >
          <X size={15} aria-hidden />
        </button>
      </div>

      {/* Body: streamed text (kept on error — partial text is NEVER discarded) */}
      <div
        data-rh-quick-toast-body=""
        style={{
          maxHeight: "260px",
          overflowY: "auto",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          color: "hsl(var(--rh-foreground))",
        }}
      >
        {state.text ||
          (streaming ? "…" : state.errorDetail ?? translate("extension.toast.error", { defaultValue: "Có lỗi xảy ra" }))}
      </div>
      {state.status === "error" && state.text && state.errorDetail && (
        <div role="alert" style={{ color: "var(--rh-status-error)", fontSize: "12px" }}>
          {state.errorDetail}
        </div>
      )}

      {/* Footer: progress bar while streaming; actions when settled */}
      {streaming ? (
        <div
          data-rh-quick-toast-progress=""
          style={{ height: "3px", borderRadius: "2px", overflow: "hidden", backgroundColor: "hsl(var(--rh-muted))" }}
        >
          <div
            style={{
              height: "100%",
              width: "40%",
              borderRadius: "2px",
              backgroundColor: "hsl(var(--rh-primary))",
              animation: "rh-toast-progress 1.4s ease-in-out infinite",
            }}
          />
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button
            type="button"
            data-rh-quick-toast-open=""
            onClick={onViewInConversation}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 9px",
              borderRadius: "8px",
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "hsl(var(--rh-primary) / 0.1)",
              color: "hsl(var(--rh-primary))",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            <MessageSquareText size={13} aria-hidden />
            <span>{translate("extension.toast.viewInConversation", { defaultValue: "Xem trong hội thoại" })}</span>
          </button>
          {state.status === "error" && state.errorAction === "open-settings" && (
            <button
              type="button"
              data-rh-quick-toast-settings=""
              onClick={() => window.open(portalUrl("/settings"), "_blank", "noopener")}
              style={{
                padding: "5px 9px",
                borderRadius: "8px",
                border: "1px solid hsl(var(--rh-border))",
                backgroundColor: "transparent",
                color: "hsl(var(--rh-foreground))",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              {translate("extension.toast.openSettings", { defaultValue: "Mở Cài đặt" })}
            </button>
          )}
          {state.messageId && (
            <span style={{ display: "inline-flex", gap: "4px", marginLeft: "auto" }}>
              <button
                type="button"
                data-rh-quick-toast-thumb-up=""
                aria-label="Helpful"
                title={translate("extension.toast.helpful")}
                onClick={() => submitRating("helpful")}
                style={{
                  display: "inline-flex",
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  padding: "3px",
                  borderRadius: "6px",
                  color: rating === "helpful" ? "var(--rh-status-success)" : "hsl(var(--rh-muted-foreground))",
                }}
              >
                <ThumbsUp size={14} aria-hidden />
              </button>
              <button
                type="button"
                data-rh-quick-toast-thumb-down=""
                aria-label="Unhelpful"
                title={translate("extension.toast.notHelpful")}
                onClick={() => submitRating("unhelpful")}
                style={{
                  display: "inline-flex",
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  padding: "3px",
                  borderRadius: "6px",
                  color: rating === "unhelpful" ? "var(--rh-status-error)" : "hsl(var(--rh-muted-foreground))",
                }}
              >
                <ThumbsDown size={14} aria-hidden />
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Imperative mount controller (content script owns the lifecycle)
// ---------------------------------------------------------------------------

export interface QuickActionToastController {
  /**
   * Start a NEW toast (replaces the previous one — single slot). Returns
   * the generation token the caller must pass to `update`; a stale token
   * (replaced toast, dismissed toast) makes updates no-ops.
   */
  begin: (state: QuickActionToastState) => number;
  /** Stream progress update — ignored when the toast was replaced/closed. */
  update: (generation: number, state: QuickActionToastState) => void;
  /** Close WITHOUT cancelling the caller's stream. */
  dismiss: () => void;
  isVisible: () => boolean;
}

/** Scroll-away threshold (host-page scroll delta since the toast opened). */
const SCROLL_AWAY_PX = 240;

export function mountQuickActionToast(options: {
  shadow: ShadowRoot;
  /** "Xem trong hội thoại" — opens the chat surface for this tab. */
  onViewInConversation: () => void;
}): QuickActionToastController {
  const { shadow, onViewInConversation } = options;
  const doc = shadow.ownerDocument;
  const container = doc.createElement("div");
  // Keyframes cannot be expressed inline — one tiny style sheet in the
  // closed shadow root (styles are CSP-safe; only scripts are restricted).
  const style = doc.createElement("style");
  style.textContent =
    "@keyframes rh-toast-progress{0%{transform:translateX(-110%)}100%{transform:translateX(280%)}}" +
    "@keyframes rh-toast-spin{to{transform:rotate(360deg)}}";
  container.appendChild(style);
  shadow.appendChild(container);
  const root: Root = createRoot(container);

  let current: QuickActionToastState | null = null;
  let generation = 0;
  let scrollBaseline = 0;
  const win = doc.defaultView;

  const render = (): void => {
    root.render(
      <StrictMode>
        {current && (
          <Toast
            state={current}
            onClose={() => controller.dismiss()}
            onViewInConversation={() => {
              onViewInConversation();
              controller.dismiss();
            }}
          />
        )}
      </StrictMode>,
    );
  };

  const onScroll = (): void => {
    if (!current || !win) return;
    if (Math.abs(win.scrollY - scrollBaseline) > SCROLL_AWAY_PX) controller.dismiss();
  };
  win?.addEventListener("scroll", onScroll, { passive: true });

  const controller: QuickActionToastController = {
    begin: (state) => {
      generation += 1;
      current = state;
      scrollBaseline = win?.scrollY ?? 0;
      render();
      return generation;
    },
    update: (token, state) => {
      if (token !== generation || !current) return; // replaced or dismissed
      current = state;
      render();
    },
    dismiss: () => {
      if (!current) return;
      current = null;
      generation += 1; // in-flight stream updates become no-ops
      render();
    },
    isVisible: () => current !== null,
  };
  return controller;
}
