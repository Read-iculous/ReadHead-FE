export const API_ORIGIN = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/$/, "");
export const API_BASE = `${API_ORIGIN}/api/v1`;
export const STREAM_URL = `${API_ORIGIN}${
  import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"
}`;

export const isExtension = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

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
