/**
 * SPA interceptor (FE-08) — keeps the reading context fresh on modern
 * client-rendered sites (Substack/Twitter-style navigation without reload).
 *
 * Hooks `history.pushState` / `replaceState`, listens `popstate` +
 * `hashchange`, and watches `document.title` via MutationObserver. URL
 * changes are debounced (250ms AC) and deduplicated; the uninstall returns
 * every hook to its original so HMR/teardown never leaks handlers.
 *
 * Worlds (bug #9, real-stack E2E 2026-12-10): the wrapper patch here lives
 * in the content script's ISOLATED world and is invisible to the page, so
 * the caller also requests the MAIN-world patch (SW `INJECT_SPA_PATCH` →
 * `chrome.scripting`, MV3-compliant). The page mirrors navigations back as
 * a "readhead:spa-url" CustomEvent, which this interceptor listens for.
 */

export interface SpaInterceptorOptions {
  onUrlChange: (url: string) => void;
  /**
   * Fired SYNCHRONOUSLY the moment ANY navigation signal arrives — before
   * the 250ms debounce. Consumers invalidate URL-keyed caches here so an
   * `EXTRACT_PAGE_CONTENT` arriving inside the debounce window (the panel
   * re-keys off `tabs.onUpdated`, which beats the debounce) can never be
   * served the PREVIOUS page's article (real-stack F02, 2026-12-15).
   */
  onNavigationDetected?: () => void;
  debounceMs?: number;
  doc?: Document;
  win?: Window;
  /**
   * Bug #9 (real-stack E2E 2026-12-10): the isolated-world wrapper patch
   * above is INVISIBLE to the page, and MV3 blocks inline `<script>`
   * injection (extension CSP). The caller supplies a main-world patch
   * request (content → SW `INJECT_SPA_PATCH` → `chrome.scripting` `world:
   * "MAIN"`) that mirrors navigations back as a "readhead:spa-url" DOM
   * CustomEvent. Best-effort: hosts that block it still get popstate/
   * hashchange/title coverage.
   */
  requestMainWorldPatch?: () => void;
}

export function installSpaInterceptor(options: SpaInterceptorOptions): () => void {
  const {
    onUrlChange,
    onNavigationDetected,
    debounceMs = 250,
    doc = document,
    win = window,
    requestMainWorldPatch,
  } = options;

  let lastUrl = win.location.href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const history = win.history;
  const originalPush = history.pushState.bind(history);
  const originalReplace = history.replaceState.bind(history);

  const schedule = (): void => {
    onNavigationDetected?.();
    clearTimeout(timer);
    timer = setTimeout(() => {
      const url = win.location.href;
      if (url === lastUrl) return;
      lastUrl = url;
      onUrlChange(url);
    }, debounceMs);
  };

  // Isolated-world patch: covers content-script-initiated navigations and the
  // single-world test DOM.
  history.pushState = ((...args: Parameters<History["pushState"]>) => {
    const result = originalPush(...args);
    schedule();
    return result;
  }) as History["pushState"];
  history.replaceState = ((...args: Parameters<History["replaceState"]>) => {
    const result = originalReplace(...args);
    schedule();
    return result;
  }) as History["replaceState"];

  const onSpaEvent = (): void => schedule();
  doc.addEventListener("readhead:spa-url", onSpaEvent, true);
  // Ask for the MAIN-world history patch (see SpaInterceptorOptions).
  try {
    requestMainWorldPatch?.();
  } catch {
    // Never block the boot on the patch round-trip.
  }

  win.addEventListener("popstate", schedule, true);
  win.addEventListener("hashchange", schedule, true);

  // Title changes usually accompany SPA navigation; observing <title> catches
  // navigations that only swap the heading.
  const titleElement = doc.querySelector("title") ?? doc.head;
  const observer = new MutationObserver(schedule);
  if (titleElement) {
    observer.observe(titleElement, { childList: true, characterData: true, subtree: true });
  }

  return () => {
    clearTimeout(timer);
    observer.disconnect();
    doc.removeEventListener("readhead:spa-url", onSpaEvent, true);
    win.removeEventListener("popstate", schedule, true);
    win.removeEventListener("hashchange", schedule, true);
    // Restore the pristine History methods (nested installs / HMR safe).
    history.pushState = originalPush;
    history.replaceState = originalReplace;
  };
}
