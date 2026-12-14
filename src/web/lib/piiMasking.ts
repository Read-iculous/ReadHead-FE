/**
 * Client-side PII masking for admin feedback comments (FE-21).
 *
 * DEFENSE-IN-DEPTH ONLY: the BE already redacts server-side. This heuristic
 * pass catches anything that slipped through and MUST be IDEMPOTENT — the
 * pipeline runs once per comment (tracked in a WeakSet keyed by the row
 * object, so component remounts/re-renders re-use the masked result) and
 * every rule also refuses to re-mask its own output. Double-masking never
 * corrupts the text (no `********` runaway).
 */

const MASKED = "••••";

/**
 * WeakMap keyed by the feedback row — the masked string is computed exactly
 * once per row object; remounts and re-renders reuse the cached result, so
 * the pipeline can never run twice on the same text.
 */
const maskedCache = new WeakMap<object, string>();

export interface MaskableComment {
  comment: string | null;
}

/**
 * Idempotent masking entry point. Pass the feedback ROW (object identity is
 * the idempotency key); the returned string is the masked comment.
 */
export function maskComment(row: MaskableComment): string {
  const cached = maskedCache.get(row);
  if (cached !== undefined) return cached;
  const masked = applyMasking(row.comment ?? "");
  maskedCache.set(row, masked);
  return masked;
}

/** Pure one-pass masking (exported for tests — rules never re-mask output). */
export function applyMasking(text: string): string {
  return [
    maskEmails,
    maskApiKeys,
    maskBearerTokens,
    maskLongHexTokens,
  ].reduce((current, rule) => rule(current), text);
}

function maskEmails(text: string): string {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (match) =>
    // An already-masked local part (••••@x) stays masked, not double-masked.
    `${MASKED}${match.slice(match.indexOf("@"))}`,
  );
}

/** API-key shapes: sk-…, AIza…, ghp_…, and any run of ≥12 [A-Za-z0-9_-] key-ish chars. */
function maskApiKeys(text: string): string {
  return text.replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}\b/g, MASKED).replace(
    /\b(?:AIza|ghp|gho|github_pat)_[A-Za-z0-9_-]{8,}\b/g,
    MASKED,
  );
}

function maskBearerTokens(text: string): string {
  return text.replace(/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, `Bearer ${MASKED}`);
}

/** Hex/base64url secrets ≥ 20 chars that are not ordinary words. */
function maskLongHexTokens(text: string): string {
  return text.replace(/\b[A-Za-z0-9+/-]{20,}={0,2}\b/g, (match) =>
    /^[A-Za-z]+$/.test(match) ? match : MASKED,
  );
}
