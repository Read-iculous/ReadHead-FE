/**
 * Device-local extension master switch (FE-15 Spec v2 / FE-41).
 *
 * The Spec-v2 popup has EXACTLY two components: this switch and the
 * "Đi tới trang chủ" button. The switch is deliberately DEVICE-LOCAL
 * (`chrome.storage.local`, not the BE-synced `Settings`) so it works
 * OFFLINE and never leaks a browsing decision across devices.
 *
 * Semantics when OFF (owner decision, FE-41):
 *  - ALL in-page surfaces detach (typography reverts, chips/menus/prompt
 *    hide) leaving the host page pristine in < 200ms;
 *  - running AI requests are ABORTED without replay (no outbox);
 *  - new AI turns are blocked at the panel composer.
 * Turning it back ON re-attaches surfaces for the active tab — no reload.
 *
 * Default is ON: an absent key never disables the extension.
 */
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";

export type MasterEnabledListener = (enabled: boolean) => void;

/** Absent/corrupt key → ON (fail-open, matching FE-41 default behavior). */
export function coerceMasterEnabled(value: unknown): boolean {
  return value !== false;
}

export async function getMasterEnabled(): Promise<boolean> {
  try {
    const value = await getStorageAdapter().get<unknown>(STORAGE_KEYS.masterEnabled);
    return coerceMasterEnabled(value);
  } catch {
    return true; // storage hiccup never bricks the extension
  }
}

export async function setMasterEnabled(enabled: boolean): Promise<void> {
  await getStorageAdapter().set(STORAGE_KEYS.masterEnabled, enabled);
}

/**
 * Subscribe to master-switch changes (chrome.storage.onChanged in the
 * extension; `storage` events on the web). Returns an unsubscribe fn.
 * Listeners fire with the COERCED value only when it actually changed.
 */
export function subscribeMasterEnabled(listener: MasterEnabledListener): () => void {
  if (
    typeof chrome !== "undefined" &&
    Boolean(chrome.storage?.onChanged) &&
    Boolean(chrome.storage?.local)
  ) {
    const handler = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ): void => {
      if (area !== "local" || !(STORAGE_KEYS.masterEnabled in changes)) return;
      listener(coerceMasterEnabled(changes[STORAGE_KEYS.masterEnabled].newValue));
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }

  // Web/preview/tests: localStorage + native storage events.
  const key = STORAGE_KEYS.masterEnabled;
  const handler = (event: StorageEvent): void => {
    if (event.key !== key) return;
    // event.newValue is the serialized value (or null on clear).
    listener(
      event.newValue === null ? true : coerceMasterEnabled(JSON.parse(event.newValue) as unknown),
    );
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
