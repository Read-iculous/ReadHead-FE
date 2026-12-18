/**
 * ReadHead content script entry (FE-07 + FE-08 + FE-09 + FE-19).
 *
 * Declared in the manifest for http(s) pages with `all_frames` + `document_idle`.
 * FE-07 stack:
 *  - closed Shadow DOM overlay (`<readhead-overlay-root>`, shadowRoot.ts)
 *  - SelectionWatcher (capture phase, editable/double-click/micro filters)
 *  - Floating action bubble (FE-33: Explain/Summarize/Translate stream an
 *    in-page TOAST; "Hỏi AI" stages the selection as the page draft and
 *    opens the chat surface (FE-34 mode-aware); the Highlight chip is
 *    handled in-page by HighlightManager — FE-19)
 *  - FE-34 chat surface: bubble mode = launcher + iframe hosting the
 *    SidePanelApp stack inside this closed shadow; side_panel mode =
 *    chrome.sidePanel. Live mode switch (settings) without reload.
 *  - Hotkeys Alt+R / Ctrl+Shift+E (yield to host bindings), Escape dismiss
 * FE-08 stack:
 *  - DOMExtractor (readability + density fallback, 150-char protected gate)
 *  - SPA interceptor (History hooks + title observer, 250ms debounce):
 *    URL changes dismiss the bubble and re-extract + broadcast
 *    PAGE_CONTENT_EXTRACTED automatically (the worker's tab tracker sees the
 *    same navigation through tabs.onUpdated and re-keys the panel)
 *  - answers EXTRACT_PAGE_CONTENT requests from the Side Panel
 *  - cross-origin/sandboxed frames skip auto-extraction (guidance path)
 * FE-09 stack (REPLACED by BE-38, owner decision 18/12):
 *  - PretextOverlay: the ADR-20 Reader overlay — canvas-measured lines painted
 *    one-by-one inside closed shadow hosts, activated ONLY by the on-page
 *    Re-render pill (RerenderButton). The legacy span-injection
 *    AccessibilityRenderer survives solely as `selfHeal()` (cleans orphaned
 *    data-rh-* spans from previous extension generations at boot).
 */
import { extractArticle, isCrossOriginFrame, type ExtractionOutcome } from "./DOMExtractor";
import {
  AccessibilityRenderer,
  isBlacklistedHost,
  isCanvasOrIframeFirst,
} from "./AccessibilityRenderer";
import { PretextOverlay } from "./PretextOverlay";
import { rerenderEnabled } from "@/shared/services/rerenderConfig";
import { mountRerenderButton, type RerenderButtonController } from "./RerenderButton";
import type { Settings } from "@/shared/types/settings";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { ApiError } from "@/shared/services/apiClient";
import { resolveModelSelection } from "@/shared/services/quizGeneration";
import { getOrCreateTabSessionId } from "@/shared/services/tabSession";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { api } from "@/shared/services/apiClient";
import { currentIdentity } from "@/shared/services/identity";
import {
  initTelemetryPrivacyGate,
  installGlobalErrorTelemetry,
  setActiveTelemetrySurface,
} from "@/shared/services/errorTelemetry";
import type {
  ProactiveSuggestRequest,
  ProactiveSuggestResponse,
} from "@/shared/types/proactive";
import { DwellTracker, dwellThresholdFor, type DwellPersistence, type DwellTick } from "./DwellTracker";
import { ParagraphWatcher } from "./paragraphWatcher";
import { isFrameEligible, whenFrameEligible } from "./frameEligibility";
import { mountProactiveHintChip, type ProactiveChipController } from "./ProactiveHintChip";
import { installSpaInterceptor } from "./spaInterceptor";
import { initPortalHandshake } from "./portalHandshake";
import { scrollToCitation } from "./citationScroll";
import { mountQuizCompletionPrompt } from "./quizCompletionPrompt";
import {
  countWords,
  MIN_QUIZ_WORDS,
} from "@/shared/types/quiz";
import { useQuizStore } from "@/shared/stores/useQuizStore";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import { mountAutoQuizGenerator } from "./autoQuizGenerator";
import {
  measurePageTypography,
  ReadingSpanTracker,
  wordsCovered,
  type PageTypography,
} from "./readingPace";
import { recordQuizTurn } from "@/shared/services/chatTurnRecorder";
import { extractSelection, SelectionWatcher, type SelectionInfo } from "./SelectionWatcher";
import { attachOverlay } from "./shadowRoot";
import { mountFloatingMenu, type FloatingMenuController } from "./FloatingActionMenu";
import { mountContentToast, type ContentToastController } from "./contentToast";
import {
  abortQuickActions,
  createQuickActionRunner,
} from "./quickActionRunner";
import { mountQuickActionToast } from "./QuickActionToast";
import { mountQuizToast, type QuizToastController } from "./QuizToast";
import {
  restoreChatBubbleSurface,
  type ChatBubbleController,
} from "./ChatBubbleSurface";
import {
  chatSurfaceUrl,
  readPresentationMode,
  subscribePresentationMode,
} from "@/shared/services/presentationMode";
import type { PresentationMode } from "@/shared/types/settings";
import { initHighlightFeature, type HighlightFeatureHandle } from "./highlightController";
import {
  registerMessageBus,
  sendMessage,
  setContextInvalidatedHandler,
} from "@/extension/background/messageBus";
import { mountExtensionUpdateBanner } from "./updateBanner";
import { getMasterEnabled, subscribeMasterEnabled } from "@/shared/services/masterSwitch";
import { ActivationGate } from "./activationGate";
import {
  createAdapterIdentityStore,
  setIdentityStore,
} from "@/shared/services/identity";
import { writeDraft } from "@/shared/services/draftRecoveryService";
import {
  hydrateI18nLanguage,
  translate,
  watchUiLanguageStorage,
} from "@/shared/i18n";
import { ReadingHistoryProbe } from "./readingHistoryProbe";
import type { ExtractedArticle } from "./DOMExtractor";
import type { ReadHeadAction } from "@/shared/types/messages";

import shadowStyles from "@shared/styles/shadow-dom.css?inline";

/** Compiled Shadow-DOM CSS (tokens + Tailwind utilities used by in-page UI). */
export const SHADOW_DOM_STYLES: string = shadowStyles;

