/**
 * Side Panel workspace (FE-11) — ADR-12 tab-isolated chat container.
 *
 * Boot contract (AC): a skeleton boot state renders while the stored
 * identity + `GET /users/me` resolve — the panel NEVER flashes a sign-in
 * view mid-restore; the sign-in prompt appears only after boot concludes
 * the session is unrecoverable (no identity in storage).
 *
 * Tab isolation: the coordinator re-keys the timeline on
 * `reading_session_id` (React key teardown — no cross-tab ghosting).
 * Background broadcasts (`TAB_CONTEXT_SWITCHED`, FE-06 tab tracker) drive
 * switching so SPA URL changes re-key too. Per ADR-15, streams live in a
 * panel-level controller (FE-12) OUTSIDE this re-key — switching tabs never
 * aborts a running generation.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  onExtensionMessage,
} from "@/extension/background/messageBus";
import {
  TabIsolationCoordinator,
  type TabView,
} from "@/extension/sidepanel/tabIsolation";
import { HeaderBar } from "@/extension/sidepanel/components/HeaderBar";
import { WelcomeView } from "@/extension/sidepanel/components/WelcomeView";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";

export function SidePanelApp() {
  const [booting, setBooting] = useState(true);
  /** True once boot concluded there is NO recoverable session. */
  const [needsConnection, setNeedsConnection] = useState(false);
  const [view, setView] = useState<TabView | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const coordinatorRef = useRef<TabIsolationCoordinator | null>(null);

  // Boot: storage-first identity read (instant), then server revalidation
  // happens in the background — the skeleton only waits for the storage read.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const auth = useAuthStore.getState();
      await auth.bootstrap();
      const authed = useAuthStore.getState().isAuthenticated;
      if (cancelled) return;
      setNeedsConnection(!authed);
      setBooting(false);
      if (authed) {
        // Server truth lands after paint; failure degrades, never blocks.
        void useAuthStore.getState().refreshUser().catch(() => undefined);
        void useSettingsStore.getState().hydrate().catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tab isolation wiring — one coordinator for the panel lifetime.
  useEffect(() => {
    const coordinator = new TabIsolationCoordinator({ onActivate: setView });
    coordinatorRef.current = coordinator;

    const off = onExtensionMessage((message) => {
      if (message.type !== "TAB_CONTEXT_SWITCHED") return;
      const { tabId, url, title } = message.context;
      void coordinator.activate(tabId, url, title);
    });

    const onRemoved = (tabId: number): void => {
      void coordinator.handleTabRemoved(tabId);
    };
    const updateOnline = (): void => setOnline(navigator.onLine);

    if (typeof chrome !== "undefined" && chrome.tabs?.onRemoved) {
      chrome.tabs.onRemoved.addListener(onRemoved);
    }
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    // Initial tab: the panel document has no sender.tab, so query directly.
    if (typeof chrome !== "undefined" && chrome.tabs?.query) {
      void chrome.tabs
        .query({ active: true, currentWindow: true })
        .then(([tab]) => {
          if (tab?.id !== undefined && tab.url) {
            void coordinator.activate(tab.id, tab.url, tab.title ?? null);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      off();
      if (typeof chrome !== "undefined" && chrome.tabs?.onRemoved) {
        chrome.tabs.onRemoved.removeListener(onRemoved);
      }
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  const authed = useAuthStore((state) => state.isAuthenticated);
  const setDraft = useTabContextStore((state) => state.setDraft);

  const handlePick = useCallback(
    (prompt: string) => {
      // Prefills the persisted composer draft; FE-12's composer sends it.
      void setDraft(prompt);
    },
    [setDraft],
  );

  const handleClear = useCallback(() => {
    void coordinatorRef.current?.clearConversation();
  }, []);

  if (booting) return <BootSkeleton />;

  if (needsConnection || !authed) {
    return (
      <main
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          padding: 24,
          textAlign: "center",
        }}
      >
        <h2 style={{ margin: 0, fontSize: 15, color: "hsl(var(--rh-foreground))" }}>
          Chưa kết nối hồ sơ ReadHead
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: "hsl(var(--rh-muted-foreground))" }}>
          Mở popup ReadHead trên thanh công cụ để kết nối hồ sơ, sau đó quay lại panel này.
        </p>
      </main>
    );
  }

  return (
    <div
      data-rh-panel=""
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "hsl(var(--rh-background))",
      }}
    >
      <HeaderBar view={view} online={online} authed={authed} onClear={handleClear} />

      {/*
        ADR-12 re-key: the React key tears down the whole per-tab view on
        session change — no state can leak between tabs.
      */}
      <main key={view?.readingSessionId ?? "none"} data-reading-session={view?.readingSessionId} style={{ flex: 1 }}>
        {view && !view.hasHistory && <WelcomeView onPick={handlePick} />}
      </main>
    </div>
  );
}

/** Skeleton boot state — also the <100ms tab-switch transition surface. */
function BootSkeleton() {
  return (
    <div data-rh-panel-skeleton="" aria-busy="true" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ ...boneStyle, width: "60%" }} />
      <div style={{ ...boneStyle, width: "90%" }} />
      <div style={{ ...boneStyle, width: "75%" }} />
      <div style={{ ...boneStyle, width: "85%" }} />
    </div>
  );
}

const boneStyle: React.CSSProperties = {
  height: 14,
  borderRadius: 8,
  backgroundColor: "hsl(var(--rh-muted))",
  animation: "rh-chip-in 300ms ease-out",
};
