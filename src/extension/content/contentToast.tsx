/**
 * In-page toast (FE-19) — single-slot result toast rendered ONCE inside the
 * closed shadow overlay (`ui/extension-surfaces.md`: "TOAST kết quả nút
 * nhanh — render 1 lần trên trang"). Auto-dismisses after 3.5s; a new
 * message replaces the previous one (no stacking).
 */
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { CheckCircle2, Info, XCircle } from "lucide-react";

export type ToastKind = "success" | "error" | "info";
/** FE-34 (owner 15/12): mode switches announce from a top slide-down card. */
export type ToastPosition = "bottom" | "top";

interface ToastProps {
  message: string;
  kind: ToastKind;
  position: ToastPosition;
}

const KIND_STYLE: Record<ToastKind, { color: string; Icon: typeof Info }> = {
  success: { color: "var(--rh-status-success)", Icon: CheckCircle2 },
  error: { color: "var(--rh-status-error)", Icon: XCircle },
  info: { color: "var(--rh-status-info)", Icon: Info },
};

function Toast({ message, kind, position }: ToastProps) {
  const { color, Icon } = KIND_STYLE[kind];
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        left: "50%",
        ...(position === "top" ? { top: "16px" } : { bottom: "28px" }),
        transform: "translateX(-50%)",
        // Owner 15/12: the top card SLIDES DOWN (keyframes re-center with
        // translateX(-50%)); the bottom toast keeps its original no-animation
        // behavior (rh-chip-in lacks the centering translate).
        animation: position === "top" ? "rh-toast-top 240ms ease-out" : undefined,
        display: "flex",
        alignItems: "center",
        gap: "8px",
        maxWidth: "420px",
        padding: "10px 16px",
        borderRadius: "12px",
        backgroundColor: "hsl(var(--rh-card))",
        border: "1px solid hsl(var(--rh-border))",
        boxShadow: "0 8px 24px hsl(var(--rh-foreground) / 0.18)",
        color: "hsl(var(--rh-foreground))",
        fontSize: "13px",
        lineHeight: 1.4,
        pointerEvents: "none",
        zIndex: 2,
      }}
    >
      <Icon size={15} style={{ color, flexShrink: 0 }} aria-hidden />
      <span>{message}</span>
    </div>
  );
}

export interface ContentToastController {
  show: (message: string, kind?: ToastKind, position?: ToastPosition) => void;
  hide: () => void;
}

export function mountContentToast(shadow: ShadowRoot): ContentToastController {
  const container = shadow.ownerDocument.createElement("div");
  shadow.appendChild(container);
  const root: Root = createRoot(container);
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    show(message, kind = "info", position = "bottom") {
      clearTimeout(timer);
      root.render(
        <StrictMode>
          <Toast message={message} kind={kind} position={position} />
        </StrictMode>,
      );
      timer = setTimeout(() => root.render(null), 3500);
    },
    hide() {
      clearTimeout(timer);
      root.render(null);
    },
  };
}