let menu: FloatingMenuController | null = null;
/** FE-19: in-page highlight engine + popover + re-hydration observer. */
let highlightFeature: HighlightFeatureHandle | null = null;
/** Live selection Range captured when the bubble opens (chip click consumes it). */
let pendingHighlightRange: Range | null = null;
let cachedTabId: number | null = null;
/** Last good extraction — re-broadcast on EXTRACT_PAGE_CONTENT requests. */
let cachedExtraction: ExtractionOutcome | null = null;
/** FE-13: bottom-of-article quiz completion prompt (one per article). */
let quizPrompt: ReturnType<typeof mountQuizCompletionPrompt> | null = null;
/** FE-36: dwell-triggered auto quiz generation (one per article per session). */
let autoQuiz: ReturnType<typeof mountAutoQuizGenerator> | null = null;
/**
 * FE-36 reading-pace evidence (owner decision 18/12): typography measured
 * once per article at load (words/line + line height + article top) turns
 * scroll position into "words covered"; the span tracker gives the reading
 * window. Replaces the naive fixed-45s dwell gate — auto-quiz fires once
 * the reader covers the first 200-300 words at a plausible pace.
 */
let readingSpan: ReadingSpanTracker | null = null;
let measuredTypography: PageTypography | null = null;
let typographyMeasured = false;
/**
 * FE-15/FE-41 device-local master switch × FE-16 domain privacy gate.
 * - Master OFF detaches EVERY in-page surface (typography reverts,
 *   chips/menus/prompt hide, tracker stops) and gates all new in-page
 *   activity — the host page returns to pristine state in < 200ms. ON
 *   re-attaches without a reload.
 * - The domain gate is per-frame by construction: every content-script frame
 *   checks its own `location.hostname`, so a blacklisted iframe origin gets
 *   zero bubbles/chips even on an allowed top-level page (spec edge case).
 * Both inputs are read and subscribed BEFORE the first boot decision, on
 * every boot path (bug L2 — see activationGate.ts).
 */
const gate = new ActivationGate({
  readMaster: getMasterEnabled,
  subscribeMaster: (listener) => {
    subscribeMasterEnabled(listener);
  },
  readBlocked: async () => {
    const patterns = await readBlacklistPatterns();
    // F01-C10: null cache → fail closed (blocked until settings sync).
    return patterns === null || isBlacklistedHost(location.hostname, patterns);
  },
  subscribeBlocked: (listener) => {
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
        listener();
      });
    }
  },
  boot: () => bootSurfaces(),
  apply: () => applyActiveState(),
});

/** Effective extension activity for this frame (both gates ANDed). */
function extensionActive(): boolean {
  return gate.active;
}

/** Apply the combined master+domain state to every live surface. */
function applyActiveState(): void {
  if (extensionActive()) {
    // FE-41 re-attach — every step is isolated: one failing surface must
    // never block the others (the bubble re-mount used to be the LAST
    // statement, so a throw above it silently skipped the revive).
    try {
      refreshRerenderPill(); // BE-38: pill visibility follows the re-attach
    } catch (error) {
      console.debug("[ReadHead] re-render re-attach failed", error);
    }
    try {
      ensureDwellTracker();
    } catch (error) {
      console.debug("[ReadHead] dwell tracker re-attach failed", error);
    }
    try {
      highlightFeature?.reactivate(); // FE-19: re-apply marks + resume observer
    } catch (error) {
      console.debug("[ReadHead] highlight re-attach failed", error);
    }
    // FE-34 re-attach: also revive a CLOSED-but-non-null controller — after
    // a master OFF→ON cycle a stale pointer must never suppress the mount.
    if (gate.isBooted && (!chatBubble || !chatBubble.isMounted())) void mountChatBubble();
    return;
  }
  // OFF / blocked — in-page teardown, synchronous, no BE dependency.
  // L5: client-side AI requests are cancelled, not left running unseen.
  abortQuickActions();
  quickToastRef?.dismiss();
  quizToastRef?.dismiss();
  pretextOverlay.deactivate(); // BE-38: extension off → overlay off instantly
  rerenderActive = false;
  rerenderPill?.setActive(false);
  rerenderPill?.setVisible(false);
  chip?.hide();
  menu?.dismiss();
  chatBubble?.close(); // FE-34: the bubble is an in-page surface too
  chatBubble = null;
  tracker?.stop();
  tracker = null;
  paragraphWatcher.stop();
  quizPrompt?.resetForNavigation(location.href);
  highlightFeature?.teardownVisuals(); // FE-19: pristine host DOM (marks unwrapped)
}

/**
 * F01-C10 (owner decision 2026-12-14): the blacklist is privacy
 * infrastructure — when the settings cache is MISSING (never synced,
 * storage error) the gate cannot know whether this domain is protected
 * → fail CLOSED (surfaces stay down until a settings sync arrives). An
 * EMPTY list from a synced cache is a known allow-all state, not absence.
 */
async function readBlacklistPatterns(): Promise<string[] | null> {
  try {
    const cached = await getStorageAdapter().get<{ blacklisted_domains?: string[] }>(
      STORAGE_KEYS.settings,
    );
    if (!cached) return null; // never synced → fail closed
    return cached.blacklisted_domains ?? [];
  } catch {
    return null; // storage error → fail closed
  }
}

// ---------------------------------------------------------------------------
// BE-38: pretext Reader overlay (on-demand, pill-triggered)
// ---------------------------------------------------------------------------

const pretextOverlay = new PretextOverlay();
/** Overlay lifecycle mirror — the pill's pressed state reads it. */
let rerenderActive = false;
let rerenderPill: RerenderButtonController | null = null;

/**
 * Re-render activation gate: extension master ON, domain not blacklisted,
 * page not canvas/iframe-first (the same zero-mutation domains as FE-09).
 * The settings master switch only CONTROLS VISIBILITY of the pill.
 */
async function isRerenderGated(): Promise<boolean> {
  if (isCanvasOrIframeFirst(document)) return true;
  try {
    const cached = await getStorageAdapter().get<{ blacklisted_domains?: string[] }>(
      STORAGE_KEYS.settings,
    );
    const patterns = cached?.blacklisted_domains ?? [];
    return isBlacklistedHost(location.hostname, patterns);
  } catch {
    return false; // fail open — activation itself is user-initiated
  }
}

/**
 * Pill click → toggle the overlay for THIS page. Pending state mirrors the
 * async layout; failures restore the pill silently (overlay stays off).
 */
async function toggleRerender(): Promise<void> {
  if (rerenderActive) {
    pretextOverlay.deactivate();
    rerenderActive = false;
    rerenderPill?.setActive(false);
    return;
  }
  rerenderPill?.setPending(true);
  try {
    if (await isRerenderGated()) return; // gated pages: no overlay, pill re-renders idle
    const settings = await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
    await pretextOverlay.activate(settings);
    rerenderActive = true;
    rerenderPill?.setActive(true);
  } catch (error) {
    console.warn("[ReadHead] re-render failed (silenced)", error);
    pretextOverlay.deactivate();
    rerenderActive = false;
    rerenderPill?.setActive(false);
  } finally {
    rerenderPill?.setPending(false);
  }
}

