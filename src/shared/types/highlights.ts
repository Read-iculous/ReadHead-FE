/**
 * Highlight contracts (FE-19) — Feature I (`FR-HIS-01~06`), BE contract §2.6
 * + extension-backend-contract §9. `color` has exactly 4 canonical values;
 * highlighted_text is 1–10,000 chars, note ≤ 10,000; the per-page cap is
 * 200 highlights (`POST` → `422 VALIDATION_ERROR` with `field="page_url"`).
 */
import type { ISODateTime, UUID } from "./api";
import { translate } from "@/shared/i18n";

export type HighlightColor = "yellow" | "green" | "blue" | "pink";

/** Canonical color palette — the popover swatches render exactly these. */
export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ["yellow", "green", "blue", "pink"];

export const MAX_HIGHLIGHTS_PER_PAGE = 200;
export const HIGHLIGHT_TEXT_MAX_CHARS = 10_000;
export const HIGHLIGHT_NOTE_MAX_CHARS = 10_000;

/** BE `Highlight` (extension-backend-contract §9) — flat record. */
export interface HighlightItem {
  id: UUID;
  page_url: string;
  highlighted_text: string;
  user_note: string | null;
  color: HighlightColor;
  version: number;
  is_deleted: boolean;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

/** `POST /reading/highlights` body. */
export interface HighlightCreateRequest {
  page_url: string;
  highlighted_text: string;
  user_note?: string;
  color?: HighlightColor;
}

/** `PATCH /reading/highlights/{id}` body — at least one field, no version. */
export interface HighlightUpdateRequest {
  user_note?: string | null;
  color?: HighlightColor;
}

/** Thrown on `422 VALIDATION_ERROR` with `field="page_url"` (201st highlight). */
export class HighlightLimitError extends Error {
  constructor() {
    super(translate("extension.highlight.limitPerPage", { max: 200 }));
    this.name = "HighlightLimitError";
  }
}

/**
 * Creation is an explicit, server-confirmed user action (ADR-07) — it is
 * NEVER queued in the outbox. Thrown when the user is offline so no phantom
 * `<mark>` can ever exist for an unconfirmed create.
 */
export class HighlightOfflineError extends Error {
  constructor() {
    super(translate("extension.highlight.offlineCreate"));
    this.name = "HighlightOfflineError";
  }
}
