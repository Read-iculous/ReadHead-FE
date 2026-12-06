import type { Provider } from "@/shared/types/api";

export const API_ORIGIN = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/$/, "");
export const API_BASE = `${API_ORIGIN}/api/v1`;
export const STREAM_URL = `${API_ORIGIN}${import.meta.env.VITE_AI_STREAM_ENDPOINT || "/api/v1/ai/stream"}`;
/**
 * BE-33: models are no longer whitelisted by the backend — these are only
 * suggestions for the free-text model input. `custom` lists OpenRouter-style
 * aggregator examples; any OpenAI-compatible endpoint works.
 */
export const MODEL_SUGGESTIONS: Record<Provider, string[]> = {
  openai: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
  gemini: [
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
    "gemini-2.5-flash-lite",
  ],
  claude: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-3-haiku"],
  custom: [
    "openai/gpt-4o-mini",
    "anthropic/claude-3.5-sonnet",
    "meta-llama/llama-3.3-70b-instruct",
  ],
};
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
/** ngrok free endpoints otherwise return an HTML warning to browser fetch.
 * This header only selects the API response; it grants no access rights. */
export function tunnelHeaders(origin: string): Record<string, string> {
  const host = new URL(origin).hostname;
  return ["ngrok-free.app", "ngrok-free.dev", "ngrok.app", "ngrok.io"].some(
    (domain) => host.endsWith(`.${domain}`),
  )
    ? { "ngrok-skip-browser-warning": "true" }
    : {};
}
