/**
 * FE-30 I18nBridge — React-side boot + reactive wiring for the shared
 * i18next instance, mounted once inside the shared `AppProvider` so every
 * React surface (Side Panel, Popup, Web Portal) gets identical behavior:
 *
 *   1. idempotent instance init (synchronous — first paint is translated);
 *   2. cache-first `ui_language` hydration (works signed-out);
 *   3. a zustand subscription re-applies the language whenever the settings
 *      store changes (local PATCH or a synced record from another device) —
 *      `useTranslation` re-renders every mounted surface without reload.
 *
 * Content-script UI (bubble/chips) is mounted outside `AppProvider`; it
 * uses `translate()` + `watchUiLanguageStorage()` directly (see
 * `extension/content/index.ts`).
 */
import { useEffect, type ReactNode } from "react";
import { hydrateI18nLanguage, initI18n, watchUiLanguageStore } from "./index";

export function I18nBridge(): ReactNode {
  useEffect(() => {
    initI18n();
    void hydrateI18nLanguage();
    return watchUiLanguageStore();
  }, []);
  return null;
}
