/**
 * FE-30 shared i18next instance (`technical/i18n.md`, ADR-01).
 *
 * ONE instance powers every surface (Side Panel, Popup, Web Portal and the
 * content-script bubble) so lookup, interpolation, pluralization and the
 * fallback chain behave identically across bundles.
 *
 *  - Resources are bundled locally (`locales/vi.json` + `en.json`) — zero
 *    runtime locale fetching (MV3 CSP forbids remote data/code).
 *  - `vi` is the default and complete; `en` is the fallback.
 *  - Boot hydration reads the persisted `ui_language` from the settings
 *    cache; mid-session changes (local toggle or a synced value from
 *    another device) call `changeLanguage` and every mounted surface
 *    re-renders reactively through `react-i18next` — no reload.
 *  - Chrome built-in i18n (`_locales/`) stays limited to manifest-level
 *    strings (`extName` / `extDescription`) per `technical/i18n.md` §1.
 *  - Missing key discipline (§6): i18next falls back to `en`; a key missing
 *    in BOTH resources never renders as a raw technical key — the missing
 *    handler returns the key's last segment as a human-readable guess and
 *    warns in dev builds only. Components pass defensive `defaultValue`s.
 *  - Pluralization uses i18next Intl plural rules (`key_one` / `key_other`);
 *    `vi` pluralizes to `other` only, per `Intl.PluralRules("vi")`.
 */
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import viResources from "./locales/vi.json";
import enResources from "./locales/en.json";
import {
  DEFAULT_LANGUAGE,
  INTL_LOCALES,
  FALLBACK_LANGUAGE,
  resolveUiLanguage,
  type SupportedLanguage,
} from "./config";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { setMessageTranslator } from "@/shared/services/messageCatalog";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";

void i18n.use(initReactI18next).init({
  resources: {
    vi: { translation: viResources },
    en: { translation: enResources },
  },
  lng: DEFAULT_LANGUAGE,
  fallbackLng: FALLBACK_LANGUAGE,
  supportedLngs: ["vi", "en"],
  // Nested namespace objects (technical/i18n.md §2) — `sidepanel.chat.send`
  // resolves through nesting; no `ns:` separator ambiguity.
  keySeparator: ".",
  nsSeparator: false,
  interpolation: { escapeValue: false },
  returnNull: false,
  // Synchronous init (v27 `initAsync: false`): content-script UI and tests
  // can translate immediately after import — no async boot race.
  initAsync: false,
  // Missing in BOTH resources (parity check should make this unreachable):
  // dev → warn + raw key; prod → the key's last segment as a readable guess
  // so a technical key like `sidepanel.chat.send` NEVER reaches the UI.
  // A defensive `defaultValue` in t() options always wins over the guess
  // (parseMissingKeyHandler would otherwise swallow it — §6 convention).
  parseMissingKeyHandler: (key, defensive) => {
    if (typeof defensive === "string" && defensive.length > 0) return defensive;
    if (import.meta.env.DEV) {
      console.warn(`[i18n] missing key in vi AND en: "${key}"`);
    }
    const segments = key.split(".");
    return segments[segments.length - 1] ?? key;
  },
});

export default i18n;

// Low-level modules shared with the service worker translate through this
// bridge instead of importing the instance (see messageCatalog.ts).
setMessageTranslator((key, options) => i18n.t(key, options) as string);

/** True once `initI18n` has run (idempotent boot guard). */
let initialized = false;

/**
 * Boot the instance with an explicit initial language (from boot args or a
 * synchronous first paint). Idempotent — safe to call from every entrypoint
 * and every test.
 */
export function initI18n(initial?: unknown): typeof i18n {
  if (initialized) return i18n;
  initialized = true;
  if (initial !== undefined) void applyUiLanguage(initial);
  return i18n;
}

/**
 * Validate + apply an untrusted `ui_language` value. A no-op when the value
 * resolves to the active language, so store subscriptions can fire freely.
 * Resolves AFTER `changeLanguage` completes, so a `useTranslation` consumer
 * reading immediately afterwards sees the new language.
 */
