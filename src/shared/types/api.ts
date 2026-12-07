/**
 * Wire primitives shared by every endpoint (FE-03, per
 * .docs/api/extension-backend-contract.md §1).
 * UUIDs and datetimes are plain strings on the wire; date filters are
 * `YYYY-MM-DD` UTC.
 */

export type UUID = string;
/** ISO-8601 datetime string as emitted by the backend. */
export type ISODateTime = string;
/** UTC calendar date `YYYY-MM-DD` used by from/to query filters. */
export type UTCDate = string;

/** BE-34: "custom" = OpenAI-compatible endpoint declared via base_url. */
export type Provider = "openai" | "gemini" | "claude" | "custom";
export type TargetLanguage = "vi" | "en" | "ja" | "zh" | "ko" | "fr" | "de" | "es";
export type UiLanguage = "vi" | "en";

/** Success envelope: `{ data: T, message: string | null }`. Some undocumented
 * routes may omit `message` — treat it as optional in readers. */
export interface ApiResponse<T> {
  data: T;
  message?: string | null;
}

/** Contract pagination envelope: `Envelope[PageData[...]]`. */
export interface PageData<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export type PaginatedResponse<T> = ApiResponse<PageData<T>>;

/** Error body: `{ detail, code, field, ...metadata }`. `field` may be absent
 * (e.g. SSE timeout). Unknown/extra metadata is preserved opaquely. */
export interface ApiErrorBody {
  detail: string;
  code: string;
  field?: string | null;
  [metadata: string]: unknown;
}

/** Distinguishes an empty success (204 / skipped policy write) from parsed data. */
export type ApiResult<T> = { status: number; data: T | null; message: string | null };