/**
 * Pill visibility follows the settings master switch + extension gate, live
 * (chrome.storage.onChanged). The overlay itself is NOT auto-toggled: an
 * active overlay keeps painting until the user turns it off or navigates.
 */
function refreshRerenderPill(): void {
  void (async () => {
    const visible =
      extensionActive() &&
      (await (async () => {
        try {
          const settings = await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
          return rerenderEnabled(settings);
        } catch {
          return false;
        }
      })());
    rerenderPill?.setVisible(visible);
  })();
}

function startRerender(): void {
  // Self-heal FIRST: clean any orphaned data-rh-* spans from a previous
  // extension generation (the legacy ADR-10 renderer) — the overlay never
  // touches host structure, so this is the only legacy cleanup needed.
  new AccessibilityRenderer().selfHeal();

  rerenderPill = mountRerenderButton({
    shadow: attachOverlay().shadow,
    onToggle: () => void toggleRerender(),
  });

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
      refreshRerenderPill();
    });
  }
  window.addEventListener("online", refreshRerenderPill);
  window.addEventListener("offline", refreshRerenderPill);
  refreshRerenderPill();
}

// ---------------------------------------------------------------------------
// FE-10: dwell tracking + proactive hint chip (local-first, silent-fail)
// ---------------------------------------------------------------------------

let chip: ProactiveChipController | null = null;
let tracker: DwellTracker | null = null;
/** Live gate inputs — kept in sync via storage events + auth checks. */
const proactiveGateState = {
  online: true,
  authed: false,
  settings: null as Settings | null,
};

const PROACTIVE_STATE_KEY = "readhead_proactive_state";

/** chrome.storage.session persistence (cleared with the browser session). */
const proactivePersistence: DwellPersistence | null =
  typeof chrome !== "undefined" && chrome.storage?.session
    ? {
        get: async () => {
          const record = await chrome.storage.session.get(PROACTIVE_STATE_KEY);
          return (record[PROACTIVE_STATE_KEY] as DwellTrackerStateFromStorage | undefined) ?? null;
        },
        set: async (state) => {
          await chrome.storage.session.set({ [PROACTIVE_STATE_KEY]: state });
        },
      }
    : null;
type DwellTrackerStateFromStorage = Parameters<
  NonNullable<DwellPersistence["set"]>
>[0];

/** Master gate — auth + settings toggles + privacy + blacklist + online. */
function proactiveGate(): boolean {
  const settings = proactiveGateState.settings;
  return (
    gate.active && // FE-41 extension off / FE-16 blacklisted frame → zero proactive surfaces
    proactiveGateState.online &&
    proactiveGateState.authed &&
    !!settings &&
    settings.proactive_assistance_enabled === true &&
    // F07-C3 (owner chốt): proactive ĐỘC LẬP dwell — dwell_tracking_enabled
    // chỉ gate việc đo thời gian đọc (reading-history), không gate chip.
    settings.privacy_mode_enabled !== true && // zero telemetry → zero chip
    !isBlacklistedHost(
      location.hostname,
      settings.blacklisted_domains ?? [],
    )
  );
}

/**
 * FE-13 sub-toggle ("Gợi ý kiểm tra hiểu bài cuối bài") — an undefined
 * field (pre-BE cached records) means enabled (fail-open, `!== false`).
 */
function quizPromptEnabled(): boolean {
  return proactiveGateState.settings?.quiz_prompt_enabled !== false;
}

async function refreshProactiveGate(): Promise<void> {
  proactiveGateState.online = navigator.onLine;
  try {
    proactiveGateState.authed = (await currentIdentity()) !== null;
  } catch {
    proactiveGateState.authed = false;
  }
  try {
    proactiveGateState.settings = await getStorageAdapter().get<Settings>(
      STORAGE_KEYS.settings,
    );
  } catch {
    proactiveGateState.settings = null;
  }

  // Toggle-off / logout / blacklist AC: visible chips vanish immediately.
  // FE-13 sub-toggle: the quiz prompt also vanishes when ONLY its own
  // opt-out turns off (the proactive master may still be on) — the dwell
  // chip and the dwell tracker keep running in that case.
  if (!proactiveGate() || !quizPromptEnabled()) {
    chip?.dismiss();
    quizPrompt?.hide();
  }
  if (!proactiveGate()) return;
  // Settings landed/changed → apply the current dwell threshold (45/25/15).
  ensureDwellTracker();
}

/** POST /ai/proactive-suggest — every failure path is SILENT (FE-10 AC). */
async function handleProactiveHint(tick: DwellTick): Promise<void> {
  if (!proactiveGate()) return; // re-check at fire time
  try {
    // F-MODEL-2 parity with quiz/chat: the persisted Side Panel ModelSelector
    // pick rides along, so the hint follows the model the user chose instead
    // of a dead account default (the silent-failure trap, diag 2026-12-18).
    const modelSelection = await resolveModelSelection();
    const response = await api<ProactiveSuggestResponse>("/ai/proactive-suggest", {
      method: "POST",
      json: {
        // F11-C9: fragment is not page identity — BE dedupe keys on page_url.
        page_url: pageIdentityKey(location.href),
        // Contract: 1–20,000 chars, dwell integer 0–3600s, no paragraph_hash.
        paragraph_text: tick.paragraph.slice(0, 20_000),
        dwell_time_seconds: Math.min(3600, Math.max(0, Math.round(tick.dwellSeconds))),
        provider: modelSelection?.provider,
        model: modelSelection?.model,
      } satisfies ProactiveSuggestRequest,
    });
    // BE 300s dedup cache hit = plain "no suggestion" — never an error.
    if (!response.has_suggestion || !response.hint) return;
    showChip({
      hint: response.hint,
      paragraph: tick.paragraph,
    });
  } catch (error) {
    // Total silence made a dead provider look like "dwell never fires"
    // (owner report 2026-12-18). Config/provider failures get ONE visible
    // error chip (no cooldown — dismissing it is free); everything else
    // stays silent per FE-10 AC.
    const code =
      error instanceof ApiError ? (error.body?.code as string | undefined) : undefined;
    if (code && PROACTIVE_ERROR_COPY[code]) {
      showChip({ hint: PROACTIVE_ERROR_COPY[code], paragraph: "", error: true });
      return;
    }
    console.warn("[ReadHead] proactive-suggest failed (silenced)", error);
  }
}

