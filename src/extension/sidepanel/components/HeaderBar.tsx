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
import { translate, useTranslation } from "@/shared/i18n";

export type ConnectionStatus = "connected" | "offline" | "signed-out";

export function connectionLabel(status: ConnectionStatus): string {
  if (status === "connected") return translate("sidepanel.header.connected");
  if (status === "offline") return translate("sidepanel.header.offline");
  return translate("sidepanel.header.signedOut");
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
  const { t } = useTranslation();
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
            title={t("sidepanel.header.backgroundStreamTitle")}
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
            {t("sidepanel.header.backgroundStream")}
          </span>
        )}
        <ModelSelector />
        {onPresentationToggle && (
          <button
            type="button"
            aria-label={
              presentationMode === "bubble" ? t("sidepanel.header.openSidePanel") : t("sidepanel.header.switchToBubble")
            }
            title={
              presentationMode === "bubble"
                ? t("sidepanel.header.openSidePanelTitle")
                : t("sidepanel.header.switchToBubbleTitle")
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
            aria-label={t("sidepanel.header.history")}
            title={t("sidepanel.header.history")}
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
            aria-label={t("sidepanel.header.quiz")}
            title={t("sidepanel.header.quizTitle")}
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
            {t("sidepanel.header.quizShort")}
          </button>
        )}
        {onStop && (
          <button
            type="button"
            aria-label={t("sidepanel.header.stop")}
            title={t("sidepanel.header.stop")}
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
          aria-label={t("sidepanel.header.clear")}
          title={t("sidepanel.header.clear")}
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
            aria-label={t("sidepanel.header.signOut")}
            title={t("sidepanel.header.signOutTitle")}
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
