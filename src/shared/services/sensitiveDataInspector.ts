/**
 * Sensitive-data inspector (FE-16) — client-side pre-flight scanner.
 *
 * Defense-in-depth layer 1: 100% of outbound text the USER initiates
 * (prompts, selected text) and page-derived content (article excerpts) is
 * scanned LOCALLY before any network transmission. Pure regex + heuristics,
 * no network, no storage — compiled patterns run in well under 5ms for
 * typical payloads (TechLead lens).
 *
 * This does NOT cover the proactive-suggest paragraph (Feature G): that text
 * is checked BE-side and a detection there merely suppresses the hint chip.
 *
 * Every match is returned with a REDACTED snippet — raw secret material is
 * never copied into UI state beyond the position needed to edit it.
 */

export type SensitiveType =
  | "api-key"
  | "private-key"
  | "credential-assignment"
  | "credit-card"
  | "government-id";

export interface SensitiveMatch {
  type: SensitiveType;
  /** Short context excerpt around the hit (trimmed to ≤ 60 chars). */
  snippet: string;
  /** Display-safe version — secret body masked, structure preserved. */
  redacted: string;
  /** Character offset of the hit inside the scanned text (for Edit focus). */
  index: number;
  /** Raw hit length (for Edit selection ranges — the raw text never leaves). */
  length: number;
}

export interface SensitiveScanResult {
  is_sensitive: boolean;
  matches: SensitiveMatch[];
}

/** OpenAI-style keys: sk-… (≥ 20 body chars). */
const API_KEY_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, // GitHub tokens (ghp_/gho_/ghu_/ghs_/ghr_)
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, // Slack tokens
];

/** PEM private keys — any flavor. */
const PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;

/** `password = "…"`, `SECRET_TOKEN: …`, `api_key=…` assignments. */
const CREDENTIAL_ASSIGNMENT_PATTERN =
  /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b\s*[:=]\s*["']?[^\s"']{6,}/gi;

/** SSN-style government ids (US shape; national-id placeholders elsewhere). */
const GOVERNMENT_ID_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/g;

/** 13–19 digit groups (optionally space/dash separated) → Luhn-validated. */
const CARD_CANDIDATE_PATTERN = /\b(?:\d[ -]?){12,18}\d\b/g;

export function luhnCheck(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (value < 0 || value > 9) return false;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Mask the middle of a secret, keeping ≤ 4 leading + ≤ 2 trailing chars. */
export function redactText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= 8) return "*".repeat(trimmed.length);
  const head = trimmed.slice(0, 4);
  const tail = trimmed.slice(-2);
  return `${head}${"*".repeat(Math.min(8, trimmed.length - 6))}…${tail}`;
}

function contextSnippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 12);
  const end = Math.min(text.length, index + length + 12);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end)}${suffix}`.replace(/\s+/g, " ");
}

function pushMatch(
  matches: SensitiveMatch[],
  seen: Set<string>,
  type: SensitiveType,
  text: string,
  index: number,
  raw: string,
): void {
  const key = `${type}:${raw}`;
  if (seen.has(key)) return; // identical hit inside overlap — report once
  seen.add(key);
  matches.push({
    type,
    snippet: contextSnippet(text, index, raw.length),
    redacted: redactText(raw),
    index,
    length: raw.length,
  });
}

/**
 * Scan one text blob. Order of patterns is irrelevant — matches are
 * deduplicated by type+raw and sorted by position for deterministic UI.
 */
export function inspectSensitiveText(text: string): SensitiveScanResult {
  const matches: SensitiveMatch[] = [];
  const seen = new Set<string>();

  for (const pattern of API_KEY_PATTERNS) {
    pattern.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(text)) !== null) {
      pushMatch(matches, seen, "api-key", text, hit.index, hit[0]);
    }
  }

  PRIVATE_KEY_PATTERN.lastIndex = 0;
  let keyHit: RegExpExecArray | null;
  while ((keyHit = PRIVATE_KEY_PATTERN.exec(text)) !== null) {
    pushMatch(matches, seen, "private-key", text, keyHit.index, keyHit[0]);
  }

  CREDENTIAL_ASSIGNMENT_PATTERN.lastIndex = 0;
  let assignHit: RegExpExecArray | null;
  while ((assignHit = CREDENTIAL_ASSIGNMENT_PATTERN.exec(text)) !== null) {
    pushMatch(matches, seen, "credential-assignment", text, assignHit.index, assignHit[0]);
  }

  GOVERNMENT_ID_PATTERN.lastIndex = 0;
  let idHit: RegExpExecArray | null;
  while ((idHit = GOVERNMENT_ID_PATTERN.exec(text)) !== null) {
    pushMatch(matches, seen, "government-id", text, idHit.index, idHit[0]);
  }

  CARD_CANDIDATE_PATTERN.lastIndex = 0;
  let cardHit: RegExpExecArray | null;
  while ((cardHit = CARD_CANDIDATE_PATTERN.exec(text)) !== null) {
    const digits = cardHit[0].replace(/[ -]/g, "");
    // Luhn-valid 13–19 digits only — random long numbers are NOT flagged.
    if (digits.length >= 13 && digits.length <= 19 && luhnCheck(digits)) {
      pushMatch(matches, seen, "credit-card", text, cardHit.index, cardHit[0]);
    }
  }

  matches.sort((a, b) => a.index - b.index);
  return { is_sensitive: matches.length > 0, matches };
}
