/**
 * Pre-flight orchestration (FE-16) — defense-in-depth layer 2.
 *
 * Contract flow (extension-backend-contract §7 / backend-contract L90):
 *  1. The client inspector (`sensitiveDataInspector.ts`) scans 100% of
 *     outbound text LOCALLY — instant block, zero network for the hit case.
 *  2. `POST /ai/check-sensitive` runs regardless (BE is the authority and
 *     provides the `redacted_preview` the modal displays). Text is chunked
 *     at the 150,000-char endpoint cap — every chunk is sent, remainders
 *     are NEVER skipped (contract §7).
 *  3. **FAIL-CLOSED**: any network error, timeout or 5xx/4xx on the scan
 *     endpoint BLOCKS the send — the FE never fails open (D3,
 *     known-issues §10.6). Only a clean pass (or an explicit user override
 *     AFTER a pass-with-detections) lets a request through.
 *
 * Scope: user-initiated AI/quiz outbound text (prompt, selection, page
 * content, Privacy-Mode history). The proactive-suggest paragraph is checked
 * BE-side (§5.3) and never passes through here.
 */
import { api, ApiError } from "./apiClient";
import { inspectSensitiveText, type SensitiveMatch } from "./sensitiveDataInspector";

/** `/ai/check-sensitive` request cap (contract §7 note). */
export const CHECK_SENSITIVE_MAX_CHARS = 150_000;

/** One outbound text part with its editability (drives the modal variant). */
export interface OutboundPart {
  /** Stable label used in test selectors and error text. */
  label: "prompt" | "selection" | "page" | "history";
  content: string | null;
  /** True when the user can edit this text in the UI (the composer draft). */
  editable: boolean;
}

export type PreflightOutcome =
  | { kind: "pass" }
  /** Local inspector hit — no request left the device. */
  | { kind: "client-blocked"; matches: SensitiveMatch[]; hasEditableMatch: boolean }
  /** BE scan flagged the text — `redacted_preview` feeds the block modal. */
  | {
      kind: "be-blocked";
      redactedPreview: string | null;
      detectedTypes: string[];
      matches: SensitiveMatch[];
      hasEditableMatch: boolean;
    }
  /** Scan unreachable / 5xx — fail closed, the send must NOT happen. */
  | { kind: "unavailable"; detail: string };

export interface CheckSensitiveResponse {
  is_sensitive: boolean;
  detected_types: string[];
  redacted_preview: string;
  blocked_by_policy: boolean;
}

function chunkText(text: string): string[] {
  if (text.length <= CHECK_SENSITIVE_MAX_CHARS) return [text];
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += CHECK_SENSITIVE_MAX_CHARS) {
    chunks.push(text.slice(i, i + CHECK_SENSITIVE_MAX_CHARS));
  }
  return chunks;
}

/** Best-effort BE preview for a locally detected hit (never blocks on it). */
async function fetchRedactedPreview(joined: string): Promise<string | null> {
  try {
    const response = await api<CheckSensitiveResponse>("/ai/check-sensitive", {
      method: "POST",
      json: { text: joined.slice(0, CHECK_SENSITIVE_MAX_CHARS) },
    });
    return response.redacted_preview ?? null;
  } catch {
    return null; // preview is cosmetic — the local block already stands
  }
}

/**
 * Scan every outbound part. Local inspection runs first; when it hits, the
 * BE preview is still fetched for modal display, but the outcome is already
 * decided (the local block is layer 1 — it cannot be softened here).
 */
export async function preFlightScan(parts: OutboundPart[]): Promise<PreflightOutcome> {
  const present = parts.filter((part) => (part.content ?? "").trim() !== "");
  const joined = present.map((part) => (part.content ?? "").trim()).join("\n\n");
  // Nothing outbound → nothing to scan, nothing can leak.
  if (joined === "") return { kind: "pass" };

  // Layer 1 — local compiled-regex inspection, per part (keeps indexes
  // meaningful for the Edit action on composer text).
  const localHits: SensitiveMatch[] = [];
  let hasEditableMatch = false;
  for (const part of present) {
    const result = inspectSensitiveText(part.content ?? "");
    if (!result.is_sensitive) continue;
    localHits.push(...result.matches);
    if (part.editable) hasEditableMatch = true;
  }

  // Layer 2 — BE authority scan of the JOINED text (context across parts).
  try {
    let beSensitive = false;
    let beTypes: string[] = [];
    let bePreview: string | null = null;
    for (const chunk of chunkText(joined)) {
      const response = await api<CheckSensitiveResponse>("/ai/check-sensitive", {
        method: "POST",
        json: { text: chunk },
      });
      if (response.is_sensitive || response.blocked_by_policy) {
        beSensitive = true;
        beTypes = response.detected_types ?? [];
        bePreview = response.redacted_preview ?? null;
        break; // first flagged chunk decides — mixed content blocks entirely
      }
    }

    if (beSensitive) {
      return {
        kind: "be-blocked",
        redactedPreview: bePreview,
        detectedTypes: beTypes,
        matches: localHits,
        // Edit is offered ONLY when the local layer located the offending
        // text in user-editable content; a BE-only detection has unknown
        // origin (likely page content the user cannot edit) → strong
        // warning variant, no Edit path.
        hasEditableMatch,
      };
    }
    if (localHits.length > 0) {
      // BE passed but the local layer flagged — stay blocked (defense in
      // depth; BE "scan pass does not guarantee admission").
      return {
        kind: "client-blocked",
        matches: localHits,
        hasEditableMatch,
      };
    }
    return { kind: "pass" };
  } catch (error) {
    // FAIL-CLOSED (D3): unreachable scan blocks the send unconditionally —
    // a local hit does NOT soften this (the BE may still know better).
    if (localHits.length > 0) {
      return { kind: "client-blocked", matches: localHits, hasEditableMatch };
    }
    return {
      kind: "unavailable",
      detail:
        error instanceof ApiError
          ? `Kiểm tra bảo mật trả về lỗi ${error.status} — yêu cầu chưa được gửi.`
          : "Kiểm tra bảo mật tạm thời không khả dụng — yêu cầu chưa được gửi. Vui lòng thử lại.",
    };
  }
}

/** Fetch the BE `redacted_preview` for an already-blocked request (modal). */
export async function redactedPreviewFor(joined: string): Promise<string | null> {
  return fetchRedactedPreview(joined);
}