/**
 * show() wrapper remembering whether the CURRENT chip is an error chip —
 * dismissing an error chip must NOT start the 5-min dwell cooldown (the
 * reader did not reject a suggestion; the provider is just broken).
 */
let currentChipIsError = false;
function showChip(data: Parameters<ProactiveChipController["show"]>[0]): void {
  currentChipIsError = data.error === true;
  chip?.show(data);
}

/** Config/provider failure codes → one visible error chip (vi, chip copy). */
const PROACTIVE_ERROR_COPY: Record<string, string> = {
  NO_ACTIVE_API_KEY: "Chưa tạo được gợi ý — chưa cấu hình key AI cho nhà cung cấp mặc định. Mở Cài đặt để thêm key.",
  UPSTREAM_KEY_INVALID: "Chưa tạo được gợi ý — nhà cung cấp AI từ chối key hiện có. Mở Cài đặt để thay key.",
  UPSTREAM_QUOTA_EXCEEDED: "Chưa tạo được gợi ý — nhà cung cấp AI đã hết hạn mức. Thử lại sau hoặc đổi nhà cung cấp.",
  UPSTREAM_UNAVAILABLE: "Chưa tạo được gợi ý — nhà cung cấp AI đang quá tải. Thử lại sau ít phút.",
  UPSTREAM_AI_ERROR: "Chưa tạo được gợi ý — nhà cung cấp AI gặp lỗi. Thử lại sau.",
};

function startDwellTracking(): void {
  const { shadow } = attachOverlay();

  chip = mountProactiveHintChip({
    shadow,
    onSimplify: (paragraph) => {
      void dispatchAction("simplify", paragraph.slice(0, 20_000));
      chip?.hide(); // action consumed the chip — no cooldown
    },
    onDismiss: () => {
      // An error chip carries no suggestion — dismissing it is free.
      if (!currentChipIsError) tracker?.noteDismissed();
    },
  });

  ensureDwellTracker();

  // Toggle sources: settings cache + auth identity + connectivity.
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[STORAGE_KEYS.settings] || changes["readhead_auth"]) {
        void refreshProactiveGate();
      }
    });
  }
  window.addEventListener("online", () => void refreshProactiveGate());
  window.addEventListener("offline", () => void refreshProactiveGate());
  void refreshProactiveGate();
}

/**
 * (Re)create the dwell tracker + paragraph observer. Idempotent — the FE-41
 * master switch calls this when the extension is turned back ON after a
 * tracker.stop(); the chip itself stays mounted (hidden) the whole time.
 */
function ensureDwellTracker(): void {
  // BE-35 sensitivity wiring: 45/25/15s per proactive_sensitivity. The live
  // tracker is recreated whenever the cached settings change the threshold —
  // a plain `if (tracker) return` would pin the boot-time 45s forever. The
  // active paragraph is CARRIED OVER: a fresh instance would otherwise sit
  // paragraph-less until the IntersectionObserver fires again (never, on a
  // static page).
  const wanted = dwellThresholdFor(
    proactiveGateState.settings?.proactive_sensitivity,
  );
  if (tracker && dwellThreshold === wanted) return;
  const carried = tracker?.snapshot ?? null;
  tracker?.stop();
  dwellThreshold = wanted;
  tracker = new DwellTracker({
    sensitivity: proactiveGateState.settings?.proactive_sensitivity,
    persistence: proactivePersistence,
    gate: proactiveGate,
    onHint: (tick) => void handleProactiveHint(tick),
  });
  if (carried) tracker.setActiveParagraph(carried.text, carried.element);
  // F11-C9: persisted dwell state keys on page identity, not the fragment.
  tracker.start(pageIdentityKey(location.href));
  wireParagraphObserver();
}

/** Threshold (seconds) the live tracker was created with. */
let dwellThreshold = 0;
/**
 * Active-paragraph resolver (L7): re-scans late-rendered prose, falls back to
 * prose paragraphs outside page chrome when there is no article/main, and is
 * reset on SPA navigation.
 */
const paragraphWatcher = new ParagraphWatcher({
  onActive: (text, element) => tracker?.setActiveParagraph(text, element),
});

function wireParagraphObserver(): void {
  paragraphWatcher.start();
}

/**
 * FE-29: reading-history dwell probe — measures visible dwell locally and
 * forwards deltas to the background worker (the ONLY network actor). Top
 * frames only; the FE-41 master + FE-16 domain gates are re-checked every
 * tick, so toggles pause accumulation without any teardown. Runs once per
 * boot — the gate pattern keeps it consistent with the backup build.
 */
function startReadingHistoryProbe(): void {
  if (window.top !== window) return; // iframe frames never report
  const probe = new ReadingHistoryProbe({
    // dwell_tracking_enabled=false pauses MEASUREMENT itself (F07-C3: "không
    // đo thời gian đọc") — per-tick re-check nên bật lại toggle resume sạch.
    // Fail-open khi cache settings rỗng (BE-35 default true).
    active: () =>
      extensionActive() &&
      proactiveGateState.settings?.dwell_tracking_enabled !== false,
    resolveTabId: async () => (await sendMessage<number | null>({ type: "GET_TAB_INFO" })) ?? -1,
  });
  probe.start();
}

/**
 * FE-13: bottom-of-article quiz completion prompt. Gated on the cached
 * extraction (≥ 300 words); clicking generates the quiz ONCE here (shared
 * per-tab cache) and then asks the worker to open the Side Panel — both
 * chat surfaces restore the same quiz (owner decision 15/12). Top frames
 * only — iframe frames never prompt.
 */
