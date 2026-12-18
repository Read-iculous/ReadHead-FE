/**
 * Translation bridge for low-level modules that the background service worker
 * also bundles (apiClient, outboxQueue, config). They must not import the
 * shared i18n instance — that would pull i18next/React into the worker — so
 * they call `message()` instead. `@/shared/i18n` registers the real
 * translator when it loads (every UI surface); without it (service worker)
 * the Vietnamese fallback is returned unchanged.
 */
type Translator = (key: string, options: Record<string, unknown>) => string;

let translator: Translator | null = null;

export function setMessageTranslator(fn: Translator | null): void {
  translator = fn;
}

/** `key` in the active UI language, or `fallback` when no translator is loaded. */
export function message(key: string, fallback: string, vars: Record<string, unknown> = {}): string {
  return translator ? translator(key, { ...vars, defaultValue: fallback }) : fallback;
}
