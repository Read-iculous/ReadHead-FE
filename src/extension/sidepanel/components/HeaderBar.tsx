/**
 * Header bar (FE-11) — active domain badge, connection status, model
 * selector and the clear-conversation button. Per ADR-15 the panel may show
 * a "streaming in background tab" badge here later (FE-12 owns streams).
 */
import {
  BookOpenCheck,
  Globe,
  History,
  LogOut,
  MessageSquareText,
  PanelRight,
  RotateCcw,
  Square,
} from "lucide-react";
import type { TabView } from "@/extension/sidepanel/tabIsolation";
import { ModelSelector } from "./ModelSelector";

export type ConnectionStatus = "connected" | "offline" | "signed-out";

export function connectionLabel(status: ConnectionStatus): string {
  if (status === "connected") return "Đã kết nối";
  if (status === "offline") return "Ngoại tuyến";
  return "Chưa kết nối";
}

export function hostnameOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).hostname;
  } catch {
    return pageUrl;
  }
}

export function HeaderBar(props: {
  view: TabView | null;
  online: boolean;
  authed: boolean;
  onClear: () => void;
  /** FE-13: toggles the quiz card ("Test Comprehension" quick action). */
  onQuizToggle?: () => void;
  /** FE-27: opens the conversation history drawer (explicit bind entry). */
  onHistoryToggle?: () => void;
  /**
   * FE-34 (owner 15/12): switch the chat presentation surface — bubble ↔
   * side panel are two alternative modes, switchable from either header.
   */
  onPresentationToggle?: () => void;
  /** Which surface THIS instance is ("side_panel" → the button switches to bubble). */
  presentationMode?: "bubble" | "side_panel";
  /** A stream is running in a NON-active tab (ADR-15 badge). */
  streamingInBackground?: boolean;
  /** Explicit Stop for the ACTIVE tab's stream (the only client abort). */
  onStop?: () => void;
  /**
   * L8: sign this browser's extension out (local only — the portal session
   * is shared and stays signed in). Shown only while authed.
   */
  onSignOut?: () => void;
}) {
  const {
    view,
    online,
    authed,
    onClear,
    onQuizToggle,
    onHistoryToggle,
    onPresentationToggle,
    presentationMode = "side_panel",
    streamingInBackground,
    onStop,
    onSignOut,
  } = props;
  const status: ConnectionStatus = !online ? "offline" : authed ? "connected" : "signed-out";

  return (
    <header
      data-rh-panel-header=""
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        rowGap: 6,
        gap: 10,
        padding: "10px 12px",
        borderBottom: "1px solid hsl(var(--rh-border))",
        backgroundColor: "hsl(var(--rh-card))",
      }}
    >
      <span
        data-rh-domain-badge=""
        title={view?.pageTitle ?? undefined}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          maxWidth: 150,
          minWidth: 0,
          flexShrink: 1,
          padding: "4px 8px",
          borderRadius: 999,
          backgroundColor: "hsl(var(--rh-muted))",
          color: "hsl(var(--rh-muted-foreground))",
          fontSize: 11,
          overflow: "hidden",
          whiteSpace: "nowrap",
        }}
      >
        <Globe size={12} aria-hidden style={{ flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
          {view ? hostnameOf(view.pageUrl) : "—"}
        </span>
      </span>

      <span
        data-rh-connection={status}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          fontSize: 11,
          color:
            status === "connected"
              ? "hsl(142 70% 35%)"
              : status === "offline"
                ? "hsl(38 90% 40%)"
                : "hsl(var(--rh-muted-foreground))",
        }}
      >
        <span
          aria-hidden
          style={{
            width: 7,
            height: 7,
            borderRadius: 999,
            backgroundColor:
              status === "connected"
                ? "hsl(142 70% 40%)"
                : status === "offline"
                  ? "hsl(38 90% 50%)"
                  : "hsl(var(--rh-muted-foreground))",
          }}
        />
        {connectionLabel(status)}
      </span>

      <div
        style={{
          marginLeft: "auto",
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          rowGap: 6,
          justifyContent: "flex-end",
          gap: 8,
        }}
      >
        {streamingInBackground && (
          <span
            data-rh-badge="background-stream"
            title="Một phản hồi đang stream ở tab khác — sẽ không bị gián đoạn khi bạn đổi tab"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 999,
              border: "1px solid hsl(var(--rh-border))",
              fontSize: 10,
              color: "hsl(var(--rh-foreground))",
              backgroundColor: "hsl(var(--rh-muted))",
            }}
          >
            <span
              aria-hidden
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                backgroundColor: "hsl(142 70% 40%)",
                animation: "rh-chip-in 1.2s ease-in-out infinite alternate",
              }}
            />
            Đang stream ở tab khác
          </span>
        )}
        <ModelSelector />
        {onPresentationToggle && (
          <button
            type="button"
            aria-label={
              presentationMode === "bubble" ? "Mở trong Side Panel" : "Chuyển sang bubble"
            }
            title={
              presentationMode === "bubble"
                ? "Mở trong Side Panel — hai chế độ thay thế cho nhau"
                : "Chuyển sang bubble trên trang"
            }
            data-rh-presentation-toggle=""
            onClick={onPresentationToggle}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              cursor: "pointer",
            }}
          >
            {presentationMode === "bubble" ? (
              <PanelRight size={14} aria-hidden />
            ) : (
              <MessageSquareText size={14} aria-hidden />
            )}
          </button>
        )}
        {onHistoryToggle && (
          <button
            type="button"
            aria-label="Lịch sử hội thoại"
            title="Lịch sử hội thoại"
            data-rh-history-trigger=""
            onClick={onHistoryToggle}
            disabled={!view}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              cursor: view ? "pointer" : "not-allowed",
            }}
          >
            <History size={14} aria-hidden />
          </button>
        )}
        {onQuizToggle && (
          <button
            type="button"
            aria-label="Kiểm tra độ hiểu bài"
            title="Kiểm tra độ hiểu bài (Test Comprehension)"
            data-rh-quiz-trigger=""
            onClick={onQuizToggle}
            disabled={!view}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "6px 8px",
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              fontSize: 11,
              cursor: view ? "pointer" : "not-allowed",
            }}
          >
            <BookOpenCheck size={12} aria-hidden />
            Kiểm tra
          </button>
        )}
        {onStop && (
          <button
            type="button"
            aria-label="Dừng stream"
            title="Dừng stream"
            onClick={onStop}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-destructive, 0 70% 45%))",
              cursor: "pointer",
            }}
          >
            <Square size={12} aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label="Xóa hội thoại của tab này"
          title="Xóa hội thoại của tab này"
          onClick={onClear}
          disabled={!view}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 6,
            borderRadius: 8,
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "transparent",
            color: "hsl(var(--rh-muted-foreground))",
            cursor: view ? "pointer" : "not-allowed",
          }}
        >
          <RotateCcw size={14} aria-hidden />
        </button>
        {authed && onSignOut && (
          <button
            type="button"
            aria-label="Đăng xuất tiện ích"
            title="Đăng xuất tiện ích trên trình duyệt này (trang chủ không bị đăng xuất)"
            data-rh-sign-out=""
            onClick={onSignOut}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 6,
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-muted-foreground))",
              cursor: "pointer",
            }}
          >
            <LogOut size={14} aria-hidden />
          </button>
        )}
      </div>
    </header>
  );
}
