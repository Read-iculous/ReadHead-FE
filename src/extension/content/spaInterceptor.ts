/**
 * SPA interceptor (FE-08) — keeps the reading context fresh on modern
 * client-rendered sites (Substack/Twitter-style navigation without reload).
 *
 * Hooks `history.pushState` / `replaceState`, listens `popstate` +
 * `hashchange`, and watches `document.title` via MutationObserver. URL
 * changes are debounced (250ms AC) and deduplicated; the uninstall returns
 * every hook to its original so HMR/teardown never leaks handlers.
 */

export interface SpaInterceptorOptions {
  onUrlChange: (url: string) => void;
  debounceMs?: number;
  doc?: Document;
  win?: Window;
}

export function installSpaInterceptor(options: SpaInterceptorOptions): () => void {
  const {
    onUrlChange,
    debounceMs = 250,
    doc = document,
    win = window,
  } = options;

  let lastUrl = win.location.href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const history = win.history;
  const originalPush = history.pushState.bind(history);
  const originalReplace = history.replaceState.bind(history);

  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const url = win.location.href;
      if (url === lastUrl) return;
      lastUrl = url;
      onUrlChange(url);
    }, debounceMs);
  };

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
    win.removeEventListener("popstate", schedule, true);
    win.removeEventListener("hashchange", schedule, true);
    // Restore the pristine History methods (nested installs / HMR safe).
    history.pushState = originalPush;
    history.replaceState = originalReplace;
  };
}