function startQuizPrompt(): void {
  if (window.top !== window.self) return; // iframes don't host the overlay
  const { shadow } = attachOverlay();
  quizPrompt = mountQuizCompletionPrompt({
    host: shadow,
    // Proactive discipline (owner report 18/12): the completion chip is a
    // proactive surface — it obeys the SAME gate as the dwell chip
    // (extensionActive = FE-41 master off / FE-16 blacklist; proactiveGate =
    // "Trợ giúp chủ động" toggle + auth + privacy mode + online) PLUS its
    // own sub-toggle `quiz_prompt_enabled` (undefined = enabled, fail-open).
    isEnabled: () => extensionActive() && proactiveGate() && quizPromptEnabled(),
    // F11-C9: one-shot bookkeeping keys on page identity, not the fragment.
    getUrl: () => pageIdentityKey(location.href),
    getWordCount: () => {
      const outcome = cachedExtraction;
      return outcome?.ok ? countWords(outcome.article.textContent) : 0;
    },
    onRequestQuiz: () => {
      if (!extensionActive()) return; // FE-41/FE-16: no OPEN_QUIZ_PANEL
      void (async () => {
        const tabId = (await resolveTabId()) ?? -1;
        const pageText = cachedExtraction?.ok ? cachedExtraction.article.textContent : "";
        if (!pageText || countWords(pageText) < MIN_QUIZ_WORDS) {
          // Defense in depth (the chip's own gate already passed): no
          // extraction snapshot → nothing to generate from.
          pageToast?.show(
            translate("extension.toast.extractionUnavailable", {
              defaultValue: "Không trích xuất được nội dung trang này.",
            }),
            "error",
            "top",
          );
          return;
        }
        // Owner decision 15/12: the quiz shows in BOTH chat surfaces
        // (bubble + Side Panel), automatically. Generating ONCE here and
        // persisting to the shared per-tab quiz cache means both QuizCards
        // RESTORE the same quiz (cache restore wins, QuizCard discipline) —
        // one API call, identical questions, no double generation race.
        const quiz = useQuizStore.getState();
        const sessionId = await getOrCreateTabSessionId(getStorageAdapter(), tabId, location.href);
        await quiz.loadFromCache(tabId, sessionId);
        await quiz.generate({
          pageUrl: pageIdentityKey(location.href),
          pageTitle: document.title || null,
          pageText,
        });
        if (useQuizStore.getState().status !== "active") {
          // Sensitive-page blocks already opened the strong-warning modal;
          // other failures get a quiet top toast (no silent nothing).
          if (!usePreflightStore.getState().block) {
            pageToast?.show(
              translate("extension.toast.quizGenerateFailed", {
                defaultValue: "Không tạo được quiz — kiểm tra kết nối rồi thử lại.",
              }),
              "error",
              "top",
            );
          }
          return;
        }
        await sendMessage({ type: "OPEN_QUIZ_PANEL", tabId });
      })().catch((error) => console.warn("[ReadHead] quiz prompt dispatch failed", error));
    },
  });
  // Evaluate once after the initial extraction lands (async).
  setTimeout(() => quizPrompt?.evaluate(), 1500);
}

/**
 * FE-36: dwell-triggered AUTO quiz generation. Reuses the FE-13 long-article
 * signal (cached extraction) + reading-pace evidence (scroll span ≥ a
 * fraction of the typography-estimated read time, `readingPace.ts`); the
 * `auto_quiz_enabled` setting (default OFF) gates EVERY evaluation. Top
 * frames only. Evaluations are throttled (scroll fires continuously).
 */
function startAutoQuizGenerator(quizToast: QuizToastController): void {
  if (window.top !== window.self) return; // iframes never auto-generate
  readingSpan = new ReadingSpanTracker();
  // Typography probe: taken once, right after load — the article's first
  // prose paragraph gives words/line, line height and the article offset.
  const ensureTypography = (): PageTypography | null => {
    if (!typographyMeasured) {
      typographyMeasured = true;
      measuredTypography = measurePageTypography(document);
    }
    return measuredTypography;
  };
  autoQuiz = mountAutoQuizGenerator({
    isEnabled: extensionActive, // FE-41 master off / FE-16 domain blocked
    // F11-C9: the per-session dedupe key + BE quiz page_url are page identity.
    getUrl: () => pageIdentityKey(location.href),
    getTitle: () => document.title || null,
    getWordCount: () => {
      const outcome = cachedExtraction;
      return outcome?.ok ? countWords(outcome.article.textContent) : 0;
    },
    getPageText: () => (cachedExtraction?.ok ? cachedExtraction.article.textContent : null),
    getWordsCovered: () =>
      wordsCovered(ensureTypography(), window.scrollY, window.innerHeight),
    getReadingSpanSeconds: () => readingSpan?.spanSeconds() ?? 0,
    onGenerated: ({ quizId, questions }) => {
      void (async () => {
        try {
          const tabId = await resolveTabId();
          const sessionId = await getOrCreateTabSessionId(
            getStorageAdapter(),
            tabId ?? -1,
            location.href,
          );
          const settings = await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
          // Privacy Mode: no persisted chat trail (the quiz itself lives in
          // Redis ~30 min per contract §2.5).
          if (settings?.privacy_mode_enabled !== true) {
            await recordQuizTurn(sessionId, {
              quizId,
              questionCount: questions.length,
              source: "auto",
            });
          }
        } catch (error) {
          console.warn("[ReadHead] auto-quiz chat card recording failed", error);
        }
        quizToast.show({
          quizId,
          questions,
          sourceLabel: translate("extension.quizToast.autoSource", {
            defaultValue: "Tự động",
          }),
        });
      })();
    },
  });
  // Throttled evaluation: scroll fires continuously; the generator's gates
  // are cheap but each reads the settings cache.
  let lastEvaluate = 0;
  const throttledEvaluate = (): void => {
    const now = Date.now();
    if (now - lastEvaluate < 1500) return;
    lastEvaluate = now;
    // FE-36: feed the pace tracker BEFORE evaluating (span must be current).
    readingSpan?.noteScroll();
    autoQuiz?.evaluate();
  };
  document.addEventListener("scroll", throttledEvaluate, { passive: true, capture: true });
  setTimeout(() => autoQuiz?.evaluate(), 2500);
}

/** Scroll progress 0..1 for the current page (0 when not scrollable). */
/** Ask the worker for this frame's tab id (content scripts can't read it). */
async function resolveTabId(): Promise<number | null> {  if (cachedTabId !== null) return cachedTabId;  try {
    const envelope = await sendMessage<{ ok: boolean; value?: number | null }>({
      type: "GET_TAB_INFO",
    });
    cachedTabId = envelope?.ok ? (envelope.value ?? null) : null;
  } catch {
    cachedTabId = null;
  }
  return cachedTabId;
}

// ---------------------------------------------------------------------------
// FE-33: in-page quick-action results (toast) + FE-34: chat surface routing
// ---------------------------------------------------------------------------

/** Open the Side Panel for THIS tab (side-panel mode + fallback path). */
async function openSidePanel(): Promise<void> {
  const tabId = await resolveTabId();
  await sendMessage({ type: "OPEN_SIDE_PANEL", tabId: tabId ?? -1 }).catch((error: unknown) => {
    console.warn("[ReadHead] side panel open failed", error);
  });
}

/**
 * FE-34 bubble chat surface (Spec v2 §3.6) — mounted in TOP frames only
 * (cross-origin iframes and PDF-ish paths use the side panel). The live
 * presentation-mode watcher owns re-mounting this after mode switches.
 */
let chatBubble: ChatBubbleController | null = null;

