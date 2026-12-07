/**
 * FE-36: per-device presentation preference — how the reading workspace
 * is displayed on article pages.
 *
 * Stored in `chrome.storage.local` (device-local by design): the side
 * panel and the in-page bubble are browser-window presentations, not
 * account data, so they intentionally do not travel through the cloud
 * settings sync. Default is the classic side panel.
 */
import { isExtension } from "./config";

export type DisplayMode = "sidepanel" | "bubble";

const KEY = "rh_display_mode";

export async function getDisplayMode(): Promise<DisplayMode> {
  if (
    !isExtension() ||
    typeof chrome.storage?.local?.get !== "function"
  )
    return "sidepanel";
  try {
    const stored = await chrome.storage.local.get(KEY);
    return stored[KEY] === "bubble" ? "bubble" : "sidepanel";
  } catch {
    return "sidepanel";
  }
}

export async function setDisplayMode(mode: DisplayMode): Promise<void> {
  if (!isExtension() || typeof chrome.storage?.local?.set !== "function")
    return;
  await chrome.storage.local.set({ [KEY]: mode });
}

export function onDisplayModeChange(
  listener: (mode: DisplayMode) => void,
): () => void {
  if (
    !isExtension() ||
    typeof chrome.storage?.onChanged?.addListener !== "function"
  )
    return () => {};
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(KEY in changes)) return;
    listener(changes[KEY].newValue === "bubble" ? "bubble" : "sidepanel");
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
