/**
 * Side Panel workspace (FE-11 + FE-12) — ADR-12 tab-isolated chat container.
 *
 * Boot contract (AC): a skeleton boot state renders while the stored
 * identity + `GET /users/me` resolve — the panel NEVER flashes a sign-in
 * view mid-restore; the sign-in prompt appears only after boot concludes
 * the session is unrecoverable (no identity in storage).
 *
 * Tab isolation: the coordinator re-keys the timeline on
 * `reading_session_id` (React key teardown — no cross-tab ghosting).
 * Background broadcasts (`TAB_CONTEXT_SWITCHED`, FE-06 tab tracker) drive
 * switching so SPA URL changes re-key too. Per ADR-15, streams live in the
 * panel-level streamRunner OUTSIDE this re-key — switching tabs never
 * aborts a running generation; the header shows the background-stream
 * badge and Stop is the only client-side abort.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onExtensionMessage, sendMessage } from "@/extension/background/messageBus";
import { ApiError } from "@/shared/services/apiClient";
import {
  TabIsolationCoordinator,
  type TabView,
} from "@/extension/sidepanel/tabIsolation";
import { HeaderBar } from "@/extension/sidepanel/components/HeaderBar";
import { translate } from "@/shared/i18n";
import { WelcomeView } from "@/extension/sidepanel/components/WelcomeView";
import { MessageList } from "@/extension/sidepanel/components/MessageList";
import {
  PromptInputBox,
  type ComposerSubmitHooks,
} from "@/extension/sidepanel/components/PromptInputBox";
import { ConversationBusyModal } from "@/extension/sidepanel/components/ConversationBusyModal";
import { ConversationHistoryDrawer } from "@/extension/sidepanel/components/ConversationHistoryDrawer";
import { ConversationThread } from "@/extension/sidepanel/components/ConversationThread";
import { QuizCard } from "@/extension/sidepanel/components/QuizCard";
import { SensitiveDataModal } from "@/shared/components/SensitiveDataModal";
import { ConflictResolverModal } from "@/shared/components/ConflictResolverModal";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import { runTurn, stopAllStreams, stopStream, type RunTurnParams } from "@/extension/sidepanel/streamRunner";
import { getMasterEnabled, subscribeMasterEnabled } from "@/shared/services/masterSwitch";
import { initNetworkMonitor } from "@/shared/services/networkMonitor";
import { loadDraft } from "@/shared/services/draftRecoveryService";
import { purgeLocalSessionData } from "@/shared/services/sessionPurgeService";
import { initSyncEngine, hydrateSyncCache } from "@/shared/services/syncClient";
import { useSyncStatusStore } from "@/shared/stores/useSyncStatusStore";
import { useNetworkStore } from "@/shared/stores/useNetworkStore";
import { useAuthStore, watchIdentityChanges } from "@/shared/stores/useAuthStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import { getSessionStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { markOnboardingCompleted, readOnboardingState } from "@/shared/services/onboardingState";
import { isExtension } from "@/shared/services/config";
import {
  OnboardingWizard,
  ensureJwtIdentity,
} from "@/extension/sidepanel/components/onboarding/OnboardingWizard";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";
import { useChatStore, CHAT_KEY_PREFIX } from "@/shared/stores/useChatStore";
import { currentIdentity } from "@/shared/services/identity";
import { autoRebindSession } from "@/shared/services/sessionResumption";
import {
  bindConversation,
  loadRecentMessages,
} from "@/shared/services/conversationBindService";
import type { ConversationHistoryItem } from "@/shared/services/conversationHistoryService";
import {
  forgetConversation,
  lookupConversationForUrl,
} from "@/shared/services/conversationUrlIndex";

/**
 * FE-06/FE-08: pull the active tab's article snapshot into the tab-context
 * store so composer turns carry REAL page context (`runTurn`'s `pageContent`
 * comes from `useTabContextStore.article`). The content script answers
 * `EXTRACT_PAGE_CONTENT` with its cached-or-fresh extraction; protected or
 * non-extractable pages clear the snapshot (the panel shows its guidance
 * banner instead). A stale reply — the reader switched tabs mid-flight — is
 * dropped by the `isCurrent` guard (per-tab isolation, AGENTS.md Rule 4).
 */