/**
 * In-flight bubble mount — SINGLE-FLIGHT. bootSurfaces and the master-gate
 * re-attach can both request a mount while `resolveTabId()` is still
 * awaiting the (cold) service worker; two concurrent mounts orphan one
 * controller and corrupt the `chatBubble` pointer (owner validation
 * 2026-12-13: OFF → reload → ON left the bubble permanently dead).
 */
let bubbleMount: Promise<void> | null = null;

/** Whether the live `chatBubble` is a side-panel launcher-only mount (no
 * iframe) — lets the mode watcher skip redundant teardown/remount churn. */
let bubbleIsLauncherOnly = false;

/** Mount the bubble (if this frame may host it) and restore its state. */
async function mountChatBubble(): Promise<void> {
  if (window.top !== window.self) return; // iframes never host the bubble
  const url = chatSurfaceUrl();
  if (!url) return; // non-extension context / web-accessible resource missing
  if (bubbleMount) return bubbleMount;
  bubbleMount = (async () => {
    try {
      const tabId = await resolveTabId();
      // Owner request 2026-12-18: in side_panel mode the bubble mounts as a
      // LAUNCHER ONLY (click → openSidePanel) so the page ALWAYS has a
      // visible affordance — previously the whole bubble was torn down and
      // the page was left with nothing to click.
      const launcherOnly = (await readPresentationMode()) === "side_panel";
      const controller = await restoreChatBubbleSurface({
        shadow: attachOverlay().shadow,
        tabId,
        url,
        launcherOnly,
        onLaunch: openSidePanel,
      });
      chatBubble = controller;
      bubbleIsLauncherOnly = launcherOnly;
      // The master switch may have flipped OFF while the mount was in
      // flight — never let a late mount surface while the extension is off.
      if (controller && !extensionActive()) {
        controller.close();
        chatBubble = null;
      }
    } catch (error) {
      console.debug("[ReadHead] chat bubble mount failed", error);
    }
  })().finally(() => {
    bubbleMount = null;
  });
  return bubbleMount;
}

/**
 * Open the chat surface for THIS tab in the user's presentation mode
 * (FE-34): bubble → in-page iframe; side_panel → chrome.sidePanel. The
 * bubble hosts the SAME chat stack (SidePanelApp) as the side panel, so
 * the onboarding wizard, drafts and session chat behave identically.
 */
async function openChatSurface(): Promise<void> {
  if (isCrossOriginFrame() || (await readPresentationMode()) === "side_panel" || !chatBubble) {
    await openSidePanel();
    return;
  }
  chatBubble.open();
}

/**
 * In-page single-slot toast (shared with the offline notice — no stacking).
 * Set in bootSurfaces; the presentation-mode watcher and the quiz prompt
 * announce through it (owner 15/12: mode switches show a top slide-down card).
 */
let pageToast: ContentToastController | null = null;

/** FE-34: live "Kiểu trình bày" switch — mode changes apply WITHOUT reload. */
function startPresentationModeWatcher(): void {
  let lastMode: PresentationMode | null = null;
  subscribePresentationMode((mode) => {
    const changed = lastMode !== null && lastMode !== mode;
    lastMode = mode;
    if (mode === "side_panel") {
      const wasOpen = chatBubble?.isOpen() ?? false;
      if (chatBubble?.isMounted() && !bubbleIsLauncherOnly) {
        chatBubble.close(); // no persistence write — the panel takes over
        chatBubble = null;
        // Continuity: the session chat persists, so the panel shows the
        // SAME conversation the bubble was streaming.
        if (wasOpen) void openSidePanel();
      }
      // Owner request 2026-12-18: ALWAYS keep a launcher on the page — the
      // side-panel mode must never leave the user with nothing to click.
      // (A launcher-only mount is already correct — no churn.)
      if (!chatBubble) void mountChatBubble(); // reads the mode → launcher-only
      if (changed) {
        pageToast?.show(
          translate("extension.toast.switchedSidePanel", {
            defaultValue: "Đã chuyển sang Side Panel",
          }),
          "info",
          "top",
        );
      }
      return;
    }
    // bubble: (re-)mount the full surface when the live one is missing or is
    // still a side-panel launcher-only mount from the previous mode.
    if (chatBubble?.isMounted() && bubbleIsLauncherOnly) {
      chatBubble.close();
      chatBubble = null;
    }
    if (!chatBubble) void mountChatBubble();
    if (changed) {
      pageToast?.show(
        translate("extension.toast.switchedBubble", {
          defaultValue: "Đã chuyển sang bubble — Side Panel vẫn mở, bạn có thể đóng nó.",
        }),
        "info",
        "top",
      );
    }
  });
}

/** Page identity seen by the SPA interceptor (fragment-free, F11-C9). */
let lastPageKey = pageIdentityKey(location.href);

/** FE-33/FE-36 result toasts — mounted in bootSurfaces, dismissed on teardown. */
let quickToastRef: { dismiss: () => void } | null = null;
let quizToastRef: { dismiss: () => void } | null = null;

/** FE-33 runner — created once per frame in bootSurfaces (needs the overlay). */
let runQuickAction: ((action: Exclude<ReadHeadAction, "chat">, text: string) => Promise<void>) | null =
  null;

async function dispatchAction(action: ReadHeadAction, text: string): Promise<void> {
  menu?.dismiss();
  if (action === "chat") {
    // FE-33: "Hỏi AI" NEVER toasts — stage the selection as the page draft
    // (FE-17 scheme) and open the chat surface (FE-34 mode-aware); the
    // composer restores it. F11-C9: draft keys on page identity (no fragment).
    if (text.trim()) void writeDraft(pageIdentityKey(location.href), text, null);
    await openChatSurface();
    return;
  }
  await runQuickAction?.(action, text);
}

function showSelection(selection: SelectionInfo): void {
  if (!extensionActive()) return; // FE-41 master off / FE-16 domain blocked
  // FE-19: capture the LIVE selection range now — clicking the Highlight chip
  // may collapse the selection before the handler runs.
  const live = document.getSelection();
  pendingHighlightRange = live && live.rangeCount > 0 ? live.getRangeAt(0).cloneRange() : null;
  menu?.show(selection);
}

