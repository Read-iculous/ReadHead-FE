/**
 * MAIN-world SPA history patch (real-stack E2E 2026-12-10, bug #9).
 *
 * The SPA interceptor cannot simply patch `history.pushState` from the
 * content script: Chrome content scripts run in an ISOLATED world, so the
 * patch is invisible to the page (`history.pushState` stays native in the
 * main world). Injecting an inline `<script>` element is ALSO dead on MV3 —
 * the extension's own CSP (`script-src 'self'`) blocks inline scripts the
 * content script inserts (verified 2026-12-10: "Executing inline script
 * violates the following Content Security Policy directive").
 *
 * The MV3-sanctioned route is `chrome.scripting.executeScript({ world:
 * "MAIN" })` from the service worker — browser-injected, CSP-exempt. The
 * SW calls this function through that API, so it MUST be fully
 * self-contained: no imports, no closure captures, no minified scope leaks.
 *
 * The patched history mirrors every navigation to the content script as a
 * DOM CustomEvent ("readhead:spa-url"), which crosses the world boundary.
 */
export function spaMainWorldPatch(): void {
  const w = window as typeof window & { __readheadSpaPatched?: boolean };
  if (w.__readheadSpaPatched) return;
  w.__readheadSpaPatched = true;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  const fire = (): void => {
    try {
      document.dispatchEvent(new CustomEvent("readhead:spa-url"));
    } catch {
      // CustomEvent unavailable (ancient engine) — the SPA interceptor's
      // popstate/hashchange/title fallbacks still cover those pages.
    }
  };
  history.pushState = function pushState(
    this: History,
    ...args: Parameters<History["pushState"]>
  ) {
    const result = push(...args);
    fire();
    return result;
  } as typeof history.pushState;
  history.replaceState = function replaceState(
    this: History,
    ...args: Parameters<History["replaceState"]>
  ) {
    const result = replace(...args);
    fire();
    return result;
  } as typeof history.replaceState;
}