export async function applyUiLanguage(value: unknown): Promise<SupportedLanguage> {
  const language = resolveUiLanguage(value);
  if (i18n.language !== language) {
    await i18n.changeLanguage(language);
  }
  return language;
}

/**
 * Cache-first hydration (FE-05 boundary): read the persisted settings cache
 * and adopt its `ui_language`. No BE call, works signed-out, and never
 * throws — a corrupt record simply resolves to `vi`.
 */
export async function hydrateI18nLanguage(): Promise<SupportedLanguage> {
  try {
    const cached = await getStorageAdapter().get<{ ui_language?: unknown }>(
      STORAGE_KEYS.settings,
    );
    return applyUiLanguage(cached?.ui_language);
  } catch {
    return applyUiLanguage(DEFAULT_LANGUAGE);
  }
}

/**
 * Reactive store watcher (React surfaces): every settings state change
 * (local PATCH or a synced record applied by FE-18's pull) re-applies
 * `ui_language`. Returns the unsubscribe function.
 */
export function watchUiLanguageStore(): () => void {
  return useSettingsStore.subscribe((state) => {
    if (state.settings) applyUiLanguage(state.settings.ui_language);
  });
}

/**
 * Storage-level watcher for NON-React contexts (the content-script bubble
 * and chips): `readhead_settings` cache changes (another surface PATCHed the
 * language, or sync landed) flip the instance without any page reload.
 */
export function watchUiLanguageStorage(): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return () => undefined;
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void => {
    if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
    const next = changes[STORAGE_KEYS.settings]?.newValue as { ui_language?: unknown } | undefined;
    applyUiLanguage(next?.ui_language);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/**
 * Switch the interface language from UI (Popup / Settings page). Validates
 * the value, updates the instance and — outside the content script — keeps
 * `document.documentElement.lang` in sync for a11y/typography.
 */
export function setInterfaceLanguage(
  value: unknown,
  options: { updateDocumentLang?: boolean } = {},
): SupportedLanguage {
  // Validate synchronously so callers get the resolved language back; the
  // instance flip itself is async (changeLanguage) and reactive consumers
  // re-render when it lands.
  const language = resolveUiLanguage(value);
  void applyUiLanguage(language);
  if (options.updateDocumentLang !== false && typeof document !== "undefined") {
    document.documentElement.lang = INTL_LOCALES[language];
  }
  return language;
}

/**
 * Non-React translation helper (content-script bubble, background, tests).
 * `defaultValue` is the defensive-EN convention: when provided, a key
 * missing in BOTH resources renders it instead of a raw key guess.
 */
export function translate(
  key: string,
  options: Record<string, unknown> & { defaultValue?: string } = {},
): string {
  return i18n.t(key, options) as string;
}

/**
 * React surfaces import the hook from here (not from react-i18next directly)
 * so the shared instance is guaranteed to be initialised first, and the
 * component re-renders when the UI language changes.
 */
export { Trans, useTranslation } from "react-i18next";

// ---------------------------------------------------------------------------
// Intl formatting (AC: never hardcoded date/number formats)
// ---------------------------------------------------------------------------

/** BCP-47 locale for Intl formatters matching the active UI language. */
export function intlLocale(): string {
  return INTL_LOCALES[resolveUiLanguage(i18n.language)];
}

export function formatDateTime(
  value: Date | number | string,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" },
): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(intlLocale(), options).format(date);
}

/**
 * "now" / "5 minutes ago" / "3 hours ago" in the active UI language; older
 * than a day falls back to a short numeric date. Empty string for bad input.
 */
export function formatRelativeTime(value: Date | number | string, now: number = Date.now()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
  const minutes = Math.round((now - date.getTime()) / 60_000);
  if (minutes < 1) return rtf.format(0, "second");
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  return formatDateTime(date, { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(intlLocale(), options).format(value);
}
