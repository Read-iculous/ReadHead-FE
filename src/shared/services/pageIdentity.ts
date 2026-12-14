/**
 * F11-C9 (owner decision 2026-12-14): a URL's hash fragment is NOT page
 * identity — `…/article#section` and `…/article` are the SAME page for
 * storage keys, dedupe windows and re-hydration matching. The query string
 * IS identity: BE filters are exact-match, so `?utm=x` remains a different
 * page (no accidental merging of search/filter URLs).
 *
 * Every consumer that keys persistent state by page URL (drafts, the
 * conversation URL index, proactive-dismiss dedupe, reading-history
 * bucketing/dedupe, dwell persistence, BE conversation `page_url`) MUST
 * route the URL through this helper so the fragment never leaks into a
 * key. Deliberately dependency-free and lenient: `new URL()` would throw
 * on opaque URLs (chrome://, sandboxed frames) — `indexOf("#")` never
 * does, matching the proven highlightController implementation.
 */
export function pageIdentityKey(url: string): string {
  if (!url) return url;
  const hashIndex = url.indexOf("#");
  return hashIndex === -1 ? url : url.slice(0, hashIndex);
}
