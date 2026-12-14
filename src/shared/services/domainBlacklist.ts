/**
 * Domain privacy gate matcher (FE-16, FR-SEC-07) — pure, shared.
 *
 * ONE canonical implementation of the settings `blacklisted_domains`
 * matching, used by the content script (per-frame inertness), the background
 * worker (toolbar badge) and the Side Panel (pre-request gate). Patterns are
 * hostnames, optionally `https?://`-prefixed, optionally `*.`-wildcarded and
 * optionally path-suffixed (the path part is ignored per the Settings
 * contract — "no `/` or `:`" validation hint, but tolerate legacy entries).
 */
import type { Settings } from "@/shared/types/settings";

/** Hostname (no scheme/path) of a URL string; null when unparsable. */
export function hostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * True when `hostname` matches any blacklist pattern. `*.example.com`
 * matches example.com itself and any subdomain (common privacy expectation).
 */
export function isBlacklistedHost(hostname: string, patterns: string[]): boolean {
  const host = hostname.toLowerCase();
  return patterns.some((pattern) => {
    const normalized = pattern
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (normalized === "") return false;
    if (normalized.startsWith("*.")) return host.endsWith(normalized.slice(1));
    // F01-C6 (owner decision 2026-12-14): exact patterns compare PURE
    // hostnames — lowercase, no leading "www.", no :port — so a blacklist
    // entry `example.com` blocks `www.example.com`, `EXAMPLE.com` and
    // `example.com:8443` alike (the scheme was already dropped above).
    return stripHostVariants(host) === stripHostVariants(normalized);
  });
}

/** Pure-hostname canonicalization for exact blacklist matches (F01-C6). */
function stripHostVariants(host: string): string {
  return host.replace(/:\d+$/, "").replace(/^www\./, "");
}

/** URL-string convenience wrapper (null-host URLs are never blocked). */
export function isBlacklistedUrl(url: string, patterns: string[]): boolean {
  const host = hostnameOf(url);
  return host !== null && isBlacklistedHost(host, patterns);
}

/**
 * Blacklist patterns from the current settings snapshot (empty when signed
 * out — the Auth Gate means no profile, and an empty list blocks nothing).
 */
export function blacklistPatternsOf(settings: Pick<Settings, "blacklisted_domains"> | null): string[] {
  return settings?.blacklisted_domains ?? [];
}