/** Boot: domain gate FIRST (zero DOM injection when blocked), then surfaces. */
async function init(): Promise<void> {
  // FE-37: portal handshake ping/pong — armed before the domain gate so the
  // Web Portal can detect the extension even if its origin is ever
  // blacklisted (the handshake itself is inert on every other origin).
  initPortalHandshake();

  // F03-C1 (§10.1, owner 2026-12-15): a context killed by an extension
  // reload/update mounts the "reload this page" banner on its next guarded
  // chrome.runtime call — the surface never fails silently into the void.
  setContextInvalidatedHandler(mountExtensionUpdateBanner);

  // FE-30: adopt the cached `ui_language` and follow live changes so the
  // bubble/chips re-render in the active language — no page reload, no
  // host-document mutation (the watcher only flips the i18next instance).
  watchUiLanguageStorage();
  void hydrateI18nLanguage();

  // FE-33: the content script calls the API itself (in-page toast streams),
  // so identity MUST come from the extension's chrome.storage-backed store —
  // window.localStorage here is the HOST PAGE's origin, never ours.
  setIdentityStore(createAdapterIdentityStore());

  // FE-31: telemetry surface + Privacy-Mode gate (the build-time kill
  // switch keeps this fully inert in default deployments).
  setActiveTelemetrySurface("content");
  installGlobalErrorTelemetry("content");
  void initTelemetryPrivacyGate();

  // FE-41 + FE-16: resolve BOTH gates before mounting anything — a switched-
  // off extension or a blacklisted origin (top page OR iframe) keeps the
  // content script completely inert and the host DOM pristine. The live
  // subscriptions stay armed: turning ON / removing the domain from the
  // blacklist boots the surfaces without a reload.
  // K5: ad slots / widgets / pixels (tiny subframes) never mount the stack;
  // a subframe that grows to a readable size boots at that moment.
  if (!isFrameEligible()) {
    whenFrameEligible(() => void startActivationGate());
    return;
  }
  await startActivationGate();
}

async function startActivationGate(): Promise<void> {
  await gate.start();
  if (!gate.isBooted) {
    console.debug("[ReadHead] extension off or origin blocked — content script inert");
  }
}

