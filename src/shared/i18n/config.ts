/**
 * FE-30 i18n configuration (`technical/i18n.md` §2–3).
 *
 *  - `vi` is the DEFAULT and must always be complete (Vietnamese-first
 *    product, FR-CFG-08); `en` is the FALLBACK for any missing key.
 *  - Namespaces (nested under each locale's `translation` resource):
 *    `extension` (popup + content-script bubble + onboarding), `sidepanel`
 *    (chat + quiz + feedback), `web` (auth + user portal), `admin`,
 *    `docs` (static help site chrome).
 *  - Any `ui_language` value outside `vi|en` (corrupt storage, out-of-range
 *    synced value) is treated as `vi` — the FE never trusts it.
 */
import type { UiLanguage } from "@/shared/types/api";

export const SUPPORTED_LANGUAGES = ["vi", "en"] as const;

export type SupportedLanguage = UiLanguage;

export const DEFAULT_LANGUAGE: SupportedLanguage = "vi";
export const FALLBACK_LANGUAGE: SupportedLanguage = "en";

/** Top-level namespaces both locale files must carry (parity-enforced). */
export const I18N_NAMESPACES = ["extension", "sidepanel", "web", "admin", "docs"] as const;

/** BCP-47 locale used for Intl date/number formatting per UI language. */
export const INTL_LOCALES: Record<SupportedLanguage, string> = {
  vi: "vi-VN",
  en: "en-US",
};

/** Narrow + normalize an untrusted `ui_language` value (never crashes). */
export function resolveUiLanguage(value: unknown): SupportedLanguage {
  return value === "en" ? "en" : "vi";
}

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return value === "vi" || value === "en";
}
