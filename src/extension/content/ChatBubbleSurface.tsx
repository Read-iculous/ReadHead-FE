/**
 * ChatBubbleSurface (FE-34) — the BUBBLE presentation mode host (Spec v2 §3.6).
 *
 * Lives in the content script's closed Shadow DOM alongside the other
 * in-page surfaces. Two states:
 *  - **collapsed**: a floating launcher icon (bottom-right) — "thu thành icon".
 *  - **expanded**: an iframe pointing at the extension's chat-surface page
 *    (a full extension context rendering the SAME SidePanelApp stack as the
 *    side-panel mode). The iframe is cross-origin from the host page: the
 *    host cannot read its DOM and it never touches host DOM (two-way
 *    isolation, FE-34 acceptance).
 *
 * State discipline:
 *  - Expanded/collapsed is PERSISTED per tab (`readhead.chatsurface.<tabId>`)
 *    so a reload restores the previous state ("nhớ trạng thái").
 *  - The presentation-mode watcher in content/index.ts calls `close()` when
 *    the user switches to side-panel mode (the session chat persists, so
 *    the panel shows the same conversation).
 *  - PDF viewer / cross-origin frames never mount this surface (the content
 *    script gate in index.ts).
 */
import { MessageCircle, X } from "lucide-react";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { translate } from "@/shared/i18n";
import { getStorageAdapter } from "@/shared/services/storageAdapter";

export interface ChatBubbleState {
  expanded: boolean;
}

export function chatBubbleStateKey(tabId: number | null): string {
  return `readhead.chatsurface.${tabId ?? "unknown"}`;
}

export interface ChatBubbleController {
  /** Expand the iframe (from collapsed or unmounted) and persist the state. */
  open(): void;
  /** Collapse to the launcher icon and persist the state. */
  collapse(): void;
  /** Remove EVERYTHING (no persistence write) — mode-switch teardown. */
  close(): void;
  isOpen(): boolean;
  isMounted(): boolean;
}

interface LauncherProps {
  onOpen: () => void;
}
function Launcher({ onOpen }: LauncherProps) {
  return (
    <button
      type="button"
      data-rh-chat-launcher=""
      onClick={onOpen}
      aria-label={translate("extension.chatSurface.open", { defaultValue: "Mở ReadHead Chat" })}
      title={translate("extension.chatSurface.open", { defaultValue: "Mở ReadHead Chat" })}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "48px",
        height: "48px",
        borderRadius: "9999px",
        border: "1px solid hsl(var(--rh-border))",
        backgroundColor: "hsl(var(--rh-card))",
        color: "hsl(var(--rh-primary))",
        cursor: "pointer",
        boxShadow: "0 6px 20px rgba(0,0,0,0.16)",
      }}
    >
      <MessageCircle size={22} aria-hidden />
    </button>
  );
}

