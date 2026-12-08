/**
 * FE-34 — chat-surface presentation mode (Spec v2 §3.6).
 *
 * ONE chat component set, TWO attach modes, chosen by the synced
 * "Kiểu trình bày" setting (`presentation_mode`, live since BE-36):
 *  - `"bubble"` (default, owner decision 2026-12-07): an in-page overlay —
 *    an iframe pointing at the extension's chat-surface page, hosted in the
 *    content script's closed Shadow DOM. Collapses to a launcher icon and
 *    remembers the state per tab.
 *  - `"side_panel"`: the existing `chrome.sidePanel` surface.
 *
 * The mode is read through `resolvePresentationMode` everywhere so records
 * from BE versions before BE-36 (field absent) keep the bubble default.
 * Live changes (Web Portal → `/sync` → `chrome.storage.onChanged`) are
 * pushed through `subscribePresentationMode` so an OPEN tab switches modes
 * without a reload (FE-34 acceptance).
 */
import type { PresentationMode, Settings } from "@/shared/types/settings";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";

/** Extension page rendered inside the FE-34 bubble iframe. */
export const CHAT_SURFACE_PAGE = "src/extension/chatsurface/index.html";

export function resolvePresentationMode(
  settings: Pick<Settings, "presentation_mode"> | null | undefined,
): PresentationMode {
  return settings?.presentation_mode === "side_panel" ? "side_panel" : "bubble";
}

/** Cached-settings read with the documented `"bubble"` fallback. */
export async function readPresentationMode(): Promise<PresentationMode> {
  try {
    const cached = await getStorageAdapter().get<Pick<Settings, "presentation_mode">>(
      STORAGE_KEYS.settings,
    );
    return resolvePresentationMode(cached);
  } catch {
    return "bubble"; // fail to the owner default, never crash the surface
  }
}

/**
 * Subscribe to live `presentation_mode` changes (Web Portal edits reach the
 * local settings cache via `/sync` hydration). Returns an unsubscribe
 * function; no-ops in non-extension contexts (web portal, tests).
 */
export function subscribePresentationMode(
  listener: (mode: PresentationMode) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return () => undefined;
  const onChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void => {
    if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
    const next = changes[STORAGE_KEYS.settings]?.newValue as
      | Pick<Settings, "presentation_mode">
      | undefined;
    listener(resolvePresentationMode(next));
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
}

/**
 * Resolvable URL for the bubble iframe. Empty string outside an extension
 * context (the content script only mounts the bubble when this resolves).
 */
export function chatSurfaceUrl(): string {
  if (typeof chrome === "undefined" || !chrome.runtime?.getURL) return "";
  return chrome.runtime.getURL(CHAT_SURFACE_PAGE);
}
