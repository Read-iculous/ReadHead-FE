/**
 * Proactive assistance API contracts (FE-10) — extension-backend-contract.md
 * §7. Request field shapes are BE-enforced (extra fields rejected):
 * `paragraph_text` 1–20,000 chars, `dwell_time_seconds` integer 0–3600,
 * never send a `paragraph_hash` (the backend computes its own).
 */
import type { UUID } from "./api";

export interface ProactiveSuggestRequest {
  page_url: string;
  paragraph_text: string;
  dwell_time_seconds: number;
  /** Sensitive-block override for THIS request only (Feature-H confirm). */
  bypass_protection?: boolean;
}

export interface ProactiveInsight {
  /** "medium" | "high" — the domain difficulty signal strength. */
  domain_difficulty: "medium" | "high";
  /** Always "quiz" today; treated as an opaque marker by the FE. */
  suggested_action: string;
}

export interface ProactiveSuggestResponse {
  has_suggestion: boolean;
  /** Present only when has_suggestion. FE renders `hint` verbatim. */
  suggestion_type?: "key_concept";
  hint?: string;
  /** Always "explain" today — the FE NEVER auto-executes it. */
  suggested_action?: string;
  /**
   * Only while personalization_consent is ON and the signal is strong
   * enough; BE caps 2/domain/24h and omits the field at the cap or while
   * dismissed. Missing insight is a NORMAL case, never an error.
   */
  insight?: ProactiveInsight;
}

/** `POST /ai/proactive/dismiss` — suppresses insights for the domain 24h. */
export interface ProactiveDismissRequest {
  page_url: string;
}

/** BE sensitivity → dwell threshold (contract §7): 45/25/15 seconds. */
export const DWELL_THRESHOLDS = { low: 45, medium: 25, high: 15 } as const;
export type ProactiveSensitivity = keyof typeof DWELL_THRESHOLDS;

/** Reading-session identity for the "max 3 hints per article" cap. */
export interface ReadingSessionRef {
  sessionId: UUID | null;
  pageUrl: string;
}
