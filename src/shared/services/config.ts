import { message } from "./messageCatalog";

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

/**
 * F03-C3 (owner decision 2026-12-14): a build WITHOUT a configured portal
 * origin must not silently fall back to localhost in production — the
 * popup home button renders DISABLED instead of opening a wrong page.
 * The `localhost` fallback above stays for dev convenience (`.env` always
 * sets the variable); this check tells the two situations apart.
 */
export const isPortalConfigured = (): boolean => {
  const raw = import.meta.env.VITE_WEB_PORTAL_URL;
  return typeof raw === "string" && raw.trim().length > 0;
};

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
      message("common.errors.invalidServerUrl", "Nhập địa chỉ máy chủ đầy đủ, ví dụ https://readhead.example.com."),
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
      message(
        "common.errors.serverOriginOnly",
        "Địa chỉ máy chủ chỉ gồm http(s)://tên-miền[:cổng], không kèm đường dẫn hoặc thông tin đăng nhập.",
      ),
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