async function extractArticleIntoContext(tabId: number, isCurrent: () => boolean): Promise<void> {
  try {
    // The bus wraps every handler reply in the Result envelope: the value is
    // the content script's ExtractionOutcome.
    const envelope = (await chrome.tabs.sendMessage(tabId, {
      type: "EXTRACT_PAGE_CONTENT",
    })) as
      | {
          ok: true;
          value: { ok: true; article: { textContent: string } } | { ok: false; reason: string };
        }
      | { ok: false; error: string }
      | undefined;
    if (!isCurrent()) return;
    const outcome = envelope?.ok === true ? envelope.value : undefined;
    if (outcome?.ok && outcome.article.textContent) {
      void useTabContextStore.getState().setArticle({
        textContent: outcome.article.textContent,
        extractedAt: new Date().toISOString(),
      });
    } else {
      void useTabContextStore.getState().setArticle(null);
    }
  } catch {
    // No content script in that tab (chrome://, extension page, crashed
    // frame) — no page context for this view; never surface as an error.
    if (isCurrent()) void useTabContextStore.getState().setArticle(null);
  }
}

/**
 * FE-35 session-per-URL resumption: a freshly-activated tab session with NO
 * conversation yet rebinds to the conversation remembered for this exact
 * page URL (local index → POST bind → backfill recent messages). Every
 * failure path is explicit and never forced (see sessionResumption.ts).
 */
async function maybeResumeConversation(view: TabView): Promise<void> {
  const chat = useChatStore.getState();
  const identity = await currentIdentity().catch(() => null);
  await autoRebindSession({
    userId: identity?.userId ?? "",
    sessionId: view.readingSessionId,
    pageUrl: view.pageUrl,
    readingSessionId: view.readingSessionId,
    hasConversation: !!chat.conversations[view.readingSessionId]?.conversationId,
    hasRunningStream: !!chat.runningStreams[view.readingSessionId],
    privacyMode: useSettingsStore.getState().settings?.privacy_mode_enabled === true,
    deps: {
      lookup: lookupConversationForUrl,
      bind: bindConversation,
      loadMessages: (conversationId) => loadRecentMessages(conversationId),
      forget: forgetConversation,
      apply: (sessionId, conversationId, turns) =>
        useChatStore.getState().applyRebind(sessionId, conversationId, turns),
      showBusy: (sessionId, detail) => useChatStore.getState().setBusyModal({ sessionId, detail }),
    },
  });
}

/**
 * The SAME SidePanelApp renders in the side panel (top-level document) AND
 * inside the FE-34 bubble iframe. The header's presentation switch flips
 * direction accordingly (owner 15/12: the two modes replace each other).
 */
const isBubbleSurface = typeof window !== "undefined" && window.self !== window.top;

