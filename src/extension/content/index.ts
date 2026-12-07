/**
 * ReadHead content script entry (FE-07).
 *
 * Declared in the manifest for http(s) pages with `all_frames` + `document_idle`.
 * Wires the FE-07 stack:
 *  - closed Shadow DOM overlay (`<readhead-overlay-root>`, shadowRoot.ts)
 *  - SelectionWatcher (capture phase, editable/double-click/micro filters)
 *  - Floating action bubble (Explain/Summarize/Translate/Ask AI → Side Panel
 *    via READHEAD_ACTION; Highlight chip is FE-19's HighlightManager hook)
 *  - Hotkeys Alt+R / Ctrl+Shift+E invoke the bubble for the current selection
 *    (hotkey-conflict policy: we never preventDefault, host pages may win)
 *  - SPA URL changes dismiss the bubble (stale selection anchor); the full
 *    History-API interceptor + re-extraction lands with FE-08.
 */
import { extractSelection, SelectionWatcher, type SelectionInfo } from "./SelectionWatcher";
import { attachOverlay } from "./shadowRoot";
import { mountFloatingMenu, type FloatingMenuController } from "./FloatingActionMenu";
import { sendMessage } from "@/extension/background/messageBus";
import type { ReadHeadAction } from "@/shared/types/messages";

import shadowStyles from "@shared/styles/shadow-dom.css?inline";

/** Compiled Shadow-DOM CSS (tokens + Tailwind utilities used by in-page UI). */
export const SHADOW_DOM_STYLES: string = shadowStyles;

let menu: FloatingMenuController | null = null;
let cachedTabId: number | null = null;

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

  // SPA navigation (popstate/hashchange now; full interceptor = FE-08):
  // a URL change invalidates the selection anchor → dismiss immediately.
  const dismissOnNavigation = (): void => menu?.dismiss();
  window.addEventListener("popstate", dismissOnNavigation, true);
  window.addEventListener("hashchange", dismissOnNavigation, true);

  window.addEventListener("blur", () => menu?.dismiss(), true);

  console.debug("[ReadHead] floating action menu ready (FE-07)");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