export function mountChatBubbleSurface(options: {
  shadow: ShadowRoot;
  /** This frame's tab id (per-tab state persistence); null → shared key. */
  tabId: number | null;
  /** `chatSurfaceUrl()` — an empty string makes the controller an inert no-op. */
  url: string;
  /** Owner request 2026-12-18: in side_panel mode the surface mounts as a
   * LAUNCHER ONLY — no iframe (the panel hosts the chat); clicking the
   * launcher routes to `onLaunch` (opens the side panel). Without this the
   * side-panel mode left the page with NOTHING to click. */
  launcherOnly?: boolean;
  /** Called by the launcher / `open()` when `launcherOnly` is set. */
  onLaunch?: () => void;
}): ChatBubbleController {
  const { shadow, tabId, url } = options;
  const doc = shadow.ownerDocument;

  const container = doc.createElement("div");
  container.dataset.rhChatBubble = "";
  container.style.cssText =
    "position:fixed;right:20px;bottom:20px;z-index:2147482000;display:flex;" +
    // The overlay host is pointer-events:none — the launcher button, iframe
    // and collapse button are interactive and must re-enable hit-testing
    // (real-stack E2E 2026-12-10: the in-page chat launcher never opened).
    "align-items:flex-end;gap:0;font-family:system-ui,-apple-system,sans-serif;pointer-events:auto;";
  shadow.appendChild(container);
  const root: Root = createRoot(container);

  let expanded = false;
  let alive = true;

  const persist = (state: ChatBubbleState): void => {
    void getStorageAdapter()
      .set(chatBubbleStateKey(tabId), state)
      .catch(() => undefined); // never break the surface on a storage hiccup
  };

  const render = (): void => {
    if (!alive) return;
    if (!expanded || options.launcherOnly) {
      // launcherOnly (side-panel mode): the launcher NEVER expands the
      // in-page iframe — every click hands off to the side panel.
      root.render(
        createElement(Launcher, {
          onOpen: () => (options.launcherOnly ? options.onLaunch?.() : controller.open()),
        }),
      );
      return;
    }
    // Expanded: panel iframe + a collapse button docked at its top edge.
    root.render(
      createElement(
        "div",
        { style: { position: "relative" } },
        createElement("iframe", {
          "data-rh-chat-iframe": "",
          src: url,
          title: translate("extension.chatSurface.title", { defaultValue: "ReadHead Chat" }),
          style: {
            display: "block",
            width: "min(380px, calc(100vw - 40px))",
            height: "min(600px, calc(100vh - 110px))",
            border: "1px solid hsl(var(--rh-border))",
            borderRadius: "14px",
            backgroundColor: "hsl(var(--rh-card))",
            boxShadow: "0 12px 34px rgba(0,0,0,0.22)",
            overflow: "hidden",
          },
        }),
        createElement("button", {
          type: "button",
          "data-rh-chat-collapse": "",
          onClick: () => controller.collapse(),
          "aria-label": translate("extension.chatSurface.collapse", { defaultValue: "Thu gọn" }),
          title: translate("extension.chatSurface.collapse", { defaultValue: "Thu gọn" }),
          style: {
            position: "absolute",
            top: "-12px",
            right: "10px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "26px",
            height: "26px",
            borderRadius: "9999px",
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "hsl(var(--rh-card))",
            color: "hsl(var(--rh-muted-foreground))",
            cursor: "pointer",
            boxShadow: "0 2px 8px rgba(0,0,0,0.18)",
          },
        }, createElement(X, { size: 14, "aria-hidden": true })),
      ),
    );
  };

  const controller: ChatBubbleController = {
    open: () => {
      if (!alive) return;
      if (options.launcherOnly) {
        // Side-panel handoff — never expand the in-page iframe.
        options.onLaunch?.();
        return;
      }
      if (!expanded) {
        expanded = true;
        persist({ expanded: true });
      }
      render();
    },
    collapse: () => {
      if (!alive) return;
      if (expanded) {
        expanded = false;
        persist({ expanded: false });
      }
      render();
    },
    close: () => {
      // Mode-switch teardown: unmount everything WITHOUT a persistence
      // write — the side panel takes over and the next bubble generation
      // starts from its own restored state.
      if (!alive) return;
      alive = false;
      expanded = false;
      root.unmount();
      container.remove();
    },
    isOpen: () => alive && expanded,
    isMounted: () => alive,
  };

  render();
  return controller;
}

/**
 * Restore the persisted per-tab state at boot (FE-34 "nhớ trạng thái"):
 * an `expanded: true` record re-opens the bubble without user action.
 * Returns the controller (or null when the URL is unavailable — e.g. the
 * page is not web-accessible or we are in a non-extension test context).
 */
export async function restoreChatBubbleSurface(options: {
  shadow: ShadowRoot;
  tabId: number | null;
  url: string;
  /** Side-panel launcher-only mount (see mountChatBubbleSurface). */
  launcherOnly?: boolean;
  onLaunch?: () => void;
}): Promise<ChatBubbleController | null> {
  if (!options.url) return null;
  const controller = mountChatBubbleSurface(options);
  try {
    const state = await getStorageAdapter().get<ChatBubbleState>(
      chatBubbleStateKey(options.tabId),
    );
    // launcherOnly never restores `expanded` — there is no in-page iframe.
    if (state?.expanded && !options.launcherOnly) controller.open();
  } catch {
    // Storage hiccup → start collapsed; never block boot.
  }
  return controller;
}
