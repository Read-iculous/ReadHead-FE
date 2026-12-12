export const API_ORIGIN = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/$/, "");
export const API_BASE = `${API_ORIGIN}/api/v1`;
export const STREAM_URL = `${API_ORIGIN}${
  import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"
}`;

/**
 * Web Portal origin (Spec v2) — target of the Popup "Đi tới trang chủ"
 * button (FE-41) and the Side Panel BYOK warning deep link (FE-11: the
 * Options page no longer exists; settings/BYOK live on the portal).
 */
export const WEB_PORTAL_URL = (
  import.meta.env.VITE_WEB_PORTAL_URL || "http://localhost:5174"
).replace(/\/$/, "");

export const isExtension = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

/**
 * Absolute portal URL for deep links opened FROM the extension. The
 * extension's own version rides along as `?ext_version=` so the portal can
 * render the version-drift banner (FE-37/FE-38 contract — MAJOR drift only;
 * patch/minor never warn). Outside the extension this is a plain deep link.
 */
export function portalUrl(path = "/"): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  const target = `${WEB_PORTAL_URL}${suffix}`;
  if (!isExtension()) return target;
  try {
    const version = chrome.runtime.getManifest().version;
    if (!version) return target;
    return `${target}?ext_version=${encodeURIComponent(version)}`;
  } catch {
    return target;
  }
}

/**
 * Validate + normalize a user-provided backend origin (Options/profile setup).
 * Origin only: http(s)://host[:port] — no path, credentials, query or hash.
 */
export function normalizeApiOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(
      "Nhập địa chỉ máy chủ đầy đủ, ví dụ https://readhead.example.com.",
    );
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  ) {
    throw new Error(
      "Địa chỉ máy chủ chỉ gồm http(s)://tên-miền[:cổng], không kèm đường dẫn hoặc thông tin đăng nhập.",
    );
  }
  return url.origin;
}

export const streamUrlFor = (origin: string = API_ORIGIN): string =>
  `${normalizeApiOrigin(origin)}${
    import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"
  }`;

/**
 * ngrok free endpoints otherwise return an HTML warning page to browser fetch.
 * This header only selects the API response; it grants no access rights
 * (implementation-status.md: tunnel compatibility, backend CORS accepts it).
 */
export function tunnelHeaders(origin: string): Record<string, string> {
  const host = new URL(origin).hostname;
  return ["ngrok-free.app", "ngrok-free.dev", "ngrok.app", "ngrok.io"].some((domain) =>
    host.endsWith(`.${domain}`),
  )
    ? { "ngrok-skip-browser-warning": "true" }
    : {};
}