/** Mount the full in-page stack. The activation gate calls it once per frame. */
function bootSurfaces(): void {
  const { shadow } = attachOverlay();

  menu = mountFloatingMenu({
    shadow,
    onAction: (action, text) => void dispatchAction(action, text),
    // FE-19: HighlightManager owns POST /reading/highlights — creation is
    // server-confirmed only (never queued offline, ADR-07); on 201 the mark
    // applies and the popover attaches for immediate color/note editing.
    onHighlight: (text) => {
      const range = pendingHighlightRange;
      pendingHighlightRange = null;
      menu?.dismiss();
      void highlightFeature?.createFromSelection(text, range);
    },
    onDismiss: () => undefined,
  });

  // FE-19: highlights engine — re-hydration, popover, toast, observer.
  highlightFeature = initHighlightFeature(shadow);

  // FE-33: quick actions stream IN-PAGE — single-slot result toast + the
  // FE-17 offline notice; the same turn always lands in the session chat.
  const offlineToast = mountContentToast(shadow);
  pageToast = offlineToast;
  const quickToast = mountQuickActionToast({
    shadow,
    onViewInConversation: () => void openChatSurface(),
  });
  // FE-36: interactive quiz toast (selection-gen + auto-gen render here).
  const quizToast: QuizToastController = mountQuizToast({
    shadow,
    onViewInConversation: () => void openChatSurface(),
  });
  quickToastRef = quickToast;
  quizToastRef = quizToast;
  runQuickAction = createQuickActionRunner({
    resolveTabId,
    getPageContent: () => (cachedExtraction?.ok ? cachedExtraction.article.textContent : null),
    toast: quickToast,
    quizToast,
    notifyOffline: () =>
      offlineToast.show(
        translate("extension.toast.offlineNotice", {
          defaultValue: "Bạn đang offline — tính năng AI cần kết nối Internet.",
        }),
        "info",
      ),
    openSidePanel: () => openChatSurface(),
    purgeSession: (reason) => {
      // Session-revoked error codes: mirror the panel's purge protocol.
      void sendMessage({ type: "ACTION_PURGE_SESSION", reason }).catch(() => undefined);
    },
  });

  // FE-36: dwell-triggered AUTO quiz generation (setting-gated, one per
  // article per browser session) — the quiz lands in the same toast + chat
  // card pipeline as the selection trigger.
  startAutoQuizGenerator(quizToast);

  // FE-34: bubble chat surface + live presentation-mode watcher. Mounted
  // async (needs the tab id for per-tab state persistence); an open request
  // landing before mount falls back to the side panel.
  void mountChatBubble().then(startPresentationModeWatcher);

  // Bug #13 (2026-12-11 real probe): null reports (collapsed selection) tear
  // a stale menu down; non-null reports (re-)mount it.
  new SelectionWatcher((selection) => {
    if (selection) showSelection(selection);
    else menu?.dismiss();
  });

  // F04-C15 (owner decision 2026-12-14): the menu is an action surface for
  // a selection AT a place — the moment the page scrolls it detaches from
  // its anchor (fixed positioning) and becomes a ghost overlaying content.
  // Hide it on ANY scroll while visible. Capture + passive: the host page's
  // scrolling must never be slowed by this check.
  document.addEventListener(
    "scroll",
    () => {
      if (menu?.isVisible()) menu.dismiss();
    },
    { passive: true, capture: true },
  );

  startReadingHistoryProbe();

  // Hotkeys (Alt+R / Ctrl+Shift+E): single-word selections included — the
  // double-click suppression only applies to pointer-invoked bubbles.
  document.addEventListener(
    "keydown",
    (event) => {
      const altR = event.altKey && (event.code === "KeyR" || event.key.toLowerCase() === "r");
      const ctrlShiftE =
        event.ctrlKey &&
        event.shiftKey &&
        (event.code === "KeyE" || event.key.toLowerCase() === "e");
      if (!altR && !ctrlShiftE) return;
      // Yield to the host page (documented limitation): never preventDefault.
      const info = extractSelection(document, { ignoreDoubleClick: true });
      if (info) showSelection(info);
    },
    true,
  );

  // Escape anywhere dismisses the bubble (focus restore lives in the menu).
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") menu?.dismiss();
    },
    true,
  );

  // FE-08: SPA navigation — dismiss stale bubble, notify the worker and
  // re-extract within the 250ms debounce of the interceptor itself.
  // FE-09: typography reverts immediately (stale anchors) and re-applies
  // after a 300ms DOM settle, so bionic never wraps around React's
  // mid-reconciliation nodes.
  // Bug #9 (real-stack E2E 2026-12-10): the page's own history methods must
  // be patched in the MAIN world — the isolated-world patch above is
  // invisible to the page and inline <script> injection violates the MV3
  // extension CSP. The worker injects the patch via chrome.scripting.
  installSpaInterceptor({
    requestMainWorldPatch: () => void sendMessage({ type: "INJECT_SPA_PATCH" }).catch(() => undefined),
    // Real-stack F02 (2026-12-15): the panel re-keys off `tabs.onUpdated`
    // (fires BEFORE this 250ms debounce) and immediately requests an
    // extraction — invalidate the cache SYNCHRONOUSLY here so that request
    // can never be answered with the previous page's article.
    onNavigationDetected: () => {
      cachedExtraction = null;
    },
    onUrlChange: (url) => {
      menu?.dismiss();
      // L5: a quick action belongs to the page it was asked on — cancel it
      // on a real page change (a fragment-only jump keeps the same page).
      if (pageIdentityKey(url) !== lastPageKey) abortQuickActions();
      lastPageKey = pageIdentityKey(url);
      cachedExtraction = null;
      // BE-38: a re-render belongs to the page it was asked on — SPA
      // navigation detaches instantly (overlay hosts removed, DOM restored).
      pretextOverlay.deactivate();
      rerenderActive = false;
      rerenderPill?.setActive(false);
      // F11-C9: fragment-only navigations (…#anchor) are NOT page changes —
      // every identity-keyed consumer below sees the SAME page key, so the
      // hint cap, quiz prompt state and the reading-history bucket survive.
      const pageUrl = pageIdentityKey(url);
      // FE-10: new article — stale chip goes away without a cooldown;
      // the per-article hint cap resets.
      chip?.hide();
      tracker?.resetForNavigation(pageUrl);
      paragraphWatcher.reset(); // L7: observe the new page's paragraphs
      // FE-36: fresh pace evidence for the new article (span + typography).
      readingSpan?.reset();
      typographyMeasured = false;
      measuredTypography = null;
      // FE-13: a new article becomes eligible for the completion prompt again.
      quizPrompt?.resetForNavigation(pageUrl);
      // FE-19: drop stale marks + re-hydrate highlights for the new page.
      void highlightFeature?.resetForNavigation(pageUrl);
      void extractAndBroadcast();
    },
  });

  // Cross-origin/sandboxed frames: no auto-extraction (inaccessible DOM);
  // selection detection still works, the panel shows selective guidance.
  if (isCrossOriginFrame()) {
    console.debug("[ReadHead] cross-origin frame — extraction skipped");
    return;
  }

  // FE-08: answer Side Panel extraction requests + auto-extract on load.
  registerMessageBus({
    EXTRACT_PAGE_CONTENT: async () => {
      const outcome = cachedExtraction ?? extractArticle(document);
      cachedExtraction = outcome;
      return outcome;
    },
    // FE-12: citation pill → highlight + smooth-scroll the cited paragraph.
    SCROLL_TO_CITATION: async (message) => {
      return scrollToCitation(message.sourceId, message.snippet);
    },
    // FE-17 master purge: wipe this frame's per-user session state (dwell
    // tracker + dismissal cooldowns). Device-scoped surfaces stay.
    ACTION_PURGE_SESSION: async () => {
      tracker?.stop();
      tracker = null;
      paragraphWatcher.stop();
      chip?.dismiss();
      // FE-19: wipe marks + records + persisted anchors (multi-account
      // handover — never leak user A's highlights into user B's session).
      void highlightFeature?.purge();
      try {
        if (typeof chrome !== "undefined" && chrome.storage?.session) {
          await chrome.storage.session.remove("readhead_proactive_state");
        }
      } catch {
        // Best-effort — the panel/popup run the authoritative purge.
      }
      return true;
    },
  });
  void extractAndBroadcast();

  // BE-38: pretext Reader overlay (self-heal legacy spans + pill button).
  startRerender();

  // FE-10: dwell tracker + proactive hint chip (gated, silent-fail).
  startDwellTracking();

  // FE-13: bottom-of-article quiz completion prompt.
  startQuizPrompt();

  // Bug #13b (2026-12-11 real probe): with `capture: true` this fired for
  // EVERY element blur, not just window blur — the menu's own focus dance
  // (mount focuses a chip; dismiss restores focus to <body>) meant a second
  // identical selection re-mounted the menu and its chip's focus() made the
  // explicitly-focused body fire blur → the menu dismissed itself a tick
  // after showing. Only a genuine WINDOW blur (tab/app switch) dismisses.
  // "Click elsewhere closes the menu" is handled by the mousedown gate below.
  window.addEventListener("blur", (event) => {
    if (event.target === window) menu?.dismiss();
  });
  // A fresh gesture outside our overlay dismisses the menu (page click,
  // clicking into a form field); the SelectionWatcher re-reports on mouseup
  // when the gesture ends in a usable selection. Bug #13c: a mousedown
  // INSIDE the live selection is exempt — a plain click collapses the
  // selection (the watcher's null report then closes the menu) and a drag
  // becomes the browser's native text-drag whose mousemove/mouseup never
  // reach the document. Dismissing on it left the menu dead after every
  // canceled text-drag; keeping it lets the gesture resolve itself.
  document.addEventListener(
    "mousedown",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest("readhead-overlay-root") !== null) {
        return;
      }
      const live = document.getSelection();
      if (live && live.rangeCount > 0 && !live.isCollapsed) {
        const rect = live.getRangeAt(0).getBoundingClientRect();
        if (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        ) {
          return; // ambiguous gesture — the watcher settles the outcome
        }
      }
      menu?.dismiss();
    },
    true,
  );

  console.debug("[ReadHead] content stack ready (FE-07/FE-08/FE-09/FE-10/FE-16)");
}

/** Extract now (if possible) and broadcast the payload to the Side Panel. */
async function extractAndBroadcast(): Promise<void> {
  if (isCrossOriginFrame()) return;
  if (!extensionActive()) return; // FE-41 off / FE-16 domain blocked
  const outcome = extractArticle(document);
  cachedExtraction = outcome;
  if (!outcome.ok) return; // protected page: panel shows the guidance banner
  const tabId = await resolveTabId();
  await sendMessage({ type: "PAGE_CONTENT_EXTRACTED", tabId: tabId ?? -1, content: toPageContent(outcome.article) });
}

function toPageContent(article: ExtractedArticle) {
  return {
    url: article.url,
    title: article.title,
    text: article.textContent,
    selection: document.getSelection()?.toString().trim() ?? "",
    truncated: article.truncated,
  };
}

function bootContentScript(): void {
  // A rejected init used to vanish as an unhandled rejection — the page
  // stayed dead with zero signal (no surfaces, no gate subscription, and a
  // later popup ON toggle had nothing to revive). Surface the failure.
  init().catch((error) => console.warn("[ReadHead] content boot failed", error));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootContentScript, { once: true });
} else {
  bootContentScript();
}
