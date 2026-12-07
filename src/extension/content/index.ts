/**
 * ReadHead content script entry (FE-07 + FE-08 + FE-09).
 *
 * Declared in the manifest for http(s) pages with `all_frames` + `document_idle`.
 * FE-07 stack:
 *  - closed Shadow DOM overlay (`<readhead-overlay-root>`, shadowRoot.ts)
 *  - SelectionWatcher (capture phase, editable/double-click/micro filters)
 *  - Floating action bubble (chips dispatch READHEAD_ACTION; Highlight chip
 *    is FE-19's HighlightManager hook)
 *  - Hotkeys Alt+R / Ctrl+Shift+E (yield to host bindings), Escape dismiss
 * FE-08 stack:
 *  - DOMExtractor (readability + density fallback, 150-char protected gate)
 *  - SPA interceptor (History hooks + title observer, 250ms debounce):
 *    URL changes dismiss the bubble, notify the worker (TAB_URL_CHANGED)
 *    and re-extract + broadcast PAGE_CONTENT_EXTRACTED automatically
 *  - answers EXTRACT_PAGE_CONTENT requests from the Side Panel
 *  - cross-origin/sandboxed frames skip auto-extraction (guidance path)
 * FE-09 stack:
 *  - AccessibilityRenderer: OpenDyslexic + bionic + line-height presets,
 *    driven by the LOCAL-FIRST `readhead_accessibility` prefs store —
 *    `chrome.storage.onChanged` applies toggles instantly in every open
 *    tab with zero BE dependency; self-heal cleans orphans at boot; SPA
 *    navigation reverts + re-applies after a 300ms DOM settle.
 */
import { extractArticle, isCrossOriginFrame, type ExtractionOutcome } from "./DOMExtractor";
import {
  AccessibilityRenderer,
  isBlacklistedHost,
  isCanvasOrIframeFirst,
} from "./AccessibilityRenderer";
import {
  getAccessibilityPrefs,
  isProfileInert,
  profilesEqual,
  subscribeAccessibilityPrefs,
} from "@shared/services/accessibilityPrefs";
import type { AccessibilityProfile } from "@/shared/types/settings";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { installSpaInterceptor } from "./spaInterceptor";
import { extractSelection, SelectionWatcher, type SelectionInfo } from "./SelectionWatcher";
import { attachOverlay } from "./shadowRoot";
import { mountFloatingMenu, type FloatingMenuController } from "./FloatingActionMenu";
import { registerMessageBus, sendMessage } from "@/extension/background/messageBus";
import type { ExtractedArticle } from "./DOMExtractor";
import type { ReadHeadAction } from "@/shared/types/messages";

import shadowStyles from "@shared/styles/shadow-dom.css?inline";

/** Compiled Shadow-DOM CSS (tokens + Tailwind utilities used by in-page UI). */
export const SHADOW_DOM_STYLES: string = shadowStyles;

let menu: FloatingMenuController | null = null;
let cachedTabId: number | null = null;
/** Last good extraction — re-broadcast on EXTRACT_PAGE_CONTENT requests. */
let cachedExtraction: ExtractionOutcome | null = null;

// ---------------------------------------------------------------------------
// FE-09: accessibility rendering (local-first, storage-event driven)
// ---------------------------------------------------------------------------

const renderer = new AccessibilityRenderer();
/** Currently rendered profile — the change-detection baseline. */
let renderedProfile: AccessibilityProfile | null = null;
/** SPA settle timer for revert → re-apply cycles. */
let a11ySettleTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Domain gate: blacklisted hosts (from the cached BE settings, FE-05) and
 * canvas/iframe-first pages get ZERO typography mutation.
 */
async function isTypographyGated(): Promise<boolean> {
  if (isCanvasOrIframeFirst(document)) return true;
  try {
    const cached = await getStorageAdapter().get<{ blacklisted_domains?: string[] }>(
      STORAGE_KEYS.settings,
    );
    const patterns = cached?.blacklisted_domains ?? [];
    if (patterns.length === 0) return false;
    return isBlacklistedHost(location.hostname, patterns);
  } catch {
    return false; // fail open — the profile itself still applies
  }
}

/** Apply the current local profile, honoring the gates. Idempotent. */
async function syncAccessibility(force = false): Promise<void> {
  const profile = await getAccessibilityPrefs();
  if (!force && renderedProfile !== null && profilesEqual(profile, renderedProfile)) return;
  renderedProfile = profile;

  if (isProfileInert(profile) || (await isTypographyGated())) {
    renderer.revert();
    return;
  }
  renderer.apply(profile);
}

function startAccessibility(): void {
  // Self-heal FIRST: clean any orphaned data-rh-* state from a previous
  // extension generation before applying fresh typography (§10.2).
  renderer.selfHeal();

  subscribeAccessibilityPrefs(() => void syncAccessibility(true));
  void syncAccessibility(true);
}

/** Ask the worker for this frame's tab id (content scripts can't read it). */
async function resolveTabId(): Promise<number | null> {
  if (cachedTabId !== null) return cachedTabId;
  try {
    const envelope = await sendMessage<{ ok: boolean; value?: number | null }>({
      type: "GET_TAB_INFO",
    });
    cachedTabId = envelope?.ok ? (envelope.value ?? null) : null;
  } catch {
    cachedTabId = null;
  }
  return cachedTabId;
}

async function dispatchAction(action: ReadHeadAction, text: string): Promise<void> {
  const tabId = await resolveTabId();
  await sendMessage({
    type: "READHEAD_ACTION",
    action,
    selectedText: text,
    pageUrl: location.href,
    tabId: tabId ?? -1, // FE-19/Side Panel fall back to sender.tab.id when -1
  });
  menu?.dismiss();
}

function showSelection(selection: SelectionInfo): void {
  menu?.show(selection);
}

function init(): void {
  const { shadow } = attachOverlay();

  menu = mountFloatingMenu({
    shadow,
    onAction: (action, text) => void dispatchAction(action, text),
    // FE-19 HighlightManager owns POST /reading/highlights; until then the
    // chip is inert (never queues, never dispatches to the Side Panel).
    onHighlight: () => console.debug("[ReadHead] highlight lands with FE-19"),
    onDismiss: () => undefined,
  });

  new SelectionWatcher(showSelection);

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
  installSpaInterceptor({
    onUrlChange: (url) => {
      menu?.dismiss();
      cachedExtraction = null;
      renderer.revert();
      renderedProfile = null;
      clearTimeout(a11ySettleTimer);
      a11ySettleTimer = setTimeout(() => void syncAccessibility(true), 300);
      void sendMessage({ type: "TAB_URL_CHANGED", tabId: cachedTabId ?? -1, url, title: document.title || null });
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
  });
  void extractAndBroadcast();

  // FE-09: local-first accessibility rendering (self-heal + subscribe).
  startAccessibility();

  window.addEventListener("blur", () => menu?.dismiss(), true);

  console.debug("[ReadHead] content stack ready (FE-07/FE-08/FE-09)");
}

/** Extract now (if possible) and broadcast the payload to the Side Panel. */
async function extractAndBroadcast(): Promise<void> {
  if (isCrossOriginFrame()) return;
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

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
