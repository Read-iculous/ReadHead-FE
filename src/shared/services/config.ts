export const API_ORIGIN = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/$/, "");
export const API_BASE = `${API_ORIGIN}/api/v1`;
export const STREAM_URL = `${API_ORIGIN}${import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"}`;
export const MODEL_OPTIONS = {
  openai: ["gpt-4o-mini", "gpt-4o"],
  gemini: [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
  ],
  claude: ["claude-3-5-sonnet-latest", "claude-3-5-sonnet", "claude-3-haiku"],
} as const;
export const isExtension = () =>
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);
export function normalizeApiOrigin(value: string) {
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
  )
    throw new Error(
      "Địa chỉ máy chủ chỉ gồm http(s)://tên-miền[:cổng], không kèm đường dẫn hoặc thông tin đăng nhập.",
    );
  return url.origin;
}
export const streamUrlFor = (origin = API_ORIGIN) =>
  `${normalizeApiOrigin(origin)}${import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"}`;
