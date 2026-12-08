/**
 * Header bar (FE-11) — active domain badge, connection status, model
 * selector and the clear-conversation button. Per ADR-15 the panel may show
 * a "streaming in background tab" badge here later (FE-12 owns streams).
 */
import { Globe, RotateCcw } from "lucide-react";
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
}) {
  const { view, online, authed, onClear } = props;
  const status: ConnectionStatus = !online ? "offline" : authed ? "connected" : "signed-out";

  return (
    <header
      data-rh-panel-header=""
      style={{
        display: "flex",
        alignItems: "center",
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

      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
        <ModelSelector />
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
      </div>
    </header>
  );
}