export function SidePanelApp() {
  const [booting, setBooting] = useState(true);
  /** True once boot concluded there is NO recoverable session. */
  const [needsConnection, setNeedsConnection] = useState(false);
  /**
   * FE-25: the onboarding wizard owns the surface while setup is incomplete.
   * Set at boot (no identity), cleared only by the wizard's Done step.
   */
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [view, setView] = useState<TabView | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  /**
   * FE-13 quiz-card UI state, bound to a TAB ID (not derived-and-reset via
   * an effect): `quizOpen` is true only while the bound tab is on screen,
   * so switching tabs auto-hides the card with zero cascading setState.
   * `token` > 0 marks a completion-prompt request — the freshly mounted
   * QuizCard consumes it to auto-generate once (cache restore wins first).
   */
  const [quizUi, setQuizUi] = useState<{ tabId: number | null; open: boolean; token: number }>({
    tabId: null,
    open: false,
    token: 0,
  });
  const coordinatorRef = useRef<TabIsolationCoordinator | null>(null);
  /** FE-15/FE-41: device-local master switch (popup). Default ON. */
  const [masterEnabled, setMasterEnabled] = useState(true);
  /**
   * FE-17 draft recovery banner: set after an async restore attempt for the
   * active page (saved timestamp / expired-clearance indicator).
   */
  const [draftRecovery, setDraftRecovery] = useState<{ savedAt: number; cleared: boolean } | null>(
    null,
  );

  // FE-17: connectivity monitor (green toast on reconnect; the panel NEVER
  // auto-resubmits pending prompts — FR-ERR-04 discipline).
  useEffect(() => initNetworkMonitor(), []);

  // FE-17: restore the page-keyed draft whenever the reading context changes
  // (tab switch, Ctrl+Shift+T restore, browser relaunch). The restore runs
  // BEFORE the user can type again (activation → effect → setDraft).
  useEffect(() => {
    const url = view?.pageUrl;
    let cancelled = false;
    void (async () => {
      if (!url) return;
      const result = await loadDraft(url);
      if (cancelled) return;
      useTabContextStore.getState().setDraft(result.record?.draft ?? "");
      setDraftRecovery(
        result.record
          ? { savedAt: result.record.saved_at, cleared: false }
          : result.cleared === "expired"
            ? { savedAt: 0, cleared: true }
            : null,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [view?.pageUrl]);

  // Master switch: OFF aborts every running stream immediately (no replay,
  // FR-ERR-04) and blocks the composer; ON restores normal input. The
  // subscription is device-local — works offline, no BE dependency.
  useEffect(() => {
    let cancelled = false;
    void getMasterEnabled().then((value) => {
      if (!cancelled) setMasterEnabled(value);
    });
    const unsubscribe = subscribeMasterEnabled((enabled) => {
      if (cancelled) return;
      setMasterEnabled(enabled);
      if (!enabled) stopAllStreams();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // FE-37 handoff heal (ANY panel state): the portal's "Kết nối với
  // extension" click broadcasts AUTH_HANDOFF_COMPLETED — the wizard's own
  // listeners only run on its auth/done steps, so a handoff landing while
  // the panel is mid-chat (wizard closed) must still re-mirror the identity.
  // Owner validation 2026-12-13: the panel kept the X-User-ID of a previous
  // (test) account — empty key list, wrong-user data everywhere. Idempotent
  // with the wizard listeners (same-user handoff is a no-op).
  useEffect(() => {
    if (!isExtension()) return undefined;
    return onExtensionMessage((message) => {
      if (message.type !== "AUTH_HANDOFF_COMPLETED") return;
      const payload = message as { user_id?: unknown };
      void (async () => {
        await ensureJwtIdentity(typeof payload.user_id === "string" ? payload.user_id : null);
        void useAuthStore.getState().refreshUser().catch(() => undefined);
      })();
    });
  }, []);

  // L8: follow identity changes made by another context — the worker
  // signing the extension out (portal logout, password change, account
  // deletion) or switching accounts after a handoff. A switch re-reads the
  // new account's settings and conversations (the purge emptied them).
  useEffect(() => {
    const stopWatching = watchIdentityChanges();
    let lastUserId = useAuthStore.getState().identity?.userId ?? null;
    const unsubscribe = useAuthStore.subscribe((state) => {
      const nextUserId = state.identity?.userId ?? null;
      if (nextUserId === lastUserId) return;
      const previous = lastUserId;
      lastUserId = nextUserId;
      if (previous && nextUserId) {
        void useSettingsStore.getState().hydrate().catch(() => undefined);
        void useChatStore.getState().hydrate();
      }
    });
    return () => {
      stopWatching();
      unsubscribe();
    };
  }, []);

  // FE-18: hydrate the synced cache, then attach the sync engine — the
  // single-writer leader (ADR-16) pulls + flushes; followers never do.
  // (Placed after `authed` is derived — see below.)

  // Boot: storage-first identity read (instant), then server revalidation
  // happens in the background — the skeleton only waits for the storage read.
  // FE-25: the boot ALSO resolves the onboarding gate — an existing identity
  // fast-path-completes the wizard; no identity → the wizard renders.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await useAuthStore.getState().bootstrap();
      const authed = useAuthStore.getState().isAuthenticated;
      if (cancelled) return;
      setNeedsConnection(!authed);
      setBooting(false);
      if (authed) {
        // Server truth lands after paint; failure degrades, never blocks.
        void useAuthStore.getState().refreshUser().catch(() => undefined);
        void useSettingsStore.getState().hydrate().catch(() => undefined);
        void useChatStore.getState().hydrate(); // persisted per-session turns
        // Fast-path AC: reinstall/new machine with an existing identity never
        // re-runs the wizard — auto-mark completion if a previous session
        // died before Done (markOnboardingCompleted is idempotent).
        const onboarding = await readOnboardingState();
        if (cancelled) return;
        if (!onboarding.onboarding_completed) void markOnboardingCompleted();
        setOnboardingOpen(false);
      } else {
        setOnboardingOpen(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tab isolation wiring — one coordinator for the panel lifetime.
  useEffect(() => {
    const coordinator = new TabIsolationCoordinator({
      onActivate: (view) => {
        setView(view);
        // FE-05/FE-17: mirror the activated view into the tab-context store —
        // the composer's draft autosave keys on the STORE's pageUrl/session,
        // so an activation that never reaches the store silently disables
        // `readhead_draft.<hash(page_url)>` persistence.
        void useTabContextStore.getState().switchTab({
          tabId: view.tabId,
          readingSessionId: view.readingSessionId,
          pageUrl: view.pageUrl,
          pageTitle: view.pageTitle,
        });
        // FE-35: auto-rebind a fresh session to the URL's old conversation.
        void maybeResumeConversation(view);
        // FE-08: real page context for the composer — extract now that this
        // tab is the panel's active view (stale replies dropped by tabId).
        void extractArticleIntoContext(view.tabId, () => {
          const current = coordinatorRef.current?.view;
          return current?.tabId === view.tabId && current?.pageUrl === view.pageUrl;
        });
      },
    });
    coordinatorRef.current = coordinator;

    const off = onExtensionMessage((message) => {
      if (message.type === "TAB_CONTEXT_SWITCHED") {
        const { tabId, url, title } = message.context;
        void coordinator.activate(tabId, url, title);
        return;
      }
      // FE-13: in-page completion prompt → open the quiz card for THIS tab.
      // Binding by tabId (not the current view) makes the pre-activation
      // race — a prompt opening a CLOSED panel — just work: the card
      // appears as soon as that tab's view activates.
      if (message.type === "QUIZ_OPEN_REQUESTED") {
        // F-QUIZ-COLD-OPEN: the live broadcast won the race — consume the
        // pending flag so a later panel boot never re-opens a stale card.
        void getSessionStorageAdapter().remove(STORAGE_KEYS.pendingQuizOpen).catch(() => undefined);
        // The quiz card replaces any open conversation thread — a card hidden
        // behind a thread is indistinguishable from "no questions generated".
        setThread(null);
        setQuizUi((prev) => ({
          tabId: message.tabId,
          open: true,
          token: prev.tabId === message.tabId && prev.open ? prev.token : prev.token + 1,
        }));
      }
      // FE-08/F-QUIZ-COLD-OPEN: the content script's own extraction broadcast.
      // The panel's pull (extractArticleIntoContext) races content-script
      // boot on fresh navigations — TAB_CONTEXT_SWITCHED fires before the
      // content script can answer, the pull fails, and `article` stayed null
      // FOREVER (no retry). The broadcast lands after boot and heals it.
      if (message.type === "PAGE_CONTENT_EXTRACTED") {
        const current = coordinatorRef.current?.view;
        if (current && message.tabId === current.tabId) {
          void useTabContextStore.getState().setArticle({
            textContent: message.content.text,
            extractedAt: new Date().toISOString(),
          });
        }
      }
      // FE-17: another surface ran the master purge (popup logout, 401 in a
      // content-adjacent context) — mirror it locally; the sign-in view
      // renders because the auth store is wiped by the originating surface.
      if (message.type === "ACTION_PURGE_SESSION") {
        void purgeLocalSessionData(message.reason, { memoryOnly: message.storageDone === true });
      }
    });

    const onRemoved = (tabId: number): void => {      void coordinator.handleTabRemoved(tabId);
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

  // FE-33: adopt EXTERNAL writes to the active session's conversation — the
  // in-page quick-action toast records turns via chatTurnRecorder
  // read-modify-write merges on the SAME persisted key. Skipped while this
  // panel streams the session (its finish-write re-persists the full copy).
  useEffect(() => {
    const sessionId = view?.readingSessionId;
    if (!sessionId) return undefined;
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return undefined;
    const key = `${CHAT_KEY_PREFIX}${sessionId}`;
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ): void => {
      if (area !== "local" || !changes[key]) return;
      void useChatStore.getState().hydrateOne(sessionId);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [view?.readingSessionId]);

  const authed = useAuthStore((state) => state.isAuthenticated);
  const settings = useSettingsStore((state) => state.settings);
  const privacyMode = settings?.privacy_mode_enabled === true;
  const activeModelProvider = useActiveModelStore((state) => state.provider);
  const activeModelModel = useActiveModelStore((state) => state.model);
  const article = useTabContextStore((state) => state.article);
  const runningStreams = useChatStore((state) => state.runningStreams);

  // FE-18 sync indicators: offline banner, outbox-full strong warning and
  // the engine attachment (leader-only pull/flush, ADR-16).
  const syncOnline = useSyncStatusStore((state) => state.isOnline);
  const outboxFull = useSyncStatusStore((state) => state.outboxFull);
  const outboxCount = useSyncStatusStore((state) => state.outboxCount);

  useEffect(() => {
    if (!authed) return undefined;
    let cancelled = false;
    let dispose: (() => void) | null = null;
    void hydrateSyncCache().then(() => {
      if (!cancelled) dispose = initSyncEngine();
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [authed]);

  // FE-13: quiz card is open only while its bound tab is on screen; the
  // header toggle is explicit and NEVER auto-generates (token reset to 0).
  const quizOpen = quizUi.open && quizUi.tabId !== null && quizUi.tabId === view?.tabId;

  // ---------------------------------------------------------------------------
  // FE-27: conversation history (drawer + read-only thread + bulk wipe).
  // Binding is ALWAYS explicit from the drawer — sync never auto-attaches
  // a conversation to a tab (FR-SYN-08); every bind outcome maps to UI.
  // ---------------------------------------------------------------------------
  const [historyOpen, setHistoryOpen] = useState(false);
  const [thread, setThread] = useState<{ conversationId: string; title: string } | null>(null);
  /**
   * F-QUIZ-COLD-OPEN: drain the worker's pending quiz-open flag at mount.
   * The live `QUIZ_OPEN_REQUESTED` broadcast races this panel document's
   * cold boot — `sidePanel.open()` resolves while the module graph is still
   * loading, so the broadcast can land before this listener exists and is
   * LOST (chip click → panel opens → no quiz card). The worker persists the
   * request in session storage first; a fresh (≤5 min old) flag re-opens
   * the card here. Always consumed (removed) — never re-drains later boots.
   */
  useEffect(() => {
    void (async () => {
      try {
        const pending = await getSessionStorageAdapter().get<{
          tabId: number;
          requestedAt: number;
        }>(STORAGE_KEYS.pendingQuizOpen);
        if (!pending || typeof pending.tabId !== "number") return;
        await getSessionStorageAdapter().remove(STORAGE_KEYS.pendingQuizOpen);
        if (Date.now() - (pending.requestedAt ?? 0) > 300_000) return; // stale
        setThread(null); // the card replaces any open thread
        setQuizUi((prev) => ({
          tabId: pending.tabId,
          open: true,
          token: prev.tabId === pending.tabId && prev.open ? prev.token : prev.token + 1,
        }));
      } catch {
        // Non-extension context (web preview/tests) or storage hiccup — skip.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Transient panel toast (bind outcomes, active-conversation deletion). */
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 6000);
  }, []);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  const handleHistoryToggle = useCallback(() => {
    setThread(null); // drawer replaces any open thread
    setHistoryOpen((prev) => !prev);
  }, []);

  const handleOpenConversation = useCallback(
    (item: ConversationHistoryItem) => {
      const current = coordinatorRef.current?.view;
      if (!current) return;
      void (async () => {
        const outcome = await bindConversation({
          conversationId: item.id,
          readingSessionId: current.readingSessionId,
          pageUrl: current.pageUrl,
        });
        switch (outcome.kind) {
          case "bound": {
            // Backfill the newest messages into the tab's feed so the
            // conversation visibly continues after the thread is closed.
            const turns = await loadRecentMessages(item.id);
            if (turns) {
              useChatStore.getState().applyRebind(current.readingSessionId, item.id, turns);
            }
            setHistoryOpen(false);
            setThread({ conversationId: item.id, title: item.title });
            break;
          }
          case "busy":
            useChatStore
              .getState()
              .setBusyModal({ sessionId: current.readingSessionId, detail: "Hội thoại này đang stream ở tab khác." });
            break;
          case "mismatch":
            showToast(
              "Hội thoại này thuộc về một trang khác — không gắn vào tab này. Hãy bắt đầu hội thoại mới.",
            );
            break;
          case "degraded":
            showToast("Máy chủ đang giảm tải — thử lại sau ít phút.");
            break;
          case "not-found":
            showToast("Hội thoại đã bị xóa.");
            break; // the drawer's tombstone-aware refresh removes the row
          case "unreachable":
            showToast("Không kết nối được backend — thử lại khi có mạng.");
            break;
        }
      })();
    },
    [showToast],
  );

  /** The deleted row WAS the active tab's conversation → clean the feed. */
  const handleActiveConversationDeleted = useCallback(
    (conversationId: string) => {
      const current = coordinatorRef.current?.view;
      if (!current) return;
      const chat = useChatStore.getState();
      if (chat.getConversation(current.readingSessionId).conversationId === conversationId) {
        stopStream(current.readingSessionId);
        chat.clearConversation(current.readingSessionId);
        setThread((prev) => (prev?.conversationId === conversationId ? null : prev));
        showToast("Hội thoại của tab này đã bị xóa — bắt đầu trò chuyện mới khi bạn sẵn sàng.");
      }
    },
    [showToast],
  );

  /** Thread/feed interaction hit a tombstoned (404) conversation. */
  const handleThreadNotFound = useCallback(
    (conversationId: string) => {
      setThread((prev) => (prev?.conversationId === conversationId ? null : prev));
      const current = coordinatorRef.current?.view;
      if (current && useChatStore.getState().getConversation(current.readingSessionId).conversationId === conversationId) {
        useChatStore.getState().clearConversation(current.readingSessionId);
      }
      showToast("Hội thoại này đã bị xóa trên một thiết bị khác.");
    },
    [showToast],
  );

  const handleQuizToggle = useCallback(() => {
    const current = coordinatorRef.current?.view;
    if (!current) return;
    setQuizUi((prev) => {
      const sameTab = prev.tabId === current.tabId;
      return {
        tabId: current.tabId,
        open: sameTab ? !prev.open : true,
        token: 0,
      };
    });
  }, []);

  // FE-34 (owner 15/12): bubble ↔ side panel are ALTERNATIVE modes,
  // switchable from the header of either surface. Switching to the side
  // panel sends OPEN_SIDE_PANEL FIRST — the click's user gesture forwards
  // through the message (Chrome 120+); once the async PATCH + storage write
  // complete, the gesture is gone and sidePanel.open() would be rejected.
  // The storage write then reaches the page's presentation-mode watcher,
  // which closes the bubble live and toasts.
  const handlePresentationToggle = useCallback(() => {
    const next = isBubbleSurface ? "side_panel" : "bubble";
    void (async () => {
      try {
        if (next === "side_panel") {
          await sendMessage({ type: "OPEN_SIDE_PANEL", tabId: -1 }).catch(() => undefined);
        }
        await useSettingsStore.getState().update({ presentation_mode: next });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          // The store adopted the server record (if any) — retry once.
          try {
            await useSettingsStore.getState().update({ presentation_mode: next });
            return;
          } catch {
            // fall through to the notice
          }
        }
        showToast("Không chuyển được chế độ trình bày — thử lại nhé.");
      }
    })();
  }, [showToast]);

  // ADR-15 badge: a stream runs for a session that is NOT on screen.
  const streamingInBackground = useMemo(() => {
    const currentSessionId = view?.readingSessionId;
    return (
      Object.keys(runningStreams).length > 0 &&
      Object.keys(runningStreams).some((sessionId) => sessionId !== currentSessionId)
    );
  }, [runningStreams, view?.readingSessionId]);

  const activeStreamForView =
    view?.readingSessionId !== undefined && runningStreams[view.readingSessionId] === true;

  /** FE-27: conversation currently bound to the on-screen tab (drawer highlight). */
  const activeConversationId = useChatStore((state) =>
    view?.readingSessionId
      ? (state.conversations[view.readingSessionId]?.conversationId ?? null)
      : null,
  );

  const handlePick = useCallback((prompt: string) => {
    // Prefills the persisted composer draft; the composer submits it.
    void useTabContextStore.getState().setDraft(prompt);
  }, []);

  const handleClear = useCallback(() => {
    const sessionId = coordinatorRef.current?.view?.readingSessionId;
    if (sessionId) {
      stopStream(sessionId); // clear also stops an in-flight generation
      useChatStore.getState().clearConversation(sessionId);
    }
    void coordinatorRef.current?.clearConversation();
  }, []);

  /** L8: local sign-out — the worker and every surface follow via the purge
   * broadcast; the portal session (shared server session) stays signed in. */
  const handleSignOut = useCallback(() => {
    void useAuthStore.getState().logout();
  }, []);

  /** Tab-mismatch UX (owner report 14/12): the streamed thread belongs to
   * ANOTHER page — same contract as the history-drawer mismatch case: detach
   * the header thread and guide the reader (the runner already detached the
   * conversation id + rewrote the banner; the feed and prompt stay). */
  const handleTabMismatch = useCallback(
    (conversationId: string | null) => {
      setThread((prev) => (prev && prev.conversationId === conversationId ? null : prev));
      showToast("Hội thoại này thuộc về một trang khác — hãy bắt đầu hội thoại mới trên trang này.");
    },
    [showToast],
  );

  const handleSubmit = useCallback(
    (prompt: string, hooks?: ComposerSubmitHooks): boolean | Promise<boolean> => {
      if (!masterEnabled) return false; // FE-41: extension off → no new AI turns
      const current = coordinatorRef.current?.view;
      if (!current) return false;
      // F04-C7: the boolean tells the composer whether the turn really
      // started — only then does it consume the draft.
      return runTurn({
        sessionId: current.readingSessionId,
        tabId: current.tabId,
        prompt,
        pageUrl: current.pageUrl,
        pageTitle: current.pageTitle,
        pageContent: article?.textContent ?? null,
        provider: activeModelProvider,
        model: activeModelModel,
        privacyMode,
        onTabMismatch: handleTabMismatch,
        onStarted: hooks?.onStarted,
      });
    },
    [article?.textContent, activeModelProvider, activeModelModel, privacyMode, masterEnabled, handleTabMismatch],
  );

  const retryParams = useMemo(
    () => ({
      sessionId: view?.readingSessionId ?? "",
      tabId: view?.tabId ?? 0,
      pageUrl: view?.pageUrl ?? "",
      pageTitle: view?.pageTitle ?? null,
      pageContent: article?.textContent ?? null,
      provider: activeModelProvider,
      model: activeModelModel,
      privacyMode,
      onTabMismatch: handleTabMismatch,
    }),
    [view?.readingSessionId, view?.tabId, view?.pageUrl, view?.pageTitle, article?.textContent, activeModelProvider, activeModelModel, privacyMode, handleTabMismatch],
  );

  if (booting) return <BootSkeleton />;

  // FE-25 first-run gate: an unauthenticated surface renders the onboarding
  // wizard INSTEAD of any workspace — there is no guest mode. An existing
  // identity (reinstall/new machine) auto-completes the wizard (fast-path):
  // the boot itself is the probe, and `onboarding_completed` is local-only.
  if (needsConnection || !authed || onboardingOpen) {
    return (
      <OnboardingWizard
        onComplete={() => {
          setOnboardingOpen(false);
          setNeedsConnection(false);
        }}
      />
    );
  }

  return (
    <div
      data-rh-panel=""
      className="relative flex h-screen flex-col bg-background"
    >
      <HeaderBar
        view={view}
        online={online}
        authed={authed}
        onClear={handleClear}
        onQuizToggle={view ? handleQuizToggle : undefined}
        onHistoryToggle={view ? handleHistoryToggle : undefined}
        onPresentationToggle={authed ? handlePresentationToggle : undefined}
        presentationMode={isBubbleSurface ? "bubble" : "side_panel"}
        streamingInBackground={streamingInBackground}
        onStop={activeStreamForView ? () => stopStream(view!.readingSessionId) : undefined}
        onSignOut={handleSignOut}
      />

      {/* FE-18: offline banner + refuse-to-queue strong warning (FR-SYN-02). */}
      {!syncOnline && (
        <div
          data-rh-offline-banner=""
          role="status"
          className="border-b border-border bg-muted/60 px-3 py-1.5 text-[11px] text-muted-foreground"
        >
          Đang ngoại tuyến — thay đổi được lưu hàng đợi và đồng bộ khi có mạng.
          {outboxCount > 0 ? ` Đang chờ đồng bộ: ${outboxCount}/500.` : ""}
        </div>
      )}
      {outboxFull && (
        <div
          data-rh-outbox-full-banner=""
          role="alert"
          className="border-b border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] font-medium text-red-700"
        >
          Bộ nhớ ngoại tuyến đã đầy (500/500). Kết nối lại Internet để đồng bộ trước khi tiếp tục —
          thay đổi mới không thể lưu offline.
        </div>
      )}

      {/*
        ADR-12 re-key: the React key tears down the whole per-tab view on
        session change — no state can leak between tabs.
      */}
      <main key={view?.readingSessionId ?? "none"} data-reading-session={view?.readingSessionId} className="flex min-h-0 flex-1 flex-col">
        {view && thread && (
          <ConversationThread
            key={thread.conversationId}
            conversationId={thread.conversationId}
            title={thread.title}
            onClose={() => setThread(null)}
            onNotFound={handleThreadNotFound}
          />
        )}
        {view && !thread && quizOpen && (
          <QuizCard
            tabId={view.tabId}
            readingSessionId={view.readingSessionId}
            pageUrl={view.pageUrl}
            pageTitle={view.pageTitle}
            pageText={article?.textContent ?? null}
            generateToken={quizOpen ? quizUi.token : 0}
            onClose={handleQuizToggle}
          />
        )}
        {view && !thread && !quizOpen && (
          <>
            {!masterEnabled && (
              <div
                data-rh-master-banner=""
                role="status"
                className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700"
              >
                ReadHead đang tắt trên máy này — các phản hồi đang chạy đã dừng. Bật lại từ popup
                để tiếp tục.
              </div>
            )}
            {draftRecovery && (
              <div
                data-rh-draft-recovery=""
                role="status"
                className="border-b border-border bg-muted/40 px-3 py-1.5 text-[10px] text-muted-foreground"
              >
                {draftRecovery.cleared
                  ? "Bản nháp cũ trên trang này đã hết hạn (30 ngày) và được dọn."
                  : `Đã khôi phục bản nháp chưa gửi · lưu ${new Date(draftRecovery.savedAt).toLocaleString("vi-VN")}`}
              </div>
            )}
            <ChatTimeline
              sessionId={view.readingSessionId}
              tabId={view.tabId}
              retryParams={retryParams}
              onPick={handlePick}
            />
            <PromptInputBox
              disabled={!masterEnabled}
              busy={activeStreamForView}
              privacyMode={privacyMode}
              onSubmit={handleSubmit}
            />
          </>
        )}
      </main>

      {/*
        FE-27 drawer overlays the whole panel (absolute within the relative
        panel root). The active conversation id comes straight from the chat
        store so the drawer can highlight it and route deletes of the ACTIVE
        conversation to the tab cleanup handler.
      */}
      {view && (
        <ConversationHistoryDrawer
          open={historyOpen}
          activeConversationId={activeConversationId}
          onClose={() => {
            setHistoryOpen(false);
            setThread(null);
          }}
          onOpenConversation={handleOpenConversation}
          onActiveConversationDeleted={handleActiveConversationDeleted}
        />
      )}

      {toast && (
        <div
          data-rh-panel-toast=""
          role="status"
          style={{
            position: "absolute",
            left: 12,
            right: 12,
            bottom: 12,
            zIndex: 50,
            padding: "8px 12px",
            borderRadius: 10,
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "hsl(var(--rh-card))",
            color: "hsl(var(--rh-foreground))",
            fontSize: 12,
            boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
          }}
        >
          {toast}
        </div>
      )}

      <ConversationBusyModal />
      <ReconnectToast />
      <ConflictResolverModal />
      <PreflightBlockOverlay />
    </div>
  );
}

/**
 * FE-17 green toast on reconnect ("Internet connection restored"). Shows
 * once per offline→online transition for 4s. NO auto-retry lives here or
 * anywhere downstream (FR-ERR-04): the user re-sends manually.
 */
function ReconnectToast() {
  const lastReconnectAt = useNetworkStore((state) => state.lastReconnectAt);
  const [visible, setVisible] = useState(false);
  const seenRef = useRef(0);

  useEffect(() => {
    if (lastReconnectAt === 0 || lastReconnectAt === seenRef.current) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve(); // async boundary — see lint discipline
      if (cancelled) return;
      seenRef.current = lastReconnectAt;
      setVisible(true);
      setTimeout(() => {
        if (!cancelled) setVisible(false);
      }, 4000);
    })();
    return () => {
      cancelled = true;
    };
  }, [lastReconnectAt]);

  if (!visible) return null;
  return (
    <div
      data-rh-reconnect-toast=""
      role="status"
      className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-full border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-700 shadow-md"
    >
      Đã kết nối lại Internet — bản nháp vẫn còn, hãy bấm Gửi khi sẵn sàng.
    </div>
  );
}

/**
 * FE-16: renders the pre-flight block state — the sensitive-data modal
 * (Edit & Remove / Override & Send Anyway / Cancel), the neutral domain
 * blacklist banner (never an inline override) or the fail-closed notice.
 */
function PreflightBlockOverlay() {
  const block = usePreflightStore((state) => state.block);
  const clearBlock = usePreflightStore((state) => state.clearBlock);
  if (!block) return null;

  if (block.kind === "sensitive") {
    return (
      <SensitiveDataModal
        variant={block.editable ? "edit" : "strong"}
        redactedPreview={block.redactedPreview}
        matches={block.matches}
        onEdit={
          block.editable
            ? () => {
                const range = block.editRange;
                clearBlock();
                if (range) {
                  useTabContextStore.getState().requestComposerFocus(range);
                }
              }
            : undefined
        }
        onOverride={() => {
          clearBlock();
          block.retry(); // explicit user consent — one request, audit-logged
        }}
        onCancel={clearBlock}
      />
    );
  }

  if (block.kind === "domain") {
    return (
      <div
        data-rh-domain-blocked=""
        role="status"
        className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300"
      >
        {translate("sidepanel.chat.domainBlocked", {
          defaultValue: "ReadHead bị tắt trên tên miền này (Danh sách chặn riêng tư)",
        })}
      </div>
    );
  }

  return (
    <div
      data-rh-preflight-unavailable=""
      role="alert"
      className="border-b border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-800 dark:text-red-300"
    >
      {block.detail}
    </div>
  );
}

/** Per-session timeline: empty → welcome pills (FE-11), else MessageList. */
function ChatTimeline(props: {
  sessionId: string;
  tabId: number;
  retryParams: Omit<RunTurnParams, "prompt">;
  onPick: (prompt: string) => void;
}) {
  const turnCount = useChatStore((state) => state.conversations[props.sessionId]?.turns.length ?? 0);
  if (turnCount === 0) {
    // Same growth contract as MessageList below (`min-h-0 flex-1`): the
    // welcome block fills the free space so the composer stays pinned to
    // the panel bottom — otherwise first-open showed the composer floating
    // mid-panel with a dead black gap under it (owner report 2026-12-18).
    return (
      <div data-rh-welcome-wrap="" className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto">
        <WelcomeView onPick={props.onPick} />
      </div>
    );
  }
  return (
    <MessageList sessionId={props.sessionId} tabId={props.tabId} retryParams={props.retryParams} />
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
