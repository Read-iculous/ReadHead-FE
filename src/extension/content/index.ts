/**
 * ReadHead content script entry (FE-07 + FE-08).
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
 */
import { extractArticle, isCrossOriginFrame, type ExtractionOutcome } from "./DOMExtractor";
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
  installSpaInterceptor({
    onUrlChange: (url) => {
      menu?.dismiss();
      cachedExtraction = null;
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

  window.addEventListener("blur", () => menu?.dismiss(), true);

  console.debug("[ReadHead] floating action menu + extractor ready (FE-07/FE-08)");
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
